import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import {
  averageReviews, scoreBid, assertTransition, BID_TRANSITIONS, ROUND_TRANSITIONS, validateWeights, formatINRFromPaise, type Criterion, type Weights
} from '@pilotdocket/domain';
import { models } from '../models.js';
import { AppError, err } from '../errors.js';
import { getBusinessNow } from '../clock.js';
import { runTransaction } from '../db.js';
import { recordAudit, notify, notifyOrganisationRole } from '../audit.js';
import { loadProfiles, weightsOf } from './discovery.js';

const {
  Round, Challenge, Bid, StartupProfile, Organisation, Membership, ApplicationInvitation, Assignment, Review, Selection,
  Pilot, PilotAgreement, Milestone, SiteClearance, Obligation, User, PaymentReview, Validation, Assessment, MilestoneDocument
} = models;

export const technicalSchema = z.object({
  solution: z.string().trim().min(20).max(4000),
  implementationSteps: z.string().trim().min(10).max(4000),
  timeline: z.string().trim().min(5).max(2000),
  risks: z.string().trim().min(5).max(2000),
  deliverables: z.string().trim().min(5).max(2000),
  costBreakdown: z.string().trim().min(5).max(2000),
  expectedOutcomes: z.string().trim().min(5).max(2000)
});

export const declarationsSchema = z.object({
  authorised: z.literal(true),
  truthful: z.literal(true),
  conflictFree: z.literal(true)
});

export function roundClockState(round: any, now: Date) {
  const close = new Date(round.closeAt).getTime();
  const isOpen = round.status === 'OPEN' && now.getTime() < close;
  const closed = round.status === 'CLOSED' || round.status === 'EVALUATING' || round.status === 'DECIDED' || (round.status === 'OPEN' && now.getTime() >= close);
  return { isOpen, closed, close, now: now.getTime() };
}

async function requireEligibleStartup(orgId: string, round: any) {
  const org = await Organisation.findById(orgId).lean();
  if (!org || org.status !== 'ACTIVE') throw new AppError(403, 'ORGANISATION_INACTIVE', 'Your startup organisation is not active');
  const profile = await StartupProfile.findOne({ organisationId: orgId }).lean();
  if (!profile) throw new AppError(422, 'PROFILE_REQUIRED', 'Create your startup profile before applying');
  const policy = round.eligibility ?? { minTurnoverLakh: 0, minYears: 0, requireVerified: true, requireFieldReady: true };
  const reasons: string[] = [];
  if ((policy.requireVerified ?? true) && !profile.identityReviewedAt) reasons.push('Startup identity is not reviewed yet');
  if ((policy.requireFieldReady ?? true) && !profile.fieldReady) reasons.push('Profile is not ready for a field trial');
  if ((policy.minTurnoverLakh ?? 0) > 0) {
    if (profile.turnoverLakh === null || profile.turnoverLakh === undefined) reasons.push('Needs review: turnover evidence is missing');
    else if (profile.turnoverLakh < policy.minTurnoverLakh) reasons.push(`Turnover is below ₹${policy.minTurnoverLakh} lakh`);
  }
  if ((policy.minYears ?? 0) > 0) {
    if (profile.yearsOperating === null || profile.yearsOperating === undefined) reasons.push('Needs review: operating start date is missing');
    else if (profile.yearsOperating < policy.minYears) reasons.push(`Operating years are below ${policy.minYears}`);
  }
  if (reasons.length) throw new AppError(422, 'NOT_ELIGIBLE', `Cannot submit an eligible bid: ${reasons.join('; ')}`, undefined, { reasons });
  return { org, profile };
}

async function uniqueAlias(roundId: string): Promise<string> {
  for (let i = 0; i < 10; i++) {
    const alias = `B-${randomBytes(3).toString('hex').toUpperCase()}`;
    const exists = await Bid.exists({ roundId, alias });
    if (!exists) return alias;
  }
  return `B-${randomBytes(5).toString('hex').toUpperCase()}`;
}

function bidVersionFields(bid: any) {
  return {
    version: bid.version ?? 1,
    technical: bid.technical ?? {},
    declarations: bid.declarations ?? {},
    evidenceFileIds: (bid.evidenceFileIds ?? []).map(String),
    submittedAt: bid.submittedAt,
    source: bid.source
  };
}

export async function saveBidDraft(input: { orgId: string; userId: string; userName: string; roundId: string; technical?: any; declarations?: any; evidenceFileIds?: string[]; identityFileIds?: string[]; expectedVersion?: number; requestId?: string }) {
  const round = await Round.findById(input.roundId);
  if (!round) throw err.notFound('Challenge round not found');
  const now = await getBusinessNow();
  const clock = roundClockState(round, now);
  if (!clock.isOpen) throw err.conflict('ROUND_CLOSED', 'The submission window is closed. Drafts cannot be changed at or after the closing time.');
  const { PrivateFile } = models;
  for (const fid of [...(input.evidenceFileIds ?? []), ...(input.identityFileIds ?? [])]) {
    const f = await PrivateFile.findById(fid);
    if (!f || String(f.ownerUserId) !== String(input.userId) || String(f.organisationId) !== String(input.orgId)) {
      throw err.forbidden('An attachment does not belong to your startup', 'FILE_ACCESS');
    }
  }
  let bid = await Bid.findOne({ roundId: round._id, startupOrgId: input.orgId });
  if (bid && input.expectedVersion !== undefined && bid.lockVersion !== input.expectedVersion) throw err.stale();
  if (bid && ['SELECTED', 'UNSUCCESSFUL'].includes(bid.status)) throw err.conflict('BID_FINAL', 'This bid can no longer be edited');
  const technical = input.technical ? technicalSchema.partial().parse(input.technical) : undefined;
  const declarations = input.declarations ? declarationsSchema.partial().parse(input.declarations) : undefined;
  if (!bid) {
    bid = await Bid.create({
      roundId: round._id, startupOrgId: input.orgId, alias: await uniqueAlias(String(round._id)),
      status: 'DRAFT', source: 'OPEN', technical: technical ?? {}, declarations: declarations ?? {},
      evidenceFileIds: input.evidenceFileIds ?? [], identityFileIds: input.identityFileIds ?? [], version: 0
    });
  } else {
    if (technical) bid.technical = { ...(bid.technical ?? {}), ...technical };
    if (declarations) bid.declarations = { ...(bid.declarations ?? {}), ...declarations };
    if (input.evidenceFileIds !== undefined) bid.evidenceFileIds = input.evidenceFileIds;
    if (input.identityFileIds !== undefined) bid.identityFileIds = input.identityFileIds;
    bid.lockVersion = (bid.lockVersion ?? 0) + 1;
    await bid.save();
  }
  await recordAudit({ organisationId: input.orgId, actor: { userId: input.userId, name: input.userName, role: 'STARTUP_MEMBER' }, action: 'BID_DRAFT_SAVED', entityType: 'Bid', entityId: String(bid._id), afterStatus: bid.status, reason: `Draft saved for ${round.code}; not counted until submitted`, requestId: input.requestId });
  return bid;
}

export async function submitBid(input: { orgId: string; userId: string; userName: string; bidId: string; requestId?: string; expectedVersion?: number }) {
  const bid = await Bid.findOne({ _id: input.bidId, startupOrgId: input.orgId });
  if (!bid) throw err.notFound('Bid not found');
  const round = await Round.findById(bid.roundId);
  if (!round) throw err.notFound('Round not found');
  const now = await getBusinessNow();
  const clock = roundClockState(round, now);
  // Strictly earlier than the closing time; equality is rejected even if the scheduled job is late.
  if (!clock.isOpen) throw err.conflict('ROUND_CLOSED', 'Submissions are accepted only before the common closing time');
  if (input.expectedVersion !== undefined && bid.lockVersion !== input.expectedVersion) throw err.stale();
  if (['SELECTED', 'UNSUCCESSFUL'].includes(bid.status)) throw err.conflict('BID_FINAL', 'This bid is finalised');
  await requireEligibleStartup(input.orgId, round);
  const tech = technicalSchema.safeParse(bid.technical ?? {});
  if (!tech.success) throw err.invalid('Complete the technical response before submitting', tech.error.issues.map((i) => ({ field: `technical.${i.path.join('.')}`, message: i.message })));
  const decl = declarationsSchema.safeParse(bid.declarations ?? {});
  if (!decl.success) throw err.invalid('Confirm every declaration before submitting', decl.error.issues.map((i) => ({ field: `declarations.${i.path.join('.')}`, message: i.message })));
  const invitation = await ApplicationInvitation.findOne({ roundId: round._id, startupOrgId: input.orgId }).lean();
  const nextVersion = (bid.version ?? 0) + 1;
  bid.technical = tech.data;
  bid.declarations = decl.data;
  bid.status = 'SUBMITTED';
  bid.source = invitation && invitation.status !== 'DECLINED' ? 'INVITED' : 'OPEN';
  bid.version = nextVersion;
  bid.submittedAt = now;
  bid.withdrawnAt = null;
  if (!bid.receiptNumber) bid.receiptNumber = `${round.code}-BID-${randomBytes(4).toString('hex').toUpperCase()}`;
  bid.versions = [...(bid.versions ?? []), bidVersionFields(bid)];
  bid.statusHistory = [...(bid.statusHistory ?? []), { status: 'SUBMITTED', at: now, userId: input.userId, version: nextVersion }];
  bid.lockVersion = (bid.lockVersion ?? 0) + 1;
  await bid.save();
  if (invitation && invitation.status === 'INVITED') {
    await ApplicationInvitation.updateOne({ _id: invitation._id, status: 'INVITED' }, { $set: { status: 'ACCEPTED' }, $push: { statusHistory: { status: 'ACCEPTED', at: now, by: input.userId } } });
  }
  await recordAudit({ organisationId: input.orgId, actor: { userId: input.userId, name: input.userName, role: 'STARTUP_MEMBER' }, action: nextVersion > 1 ? 'BID_RESUBMITTED' : 'BID_SUBMITTED', entityType: 'Bid', entityId: String(bid._id), beforeStatus: nextVersion > 1 ? 'SUBMITTED' : 'DRAFT', afterStatus: 'SUBMITTED', reason: `Submitted ${bid.alias} version ${nextVersion} for ${round.code}`, versions: { version: nextVersion, source: bid.source }, requestId: input.requestId });
  await notifyOrganisationRole({ organisationId: String(round.organisationId), role: 'OFFICER', eventKey: `bid-submitted:${String(bid._id)}:v${nextVersion}`, type: 'BID_SUBMITTED', title: `Bid submitted for ${round.code}`, body: `A ${bid.source === 'INVITED' ? 'invited' : 'open'} applicant submitted a bid. Bid substance stays concealed until the closing time.`, link: `/gov/challenges/${String(round.challengeId)}?tab=bids` });
  return { bid, receipt: { receiptNumber: bid.receiptNumber, version: bid.version, submittedAt: bid.submittedAt, alias: bid.alias } };
}

