import { Router } from 'express';
import { z } from 'zod';
import { scoreBid, stressTestContract } from '@pilotdocket/domain';
import { asyncHandler, err, parseBody, AppError } from '../errors.js';
import { models } from '../models.js';
import { authOf, optionalAuth, requireAuth, requireWorkspace, workspaceOf } from '../security.js';
import { getBusinessNow } from '../clock.js';
import { runTransaction } from '../db.js';
import { recordAudit, notifyOrganisationRole } from '../audit.js';
import { idempotency } from '../idempotency.js';
import { savePrivateFile, uploadMemory } from '../storage.js';
import { startupEligibilityBreakdown, searchProfiles, requireVisibleProfile, computeImpact, loadProfiles } from '../services/discovery.js';
import {
  applyRoundPatch, closeRoundManually, createChallengeDraft, draftAssistEnhanced, ensureRoundClosed, govDashboard, inviteOrAttach,
  listGovChallenges, publishRound, roundFieldsSchema, roundImpact, roundToApi, uniqueSlug, validateRoundForPublish
} from '../services/challenges.js';

const { Challenge, Round, Organisation, StartupProfile, ApplicationInvitation, Clarification, Bid, ResearchList, Selection, Review, Assignment, User, Milestone, Pilot, AuditEvent } = models;
const nowIso = (d: Date) => d.toISOString();

function effectivePublicStatus(round: any, now: Date): string {
  if (round.status === 'OPEN' && now.getTime() >= new Date(round.closeAt).getTime()) return 'CLOSED';
  return round.status;
}

// ----------------------------- Public -----------------------------
export const publicRouter = Router();

publicRouter.get('/challenges', asyncHandler(async (req, res) => {
  const q = z.object({
    q: z.string().trim().max(120).optional().default(''),
    sector: z.string().trim().max(80).optional(),
    geography: z.string().trim().max(80).optional(),
    stage: z.string().trim().max(80).optional(),
    closing: z.enum(['all', 'week', 'month', 'closed']).default('all'),
    sort: z.enum(['closingSoon', 'newest', 'title']).default('closingSoon'),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(24).default(9)
  }).parse(req.query);
  const now = await getBusinessNow();
  const challenges = await Challenge.find({ publishedRoundId: { $ne: null } }).lean();
  const rows: any[] = [];
  for (const c of challenges as any[]) {
    const round = await Round.findById(c.publishedRoundId).lean();
    if (!round) continue;
    await ensureRoundClosed(round);
    const fresh: any = await Round.findById(round._id).lean();
    const org = await Organisation.findById(fresh.organisationId).lean();
    rows.push({ challenge: c, round: fresh, orgName: org?.name ?? '' });
  }
  const filtered = rows.filter(({ round, orgName }) => {
    const text = `${round.title} ${round.outcome} ${round.sector} ${orgName}`.toLowerCase();
    if (q.q && !text.includes(q.q.toLowerCase())) return false;
    if (q.sector && String(round.sector).toLowerCase() !== q.sector.toLowerCase()) return false;
    if (q.geography && !String(round.geography ?? '').toLowerCase().includes(q.geography.toLowerCase())) return false;
    if (q.stage && String(round.stage).toLowerCase() !== q.stage.toLowerCase()) return false;
    const st = effectivePublicStatus(round, now);
    const close = new Date(round.closeAt).getTime();
    if (q.closing === 'closed' && st === 'OPEN') return false;
    if (q.closing === 'week' && !(st === 'OPEN' && close <= now.getTime() + 7 * 86400000)) return false;
    if (q.closing === 'month' && !(st === 'OPEN' && close <= now.getTime() + 30 * 86400000)) return false;
    return true;
  });
  filtered.sort((a, b) => {
    if (q.sort === 'title') return String(a.round.title).localeCompare(String(b.round.title));
    if (q.sort === 'newest') return new Date(b.round.publishedAt ?? 0).getTime() - new Date(a.round.publishedAt ?? 0).getTime();
    return new Date(a.round.closeAt).getTime() - new Date(b.round.closeAt).getTime();
  });
  const total = filtered.length;
  const pageRows = filtered.slice((q.page - 1) * q.pageSize, q.page * q.pageSize);
  const facets = {
    sectors: [...new Set(rows.map((r) => r.round.sector).filter(Boolean))].sort(),
    geographies: [...new Set(rows.map((r) => r.round.geography).filter(Boolean))].sort(),
    stages: [...new Set(rows.map((r) => r.round.stage).filter(Boolean))].sort()
  };
  res.json({
    items: pageRows.map(({ challenge, round, orgName }) => ({
      id: String(round._id), slug: challenge.slug, code: round.code, version: round.version, title: round.title,
      outcome: round.outcome, organisationName: orgName, sector: round.sector, geography: round.geography, stage: round.stage,
      tags: round.tags, targetPercent: round.targetPercent, budgetINR: round.budgetPaise / 100, budgetPaise: round.budgetPaise,
      trialDays: round.trialDays, closeAt: round.closeAt, publishedAt: round.publishedAt, status: effectivePublicStatus(round, now),
      measurementMode: round.measurementMode ?? 'ON_TIME_PICKUPS',
      metric: round.metric ?? null,
      milestoneCount: Array.isArray(round.milestones) ? round.milestones.length : 1
    })),
    total, page: q.page, pageSize: q.pageSize, facets, asOf: nowIso(now)
  });
}));