export async function withdrawBid(input: { orgId: string; userId: string; userName: string; bidId: string; reason: string; requestId?: string }) {
  const bid = await Bid.findOne({ _id: input.bidId, startupOrgId: input.orgId });
  if (!bid) throw err.notFound('Bid not found');
  if (bid.status !== 'SUBMITTED') throw err.conflict('INVALID_STATE', 'Only a submitted bid can be withdrawn');
  const round = await Round.findById(bid.roundId);
  const now = await getBusinessNow();
  const clock = roundClockState(round, now);
  if (!clock.isOpen) throw err.conflict('ROUND_CLOSED', 'A bid cannot be withdrawn after the common closing time');
  assertTransition(BID_TRANSITIONS, bid.status, 'WITHDRAWN', 'Bid');
  bid.status = 'WITHDRAWN';
  bid.withdrawnAt = now;
  bid.statusHistory = [...(bid.statusHistory ?? []), { status: 'WITHDRAWN', at: now, userId: input.userId, reason: input.reason }];
  bid.lockVersion = (bid.lockVersion ?? 0) + 1;
  await bid.save();
  await recordAudit({ organisationId: input.orgId, actor: { userId: input.userId, name: input.userName, role: 'STARTUP_MEMBER' }, action: 'BID_WITHDRAWN', entityType: 'Bid', entityId: String(bid._id), beforeStatus: 'SUBMITTED', afterStatus: 'WITHDRAWN', reason: input.reason, requestId: input.requestId });
  return bid;
}

export async function startupOverview(orgId: string, userId: string) {
  const now = await getBusinessNow();
  const profile = await StartupProfile.findOne({ organisationId: orgId }).lean();
  const invitations = await ApplicationInvitation.find({ startupOrgId: orgId }).sort({ createdAt: -1 }).lean();
  const invRows = [];
  for (const inv of invitations as any[]) {
    const round = await Round.findById(inv.roundId).lean();
    if (!round) continue;
    const challenge = await Challenge.findById(round.challengeId).lean();
    invRows.push({
      id: String(inv._id), roundId: String(round._id), roundCode: round.code, roundVersion: round.version, slug: challenge?.slug ?? '',
      title: round.title, status: inv.status, closeAt: round.closeAt, roundStatus: round.status,
      expired: now.getTime() >= new Date(round.closeAt).getTime() || round.status !== 'OPEN'
    });
  }
  const bids = await Bid.find({ startupOrgId: orgId }).sort({ updatedAt: -1 }).lean();
  const applications = [];
  for (const b of bids as any[]) {
    const round = await Round.findById(b.roundId).lean();
    if (!round) continue;
    const challenge = await Challenge.findById(round.challengeId).lean();
    applications.push({
      id: String(b._id), roundId: String(round._id), roundCode: round.code, title: round.title, slug: challenge?.slug ?? '',
      status: b.status, alias: b.alias, version: b.version, submittedAt: b.submittedAt, receiptNumber: b.receiptNumber,
      closeAt: round.closeAt, roundStatus: round.status, budgetPaise: round.budgetPaise
    });
  }
  const openRounds = await Round.find({ status: 'OPEN' }).lean();
  const relevantCalls = [];
  for (const r of openRounds as any[]) {
    if (now.getTime() >= new Date(r.closeAt).getTime()) continue;
    const ch = await Challenge.findById(r.challengeId).lean();
    // Only show the challenge's currently published round; older superseded revisions stay in history only.
    if (!ch || String(ch.publishedRoundId ?? '') !== String(r._id)) continue;
    const org = await Organisation.findById(r.organisationId).lean();
    const inv = invitations.find((i: any) => String(i.roundId) === String(r._id));
    const tags = new Set((profile?.tags ?? []).map((t: string) => t.toLowerCase()));
    const overlap = (r.tags ?? []).filter((t: string) => tags.has(t.toLowerCase()));
    if (!inv && overlap.length === 0) continue;
    const eligibilityReasons: string[] = [];
    const pol = r.eligibility ?? {};
    if (!profile) eligibilityReasons.push('Startup profile missing');
    else {
      if ((pol.requireVerified ?? true) && !profile.identityReviewedAt) eligibilityReasons.push('Identity review is pending');
      if ((pol.requireFieldReady ?? true) && !profile.fieldReady) eligibilityReasons.push('Not field ready');
      if ((pol.minTurnoverLakh ?? 0) > 0 && (profile.turnoverLakh ?? -1) < pol.minTurnoverLakh) eligibilityReasons.push('Below minimum turnover');
      if ((pol.minYears ?? 0) > 0 && (profile.yearsOperating ?? -1) < pol.minYears) eligibilityReasons.push('Below minimum operating years');
    }
    relevantCalls.push({
      roundId: String(r._id), slug: ch?.slug ?? '', code: r.code, version: r.version ?? 1, title: r.title, organisationName: org?.name ?? '',
      closeAt: r.closeAt, targetPercent: r.targetPercent, budgetPaise: r.budgetPaise, matchedTags: overlap,
      invited: Boolean(inv), eligibilityReasons, eligible: eligibilityReasons.length === 0,
      alreadyApplied: bids.some((b: any) => String(b.roundId) === String(r._id) && b.status !== 'DRAFT')
    });
  }
  const pilots = await Pilot.find({ startupOrgId: orgId }).sort({ createdAt: -1 }).lean();
  const pilotRows = [];
  for (const p of pilots as any[]) {
    const dept = await Organisation.findById(p.organisationId).lean();
    pilotRows.push({ id: String(p._id), code: p.code, title: p.title, status: p.status, organisationName: dept?.name ?? '', amountPaise: p.amountPaise, startAt: p.startAt, endAt: p.endAt });
  }
  const actions: any[] = [];
  if (!profile) actions.push({ owner: 'STARTUP', title: 'Complete your startup profile', link: '/onboarding/startup' });
  for (const a of applications) {
    if (a.status === 'DRAFT' && a.roundStatus === 'OPEN') actions.push({ owner: 'STARTUP', title: `Finish draft bid for ${a.title}`, link: `/startup/challenges/${a.roundId}/apply`, dueAt: a.closeAt });
  }
  for (const inv of invRows) {
    if (inv.status === 'INVITED' && !inv.expired && !applications.some((a) => a.roundId === inv.roundId && a.status !== 'DRAFT')) {
      actions.push({ owner: 'STARTUP', title: `Respond to invitation: ${inv.title}`, link: `/startup/challenges/${inv.roundId}/apply`, dueAt: inv.closeAt });
    }
  }
  for (const p of pilots) {
    const obligations = await Obligation.find({ pilotId: p._id, ownerOrgId: orgId, status: { $in: ['OPEN', 'IN_PROGRESS', 'DISPUTED'] } }).lean();
    for (const o of obligations as any[]) actions.push({ owner: 'STARTUP', title: o.title, detail: o.detail, link: `/pilots/${String(p._id)}/obligations`, dueAt: o.dueAt, impact: o.impact });
    const milestone = await Milestone.findOne({ pilotId: p._id }).lean();
    if (milestone && (p.measureMode === 'REVIEWED_METRIC' || p.status === 'ACTIVE')) {
      const claimCount = milestone.latestClaimVersionId ? 1 : 0;
      if (!claimCount) actions.push({ owner: 'STARTUP', title: `Upload the first claim for ${p.code}`, link: `/pilots/${String(p._id)}/evidence` });
    }
  }
  return {
    profile: profile ? { name: profile.name, status: profile.status, identityReviewed: Boolean(profile.identityReviewedAt), fieldReady: profile.fieldReady, consentedDirectory: profile.consentedDirectory, tags: profile.tags } : null,
    invitations: invRows, applications, relevantCalls, pilots: pilotRows, actions,
    deadlinesNote: 'Times are shown in Asia/Kolkata (IST). Closing time is exclusive: a bid must arrive strictly before it.'
  };
}

export function startupApplicationView(bid: any, round: any, challenge: any) {
  return {
    id: String(bid._id), roundId: String(round._id), roundCode: round.code, roundVersion: round.version, title: round.title,
    slug: challenge?.slug ?? '', alias: bid.alias, status: bid.status, source: bid.source, version: bid.version,
    receiptNumber: bid.receiptNumber, submittedAt: bid.submittedAt, withdrawnAt: bid.withdrawnAt,
    technical: bid.technical, declarations: bid.declarations, closeAt: round.closeAt,
    versions: (bid.versions ?? []).map((v: any) => ({ version: v.version, submittedAt: v.submittedAt, source: v.source, receiptNumber: bid.receiptNumber })),
    statusHistory: bid.statusHistory ?? [],
    note: 'Only your own receipt, versions and outcome are shown. Competitor details are never shared.'
  };
}