publicRouter.get('/challenges/sample-json', (_req, res) => {
  res.json({
    title: 'Improve on-time waste collection in Vadodara',
    outcome: 'Test route planning against 100 scheduled pickups in a controlled trial.',
    tags: ['routing', 'gps', 'dispatch'],
    budgetINR: 50000,
    target: 90,
    minTurnoverLakh: 0,
    minYears: 0,
    closeAt: '2027-01-14T17:00:00+05:30',
    notice: 'Editable sample brief. Missing wizard fields must be completed before publication. Amounts are in rupees.'
  });
});

publicRouter.get('/challenges/:slug', optionalAuth, asyncHandler(async (req, res) => {
  const challenge: any = await Challenge.findOne({ slug: req.params.slug }).lean();
  if (!challenge) throw err.notFound('Challenge not found');
  if (!challenge.publishedRoundId) throw err.notFound('This challenge is not published');
  let round: any = await Round.findById(challenge.publishedRoundId).lean();
  if (!round) throw err.notFound('Challenge not found');
  round = await ensureRoundClosed(round);
  round = await Round.findById(round._id).lean();
  const now = await getBusinessNow();
  const org = await Organisation.findById(round.organisationId).lean();
  const files = await models.PrivateFile.find({ _id: { $in: round.publicFileIds ?? [] }, purpose: 'CHALLENGE_PUBLIC' }).lean();
  const clarifications = await Clarification.find({ roundId: round._id }).sort({ createdAt: 1 }).lean();
  const status = effectivePublicStatus(round, now);
  const policy = round.eligibility ?? { minTurnoverLakh: 0, minYears: 0, requireVerified: true, requireFieldReady: true };
  const trialStart = round.trialStartAt ? new Date(round.trialStartAt) : null;
  const correctionClosesAt = trialStart ? new Date(trialStart.getTime() + ((round.trialDays ?? 0) + (round.correctionWindowDays ?? 0)) * 86400000) : null;

  let myContext: any = null;
  const auth = (req as any).auth;
  if (auth?.session?.activeMembershipId && auth?.user) {
    const { Membership } = models;
    const membership = await Membership.findById(auth.session.activeMembershipId).lean();
    if (membership && membership.status === 'ACTIVE' && membership.role === 'STARTUP_MEMBER' && String(membership.userId) === String(auth.user._id)) {
      const profile = await StartupProfile.findOne({ organisationId: membership.organisationId }).lean();
      const invitation = await ApplicationInvitation.findOne({ roundId: round._id, startupOrgId: membership.organisationId }).lean();
      const bid = await Bid.findOne({ roundId: round._id, startupOrgId: membership.organisationId }).lean();
      const orgRow = await Organisation.findById(membership.organisationId).lean();
      const breakdown = profile ? await startupEligibilityBreakdown(profile, policy, round) : null;
      myContext = {
        organisationName: orgRow?.name ?? '',
        profilePresent: Boolean(profile),
        eligibility: breakdown,
        invitationStatus: invitation?.status ?? null,
        bidStatus: bid?.status ?? null,
        bidId: bid ? String(bid._id) : null,
        canApply: status === 'OPEN' && Boolean(profile) && Boolean(breakdown?.eligible)
      };
    }
  }

  res.json({
    challenge: { id: String(challenge._id), slug: challenge.slug },
    round: {
      id: String(round._id), code: round.code, version: round.version, status, title: round.title, outcome: round.outcome,
      scope: round.scope, organisation: { id: String(round.organisationId), name: org?.name ?? '' },
      sector: round.sector, geography: round.geography, stage: round.stage, currentIssue: round.currentIssue,
      baseline: round.baseline, baselineUnavailableReason: round.baselineUnavailableReason,
      responsibleOfficer: round.responsibleOfficer, tags: round.tags, trialDays: round.trialDays,
      budgetINR: round.budgetPaise / 100, budgetPaise: round.budgetPaise,
      targetPercent: round.targetPercent, closeAt: round.closeAt, trialStartAt: round.trialStartAt,
      correctionWindowDays: round.correctionWindowDays, correctionClosesAt,
      timezone: 'Asia/Kolkata', weights: round.weights, measurementMode: round.measurementMode, metric: round.metric,
      measurementFormula: round.measurementFormula, evidenceSource: round.evidenceSource,
      eligibility: {
        minTurnoverLakh: policy.minTurnoverLakh ?? 0, minYears: policy.minYears ?? 0,
        requireVerified: policy.requireVerified ?? true, requireFieldReady: policy.requireFieldReady ?? true
      },
      eligibilityRationale: round.eligibilityRationale,
      eligibilityRequirements: [
        { key: 'verification', label: 'Startup identity reviewed', reason: 'Confirms the applicant is an eligible organisation. A self-entered recognition number is never accepted as proof.' },
        { key: 'field_readiness', label: 'Ready for a field trial', reason: 'Confirms the team can run the trial on site with the agreed evidence.' },
        ...((policy.minTurnoverLakh ?? 0) > 0 ? [{ key: 'turnover', label: `Minimum turnover ₹${policy.minTurnoverLakh} lakh`, reason: 'A fictional discretionary threshold set for this call.' }] : []),
        ...((policy.minYears ?? 0) > 0 ? [{ key: 'experience', label: `Minimum operating years ${policy.minYears}`, reason: 'A fictional discretionary threshold set for this call.' }] : [])
      ],
      milestones: (round.milestones ?? []).map((m: any) => ({ key: m.key, title: m.title, amountINR: (m.amountPaise ?? 0) / 100, amountPaise: m.amountPaise, measureMode: m.measureMode, paymentConditions: m.paymentConditions, evidenceRequirements: m.evidenceRequirements })),
      timeline: [
        { label: 'Published', at: round.publishedAt },
        { label: 'Closing time', at: round.closeAt },
        { label: 'Trial starts', at: round.trialStartAt },
        { label: 'Correction window closes', at: correctionClosesAt }
      ],
      publicFiles: files.map((f: any) => ({ id: String(f._id), name: f.originalName, mime: f.mime, size: f.size, sha256: f.sha256 })),
      clarifications: clarifications.map((c: any) => ({ id: String(c._id), question: c.question, answer: c.answer, createdAt: c.createdAt })),
      publishedAt: round.publishedAt, closedAt: round.closedAt
    },
    myContext
  });
}));