export async function startupApplicationDetail(orgId: string, bidId: string) {
  const bid = await Bid.findOne({ _id: bidId, startupOrgId: orgId }).lean();
  if (!bid) throw err.notFound('Application not found');
  const round = await Round.findById(bid.roundId).lean();
  const challenge = round ? await Challenge.findById(round.challengeId).lean() : null;
  const selection = round ? await Selection.findOne({ roundId: round._id }).lean() : null;
  let outcome: any = null;
  if (bid.status === 'SELECTED') outcome = { status: 'SELECTED', message: 'Your bid was selected for a pilot. Check your pilot workspace for the agreement.', reason: selection?.reason ?? '' };
  else if (bid.status === 'UNSUCCESSFUL') outcome = { status: 'UNSUCCESSFUL', message: 'Your bid was not selected for this round.', reason: selection?.decision === 'NO_SELECTION' ? 'No bid was selected for this round.' : (bid as any).feedback ?? 'Another bid ranked higher on the published rubric.' };
  else if (bid.status === 'SUBMITTED') outcome = { status: 'SUBMITTED', message: round && round.status === 'OPEN' ? 'Your bid is submitted and counts. You can update it before the closing time.' : 'Your bid is submitted. Results appear after the evaluation panel closes.' };
  else if (bid.status === 'WITHDRAWN') outcome = { status: 'WITHDRAWN', message: 'You withdrew this bid before the closing time. You can submit a new version before the deadline.' };
  else outcome = { status: 'DRAFT', message: 'This bid is a draft and is not counted until you submit it.' };
  return { application: { ...startupApplicationView(bid, round, challenge), outcome, roundClosed: round ? roundClockState(round, await getBusinessNow()).closed : true } };
}

// ----------------------------- Expert assignments and reviews -----------------------------

export async function assignExperts(input: { roundId: string; orgId: string; userId: string; userName: string; reviewerUserIds: string[]; bidIds?: string[]; requestId?: string }) {
  const round = await Round.findOne({ _id: input.roundId, organisationId: input.orgId });
  if (!round) throw err.notFound('Round not found');
  const now = await getBusinessNow();
  const clock = roundClockState(round, now);
  if (!clock.closed || round.status === 'DRAFT' || round.status === 'OPEN') throw err.conflict('ROUND_OPEN', 'Experts can be assigned only after the round closes');
  if (round.status === 'DECIDED') throw err.conflict('ROUND_DECIDED', 'The round is already decided');
  const bids = input.bidIds?.length
    ? await Bid.find({ _id: { $in: input.bidIds }, roundId: round._id, status: { $in: ['SUBMITTED', 'SELECTED', 'UNSUCCESSFUL'] } }).lean()
    : await Bid.find({ roundId: round._id, status: { $in: ['SUBMITTED'] } }).lean();
  if (!bids.length) throw err.conflict('NO_BIDS', 'There are no submitted bids to assign');
  if (bids.length !== (input.bidIds?.length ?? bids.length)) throw err.invalid('Select valid submitted bids', [{ field: 'bidIds', message: 'Some bids are not submitted bids for this round' }]);
  if (!input.reviewerUserIds.length) throw err.invalid('Select at least one approved expert', [{ field: 'reviewerUserIds', message: 'Select an expert' }]);
  const bidderOrgIds = new Set(bids.map((b: any) => String(b.startupOrgId)));
  const created: any[] = [];
  for (const rid of input.reviewerUserIds) {
    const membership = await Membership.findOne({ userId: rid, organisationId: input.orgId, role: 'EXPERT', status: 'ACTIVE' }).lean();
    if (!membership) throw new AppError(422, 'NOT_APPROVED_EXPERT', 'Every assigned reviewer must have an active approved expert membership in this department');
    const user = await User.findById(rid).lean();
    if (!user || user.status !== 'ACTIVE') throw err.invalid('Reviewer account is not active', [{ field: 'reviewerUserIds', message: 'Inactive reviewer' }]);
    const otherMemberships = await Membership.find({ userId: rid, status: 'ACTIVE' }).lean();
    if (otherMemberships.some((m: any) => bidderOrgIds.has(String(m.organisationId)) || m.role === 'OFFICER' || m.role === 'VALIDATOR' || m.role === 'FINANCE')) {
      throw new AppError(422, 'ROLE_CONFLICT', 'A reviewer cannot belong to a bidding organisation or hold an incompatible role for this pilot');
    }
    for (const bid of bids as any[]) {
      try {
        const a = await Assignment.create({ roundId: round._id, organisationId: input.orgId, reviewerUserId: rid, stage: 'EXPERT', bidId: bid._id, assignedBy: input.userId });
        created.push(a);
        await notify({ recipientUserId: rid, organisationId: input.orgId, eventKey: `assignment:${String(a._id)}`, type: 'REVIEW_ASSIGNED', title: 'New anonymous bid assignment', body: `You are assigned to review one bid for ${round.code}. Declare any conflict before opening the material.`, link: `/expert/assignments/${String(a._id)}`, scopeRole: 'EXPERT' });
      } catch (e: any) {
        if (e?.code !== 11000) throw e;
      }
    }
  }
  if (round.status === 'CLOSED') {
    assertTransition(ROUND_TRANSITIONS, 'CLOSED', 'EVALUATING', 'Round');
    round.status = 'EVALUATING';
    round.lockVersion += 1;
    await round.save();
  }
  await recordAudit({ organisationId: input.orgId, actor: { userId: input.userId, name: input.userName, role: 'OFFICER' }, action: 'REVIEWERS_ASSIGNED', entityType: 'Round', entityId: String(round._id), reason: `Assigned ${input.reviewerUserIds.length} expert(s) to ${bids.length} bid(s)`, requestId: input.requestId });
  return { assignments: created.map((a) => ({ id: String(a._id), reviewerUserId: String(a.reviewerUserId), bidId: String(a.bidId) })) };
}

export async function expertAssignments(userId: string, orgId: string) {
  const assignments = await Assignment.find({ reviewerUserId: userId, organisationId: orgId, stage: 'EXPERT' }).sort({ createdAt: -1 }).lean();
  const now = await getBusinessNow();
  const rows = [];
  for (const a of assignments as any[]) {
    const round = await Round.findById(a.roundId).lean();
    const bid = await Bid.findById(a.bidId).lean();
    if (!round || !bid) continue;
    const clock = roundClockState(round, now);
    if (!clock.closed || bid.status === 'DRAFT' || bid.status === 'WITHDRAWN') continue;
    const review = await Review.findOne({ assignmentId: a._id }).lean();
    rows.push({
      id: String(a._id), roundCode: round.code, roundTitle: round.title, bidAlias: bid.alias, roundStatus: round.status,
      status: a.status, conflictDeclared: a.conflictDeclared, hasConflict: a.hasConflict, recusedAt: a.recusedAt,
      reviewStatus: review?.status ?? 'NOT_STARTED', total: review?.status === 'FINAL' ? review.total : null,
      hasDraft: Boolean(review && review.status === 'DRAFT'), weights: round.weights
    });
  }
  return rows;
}

const SUSPECT_TEXT = /(@[a-z0-9.-]+\.[a-z]{2,}|https?:\/\/|www\.|\+?\d[\d\s-]{8,}\d)/i;

function findSuspect(obj: any): boolean {
  if (typeof obj === 'string') return SUSPECT_TEXT.test(obj);
  if (Array.isArray(obj)) return obj.some(findSuspect);
  if (obj && typeof obj === 'object') return Object.values(obj).some(findSuspect);
  return false;
}

export async function getExpertAssignment(assignmentId: string, userId: string, orgId: string) {
  const a: any = await Assignment.findOne({ _id: assignmentId, reviewerUserId: userId, organisationId: orgId, stage: 'EXPERT' }).lean();
  if (!a) throw err.notFound('Assignment not found');
  const round = await Round.findById(a.roundId).lean();
  const bid = await Bid.findById(a.bidId).lean();
  if (!round || !bid) throw err.notFound('Assignment not found');
  const now = await getBusinessNow();
  if (!roundClockState(round, now).closed) throw err.forbidden('Review material is available only after the round closes', 'ROUND_OPEN');
  if (!a.conflictDeclared) throw new AppError(403, 'CONFLICT_DECLARATION_REQUIRED', 'Declare any conflict before opening review material');
  if (a.hasConflict || a.status === 'RECUSED') throw err.forbidden('You are recused from this assignment and cannot open the material', 'RECUSED');
  if (bid.status === 'DRAFT' || bid.status === 'WITHDRAWN') throw err.notFound('Assignment not found');
  const review = await Review.findOne({ assignmentId: a._id }).lean();
  const suspect = findSuspect(bid.technical ?? {});
  const weights: Weights = weightsOf(round);
  const criteria = [
    { key: 'quality', label: 'Technical delivery', weight: weights.quality, description: 'Evidence of a feasible solution and measurable results. Score 0 to 100.' },
    { key: 'rollout', label: 'Rollout', weight: weights.rollout, description: 'Access plan, fallback and field support. Score 0 to 100.' },
    { key: 'costValue', label: 'Cost value', weight: weights.costValue, description: 'Justified total cost and transparent assumptions. Higher means better value. Score 0 to 100.' }
  ];
  return {
    assignment: { id: String(a._id), status: a.status, conflictDeclared: a.conflictDeclared, hasConflict: a.hasConflict },
    round: { code: round.code, version: round.version, title: round.title, status: round.status, weights, rubricVersion: 'v1' },
    criteria,
    bid: suspect
      ? { alias: bid.alias, withheld: true, reason: 'The response contains text that may identify the applicant. It is withheld pending manual clearance. Submit an identity-leak report or ask the officer for a cleared redacted copy.', technical: null, version: bid.version }
      : {
          alias: bid.alias, withheld: false, technical: { ...(bid.technical ?? {}) }, version: bid.version,
          // Identity, filenames, routes, profile IDs and original attachments never enter the expert payload.
          note: 'Free text can still identify an applicant. Report any identity leak immediately. Attachments are withheld until a cleared redacted copy exists.'
        },
    review: review ? { id: String(review._id), marks: review.marks, status: review.status, total: review.total, weightedPoints: review.weightedPoints, finalisedAt: review.finalisedAt } : null
  };
}

export async function declareConflict(input: { assignmentId: string; userId: string; orgId: string; hasConflict: boolean; reason?: string; requestId?: string }) {
  const a: any = await Assignment.findOne({ _id: input.assignmentId, reviewerUserId: input.userId, organisationId: input.orgId });
  if (!a) throw err.notFound('Assignment not found');
  if (a.conflictDeclared) throw err.conflict('CONFLICT_ALREADY_DECLARED', 'A conflict declaration is already recorded for this assignment');
  if (input.hasConflict) {
    if (!input.reason || input.reason.trim().length < 5) throw err.invalid('Explain the conflict', [{ field: 'reason', message: 'Give a reason for the conflict' }]);
    a.hasConflict = true;
    a.status = 'RECUSED';
    a.recusedAt = new Date();
  }
  a.conflictDeclared = true;
  a.conflictReason = input.reason?.trim() ?? '';
  a.conflictDeclaredAt = new Date();
  await a.save();
  const stage = a.stage;
  await recordAudit({ organisationId: input.orgId, actor: { userId: input.userId, name: '', role: stage }, action: input.hasConflict ? 'REVIEWER_RECUSED' : 'CONFLICT_DECLARED_NONE', entityType: 'Assignment', entityId: String(a._id), afterStatus: a.status, reason: input.reason ?? 'No conflict declared', requestId: input.requestId });
  if (input.hasConflict) {
    if (a.roundId) {
      const round = await Round.findById(a.roundId).lean();
      if (round) await notifyOrganisationRole({ organisationId: String(round.organisationId), role: 'OFFICER', eventKey: `reviewer-recused:${String(a._id)}`, type: 'REVIEWER_RECUSED', title: 'A reviewer recused from an assignment', body: 'Replace the reviewer with another approved expert. The recusal is recorded in history.', link: `/gov/reviews` });
    } else if (a.pilotId) {
      const pilot = await Pilot.findById(a.pilotId).lean();
      if (pilot) await notifyOrganisationRole({ organisationId: String(pilot.organisationId), role: 'OFFICER', eventKey: `validator-recused:${String(a._id)}`, type: 'REVIEWER_RECUSED', title: 'The validator recused from a pilot', body: 'Assign another independent validator for this pilot.', link: `/gov/pilots` });
    }
  }
  return a;
}

export async function leakReport(input: { assignmentId: string; userId: string; orgId: string; reason: string; requestId?: string }) {
  const a: any = await Assignment.findOne({ _id: input.assignmentId, reviewerUserId: input.userId, organisationId: input.orgId });
  if (!a) throw err.notFound('Assignment not found');
  a.hasConflict = true;
  a.conflictDeclared = true;
  a.status = 'RECUSED';
  a.recusedAt = new Date();
  a.conflictReason = `Identity leak reported: ${input.reason.trim()}`;
  a.conflictDeclaredAt = a.conflictDeclaredAt ?? new Date();
  await a.save();
  await recordAudit({ organisationId: input.orgId, actor: { userId: input.userId, name: '', role: a.stage }, action: 'IDENTITY_LEAK_REPORTED', entityType: 'Assignment', entityId: String(a._id), afterStatus: 'RECUSED', reason: input.reason.trim(), requestId: input.requestId });
  await notifyOrganisationRole({ organisationId: input.orgId, role: 'OFFICER', eventKey: `leak-report:${String(a._id)}`, type: 'IDENTITY_LEAK_REPORTED', title: 'Possible identity leak reported', body: 'The reviewer was recused. Check the material and assign a cleared redacted copy or replace the reviewer.', link: `/gov/reviews` });
  return { recused: true };
}

const marksSchema = z.object({
  quality: z.object({ mark: z.number().int().min(0).max(100).nullable().optional(), reason: z.string().trim().max(1000).optional() }).optional(),
  rollout: z.object({ mark: z.number().int().min(0).max(100).nullable().optional(), reason: z.string().trim().max(1000).optional() }).optional(),
  costValue: z.object({ mark: z.number().int().min(0).max(100).nullable().optional(), reason: z.string().trim().max(1000).optional() }).optional()
});

export async function saveReview(input: { assignmentId: string; userId: string; orgId: string; marks: any; requestId?: string }) {
  const a: any = await Assignment.findOne({ _id: input.assignmentId, reviewerUserId: input.userId, organisationId: input.orgId, stage: 'EXPERT' });
  if (!a) throw err.notFound('Assignment not found');
  if (!a.conflictDeclared) throw new AppError(403, 'CONFLICT_DECLARATION_REQUIRED', 'Declare any conflict first');
  if (a.hasConflict || a.status === 'RECUSED') throw err.forbidden('You are recused from this assignment', 'RECUSED');
  const round = await Round.findById(a.roundId);
  if (!round) throw err.notFound('Round not found');
  const now = await getBusinessNow();
  if (!roundClockState(round, now).closed) throw err.forbidden('Reviews start only after the round closes', 'ROUND_OPEN');
  const bid = await Bid.findById(a.bidId).lean();
  if (!bid || ['DRAFT', 'WITHDRAWN'].includes(bid.status)) throw err.notFound('Bid not available');
  const existing = await Review.findOne({ assignmentId: a._id });
  if (existing && existing.status === 'FINAL') throw err.conflict('REVIEW_LOCKED', 'Final reviews are locked and cannot be edited');
  const parsed = marksSchema.safeParse(input.marks ?? {});
  if (!parsed.success) throw err.invalid('Check the marks', parsed.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })));
  const marks: any = { ...(existing?.marks ?? {}), ...parsed.data };
  for (const c of ['quality', 'rollout', 'costValue'] as Criterion[]) {
    const m = marks[c]?.mark;
    if (m !== null && m !== undefined && !(Number.isInteger(m) && m >= 0 && m <= 100)) {
      throw err.invalid(`Mark for ${c} must be a whole number from 0 to 100`, [{ field: `marks.${c}.mark`, message: 'Use a whole number from 0 to 100' }]);
    }
  }
  const weights = weightsOf(round);
  let weightedPoints = 0;
  let total = 0;
  const completeNumbers = ['quality', 'rollout', 'costValue'].every((c) => Number.isInteger(marks[c]?.mark));
  if (completeNumbers) {
    const s = scoreBid({ quality: marks.quality.mark, rollout: marks.rollout.mark, costValue: marks.costValue.mark }, weights);
    weightedPoints = s.weightedPoints;
    total = s.total;
  }
  const review = await Review.findOneAndUpdate(
    { assignmentId: a._id },
    {
      $set: { bidId: a.bidId, reviewerUserId: input.userId, roundId: a.roundId, weights, rubricVersion: `round-v${round.version}`, marks, weightedPoints, total, status: 'DRAFT' },
      $setOnInsert: { assignmentId: a._id }
    },
    { upsert: true, new: true }
  );
  await recordAudit({ organisationId: input.orgId, actor: { userId: input.userId, name: '', role: 'EXPERT' }, action: 'REVIEW_DRAFT_SAVED', entityType: 'Review', entityId: String(review!._id), reason: 'Draft marks saved; only final submitted scores count', requestId: input.requestId });
  return review;
}

export async function finaliseReview(input: { reviewId: string; userId: string; orgId: string; requestId?: string }) {
  const review = await Review.findById(input.reviewId);
  if (!review) throw err.notFound('Review not found');
  const a: any = await Assignment.findOne({ _id: review.assignmentId, reviewerUserId: input.userId, organisationId: input.orgId, stage: 'EXPERT' });
  if (!a) throw err.notFound('Review not found');
  if (!a.conflictDeclared) throw new AppError(403, 'CONFLICT_DECLARATION_REQUIRED', 'Declare any conflict first');
  if (a.hasConflict || a.status === 'RECUSED') throw err.forbidden('You are recused from this assignment', 'RECUSED');
  if (review.status === 'FINAL') throw err.conflict('REVIEW_LOCKED', 'This review is already final and locked');
  const round = await Round.findById(review.roundId);
  if (!round) throw err.notFound('Round not found');
  const now = await getBusinessNow();
  if (!roundClockState(round, now).closed) throw err.forbidden('Reviews start only after the round closes', 'ROUND_OPEN');
  const marks = review.marks ?? {};
  const fieldErrors: { field: string; message: string }[] = [];
  for (const c of ['quality', 'rollout', 'costValue'] as Criterion[]) {
    if (!Number.isInteger(marks[c]?.mark)) fieldErrors.push({ field: `marks.${c}.mark`, message: 'Enter a whole number from 0 to 100' });
    if (!marks[c]?.reason || String(marks[c].reason).trim().length < 5) fieldErrors.push({ field: `marks.${c}.reason`, message: 'Give a short reason for this mark' });
  }
  if (fieldErrors.length) throw err.invalid('Add every mark and reason before finalising', fieldErrors);
  const weights = weightsOf(round);
  const s = scoreBid({ quality: marks.quality.mark, rollout: marks.rollout.mark, costValue: marks.costValue.mark }, weights);
  review.marks = marks;
  review.weights = weights;
  review.weightedPoints = s.weightedPoints;
  review.total = s.total;
  review.status = 'FINAL';
  review.finalisedAt = now;
  await review.save();
  a.status = 'COMPLETED';
  await a.save();
  await recordAudit({ organisationId: input.orgId, actor: { userId: input.userId, name: '', role: 'EXPERT' }, action: 'REVIEW_FINALISED', entityType: 'Review', entityId: String(review._id), beforeStatus: 'DRAFT', afterStatus: 'FINAL', reason: `Final score ${review.total} under round-v${round.version} rubric`, versions: { rubricVersion: review.rubricVersion, weights }, requestId: input.requestId });
  await notifyOrganisationRole({ organisationId: input.orgId, role: 'OFFICER', eventKey: `review-finalised:${String(review._id)}`, type: 'REVIEW_FINALISED', title: 'An expert finalised a review', body: `A final score is recorded for ${round.code}. Selection unlocks when every non-recused reviewer has finished.`, link: `/gov/challenges/${String(round.challengeId)}?tab=selection` });
  return review;
}