// ----------------------------- Officer workspace -----------------------------
export const govRouter = Router();
govRouter.use(requireAuth, requireWorkspace(['OFFICER']));

govRouter.get('/', asyncHandler(async (req, res) => {
  const { organisation } = workspaceOf(req);
  const dashboard = await govDashboard(String(organisation._id));
  res.json({ ...dashboard, organisation: { id: String(organisation._id), name: organisation.name } });
}));

govRouter.get('/challenges', asyncHandler(async (req, res) => {
  const { organisation } = workspaceOf(req);
  res.json({ challenges: await listGovChallenges(String(organisation._id)) });
}));

govRouter.post('/challenges', asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const body = parseBody(z.object({ title: z.string().trim().max(250).optional() }), req.body ?? {});
  const { challenge, round } = await createChallengeDraft({ organisationId: String(auth.organisation._id), userId: String(auth.user._id), userName: auth.user.name, title: body.title, requestId: (req as any).requestId });
  res.status(201).json({ challengeId: String(challenge._id), roundId: String(round._id), round: roundToApi(round) });
}));

async function loadGovChallenge(challengeId: string, orgId: string) {
  const challenge = await Challenge.findOne({ _id: challengeId, organisationId: orgId });
  if (!challenge) throw err.notFound('Challenge not found');
  const rounds = await Round.find({ challengeId: challenge._id }).sort({ version: -1 });
  const draftRound = rounds.find((r: any) => r.status === 'DRAFT') ?? null;
  const publishedRound = rounds.find((r: any) => String(r._id) === String(challenge.publishedRoundId)) ?? null;
  return { challenge, rounds, draftRound, publishedRound };
}

govRouter.get('/challenges/:id', asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const orgId = String(auth.organisation._id);
  const { challenge, rounds, draftRound, publishedRound } = await loadGovChallenge(req.params.id, orgId);
  const now = await getBusinessNow();
  let list: any = null;
  if (draftRound?.savedListId) list = await ResearchList.findById(draftRound.savedListId).lean();
  if (!list) list = await ResearchList.findOne({ organisationId: auth.organisation._id }).lean();
  let attachedProfiles: any[] = [];
  if (list?.items?.length) {
    const profiles = await StartupProfile.find({ _id: { $in: list.items.map((i: any) => i.profileId) } }).lean();
    attachedProfiles = profiles.map((p: any) => ({
      profileId: String(p._id), organisationId: String(p.organisationId), name: p.name, tags: p.tags, fieldReady: p.fieldReady,
      note: list.items.find((i: any) => String(i.profileId) === String(p._id))?.note ?? ''
    }));
  }
  let preview: any = null;
  let missing: any[] = [];
  if (draftRound) {
    const v = await validateRoundForPublish(draftRound, now);
    missing = v.missing;
    preview = roundToApi(draftRound);
  }
  const invitations: any[] = [];
  if (publishedRound) {
    const invs = await ApplicationInvitation.find({ roundId: publishedRound._id }).lean();
    for (const inv of invs as any[]) {
      const org = await Organisation.findById(inv.startupOrgId).lean();
      const profile = await StartupProfile.findOne({ organisationId: inv.startupOrgId }).lean();
      const bid = await Bid.findOne({ roundId: publishedRound._id, startupOrgId: inv.startupOrgId }).lean();
      invitations.push({
        id: String(inv._id), startupOrgId: String(inv.startupOrgId), startupName: org?.name ?? profile?.name ?? 'Unknown',
        status: inv.status, createdAt: inv.createdAt, applied: Boolean(bid && ['SUBMITTED', 'SELECTED', 'UNSUCCESSFUL'].includes(bid.status)),
        bidStatus: bid?.status ?? null, roundClosed: publishedRound.status !== 'OPEN' || now.getTime() >= new Date(publishedRound.closeAt).getTime()
      });
    }
  }
  const clarifications = publishedRound ? await Clarification.find({ roundId: publishedRound._id }).sort({ createdAt: 1 }).lean() : [];
  const history = await AuditEvent.find({ entityType: { $in: ['Round', 'Challenge'] }, entityId: { $in: [String(challenge._id), ...rounds.map((r: any) => String(r._id))] } }).sort({ at: -1 }).limit(100).lean();
  res.json({
    challenge: { id: String(challenge._id), title: challenge.title, slug: challenge.slug, organisationId: String(challenge.organisationId), publishedRoundId: challenge.publishedRoundId ? String(challenge.publishedRoundId) : null },
    draftRound: draftRound ? roundToApi(draftRound) : null,
    publishedRound: publishedRound ? roundToApi(publishedRound) : null,
    rounds: rounds.map((r: any) => ({ id: String(r._id), version: r.version, code: r.code, status: r.status, closeAt: r.closeAt, publishedAt: r.publishedAt, createdAt: r.createdAt })),
    preview, missing, attachedProfiles, invitations,
    clarifications: clarifications.map((c: any) => ({ id: String(c._id), question: c.question, answer: c.answer, createdAt: c.createdAt })),
    history: history.map((h: any) => ({ id: String(h._id), at: h.at, action: h.action, actorName: h.actorName, actorRole: h.actorRole, reason: h.reason, beforeStatus: h.beforeStatus, afterStatus: h.afterStatus }))
  });
}));