export async function selectionBoard(roundId: string, orgId: string) {
  const round = await Round.findOne({ _id: roundId, organisationId: orgId }).lean();
  if (!round) throw err.notFound('Round not found');
  const now = await getBusinessNow();
  const clock = roundClockState(round, now);
  if (!clock.closed) throw err.conflict('ROUND_OPEN', 'Bids are concealed until the closing time');
  const bids = await Bid.find({ roundId: round._id, status: { $in: ['SUBMITTED', 'SELECTED', 'UNSUCCESSFUL'] } }).lean();
  const assignments = await Assignment.find({ roundId: round._id, stage: 'EXPERT' }).lean();
  const selection = await Selection.findOne({ roundId: round._id }).lean();
  const rows: any[] = [];
  let allComplete = bids.length > 0;
  for (const b of bids as any[]) {
    const bidAssignments = assignments.filter((a: any) => String(a.bidId) === String(b._id));
    const activeAssignments = bidAssignments.filter((a: any) => a.status !== 'RECUSED');
    const reviews = await Review.find({ bidId: b._id, status: 'FINAL' }).lean();
    const complete = activeAssignments.length > 0 && activeAssignments.every((a: any) => reviews.some((r: any) => String(r.assignmentId) === String(a._id)));
    if (!activeAssignments.length || !complete) allComplete = false;
    const points = reviews.map((r: any) => r.weightedPoints);
    const avg = points.length ? averageReviews(points) : null;
    const org = await Organisation.findById(b.startupOrgId).lean();
    const criteriaRows: any[] = [];
    for (const c of ['quality', 'rollout', 'costValue']) {
      const entries = [];
      for (const r of reviews as any[]) {
        const reviewer = await User.findById(r.reviewerUserId).lean();
        entries.push({ reviewerName: reviewer?.name ?? 'Reviewer', mark: r.marks?.[c]?.mark ?? null, reason: r.marks?.[c]?.reason ?? '' });
      }
      criteriaRows.push({ criterion: c, entries });
    }
    rows.push({
      bidId: String(b._id), alias: b.alias, status: b.status, source: b.source, version: b.version, submittedAt: b.submittedAt,
      applicant: allComplete ? { organisationId: String(b.startupOrgId), name: org?.name ?? '' } : null,
      finalReviews: reviews.length, activeAssignees: activeAssignments.length, recused: bidAssignments.length - activeAssignments.length,
      complete, mean: avg?.mean ?? null, meanExactHundredths: avg?.meanHundredths ?? null, reviewPoints: points, criteria: allComplete ? criteriaRows : null,
      technical: allComplete ? b.technical : null
    });
  }
  const ranked = rows.filter((r) => r.complete && r.meanExactHundredths !== null).sort((a, b) => (b.meanExactHundredths ?? 0) - (a.meanExactHundredths ?? 0) || String(a.alias).localeCompare(String(b.alias)));
  ranked.forEach((r, i) => { (r as any).rank = i + 1; });
  const topTie = ranked.length >= 2 && ranked[0]!.meanExactHundredths === ranked[1]!.meanExactHundredths;
  return {
    round: { id: String(round._id), code: round.code, version: round.version, status: round.status, weights: weightsOf(round), tieProcess: round.tieProcess, termSnapshot: round.termSnapshot },
    readyForSelection: allComplete, boardClosed: allComplete, tie: topTie,
    bids: rows, rankedBidIds: ranked.map((r) => r.bidId),
    conflictHistory: assignments.filter((a: any) => a.conflictDeclared).map((a: any) => ({ assignmentId: String(a._id), bidAlias: rows.find((r) => r.bidId === String(a.bidId))?.alias ?? '', hasConflict: a.hasConflict, recused: a.status === 'RECUSED', reason: a.conflictReason, declaredAt: a.conflictDeclaredAt })),
    selection: selection ? { decision: selection.decision, selectedBidId: selection.selectedBidId ? String(selection.selectedBidId) : null, reason: selection.reason, exceptionalRationale: selection.exceptionalRationale ?? '', decidedAt: selection.decidedAt, pilotId: selection.pilotId ? String(selection.pilotId) : null } : null,
    hiddenNote: allComplete ? null : 'Applicant identities and scores are revealed only after every non-recused assigned reviewer finalises their review.'
  };
}

function defaultTerms(round: any, pilot: any) {
  const t = round.termSnapshot ?? {};
  return {
    scope: t.scope ?? round.scope ?? '',
    sandboxBoundaries: 'The trial runs on the agreed sites with only the listed data fields. No production integration, no resident personal data and no live municipal systems.',
    trialStartAt: pilot.startAt?.toISOString?.() ?? null,
    trialEndAt: pilot.endAt?.toISOString?.() ?? null,
    participants: 'Department trial officer, selected startup team and the independent validator. The finance reviewer is a separate person.',
    operatingSites: 'Ward A to Ward E (synthetic site labels for this prototype).',
    baseline: round.baseline || round.baselineUnavailableReason || 'Baseline recorded in the published brief.',
    outcome: round.outcome ?? '',
    targets: round.measureMode === 'REVIEWED_METRIC' && round.metric ? `${round.metric.operator} ${round.metric.target} ${round.metric.unit} against baseline ${round.metric.baseline ?? 'not set'} ${round.metric.unit}` : `At least ${round.targetPercent}% on-time scheduled pickups against the fixed schedule.`,
    safetyStopConditions: 'Pause the trial if personal data is exposed, a site is unsafe, or the custodian withdraws data access.',
    responsibilities: 'Department custodian: fixed schedule, municipal completion log, site permissions and credential access. Startup: working solution, claim snapshots, corrections and milestone certificate.',
    schedule: 'Trial starts on the agreed date. The department supplies the fixed schedule before the trial. The city completion log arrives after trial activity and is versioned and frozen for each assessment.',
    sourceCustodian: 'Department data custodian controls the schedule and municipal completion log. A startup never supplies city reference data.',
    allowedData: 'pickup_id, due_at, completed_at and claim pickup IDs only. No resident names, addresses or personal identifiers.',
    retentionAndDeletion: 'Raw files stay in private storage for the prototype duration. Delete raw city files after the decision record is approved unless a retention rule requires longer storage.',
    priorIP: 'Each party keeps its background technology and existing data.',
    newIP: 'Ownership of new deliverables, an evaluation licence and reuse rights are agreed before work starts and recorded in the agreement.',
    access: 'Least privilege access by role, organisation, assignment and document purpose. Access expires at the end of the trial.',
    incidentContacts: 'Named incident contacts for the department trial officer, startup lead and independent validator.',
    fallback: 'If the municipal log is missing, the custodian checks the missing records. Manual field checks decide disputed records. No automatic adverse finding against the startup.',
    riskOwner: 'The department trial officer owns the risk register and records mitigation and review dates.',
    paymentDocuments: 'Signed passing milestone result, accepted milestone certificate and agreed claim summary.',
    paymentDueDates: 'Finance review is queued once the signed result and accepted certificate both exist. The due date is recorded when the review is queued.',
    correctionRights: 'The startup may correct its claim within the correction window. The window closes at the published time. An expired window needs an authorised extension with a reason and notice.',
    disputeHandling: 'A dispute opens a recorded field check by a person. The finance review is held while the dispute is open.',
    exitAndReuse: 'At exit, revoke access, delete raw city files according to retention rules and record reuse rights. Expansion needs a new human decision and does not follow automatically.'
  };
}

export async function recordSelection(input: {
  roundId: string; orgId: string; userId: string; userName: string; decision: 'SELECT' | 'NO_SELECTION' | 'RETURN_FOR_REVIEW';
  selectedBidId?: string; reason: string; exceptionalRationale?: string; independentApproverId?: string; approvalPolicyRef?: string; requestId?: string;
}) {
  const round = await Round.findOne({ _id: input.roundId, organisationId: input.orgId });
  if (!round) throw err.notFound('Round not found');
  const now = await getBusinessNow();
  const clock = roundClockState(round, now);
  if (!clock.closed) throw err.conflict('ROUND_OPEN', 'Selection is possible only after closing');
  if (round.status === 'DECIDED') throw err.conflict('ROUND_DECIDED', 'A selection is already recorded for this round');
  const existing = await Selection.findOne({ roundId: round._id });
  if (existing && existing.decision !== 'RETURN_FOR_REVIEW') throw err.conflict('ALREADY_DECIDED', 'A selection is already recorded for this round');
  const board = await selectionBoard(String(round._id), input.orgId);
  if (!board.readyForSelection) throw err.conflict('EVALUATION_INCOMPLETE', 'Every non-recused assigned reviewer must finalise a score before selection');
  if (input.decision === 'RETURN_FOR_REVIEW') {
    if (input.reason.trim().length < 5) throw err.invalid('Give a reason for returning the review', [{ field: 'reason', message: 'Give a reason' }]);
    await Selection.findOneAndUpdate(
      { roundId: round._id },
      { $set: { decision: 'RETURN_FOR_REVIEW', selectedBidId: null, reason: input.reason.trim(), decidedBy: input.userId, decidedAt: now } },
      { upsert: true, new: true }
    );
    await recordAudit({ organisationId: input.orgId, actor: { userId: input.userId, name: input.userName, role: 'OFFICER' }, action: 'SELECTION_RETURNED_FOR_REVIEW', entityType: 'Round', entityId: String(round._id), beforeStatus: round.status, afterStatus: round.status, reason: input.reason.trim(), requestId: input.requestId });
    return { decision: 'RETURN_FOR_REVIEW', round: round.toObject() };
  }
  if (input.reason.trim().length < 5) throw err.invalid('Record a reason for the decision', [{ field: 'reason', message: 'Give a reason for the decision' }]);
  let selectedBid: any = null;
  if (input.decision === 'SELECT') {
    if (!input.selectedBidId) throw err.invalid('Select a bid', [{ field: 'selectedBidId', message: 'Select a bid' }]);
    selectedBid = await Bid.findOne({ _id: input.selectedBidId, roundId: round._id, status: 'SUBMITTED' });
    if (!selectedBid) throw err.invalid('Select a submitted bid', [{ field: 'selectedBidId', message: 'Select a submitted bid from this round' }]);
    const rankedIds = board.rankedBidIds;
    const isTop = rankedIds[0] === String(selectedBid._id);
    const needsException = !isTop || board.tie;
    if (needsException) {
      if (!input.exceptionalRationale || input.exceptionalRationale.trim().length < 10 || !input.independentApproverId) {
        throw new AppError(422, 'EXCEPTIONAL_APPROVAL_REQUIRED', board.tie ? 'The top bids are tied. Record an exceptional rationale and an independent approval from another officer.' : 'Selecting a bid outside the top rank needs an exceptional rationale and independent approval', undefined, { tie: board.tie, rankedBidIds: rankedIds });
      }
      if (String(input.independentApproverId) === String(input.userId)) throw err.forbidden('Independent approval must come from another officer', 'SELF_APPROVAL');
      const approverMembership = await Membership.findOne({ userId: input.independentApproverId, organisationId: input.orgId, role: 'OFFICER', status: 'ACTIVE' }).lean();
      if (!approverMembership) throw err.invalid('The independent approver must be another active officer in this department', [{ field: 'independentApproverId', message: 'Select another active officer' }]);
    }
  } else if (input.decision === 'NO_SELECTION') {
    if (input.reason.trim().length < 10) throw err.invalid('Explain why no bid was selected', [{ field: 'reason', message: 'Give a fuller reason for no selection' }]);
  }
  // Finalise atomically: selection, bids, round, pilot, agreement, milestones, sites.
  const result = await runTransaction(async (session) => {
    const decision = input.decision;
    let sel: any = existing;
    const selDoc = { roundId: round._id, decision, selectedBidId: selectedBid?._id ?? null, reason: input.reason.trim(), exceptionalRationale: input.exceptionalRationale?.trim() ?? '', independentApproverId: input.independentApproverId ?? null, approvalPolicyRef: input.approvalPolicyRef ?? '', decidedBy: input.userId, decidedAt: now };
    if (sel) {
      await Selection.updateOne({ _id: sel._id }, { $set: selDoc }, { session });
      sel = await Selection.findById(sel._id).session(session);
    } else {
      sel = (await Selection.create([selDoc], { session }))[0]!;
    }
    if (decision === 'SELECT' && selectedBid) {
      for (const b of await Bid.find({ roundId: round._id, status: 'SUBMITTED' }).session(session)) {
        if (String(b._id) === String(selectedBid._id)) {
          assertTransition(BID_TRANSITIONS, b.status, 'SELECTED', 'Bid');
          b.status = 'SELECTED';
        } else {
          assertTransition(BID_TRANSITIONS, b.status, 'UNSUCCESSFUL', 'Bid');
          b.status = 'UNSUCCESSFUL';
          (b as any).feedback = 'Not selected. Another bid ranked higher on the published rubric after independent evaluation.';
        }
        b.statusHistory = [...(b.statusHistory ?? []), { status: b.status, at: now, by: input.userId }];
        await b.save({ session });
      }
      assertTransition(ROUND_TRANSITIONS, round.status, 'DECIDED', 'Round');
      round.status = 'DECIDED';
      round.lockVersion += 1;
      await round.save({ session });
      const t = round.termSnapshot ?? {};
      const milestones = (round.milestones ?? []).length ? round.milestones : (t.milestones ?? []);
      const pilotCode = round.code;
      const existingPilot = await Pilot.findOne({ roundId: round._id }).session(session).lean();
      if (existingPilot) throw err.conflict('PILOT_EXISTS', 'A pilot already exists for this round');
      const startAt = round.trialStartAt ? new Date(round.trialStartAt) : now;
      const endAt = new Date(startAt.getTime() + (round.trialDays ?? 30) * 86400000);
      const correctionClosesAt = new Date(endAt.getTime() + (round.correctionWindowDays ?? 7) * 86400000);
      const sites = ['A', 'B', 'C', 'D', 'E'].map((k) => ({ key: k, label: `Ward ${k}`, required: true }));
      const pilot = (await Pilot.create([{
        roundId: round._id, challengeId: round.challengeId, organisationId: input.orgId, startupOrgId: selectedBid.startupOrgId,
        selectedBidId: selectedBid._id, status: 'AGREEMENT_DRAFT', title: round.title, code: pilotCode,
        amountPaise: round.budgetPaise, startAt, endAt, trialDays: round.trialDays ?? 30,
        measureMode: round.measurementMode, targetPercent: round.targetPercent, metric: round.metric ?? null, sites,
        correctionClosesAt
      }], { session }))[0]!;
      const terms = defaultTerms(round, pilot);
      const agreementMilestones = (milestones as any[]).map((m: any, i: number) => ({
        key: m.key ?? `M${i + 1}`, title: m.title ?? `Milestone ${i + 1}`, amountPaise: m.amountPaise,
        measureMode: m.measureMode ?? round.measurementMode, unit: m.unit ?? (round.measurementMode === 'REVIEWED_METRIC' ? round.metric?.unit ?? '' : 'percent'),
        comparator: m.operator ?? m.comparator ?? '>=',
        target: m.target ?? (round.measurementMode === 'REVIEWED_METRIC' ? round.metric?.target : round.targetPercent),
        baseline: m.baseline ?? round.metric?.baseline ?? null,
        source: m.source ?? round.metric?.source ?? '',
        validatorUserId: m.validatorUserId ?? null,
        paymentConditions: m.paymentConditions ?? 'Independent signed passing result and accepted milestone certificate.',
        evidenceRequirements: m.evidenceRequirements ?? 'Claim snapshot, fixed schedule, municipal log, milestone certificate, independent validation.',
        dueAt: m.dueAt ? new Date(m.dueAt) : null
      }));
      const agreement = (await PilotAgreement.create([{
        pilotId: pilot._id, version: 1, status: 'DRAFT', terms, milestones: agreementMilestones, acknowledgements: [], reviews: [], createdBy: input.userId
      }], { session }))[0]!;
      pilot.agreementVersionId = agreement._id;
      pilot.agreementVersion = 1;
      await pilot.save({ session });
      for (const m of agreementMilestones) {
        await Milestone.create([{
          pilotId: pilot._id, key: m.key, title: m.title, amountPaise: m.amountPaise, measureMode: m.measureMode || 'ON_TIME_PICKUPS',
          comparator: m.comparator || '>=', target: m.target ?? 0, unit: m.unit || 'percent', baseline: m.baseline ?? null,
          validatorUserId: m.validatorUserId ?? null, paymentConditions: m.paymentConditions, evidenceRequirements: m.evidenceRequirements,
          dueAt: m.dueAt, status: 'PENDING'
        }], { session });
      }
      for (const s of sites) {
        await SiteClearance.create([{ pilotId: pilot._id, siteKey: s.key, label: s.label, cleared: false }], { session });
      }
      sel.pilotId = pilot._id;
      await sel.save({ session });
      await recordAudit({
        organisationId: input.orgId, actor: { userId: input.userId, name: input.userName, role: 'OFFICER' },
        action: 'SELECTION_RECORDED', entityType: 'Selection', entityId: String(sel._id), beforeStatus: round.status === 'DECIDED' ? 'EVALUATING' : 'CLOSED', afterStatus: 'SELECTED',
        reason: input.reason.trim(), versions: { roundVersion: round.version, bidVersion: selectedBid.version, ruby: 'rubric' },
        metadata: { selectedAlias: selectedBid.alias, exceptionalRationale: input.exceptionalRationale ?? '', independentApproverId: input.independentApproverId ?? null },
        requestId: input.requestId
      }, session);
      const startupMembers = await Membership.find({ organisationId: selectedBid.startupOrgId, role: 'STARTUP_MEMBER', status: 'ACTIVE' }).session(session).lean();
      for (const m of startupMembers) {
        await notify({ recipientUserId: String(m.userId), organisationId: String(selectedBid.startupOrgId), eventKey: `selection:${String(sel._id)}:${String(m.userId)}`, type: 'BID_SELECTED', title: `Your bid was selected: ${round.code}`, body: `Open the pilot workspace to review and acknowledge the agreement. This is not a purchase order.`, link: `/pilots/${String(pilot._id)}/agreement`, scopeRole: 'STARTUP_MEMBER' }, session);
      }
      return { decision, selectionId: String(sel._id), pilotId: String(pilot._id), roundStatus: 'DECIDED' };
    }
    // NO_SELECTION
    for (const b of await Bid.find({ roundId: round._id, status: 'SUBMITTED' }).session(session)) {
      assertTransition(BID_TRANSITIONS, b.status, 'UNSUCCESSFUL', 'Bid');
      b.status = 'UNSUCCESSFUL';
      (b as any).feedback = `No bid was selected. ${input.reason.trim()}`;
      b.statusHistory = [...(b.statusHistory ?? []), { status: 'UNSUCCESSFUL', at: now, by: input.userId }];
      await b.save({ session });
    }
    assertTransition(ROUND_TRANSITIONS, round.status, 'DECIDED', 'Round');
    round.status = 'DECIDED';
    round.lockVersion += 1;
    await round.save({ session });
    await recordAudit({ organisationId: input.orgId, actor: { userId: input.userId, name: input.userName, role: 'OFFICER' }, action: 'SELECTION_RECORDED', entityType: 'Selection', entityId: String(sel._id), afterStatus: 'NO_SELECTION', reason: input.reason.trim(), versions: { roundVersion: round.version }, requestId: input.requestId }, session);
    return { decision, selectionId: String(sel._id), pilotId: null, roundStatus: 'DECIDED' };
  });
  return result;
}

// ----------------------------- Agreement and activation -----------------------------

const agreementTermsSchema = z.object({
  scope: z.string().trim().min(10).max(4000),
  sandboxBoundaries: z.string().trim().min(5).max(2000),
  trialStartAt: z.string().datetime({ offset: true }).nullable().optional(),
  trialEndAt: z.string().datetime({ offset: true }).nullable().optional(),
  participants: z.string().trim().min(2).max(1000),
  operatingSites: z.string().trim().min(2).max(1000),
  baseline: z.string().trim().min(2).max(1000),
  outcome: z.string().trim().min(5).max(1000),
  targets: z.string().trim().min(2).max(1000),
  safetyStopConditions: z.string().trim().min(5).max(2000),
  responsibilities: z.string().trim().min(5).max(2000),
  schedule: z.string().trim().min(5).max(2000),
  sourceCustodian: z.string().trim().min(2).max(500),
  allowedData: z.string().trim().min(2).max(1000),
  retentionAndDeletion: z.string().trim().min(2).max(1000),
  priorIP: z.string().trim().min(2).max(1000),
  newIP: z.string().trim().min(2).max(1000),
  access: z.string().trim().min(2).max(1000),
  incidentContacts: z.string().trim().min(2).max(1000),
  fallback: z.string().trim().min(5).max(1000),
  riskOwner: z.string().trim().min(2).max(300),
  paymentDocuments: z.string().trim().min(2).max(1000),
  paymentDueDates: z.string().trim().min(2).max(1000),
  correctionRights: z.string().trim().min(5).max(1000),
  disputeHandling: z.string().trim().min(5).max(1000),
  exitAndReuse: z.string().trim().min(5).max(1500)
}).partial();