govRouter.patch('/challenges/:id', asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const { draftRound, publishedRound, challenge } = await loadGovChallenge(req.params.id, String(auth.organisation._id));
  const round = draftRound;
  if (!round) {
    if (publishedRound) throw err.conflict('NO_DRAFT', 'Published terms are frozen. Create a new reviewed round version to change them.');
    throw err.notFound('Draft round not found');
  }
  const body = req.body ?? {};
  const expectedVersion = body.expectedVersion;
  if (expectedVersion !== undefined && expectedVersion !== round.lockVersion) throw err.stale();
  const parsed = roundFieldsSchema.partial().safeParse(body);
  if (!parsed.success) throw err.invalid('Check the field values', parsed.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })));
  const provided: Record<string, any> = {};
  for (const k of Object.keys(body)) {
    if (k === 'expectedVersion') continue;
    if ((parsed.data as any)[k] !== undefined) provided[k] = (parsed.data as any)[k];
  }
  const milestones = await applyRoundPatch(round, provided);
  if (provided.milestones !== undefined) round.milestones = milestones;
  if (provided.title && provided.title !== challenge.title) {
    challenge.title = provided.title;
  }
  round.lockVersion = round.lockVersion + 1;
  await round.save();
  await challenge.save();
  await recordAudit({ organisationId: String(auth.organisation._id), actor: { userId: String(auth.user._id), name: auth.user.name, role: 'OFFICER' }, action: 'ROUND_DRAFT_SAVED', entityType: 'Round', entityId: String(round._id), beforeStatus: 'DRAFT', afterStatus: 'DRAFT', reason: `Saved draft ${round.code} v${round.version}`, versions: { lockVersion: round.lockVersion }, requestId: (req as any).requestId });
  const now = await getBusinessNow();
  const validation = await validateRoundForPublish(round, now);
  res.json({ round: roundToApi(round), missing: validation.missing });
}));

govRouter.post('/challenges/:id/revise', asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const { challenge, publishedRound } = await loadGovChallenge(req.params.id, String(auth.organisation._id));
  if (!publishedRound) throw err.conflict('NOT_PUBLISHED', 'Only a published round can be revised');
  const existingDraft = await Round.findOne({ challengeId: challenge._id, status: 'DRAFT' });
  if (existingDraft) return res.json({ round: roundToApi(existingDraft), message: 'A draft revision already exists' });
  const copy: any = publishedRound.toObject();
  delete copy._id;
  delete copy.createdAt;
  delete copy.updatedAt;
  copy.version = publishedRound.version + 1;
  copy.status = 'DRAFT';
  copy.publishedAt = null;
  copy.closedAt = null;
  copy.termSnapshot = null;
  copy.lockVersion = 0;
  copy.code = publishedRound.code;
  copy.closeAt = null;
  const draft = await Round.create(copy);
  challenge.currentDraftRoundId = draft._id;
  await challenge.save();
  await recordAudit({ organisationId: String(auth.organisation._id), actor: { userId: String(auth.user._id), name: auth.user.name, role: 'OFFICER' }, action: 'ROUND_REVISION_DRAFTED', entityType: 'Round', entityId: String(draft._id), afterStatus: 'DRAFT', reason: `New reviewed version v${draft.version} created. The published version stays on record.`, requestId: (req as any).requestId });
  res.status(201).json({ round: roundToApi(draft) });
}));

govRouter.post('/challenges/:id/draft-assist', asyncHandler(async (req, res) => {
  workspaceOf(req);
  const body = parseBody(z.object({ text: z.string().trim().min(5).max(4000) }), req.body);
  res.json(await draftAssistEnhanced(body.text));
}));

govRouter.get('/challenges/:id/impact', asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const { draftRound, publishedRound } = await loadGovChallenge(req.params.id, String(auth.organisation._id));
  const round = draftRound ?? publishedRound;
  if (!round) throw err.notFound('Round not found');
  const q = z.object({ minTurnoverLakh: z.coerce.number().int().min(0).max(100000).optional(), minYears: z.coerce.number().int().min(0).max(100).optional() }).parse(req.query);
  res.json(await roundImpact(round, q));
}));

govRouter.post('/challenges/:id/stress-test', asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const { draftRound, publishedRound } = await loadGovChallenge(req.params.id, String(auth.organisation._id));
  const round = draftRound ?? publishedRound;
  if (!round) throw err.notFound('Round not found');
  const body = parseBody(z.object({
    targetPercent: z.number().min(1).max(100).optional(),
    minAreaCoveragePercent: z.number().min(0).max(100).default(0),
    areas: z.array(z.object({
      id: z.string().min(1).max(40),
      label: z.string().min(1).max(80),
      scheduled: z.number().int().min(0).max(100000),
      departmentAccessGranted: z.boolean().default(true)
    })).min(1).max(20)
  }), req.body);
  res.json({
    roundCode: round.code,
    result: stressTestContract({
      targetPercent: body.targetPercent ?? round.targetPercent ?? 90,
      minAreaCoveragePercent: body.minAreaCoveragePercent,
      areas: body.areas
    })
  });
}));

const fileUpload = uploadMemory();