export async function updateAgreement(input: { agreementId: string; orgId: string; userId: string; userName: string; body: any; requestId?: string }) {
  const current: any = await PilotAgreement.findById(input.agreementId);
  if (!current) throw err.notFound('Agreement not found');
  const pilot: any = await Pilot.findById(current.pilotId);
  if (!pilot || String(pilot.organisationId) !== String(input.orgId)) throw err.notFound('Agreement not found');
  if (current.status === 'SUPERSEDED') throw err.conflict('AGREEMENT_SUPERSEDED', 'Only the latest agreement version can be edited');
  const parsedTerms = agreementTermsSchema.safeParse(input.body.terms ?? {});
  if (!parsedTerms.success) throw err.invalid('Check the agreement terms', parsedTerms.error.issues.map((i) => ({ field: `terms.${i.path.join('.')}`, message: i.message })));
  let newMilestones = current.milestones ?? [];
  if (input.body.milestones !== undefined) {
    const mSchema = z.array(z.object({
      key: z.string().trim().regex(/^[A-Z0-9]{1,6}$/), title: z.string().trim().min(2).max(160),
      amountINR: z.number(), measureMode: z.enum(['ON_TIME_PICKUPS', 'REVIEWED_METRIC']).optional(),
      unit: z.string().trim().max(40).optional(), comparator: z.enum(['>=', '<=']).optional(), target: z.number().optional(),
      baseline: z.number().nullable().optional(), source: z.string().trim().max(200).optional(),
      validatorUserId: z.string().nullable().optional(), paymentConditions: z.string().trim().max(1000).optional(),
      evidenceRequirements: z.string().trim().max(1000).optional(), dueAt: z.string().datetime({ offset: true }).nullable().optional()
    }).strict()).min(1).max(20);
    const pm = mSchema.safeParse(input.body.milestones);
    if (!pm.success) throw err.invalid('Check the milestones', pm.error.issues.map((i) => ({ field: `milestones.${i.path.join('.')}`, message: i.message })));
    for (const m of pm.data) {
      if (!Number.isFinite(m.amountINR) || m.amountINR <= 0) throw err.invalid('Milestone amounts must be positive', [{ field: 'milestones', message: 'Amounts must be greater than zero' }]);
    }
    const keys = pm.data.map((m) => m.key);
    if (new Set(keys).size !== keys.length) throw err.invalid('Milestone keys must be unique', [{ field: 'milestones', message: 'Duplicate milestone key' }]);
    const totalPaise = pm.data.reduce((a, m) => a + Math.round(m.amountINR * 100), 0);
    if (totalPaise !== pilot.amountPaise) throw err.invalid(`Milestone amounts must total the agreed amount ${formatINRFromPaise(pilot.amountPaise)}`, [{ field: 'milestones', message: `Total must equal ${formatINRFromPaise(pilot.amountPaise)}` }]);
    if (totalPaise > pilot.amountPaise) throw err.invalid('Milestone amounts exceed the approved ceiling', [{ field: 'milestones', message: 'Exceeds approved ceiling' }]);
    newMilestones = pm.data.map((m) => ({
      key: m.key, title: m.title, amountPaise: Math.round(m.amountINR * 100), measureMode: m.measureMode ?? pilot.measureMode,
      unit: m.unit ?? (pilot.measureMode === 'REVIEWED_METRIC' ? pilot.metric?.unit ?? '' : 'percent'), comparator: m.comparator ?? '>=',
      target: m.target ?? (pilot.measureMode === 'REVIEWED_METRIC' ? pilot.metric?.target : pilot.targetPercent),
      baseline: m.baseline ?? pilot.metric?.baseline ?? null, source: m.source ?? pilot.metric?.source ?? '',
      validatorUserId: m.validatorUserId ?? null, paymentConditions: m.paymentConditions ?? '',
      evidenceRequirements: m.evidenceRequirements ?? '', dueAt: m.dueAt ? new Date(m.dueAt) : null
    }));
  }
  const mergedTerms = { ...(current.terms ?? {}), ...parsedTerms.data };
  const nextVersion = (await PilotAgreement.countDocuments({ pilotId: pilot._id })) + 1;
  const beforeStatus = pilot.status;
  // A change creates a new draft version and keeps prior acknowledgements on record without overwriting them.
  current.status = 'SUPERSEDED';
  await current.save();
  const created = await PilotAgreement.create({
    pilotId: pilot._id, version: nextVersion, status: 'DRAFT', terms: mergedTerms, milestones: newMilestones,
    acknowledgements: [], reviews: [], createdBy: input.userId
  });
  pilot.agreementVersionId = created._id;
  pilot.agreementVersion = nextVersion;
  pilot.status = 'AGREEMENT_DRAFT';
  if (mergedTerms.trialStartAt) pilot.startAt = new Date(mergedTerms.trialStartAt);
  if (mergedTerms.trialEndAt) pilot.endAt = new Date(mergedTerms.trialEndAt);
  pilot.lockVersion += 1;
  await pilot.save();
  // Sync milestone records for not-yet-assessed milestones.
  const domainMilestones = await Milestone.find({ pilotId: pilot._id });
  for (const m of newMilestones) {
    const existing = domainMilestones.find((d: any) => d.key === m.key);
    if (!existing) {
      await Milestone.create({ pilotId: pilot._id, key: m.key, title: m.title, amountPaise: m.amountPaise, measureMode: m.measureMode, comparator: m.comparator, target: m.target, unit: m.unit, baseline: m.baseline, validatorUserId: m.validatorUserId, paymentConditions: m.paymentConditions, evidenceRequirements: m.evidenceRequirements, dueAt: m.dueAt, status: 'PENDING' });
    } else if (!existing.latestClaimVersionId) {
      existing.title = m.title;
      existing.amountPaise = m.amountPaise;
      existing.target = m.target;
      existing.comparator = m.comparator;
      existing.paymentConditions = m.paymentConditions;
      existing.evidenceRequirements = m.evidenceRequirements;
      await existing.save();
    }
  }
  await recordAudit({ organisationId: input.orgId, actor: { userId: input.userId, name: input.userName, role: 'OFFICER' }, action: 'AGREEMENT_VERSION_DRAFTED', entityType: 'PilotAgreement', entityId: String(created._id), beforeStatus, afterStatus: 'AGREEMENT_DRAFT', reason: `New agreement version v${nextVersion}; previous acknowledgements are retained but no longer valid`, versions: { previousAgreementId: String(current._id), newVersion: nextVersion }, requestId: input.requestId });
  return { agreement: created, pilot };
}

export async function acknowledgeAgreement(input: { agreementId: string; userId: string; userName: string; role: 'OFFICER' | 'STARTUP_MEMBER'; orgId: string; requestId?: string }) {
  const agreement: any = await PilotAgreement.findById(input.agreementId);
  if (!agreement) throw err.notFound('Agreement not found');
  const pilot: any = await Pilot.findById(agreement.pilotId);
  if (!pilot) throw err.notFound('Pilot not found');
  const expectedOrg = input.role === 'OFFICER' ? String(pilot.organisationId) : String(pilot.startupOrgId);
  if (String(input.orgId) !== expectedOrg) throw err.forbidden('This agreement is not for your organisation', 'WRONG_ORGANISATION');
  const latest = await PilotAgreement.findOne({ pilotId: pilot._id }).sort({ version: -1 });
  if (!latest || String(latest._id) !== String(agreement._id)) throw err.conflict('AGREEMENT_SUPERSEDED', 'Only the latest agreement version can be acknowledged');
  if (!['DRAFT', 'AWAITING_ACKNOWLEDGEMENTS'].includes(agreement.status)) throw err.conflict('AGREEMENT_LOCKED', 'This agreement version is already active or superseded');
  const existing = agreement.acknowledgements.find((a: any) => String(a.partyOrgId) === String(expectedOrg));
  if (existing) throw err.conflict('ALREADY_ACKNOWLEDGED', 'Your organisation already acknowledged this version');
  const now = await getBusinessNow();
  agreement.acknowledgements.push({ partyOrgId: expectedOrg, userId: input.userId, name: input.userName, role: input.role, acknowledgedAt: now, version: agreement.version, label: 'In-app acknowledgement (not a legal signature)' });
  if (agreement.acknowledgements.length >= 2) agreement.status = 'AWAITING_ACKNOWLEDGEMENTS';
  else agreement.status = 'DRAFT';
  await agreement.save();
  pilot.status = 'AWAITING_ACKNOWLEDGEMENTS';
  await pilot.save();
  await recordAudit({ organisationId: String(pilot.organisationId), actor: { userId: input.userId, name: input.userName, role: input.role }, action: 'AGREEMENT_ACKNOWLEDGED', entityType: 'PilotAgreement', entityId: String(agreement._id), afterStatus: agreement.status, reason: `${input.role === 'OFFICER' ? 'Department' : 'Startup'} acknowledged agreement v${agreement.version} in-app (not a legal signature)`, versions: { agreementVersion: agreement.version }, requestId: input.requestId });
  const otherOrg = input.role === 'OFFICER' ? String(pilot.startupOrgId) : String(pilot.organisationId);
  await notifyOrganisationRole({ organisationId: otherOrg, role: input.role === 'OFFICER' ? 'STARTUP_MEMBER' : 'OFFICER', eventKey: `agreement-ack:${String(agreement._id)}:${input.role}`, type: 'AGREEMENT_ACKNOWLEDGED', title: 'Agreement acknowledged by the other party', body: `Agreement v${agreement.version} needs the remaining acknowledgement and the three designated reviews before activation.`, link: `/pilots/${String(pilot._id)}/agreement` });
  return agreement;
}

export async function reviewAgreement(input: { agreementId: string; userId: string; userName: string; orgId: string; role: string; area: 'RISK' | 'CLAUSES' | 'DATA_ACCESS'; note: string; requestId?: string }) {
  const agreement: any = await PilotAgreement.findById(input.agreementId);
  if (!agreement) throw err.notFound('Agreement not found');
  const pilot: any = await Pilot.findById(agreement.pilotId);
  if (!pilot || String(pilot.organisationId) !== String(input.orgId)) throw err.notFound('Agreement not found');
  const latest = await PilotAgreement.findOne({ pilotId: pilot._id }).sort({ version: -1 });
  if (!latest || String(latest._id) !== String(agreement._id)) throw err.conflict('AGREEMENT_SUPERSEDED', 'Only the latest agreement version can be reviewed');
  if (input.role !== 'OFFICER') {
    const assignment = await Assignment.findOne({ pilotId: pilot._id, reviewerUserId: input.userId, stage: 'VALIDATOR', status: { $ne: 'RECUSED' } }).lean();
    if (!assignment) throw err.forbidden('Only the department officer or an assigned validator may complete designated reviews');
  }
  const now = await getBusinessNow();
  // Keep one review per area for activation checks; history is preserved in audit.
  agreement.reviews = [...(agreement.reviews ?? []).filter((r: any) => r.area !== input.area), { area: input.area, reviewerId: input.userId, reviewerName: input.userName, role: input.role, note: input.note.trim(), reviewedAt: now }];
  await agreement.save();
  await recordAudit({ organisationId: String(pilot.organisationId), actor: { userId: input.userId, name: input.userName, role: input.role }, action: 'AGREEMENT_REVIEW_RECORDED', entityType: 'PilotAgreement', entityId: String(agreement._id), reason: `Designated ${input.area} review recorded for v${agreement.version}`, versions: { agreementVersion: agreement.version }, requestId: input.requestId });
  return agreement;
}

export async function assignValidator(input: { pilotId: string; orgId: string; userId: string; userName: string; validatorUserId: string; requestId?: string }) {
  const pilot: any = await Pilot.findById(input.pilotId);
  if (!pilot || String(pilot.organisationId) !== String(input.orgId)) throw err.notFound('Pilot not found');
  const membership = await Membership.findOne({ userId: input.validatorUserId, organisationId: input.orgId, role: 'VALIDATOR', status: 'ACTIVE' }).lean();
  if (!membership) throw new AppError(422, 'NOT_APPROVED_VALIDATOR', 'Select an active approved validator in this department');
  const allMemberships = await Membership.find({ userId: input.validatorUserId, status: 'ACTIVE' }).lean();
  if (allMemberships.some((m: any) => String(m.organisationId) === String(pilot.startupOrgId) || m.role === 'OFFICER' || m.role === 'EXPERT' || m.role === 'FINANCE')) {
    throw new AppError(422, 'ROLE_CONFLICT', 'The validator must be independent of participating organisations and other pilot roles');
  }
  const selection = await Selection.findOne({ roundId: pilot.roundId }).lean();
  if (selection && String(selection.decidedBy) === String(input.validatorUserId)) throw new AppError(422, 'ROLE_CONFLICT', 'The selecting officer cannot also be the validator');
  try {
    const a = await Assignment.create({ pilotId: pilot._id, organisationId: input.orgId, reviewerUserId: input.validatorUserId, stage: 'VALIDATOR', assignedBy: input.userId });
    await notify({ recipientUserId: input.validatorUserId, organisationId: input.orgId, eventKey: `validator-assignment:${String(a._id)}`, type: 'VALIDATION_ASSIGNED', title: 'New pilot validation assignment', body: `You are the independent validator for ${pilot.code}. Declare any conflict before opening review materials.`, link: `/validator/reviews/${String(a._id)}`, scopeRole: 'VALIDATOR' });
    await recordAudit({ organisationId: input.orgId, actor: { userId: input.userId, name: input.userName, role: 'OFFICER' }, action: 'VALIDATOR_ASSIGNED', entityType: 'Assignment', entityId: String(a._id), reason: `Validator assigned to ${pilot.code}; must be independent and declare conflicts`, requestId: input.requestId }, undefined);
    return { assignmentId: String(a._id) };
  } catch (e: any) {
    if (e?.code === 11000) {
      const existing = await Assignment.findOne({ pilotId: pilot._id, reviewerUserId: input.validatorUserId, stage: 'VALIDATOR' }).lean();
      return { assignmentId: existing ? String(existing._id) : null, existing: true };
    }
    throw e;
  }
}

export async function activatePilot(input: { pilotId: string; orgId: string; userId: string; userName: string; requestId?: string }) {
  const pilot: any = await Pilot.findById(input.pilotId);
  if (!pilot || String(pilot.organisationId) !== String(input.orgId)) throw err.notFound('Pilot not found');
  if (pilot.status === 'ACTIVE' || pilot.status === 'UNDER_REVIEW') throw err.conflict('ALREADY_ACTIVE', 'This pilot is already active');
  if (!['AGREEMENT_DRAFT', 'AWAITING_ACKNOWLEDGEMENTS', 'EXTENDED'].includes(pilot.status)) throw err.conflict('INVALID_STATE', `A pilot in ${pilot.status} cannot be activated`);
  const agreement: any = await PilotAgreement.findOne({ pilotId: pilot._id }).sort({ version: -1 });
  if (!agreement) throw err.notFound('Agreement not found');
  const now = await getBusinessNow();
  const errors: { field: string; message: string }[] = [];
  const deptAck = agreement.acknowledgements.find((a: any) => String(a.partyOrgId) === String(pilot.organisationId));
  const startupAck = agreement.acknowledgements.find((a: any) => String(a.partyOrgId) === String(pilot.startupOrgId));
  if (!deptAck) errors.push({ field: 'acknowledgements', message: 'The department officer must acknowledge the current version' });
  if (!startupAck) errors.push({ field: 'acknowledgements', message: 'The selected startup must acknowledge the current version' });
  for (const area of ['RISK', 'CLAUSES', 'DATA_ACCESS']) {
    if (!(agreement.reviews ?? []).some((r: any) => r.area === area)) errors.push({ field: 'reviews', message: `Designated ${area.toLowerCase().replace('_', ' ')} review is missing` });
  }
  const terms = agreement.terms ?? {};
  for (const key of ['scope', 'sandboxBoundaries', 'participants', 'operatingSites', 'baseline', 'outcome', 'targets', 'safetyStopConditions', 'responsibilities', 'schedule', 'sourceCustodian', 'allowedData', 'retentionAndDeletion', 'priorIP', 'newIP', 'access', 'incidentContacts', 'fallback', 'riskOwner', 'paymentDocuments', 'paymentDueDates', 'correctionRights', 'disputeHandling', 'exitAndReuse']) {
    if (!terms[key] || String(terms[key]).trim().length < 2) errors.push({ field: `terms.${key}`, message: `${key} is required before activation` });
  }
  const totalPaise = (agreement.milestones ?? []).reduce((a: number, m: any) => a + Number(m.amountPaise ?? 0), 0);
  if (agreement.milestones.length === 0) errors.push({ field: 'milestones', message: 'At least one milestone is required' });
  if (totalPaise !== pilot.amountPaise) errors.push({ field: 'milestones', message: `Milestone amounts (${formatINRFromPaise(totalPaise)}) must total the agreed amount (${formatINRFromPaise(pilot.amountPaise)})` });
  if (totalPaise > pilot.amountPaise) errors.push({ field: 'milestones', message: 'Milestone amounts exceed the approved ceiling' });
  if (!pilot.startAt || !pilot.endAt || new Date(pilot.endAt) <= new Date(pilot.startAt)) errors.push({ field: 'terms.trialEndAt', message: 'Trial end must be after trial start' });
  if (errors.length) throw err.invalid('The agreement is not ready to activate', errors);
  await runTransaction(async (session) => {
    agreement.status = 'ACTIVE';
    await agreement.save({ session });
    pilot.status = 'ACTIVE';
    pilot.lockVersion += 1;
    await pilot.save({ session });
    const milestones = await Milestone.find({ pilotId: pilot._id }).session(session);
    const first = milestones[0];
    // Certificate obligation belongs to the startup.
    await models.Obligation.updateOne(
      { pilotId: pilot._id, autoKey: 'certificate' },
      { $setOnInsert: { pilotId: pilot._id, ownerOrgId: pilot.startupOrgId, responsiblePerson: 'Startup representative', title: 'Supply the milestone certificate', detail: 'Finance review needs the agreed milestone document.', category: 'CERTIFICATE', impact: 'PAYMENT', linkedMilestoneId: first?._id ?? null, status: 'OPEN', dueAt: pilot.endAt, createdBy: input.userId, autoKey: 'certificate' } },
      { upsert: true, session }
    );
    for (const site of pilot.sites ?? []) {
      const clearance = await SiteClearance.findOne({ pilotId: pilot._id, siteKey: site.key }).session(session);
      if (!clearance || !clearance.cleared) {
        await models.Obligation.updateOne(
          { pilotId: pilot._id, autoKey: `site:${site.key}` },
          { $setOnInsert: { pilotId: pilot._id, ownerOrgId: pilot.organisationId, responsiblePerson: 'Department officer', title: `Obtain site permission: ${site.label}`, detail: 'Record the permission evidence for expansion. This does not block an earned milestone.', category: 'WARD_PERMISSION', impact: 'EXPANSION', siteKey: site.key, status: 'OPEN', createdBy: input.userId, autoKey: `site:${site.key}` } },
          { upsert: true, session }
        );
      }
    }
    await recordAudit({ organisationId: input.orgId, actor: { userId: input.userId, name: input.userName, role: 'OFFICER' }, action: 'PILOT_ACTIVATED', entityType: 'Pilot', entityId: String(pilot._id), beforeStatus: 'AWAITING_ACKNOWLEDGEMENTS', afterStatus: 'ACTIVE', reason: `Agreement v${agreement.version} acknowledged by both parties and reviewed in three areas`, versions: { agreementVersion: agreement.version, agreementId: String(agreement._id) }, requestId: input.requestId }, session);
  });
  await notifyOrganisationRole({ organisationId: String(pilot.startupOrgId), role: 'STARTUP_MEMBER', eventKey: `pilot-activated:${String(pilot._id)}`, type: 'PILOT_ACTIVATED', title: `Pilot ${pilot.code} is active`, body: 'The agreement is active. Review the milestones and upload your first claim when ready.', link: `/pilots/${String(pilot._id)}` });
  const fresh = await Pilot.findById(pilot._id).lean();
  return { pilot: fresh, agreementVersion: agreement.version };
}

export { formatINRFromPaise, MilestoneDocument, PaymentReview, Validation, Assessment };