govRouter.post('/challenges/:id/files', fileUpload.single('file'), asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const { draftRound } = await loadGovChallenge(req.params.id, String(auth.organisation._id));
  if (!draftRound) throw err.conflict('NO_DRAFT', 'Add supporting material to a draft round');
  if (!req.file) throw err.invalid('Choose a PDF, PNG or JPEG file');
  const kind = req.file.originalname.toLowerCase().endsWith('.pdf') ? 'pdf' : req.file.originalname.toLowerCase().endsWith('.png') ? 'png' : 'jpeg';
  const file = await savePrivateFile({ buffer: req.file.buffer, originalName: req.file.originalname, kind: kind as any, ownerUserId: String(auth.user._id), organisationId: String(auth.organisation._id), purpose: 'CHALLENGE_PUBLIC' });
  draftRound.publicFileIds = [...(draftRound.publicFileIds ?? []), file._id];
  draftRound.lockVersion = draftRound.lockVersion + 1;
  await draftRound.save();
  await recordAudit({ organisationId: String(auth.organisation._id), actor: { userId: String(auth.user._id), name: auth.user.name, role: 'OFFICER' }, action: 'CHALLENGE_FILE_ATTACHED', entityType: 'Round', entityId: String(draftRound._id), reason: `Supporting file attached: ${file.originalName}`, requestId: (req as any).requestId });
  res.status(201).json({ file: { id: String(file._id), name: file.originalName, mime: file.mime, size: file.size, sha256: file.sha256, scanStatus: file.scanStatus } });
}));

govRouter.post('/challenges/import', asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const body = parseBody(z.object({ challengeId: z.string().optional(), roundId: z.string().optional(), brief: z.record(z.any()) }), req.body);
  let round: any;
  let challenge: any;
  if (body.roundId) {
    round = await Round.findOne({ _id: body.roundId, organisationId: auth.organisation._id });
    if (!round || round.status !== 'DRAFT') throw err.conflict('NO_DRAFT', 'Imported JSON can only enrich an editable draft round');
    challenge = await Challenge.findById(round.challengeId);
  } else if (body.challengeId) {
    const loaded = await loadGovChallenge(body.challengeId, String(auth.organisation._id));
    round = loaded.draftRound;
    challenge = loaded.challenge;
    if (!round) throw err.conflict('NO_DRAFT', 'Imported JSON can only enrich an editable draft round');
  } else {
    const created = await createChallengeDraft({ organisationId: String(auth.organisation._id), userId: String(auth.user._id), userName: auth.user.name, title: typeof body.brief.title === 'string' ? body.brief.title : undefined, requestId: (req as any).requestId });
    round = created.round;
    challenge = created.challenge;
  }
  const brief = body.brief;
  const mapped: Record<string, any> = {};
  for (const k of ['title', 'outcome', 'tags', 'budgetINR', 'targetPercent', 'closeAt', 'trialStartAt', 'sector', 'scope', 'stage', 'geography']) {
    if (brief[k] !== undefined) mapped[k] = brief[k];
  }
  if (brief.target !== undefined && mapped.targetPercent === undefined) mapped.targetPercent = brief.target;
  if (brief.budgetINR !== undefined) mapped.budgetINR = Number(brief.budgetINR);
  if (brief.minTurnoverLakh !== undefined || brief.minYears !== undefined) {
    mapped.eligibility = { ...(round.eligibility ?? {}), requireVerified: true, requireFieldReady: true, minTurnoverLakh: Number(brief.minTurnoverLakh ?? round.eligibility?.minTurnoverLakh ?? 0), minYears: Number(brief.minYears ?? round.eligibility?.minYears ?? 0) };
  }
  const parsed = roundFieldsSchema.partial().safeParse({ ...mapped, ...(mapped.title ? {} : {}) });
  if (!parsed.success) throw err.invalid('The JSON brief has invalid fields', parsed.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })));
  const provided: Record<string, any> = {};
  for (const k of Object.keys(mapped)) if ((parsed.data as any)[k] !== undefined) provided[k] = (parsed.data as any)[k];
  await applyRoundPatch(round, provided);
  if (provided.title) challenge.title = provided.title;
  round.lockVersion += 1;
  await round.save();
  await challenge.save();
  const now = await getBusinessNow();
  const validation = await validateRoundForPublish(round, now);
  await recordAudit({ organisationId: String(auth.organisation._id), actor: { userId: String(auth.user._id), name: auth.user.name, role: 'OFFICER' }, action: 'CHALLENGE_BRIEF_IMPORTED', entityType: 'Round', entityId: String(round._id), reason: 'Structured JSON brief imported into draft', requestId: (req as any).requestId });
  res.status(201).json({ challengeId: String(challenge._id), roundId: String(round._id), round: roundToApi(round), missing: validation.missing, warnings: ['Imported fields are a draft. Complete every missing field and review before publishing.'] });
}));

govRouter.post('/rounds/:id/publish', idempotency(true), asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const body = parseBody(z.object({ expectedVersion: z.number().int().nonnegative().optional() }), req.body ?? {});
  const result = await publishRound({ roundId: req.params.id, orgId: String(auth.organisation._id), userId: String(auth.user._id), userName: auth.user.name, requestId: (req as any).requestId, expectedVersion: body.expectedVersion });
  res.json({ round: roundToApi(result.round), publicUrl: result.publicUrl, invitationsCreated: result.invitationsCreated });
}));

govRouter.get('/rounds/:id/invitations', asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const round: any = await Round.findOne({ _id: req.params.id, organisationId: auth.organisation._id }).lean();
  if (!round) throw err.notFound('Round not found');
  const now = await getBusinessNow();
  const invs = await ApplicationInvitation.find({ roundId: round._id }).lean();
  const rows = [];
  for (const inv of invs as any[]) {
    const org = await Organisation.findById(inv.startupOrgId).lean();
    const bid = await Bid.findOne({ roundId: round._id, startupOrgId: inv.startupOrgId }).lean();
    rows.push({
      id: String(inv._id), startupOrgId: String(inv.startupOrgId), startupName: org?.name ?? '', status: inv.status,
      createdAt: inv.createdAt, applied: Boolean(bid && ['SUBMITTED', 'SELECTED', 'UNSUCCESSFUL'].includes(bid.status)),
      bidStatus: bid?.status ?? null, expired: now.getTime() >= new Date(round.closeAt).getTime(), roundStatus: round.status
    });
  }
  res.json({ invitations: rows });
}));

govRouter.post('/rounds/:id/invitations', asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const body = parseBody(z.object({ startupOrgId: z.string().min(1) }), req.body);
  const result = await inviteOrAttach({ roundId: req.params.id, orgId: String(auth.organisation._id), userId: String(auth.user._id), userName: auth.user.name, startupOrgId: body.startupOrgId, requestId: (req as any).requestId });
  res.json(result);
}));

govRouter.post('/rounds/:id/clarifications', asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const body = parseBody(z.object({ question: z.string().trim().min(5).max(1000), answer: z.string().trim().min(2).max(4000) }), req.body);
  const round: any = await Round.findOne({ _id: req.params.id, organisationId: auth.organisation._id });
  if (!round) throw err.notFound('Round not found');
  if (round.status !== 'OPEN') throw err.conflict('ROUND_CLOSED', 'Clarifications can only be added while the round is open');
  const now = await getBusinessNow();
  if (now.getTime() >= new Date(round.closeAt).getTime()) throw err.conflict('ROUND_CLOSED', 'The round is closed');
  const doc = await Clarification.create({ roundId: round._id, question: body.question, answer: body.answer, createdBy: auth.user._id });
  // Notify everyone who was invited or applied, in one public log.
  const invited = await ApplicationInvitation.find({ roundId: round._id }).lean();
  const bids = await Bid.find({ roundId: round._id }).lean();
  const orgIds = new Set<string>([...invited.map((i: any) => String(i.startupOrgId)), ...bids.map((b: any) => String(b.startupOrgId))]);
  for (const orgId of orgIds) {
    await notifyOrganisationRole({ organisationId: orgId, role: 'STARTUP_MEMBER', eventKey: `clarification:${String(doc._id)}`, type: 'PUBLIC_CLARIFICATION', title: `Public clarification for ${round.code}`, body: body.question.slice(0, 140), link: '/challenges' });
  }
  await recordAudit({ organisationId: String(auth.organisation._id), actor: { userId: String(auth.user._id), name: auth.user.name, role: 'OFFICER' }, action: 'CLARIFICATION_PUBLISHED', entityType: 'Clarification', entityId: String(doc._id), reason: 'Public clarification added to the single public log', requestId: (req as any).requestId });
  res.status(201).json({ clarification: { id: String(doc._id), question: body.question, answer: body.answer, createdAt: doc.createdAt } });
}));

govRouter.get('/rounds/:id/bids', asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const round: any = await Round.findOne({ _id: req.params.id, organisationId: auth.organisation._id }).lean();
  if (!round) throw err.notFound('Round not found');
  const now = await getBusinessNow();
  const effectiveOpen = round.status === 'OPEN' && now.getTime() < new Date(round.closeAt).getTime();
  const bids = await Bid.find({ roundId: round._id }).lean();
  if (effectiveOpen) {
    res.json({ closed: false, submittedCount: bids.filter((b: any) => b.status !== 'DRAFT').length, hiddenReason: 'Bid substance is concealed from officers until the common closing time.', bids: [] });
    return;
  }
  const out = [];
  for (const b of bids as any[]) {
    const reviews = await Review.find({ bidId: b._id, status: 'FINAL' }).lean();
    const totals = reviews.map((r: any) => r.weightedPoints);
    const mean = totals.length ? totals.reduce((x: number, y: number) => x + y, 0) / (100 * totals.length) : null;
    const assignments = await Assignment.find({ bidId: b._id, stage: 'EXPERT' }).lean();
    const allDone = assignments.length > 0 && assignments.filter((a: any) => a.status !== 'RECUSED').every((a: any) => reviews.some((r: any) => String(r.assignmentId) === String(a._id)));
    out.push({
      id: String(b._id), alias: b.alias, status: b.status, source: b.source, version: b.version,
      submittedAt: b.submittedAt, receiptNumber: b.receiptNumber, technical: b.technical, declarations: b.declarations,
      evidenceFileIds: (b.evidenceFileIds ?? []).map(String),
      reviewSummary: { finalReviews: reviews.length, nonRecused: assignments.filter((a: any) => a.status !== 'RECUSED').length, complete: allDone, mean },
      // Identity is revealed to decision-makers only after the evaluation panel closes.
      applicant: (!effectiveOpen && allDone && b.status !== 'DRAFT') ? await (async () => { const org = await Organisation.findById(b.startupOrgId).lean(); return { organisationId: String(b.startupOrgId), name: org?.name ?? '' }; })() : null
    });
  }
  const selection = await Selection.findOne({ roundId: round._id }).lean();
  res.json({ closed: !effectiveOpen, bids: out.filter((b) => b.status !== 'DRAFT'), selection: selection ? { decision: selection.decision, selectedBidId: selection.selectedBidId ? String(selection.selectedBidId) : null, reason: selection.reason } : null });
}));

govRouter.post('/rounds/:id/close', idempotency(true), asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const round = await closeRoundManually({ roundId: req.params.id, orgId: String(auth.organisation._id), userId: String(auth.user._id), userName: auth.user.name, requestId: (req as any).requestId });
  res.json({ round });
}));

govRouter.get('/rounds/:id/eligibility', asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const round: any = await Round.findOne({ _id: req.params.id, organisationId: auth.organisation._id }).lean();
  if (!round) throw err.notFound('Round not found');
  res.json(await roundImpact(round));
}));

// ----------------------------- Startups directory and research lists -----------------------------
govRouter.get('/startups', asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const q = z.object({
    tags: z.string().max(200).optional().default(''), q: z.string().max(240).optional().default(''),
    sector: z.string().max(80).optional(),
    region: z.string().max(80).optional(), fieldReady: z.enum(['yes', 'no']).optional(),
    minTurnoverLakh: z.coerce.number().int().min(0).optional(), minYears: z.coerce.number().int().min(0).optional(),
    roundId: z.string().optional()
  }).parse(req.query);
  const result = await searchProfiles(q);
  const list = await ResearchList.findOne({ organisationId: auth.organisation._id }).lean();
  const savedIds = new Set((list?.items ?? []).map((i: any) => String(i.profileId)));
  let round: any = null;
  if (q.roundId) round = await Round.findOne({ _id: q.roundId, organisationId: auth.organisation._id }).lean();
  const rows = [];
  const now = await getBusinessNow();
  for (const row of result.rows) {
    const saved = list?.items?.find((i: any) => String(i.profileId) === row.profileId);
    let invitation = null;
    let applied = false;
    if (round) {
      const profile = await StartupProfile.findById(row.profileId).lean();
      const inv = await ApplicationInvitation.findOne({ roundId: round._id, startupOrgId: profile?.organisationId }).lean();
      const bid = await Bid.findOne({ roundId: round._id, startupOrgId: profile?.organisationId }).lean();
      invitation = inv ? { status: inv.status } : null;
      applied = Boolean(bid && ['SUBMITTED', 'SELECTED', 'UNSUCCESSFUL'].includes(bid.status));
    }
    rows.push({
      ...row, saved: savedIds.has(row.profileId), note: saved?.note ?? '', invitation, applied,
      roundState: round ? (round.status !== 'OPEN' || now.getTime() >= new Date(round.closeAt).getTime() ? 'closed' : 'open') : null
    });
  }
  res.json({ ...result, rows });
}));

govRouter.get('/startups/:id', asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const profile = await requireVisibleProfile(req.params.id);
  const list = await ResearchList.findOne({ organisationId: auth.organisation._id }).lean();
  const saved = list?.items?.find((i: any) => String(i.profileId) === profile.profileId);
  const rounds = await Round.find({ organisationId: auth.organisation._id }).lean();
  const history: any[] = [];
  for (const r of rounds as any[]) {
    const inv = await ApplicationInvitation.findOne({ roundId: r._id, startupOrgId: profile.organisationId }).lean();
    const bid = await Bid.findOne({ roundId: r._id, startupOrgId: profile.organisationId }).lean();
    if (inv || bid) history.push({ roundId: String(r._id), roundCode: r.code, roundStatus: r.status, invitation: inv?.status ?? null, applied: Boolean(bid && bid.status !== 'DRAFT'), bidStatus: bid?.status ?? null });
  }
  res.json({
    profile: {
      profileId: profile.profileId, code: profile.code, name: profile.name, tags: profile.tags, sector: profile.sector,
      operatingLocation: profile.operatingLocation, state: profile.state, district: profile.district, summary: profile.summary,
      serviceAreas: profile.serviceAreas, fieldReady: profile.fieldReady, identityReviewed: profile.identityReviewed,
      readinessEvidence: profile.readinessEvidence, recognitionRef: profile.recognitionRef, recognitionVerified: false,
      verificationNote: 'Reviewed by a platform verification administrator in this prototype. Not a government certificate.',
      yearsOperating: profile.yearsOperating, turnoverBand: profile.turnoverLakh === null ? null : profile.turnoverLakh >= 50 ? '₹50 lakh or more' : 'Below ₹50 lakh'
    },
    saved: Boolean(saved), note: saved?.note ?? '', history
  });
}));

govRouter.get('/pilots', asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const pilots = await Pilot.find({ organisationId: auth.organisation._id }).sort({ createdAt: -1 }).lean();
  const out = [];
  for (const p of pilots as any[]) {
    const startup = await Organisation.findById(p.startupOrgId).lean();
    const milestones = await Milestone.find({ pilotId: p._id }).lean();
    const review = await models.PaymentReview.find({ pilotId: p._id }).lean();
    out.push({
      id: String(p._id), code: p.code, title: p.title, status: p.status, startupName: startup?.name ?? '',
      amountPaise: p.amountPaise, startAt: p.startAt, endAt: p.endAt, milestones: milestones.map((m: any) => ({ key: m.key, title: m.title, status: m.status, amountPaise: m.amountPaise })),
      PaymentReviewCount: review.length
    });
  }
  res.json({ pilots: out });
}));

govRouter.get('/reviews', asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const rounds = await Round.find({ organisationId: auth.organisation._id }).lean();
  const roundsAny: any[] = rounds as any[];
  const roundMap = new Map<string, any>(roundsAny.map((r: any) => [String(r._id), r]));
  const assignments = await Assignment.find({ organisationId: auth.organisation._id, stage: 'EXPERT' }).sort({ createdAt: -1 }).lean();
  const out = [];
  for (const a of assignments as any[]) {
    const bid = await Bid.findById(a.bidId).lean();
    const reviewer = await User.findById(a.reviewerUserId).lean();
    const review = await Review.findOne({ assignmentId: a._id }).lean();
    const round = roundMap.get(String(a.roundId));
    out.push({
      id: String(a._id), roundId: String(a.roundId), roundCode: round?.code ?? '', bidAlias: bid?.alias ?? 'Bid',
      reviewerName: reviewer?.name ?? '', reviewerId: String(a.reviewerUserId), status: a.status,
      conflictDeclared: a.conflictDeclared, hasConflict: a.hasConflict, conflictReason: a.conflictReason,
      reviewStatus: review?.status ?? 'NOT_STARTED', total: review?.status === 'FINAL' ? review.total : null,
      recusedAt: a.recusedAt
    });
  }
  res.json({ assignments: out });
}));

govRouter.get('/reports', asyncHandler(async (req, res) => {
  const { reportsForOrganisation } = await import('../services/reports.js');
  const auth = workspaceOf(req);
  res.json(await reportsForOrganisation(String(auth.organisation._id)));
}));

// Approved reviewers in this department, for assignment controls. Names only; no bid or pilot data.
govRouter.get('/reviewers', asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const memberships = await models.Membership.find({ organisationId: auth.organisation._id, status: 'ACTIVE', role: { $in: ['EXPERT', 'VALIDATOR', 'FINANCE'] } }).sort({ role: 1, createdAt: 1 }).lean();
  const out = [];
  for (const m of memberships as any[]) {
    const u = await User.findById(m.userId).lean();
    if (!u || u.status !== 'ACTIVE') continue;
    out.push({ userId: String(u._id), name: u.name, email: u.email, role: m.role, membershipId: String(m._id) });
  }
  res.json({ reviewers: out });
}));

// ----------------------------- Research lists -----------------------------
export const researchRouter = Router();
researchRouter.use(requireAuth, requireWorkspace(['OFFICER']));

researchRouter.get('/', asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  let list = await ResearchList.findOne({ organisationId: auth.organisation._id }).lean();
  if (!list) list = { organisationId: auth.organisation._id, name: 'Research list', notes: '', items: [] };
  const items = [];
  for (const item of list.items ?? []) {
    const p = await StartupProfile.findById(item.profileId).lean();
    if (!p) continue;
    items.push({ profileId: String(p._id), organisationId: String(p.organisationId), name: p.name, tags: p.tags, fieldReady: p.fieldReady, identityReviewed: Boolean(p.identityReviewedAt), note: item.note ?? '', addedAt: item.addedAt });
  }
  res.json({ list: { name: list.name, notes: list.notes, items }, privacyNote: 'Private to your department. Saving a profile sends nothing to the startup.' });
}));

researchRouter.post('/items', asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const body = parseBody(z.object({ profileId: z.string().min(1), note: z.string().trim().max(1000).default('') }), req.body);
  const profile = await requireVisibleProfile(body.profileId);
  const list = await ResearchList.findOneAndUpdate(
    { organisationId: auth.organisation._id },
    { $setOnInsert: { organisationId: auth.organisation._id, name: 'Research list', notes: '' } },
    { upsert: true, new: true }
  );
  const existing = list.items.find((i: any) => String(i.profileId) === profile.profileId);
  if (existing) {
    existing.note = body.note;
  } else {
    list.items.push({ profileId: profile.profileId, note: body.note, addedBy: auth.user._id, addedAt: new Date() });
  }
  await list.save();
  await recordAudit({ organisationId: String(auth.organisation._id), actor: { userId: String(auth.user._id), name: auth.user.name, role: 'OFFICER' }, action: 'RESEARCH_LIST_ITEM_SAVED', entityType: 'ResearchList', entityId: String(list._id), reason: `Saved ${profile.name} privately; no message sent`, requestId: (req as any).requestId });
  res.status(201).json({ saved: true, profileId: profile.profileId, note: body.note, message: 'Saved privately. Nothing was sent to the startup.' });
}));

researchRouter.delete('/items/:profileId', asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const list = await ResearchList.findOne({ organisationId: auth.organisation._id });
  if (!list) throw err.notFound('Research list is empty');
  const before = list.items.length;
  list.items = list.items.filter((i: any) => String(i.profileId) !== req.params.profileId);
  if (list.items.length === before) throw err.notFound('Profile is not on this list');
  await list.save();
  res.json({ removed: true });
}));

researchRouter.post('/compare', asyncHandler(async (req, res) => {
  workspaceOf(req);
  const body = parseBody(z.object({ profileIds: z.array(z.string().min(1)).min(1).max(3) }), req.body);
  const profiles = [];
  for (const id of body.profileIds) {
    const p = await requireVisibleProfile(id);
    profiles.push({
      profileId: p.profileId, code: p.code, name: p.name, sector: p.sector, operatingLocation: p.operatingLocation, tags: p.tags,
      matchedTags: [], missingTags: [], fieldReady: p.fieldReady, identityReviewed: p.identityReviewed,
      yearsOperating: p.yearsOperating, turnoverBand: p.turnoverLakh === null ? null : p.turnoverLakh >= 50 ? '₹50 lakh or more' : 'Below ₹50 lakh',
      summary: p.summary
    });
  }
  res.json({ profiles, limit: 3 });
}));

export { requireAuth, authOf };
