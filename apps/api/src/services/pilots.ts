import { createHash } from 'node:crypto';
import {
  blockedDaySummary, claimDiff, deriveOutstanding, deriveTrialDecisions, detectEvidenceAnomalies, evaluatePickupClaim, evaluateReviewedMetric,
  parseMunicipalCsv, parseScheduleCsv, formatINRFromPaise, assertTransition, PAYMENT_TRANSITIONS, type ClaimResult, type ExpansionDecisionKind, type PaymentReviewStatus
} from '@pilotdocket/domain';
import { models } from '../models.js';
import { AppError, err } from '../errors.js';
import { getBusinessNow } from '../clock.js';
import { runTransaction } from '../db.js';
import { recordAudit, notify, notifyOrganisationRole, enqueueOutbox } from '../audit.js';
import { savePrivateFile, readPrivateFileBuffer } from '../storage.js';
import { buildPdf, buildCsv } from './pdf.js';
import { PRODUCT } from '../config.js';

const {
  Pilot, PilotAgreement, Milestone, ReferenceVersion, ClaimVersion, Assessment, Validation, MilestoneDocument,
  Obligation, SiteClearance, PaymentReview, ExpansionDecision, Assignment, Organisation, Membership, User, PrivateFile,
  Round, Bid, Selection, AuditEvent
} = models;

type MembershipDoc = any;

export async function membershipsOf(userId: string): Promise<MembershipDoc[]> {
  return Membership.find({ userId, status: 'ACTIVE' }).lean();
}

export async function requireOrgRole(userId: string, orgId: string, role: string): Promise<MembershipDoc> {
  const m = await Membership.findOne({ userId, organisationId: orgId, role, status: 'ACTIVE' }).lean();
  if (!m) throw err.forbidden('You do not have the required role in this organisation', 'ROLE_REQUIRED');
  const org = await Organisation.findById(orgId).lean();
  if (!org || org.status !== 'ACTIVE') throw err.forbidden('This organisation is not active', 'ORGANISATION_INACTIVE');
  return m;
}

export async function loadPilotForUser(pilotId: string, userId: string) {
  const pilot: any = await Pilot.findById(pilotId).lean();
  if (!pilot) throw err.notFound('Pilot not found');
  const memberships = await membershipsOf(userId);
  const has = (orgId: string, role: string) => memberships.some((m) => String(m.organisationId) === String(orgId) && m.role === role);
  const roles: string[] = [];
  if (has(String(pilot.organisationId), 'OFFICER')) roles.push('OFFICER');
  if (has(String(pilot.startupOrgId), 'STARTUP_MEMBER')) roles.push('STARTUP_MEMBER');
  if (has(String(pilot.organisationId), 'FINANCE')) roles.push('FINANCE');
  let validatorAssignment: any = null;
  if (has(String(pilot.organisationId), 'VALIDATOR')) {
    validatorAssignment = await Assignment.findOne({ pilotId: pilot._id, reviewerUserId: userId, stage: 'VALIDATOR' }).lean();
    if (validatorAssignment) roles.push('VALIDATOR');
  }
  if (!roles.length) {
    // Do not reveal that a pilot exists to an officer from another department.
    const otherOfficer = memberships.some((m: any) => m.role === 'OFFICER');
    if (otherOfficer) throw err.notFound('Pilot not found');
    throw err.forbidden('You do not have access to this pilot', 'PILOT_ACCESS');
  }
  const org = await Organisation.findById(pilot.organisationId).lean();
  const startupOrg = await Organisation.findById(pilot.startupOrgId).lean();
  return { pilot, roles, primaryRole: roles[0]!, validatorAssignment, memberships, organisation: org, startupOrg };
}

export function tabsForRoles(roles: string[]): string[] {
  const all = ['overview', 'agreement', 'milestones', 'evidence', 'obligations', 'validation', 'finance', 'expansion', 'timeline'];
  if (roles.includes('OFFICER')) return all;
  const tabs = new Set<string>();
  if (roles.includes('STARTUP_MEMBER')) ['overview', 'agreement', 'milestones', 'evidence', 'obligations', 'finance', 'expansion', 'timeline'].forEach((t) => tabs.add(t));
  if (roles.includes('VALIDATOR')) ['overview', 'evidence', 'obligations', 'validation', 'timeline'].forEach((t) => tabs.add(t));
  if (roles.includes('FINANCE')) ['overview', 'milestones', 'finance', 'timeline'].forEach((t) => tabs.add(t));
  return all.filter((t) => tabs.has(t));
}

async function latestRefs(pilotId: string) {
  const schedule = await ReferenceVersion.findOne({ pilotId, kind: 'SCHEDULE' }).sort({ version: -1 }).lean();
  const municipal = await ReferenceVersion.findOne({ pilotId, kind: 'MUNICIPAL_LOG' }).sort({ version: -1 }).lean();
  return { schedule: schedule as any, municipal: municipal as any };
}

function scheduleFromRef(ref: any) {
  const due = new Map<string, number>();
  const ids: string[] = [];
  for (const row of ref.data ?? []) {
    due.set(row.id, Number(row.due));
    ids.push(row.id);
  }
  return { due, ids };
}
function municipalFromRef(ref: any): Map<string, number> | null {
  if (!ref) return null;
  const m = new Map<string, number>();
  for (const row of ref.data ?? []) m.set(row.id, Number(row.completed));
  return m;
}

function normaliseResult(result: ClaimResult, mode: string) {
  return {
    mode,
    rows: result.rows, matched: result.matched, matchedCount: result.matchedCount, flags: result.flags,
    duplicateCount: result.duplicateCount, unmatchedCount: result.unmatchedCount, total: result.total,
    required: result.required, shortfall: result.shortfall, pass: result.pass, targetPercent: result.targetPercent,
    hasMissingLog: result.hasMissingLog
  };
}

async function syncMissingLogTask(pilot: any, milestoneId: string, assessment: any) {
  const missing = assessment.result?.flags?.filter((f: any) => f.reason === 'missing log').length ?? 0;
  if (missing > 0) {
    await Obligation.updateOne(
      { pilotId: pilot._id, autoKey: 'missing-log' },
      {
        $set: {
          pilotId: pilot._id, ownerOrgId: pilot.organisationId, responsiblePerson: 'Municipal custodian',
          title: `Check ${missing} missing completion log${missing === 1 ? '' : 's'}`,
          detail: 'The fixed schedule lists these pickups but the city log has no completion record. A missing city event is unverified and is never treated as proven startup misconduct.',
          category: 'MISSING_LOG', impact: 'DELIVERY', linkedMilestoneId: milestoneId, status: 'OPEN', autoKey: 'missing-log'
        }
      },
      { upsert: true }
    );
  } else {
    await Obligation.updateOne({ pilotId: pilot._id, autoKey: 'missing-log', status: { $in: ['OPEN', 'IN_PROGRESS'] } }, { $set: { status: 'RESOLVED', resolution: 'No missing completion logs on the current assessment' } });
  }
}

async function holdFinanceForReview(pilot: any, milestoneId: string, reason: string, actorId?: string) {
  const review: any = await PaymentReview.findOne({ milestoneId, type: 'MILESTONE' });
  if (!review) return;
  if (review.status === 'SETTLED_SIMULATED') return; // A recorded settlement is never silently altered.
  if (['QUEUED', 'IN_REVIEW', 'APPROVED_FOR_PROCESSING', 'WAITING_VALIDATION', 'WAITING_PAPERWORK'].includes(review.status)) {
    const now = await getBusinessNow();
    const from = review.status;
    review.status = 'HELD';
    review.queueReason = `Paused: ${reason}`;
    review.reviewerHistory = [...(review.reviewerHistory ?? []), { reviewerId: actorId ?? null, reviewerName: 'System', action: 'HELD_FOR_REVIEW', reason, fromStatus: from, toStatus: 'HELD', at: now }];
    review.lockVersion = (review.lockVersion ?? 0) + 1;
    await review.save();
    await recordAudit({ organisationId: String(pilot.organisationId), actor: { userId: actorId ?? null, name: 'System', role: 'system' }, action: 'FINANCE_REVIEW_PAUSED', entityType: 'PaymentReview', entityId: String(review._id), beforeStatus: from, afterStatus: 'HELD', reason, requestId: 'system' });
  }
}

async function createAssessmentForClaim(input: { pilot: any; milestone: any; claimVersion: any; claimText?: string; actor: any; reason: string; requestId?: string }) {
  const { pilot, milestone, claimVersion } = input;
  const refs = await latestRefs(String(pilot._id));
  if (!refs.schedule) throw new AppError(422, 'SCHEDULE_REQUIRED', 'The department must upload and lock the fixed schedule first');
  const schedule = scheduleFromRef(refs.schedule);
  const municipal = municipalFromRef(refs.municipal);

  let result: any;
  if ((pilot.measureMode ?? milestone.measureMode) === 'REVIEWED_METRIC') {
    const claimFile = await PrivateFile.findById(claimVersion.fileId).lean();
    const parsed = JSON.parse((await readPrivateFileBuffer(claimFile as any)).toString('utf8'));
    const metric = {
      mode: 'REVIEWED_METRIC' as const, unit: pilot.metric?.unit ?? milestone.unit ?? '', baseline: pilot.metric?.baseline ?? milestone.baseline ?? null,
      target: Number(milestone.target ?? pilot.metric?.target), operator: (milestone.comparator ?? pilot.metric?.operator ?? '<=') as '<=' | '>=',
      observed: parsed.observed ?? null, source: pilot.metric?.source ?? '', sampleSize: parsed.sampleSize ?? null
    };
    const ev = evaluateReviewedMetric(metric);
    result = {
      mode: 'REVIEWED_METRIC', unit: metric.unit, baseline: metric.baseline, target: metric.target, operator: metric.operator,
      observed: metric.observed, sampleSize: metric.sampleSize, source: metric.source, arithmetic: ev.arithmetic,
      pass: ev.pass, awaitingIndependentConfirmation: true, note: parsed.note ?? '',
      rows: 0, matched: [], matchedCount: 0, flags: [], duplicateCount: 0, unmatchedCount: 0, total: 0,
      required: 0, shortfall: 0, targetPercent: 0, hasMissingLog: false
    };
  } else {
    let text: string;
    if (input.claimText !== undefined) text = input.claimText;
    else {
      const claimFile = await PrivateFile.findById(claimVersion.fileId).lean();
      text = (await readPrivateFileBuffer(claimFile as any)).toString('utf8');
    }
    const res = evaluatePickupClaim(text, schedule as any, municipal, Number(pilot.targetPercent ?? milestone.target ?? 90));
    result = normaliseResult(res, 'ON_TIME_PICKUPS');
  }

  const anomalyReport = result.mode === 'ON_TIME_PICKUPS'
    ? detectEvidenceAnomalies({
        scheduleIds: schedule.ids,
        dueById: schedule.due,
        completedById: municipal,
        claimResult: result
      })
    : null;

  const previous: any = await Assessment.findOne({ milestoneId: milestone._id, isCurrent: true }).sort({ createdAt: -1 }).lean();
  const diff = previous && result.mode === 'ON_TIME_PICKUPS' && previous.result?.mode !== 'REVIEWED_METRIC' && Array.isArray(previous.result?.matched)
    ? claimDiff(previous.result.matched, result.matched)
    : null;
  const status = result.pass ? 'READY_FOR_REVIEW' : 'NEEDS_CORRECTION';
  const now = await getBusinessNow();
  const assessment = await runTransaction(async (session) => {
    if (previous) {
      await Assessment.updateOne({ _id: previous._id }, { $set: { isCurrent: false, status: 'SUPERSEDED' } }, { session });
    }
    const created = (await Assessment.create([{
      claimVersionId: claimVersion._id, milestoneId: milestone._id, pilotId: pilot._id,
      scheduleVersionId: refs.schedule._id, municipalVersionId: refs.municipal?._id ?? null,
      result, diff, anomalyReport, status, supersedesAssessmentId: previous?._id ?? null, isCurrent: true
    }], { session }))[0]!;
    await Milestone.updateOne({ _id: milestone._id }, { $set: { latestClaimVersionId: claimVersion._id, latestAssessmentId: created._id, status: status === 'READY_FOR_REVIEW' ? 'AWAITING_VALIDATION' : result.hasMissingLog ? 'AWAITING_CUSTODIAN' : 'BELOW_TARGET' } }, { session });
    await recordAudit({
      organisationId: String(pilot.organisationId), actor: input.actor,
      action: previous ? 'ASSESSMENT_RECOMPUTED' : 'CLAIM_ASSESSED', entityType: 'Assessment', entityId: String(created._id),
      beforeStatus: previous?.status ?? null, afterStatus: status,
      reason: input.reason, versions: { claimVersion: claimVersion.version, scheduleVersion: refs.schedule.version, municipalVersion: refs.municipal?.version ?? null },
      metadata: { pilotId: String(pilot._id), milestoneId: String(milestone._id) }, requestId: input.requestId ?? ''
    }, session);
    return created;
  });
  if (previous && ['QUEUED', 'IN_REVIEW', 'APPROVED_FOR_PROCESSING', 'VALIDATED'].includes(previous.status)) {
    await holdFinanceForReview(pilot, String(milestone._id), input.reason, input.actor?.userId);
  } else if (assessment.status !== 'READY_FOR_REVIEW') {
    await holdFinanceForReview(pilot, String(milestone._id), input.reason, input.actor?.userId);
  }
  await syncMissingLogTask(pilot, String(milestone._id), assessment);
  return { assessment, diff, previous, refs };
}

// ----------------------------- References -----------------------------

export async function uploadReference(input: { pilotId: string; orgId: string; userId: string; userName: string; kind: 'SCHEDULE' | 'MUNICIPAL_LOG'; buffer: Buffer; originalName: string; requestId?: string }) {
  const pilot: any = await Pilot.findById(input.pilotId).lean();
  if (!pilot || String(pilot.organisationId) !== String(input.orgId)) throw err.notFound('Pilot not found');
  if (input.kind === 'SCHEDULE') {
    const existing = await ReferenceVersion.findOne({ pilotId: pilot._id, kind: 'SCHEDULE' }).lean();
    if (existing) throw err.conflict('SCHEDULE_LOCKED', 'The fixed schedule is locked for this trial. It cannot be replaced.');
  }
  const existingMunicipal = await ReferenceVersion.findOne({ pilotId: pilot._id, kind: 'MUNICIPAL_LOG' }).sort({ version: -1 }).lean();
  const existingSchedule = await ReferenceVersion.findOne({ pilotId: pilot._id, kind: 'SCHEDULE' }).lean();
  if (input.kind === 'MUNICIPAL_LOG' && !existingSchedule) throw new AppError(422, 'SCHEDULE_REQUIRED', 'Upload and lock the fixed schedule before the municipal log');
  const text = input.buffer.toString('utf8');
  let data: { id: string; due?: number; completed?: number }[];
  let rowCount: number;
  if (input.kind === 'SCHEDULE') {
    const parsed = parseScheduleCsv(text);
    data = parsed.ids.map((id) => ({ id, due: parsed.due.get(id)! }));
    rowCount = parsed.ids.length;
  } else {
    const schedule = scheduleFromRef(existingSchedule);
    const parsed = parseMunicipalCsv(text, schedule as any);
    data = [...parsed.entries()].map(([id, completed]) => ({ id, completed }));
    rowCount = parsed.size;
  }
  const file = await savePrivateFile({ buffer: input.buffer, originalName: input.originalName, kind: 'csv', ownerUserId: input.userId, organisationId: input.orgId, purpose: input.kind === 'SCHEDULE' ? 'REFERENCE_SCHEDULE' : 'REFERENCE_MUNICIPAL_LOG' });
  const now = await getBusinessNow();
  const version = input.kind === 'SCHEDULE' ? 1 : (existingMunicipal?.version ?? 0) + 1;
  const ref = await ReferenceVersion.create({
    pilotId: pilot._id, kind: input.kind, version, fileId: file._id, digest: file.sha256,
    uploadedBy: input.userId, uploadedAt: now, locked: true, rowCount, data
  });
  await recordAudit({ organisationId: input.orgId, actor: { userId: input.userId, name: input.userName, role: 'OFFICER' }, action: input.kind === 'SCHEDULE' ? 'SCHEDULE_LOCKED' : 'MUNICIPAL_LOG_UPLOADED', entityType: 'ReferenceVersion', entityId: String(ref._id), afterStatus: 'LOCKED', reason: input.kind === 'SCHEDULE' ? `Fixed schedule locked with ${rowCount} scheduled pickups` : `Municipal completion log version ${version} with ${rowCount} rows; triggers reassessment`, versions: { version, sha256: file.sha256 }, metadata: { pilotId: String(pilot._id) }, requestId: input.requestId });
  const recomputed: any[] = [];
  if (input.kind === 'MUNICIPAL_LOG') {
    const milestones = await Milestone.find({ pilotId: pilot._id });
    for (const m of milestones) {
      if (!m.latestClaimVersionId) continue;
      const claimVersion: any = await ClaimVersion.findById(m.latestClaimVersionId).lean();
      if (!claimVersion) continue;
      const { assessment, diff } = await createAssessmentForClaim({ pilot, milestone: m, claimVersion, actor: { userId: input.userId, name: input.userName, role: 'OFFICER' }, reason: `New municipal log version ${version} requires a fresh assessment`, requestId: input.requestId });
      recomputed.push({ assessmentId: String(assessment._id), status: assessment.status, diff });
      // Notify validator and startup about the revalidation requirement.
      const validators = await Assignment.find({ pilotId: pilot._id, stage: 'VALIDATOR', status: { $ne: 'RECUSED' } }).lean();
      for (const v of validators) await notify({ recipientUserId: String(v.reviewerUserId), organisationId: String(pilot.organisationId), eventKey: `source-updated:${String(assessment._id)}:${String(v.reviewerUserId)}`, type: 'EVIDENCE_DISPUTED', title: `Source updated for ${pilot.code}`, body: 'A new authorised reference version created a fresh assessment. Revalidate the current claim.', link: `/validator/reviews/${String(v._id)}`, scopeRole: 'VALIDATOR' });
    }
  }
  return { reference: { id: String(ref._id), kind: ref.kind, version: ref.version, rowCount: ref.rowCount, digest: ref.digest, uploadedAt: ref.uploadedAt, locked: true }, recomputed };
}

// ----------------------------- Claims -----------------------------

export async function submitClaimCsv(input: { pilotId: string; milestoneId: string; userId: string; userName: string; buffer: Buffer; originalName: string; reason?: string; requestId?: string }) {
  const pilot: any = await Pilot.findById(input.pilotId).lean();
  if (!pilot) throw err.notFound('Pilot not found');
  const milestone: any = await Milestone.findOne({ _id: input.milestoneId, pilotId: pilot._id }).lean();
  if (!milestone) throw err.notFound('Milestone not found');
  if (!['ACTIVE', 'UNDER_REVIEW'].includes(pilot.status)) throw err.conflict('PILOT_NOT_ACTIVE', 'Claims can be uploaded only while the pilot is active');
  const now = await getBusinessNow();
  if (pilot.correctionClosesAt && now.getTime() >= new Date(pilot.correctionClosesAt).getTime()) {
    throw err.conflict('CORRECTION_WINDOW_CLOSED', `The correction window closed at ${new Date(pilot.correctionClosesAt).toISOString()}. An authorised extension with a reason and notice is required.`);
  }
  const refs = await latestRefs(String(pilot._id));
  if (!refs.schedule) throw new AppError(422, 'SCHEDULE_REQUIRED', 'The fixed schedule is not on file yet. The department custodian must upload it first.');
  const schedule = scheduleFromRef(refs.schedule);
  const municipal = municipalFromRef(refs.municipal);
  const text = input.buffer.toString('utf8');
  // Validate before storing anything so a failed parse leaves no partial record.
  const evaluated = evaluatePickupClaim(text, schedule as any, municipal, Number(pilot.targetPercent ?? milestone.target ?? 90));
  const prevCount = await ClaimVersion.countDocuments({ milestoneId: milestone._id });
  if (prevCount > 0 && (!input.reason || input.reason.trim().length < 5)) {
    throw err.invalid('Explain this correction', [{ field: 'reason', message: 'Give a short reason for the corrected claim' }]);
  }
  // Cross-check reason syntax only after parse success.
  const file = await savePrivateFile({ buffer: input.buffer, originalName: input.originalName, kind: 'csv', ownerUserId: input.userId, organisationId: String(pilot.startupOrgId), purpose: 'CLAIM_CSV' });
  const version = prevCount + 1;
  const claim = await ClaimVersion.create({
    milestoneId: milestone._id, pilotId: pilot._id, startupOrgId: pilot.startupOrgId, version, fileId: file._id,
    digest: file.sha256, uploadedBy: input.userId, uploadedAt: now, rowCount: input.buffer.toString('utf8').split(/\r?\n/).filter((l) => l.trim()).length - 1,
    reason: (input.reason ?? '').trim()
  });
  const { assessment, diff } = await createAssessmentForClaim({
    pilot, milestone, claimVersion: claim, claimText: text, actor: { userId: input.userId, name: input.userName, role: 'STARTUP_MEMBER' },
    reason: version === 1 ? 'First claim snapshot received' : `Corrected claim version ${version} received${input.reason ? ': ' + input.reason.trim() : ''}`, requestId: input.requestId
  });
  await recordAudit({ organisationId: String(pilot.startupOrgId), actor: { userId: input.userId, name: input.userName, role: 'STARTUP_MEMBER' }, action: version === 1 ? 'CLAIM_SUBMITTED' : 'CLAIM_CORRECTED', entityType: 'ClaimVersion', entityId: String(claim._id), afterStatus: assessment.status, reason: `Claim v${version}: ${evaluated.matchedCount} of ${evaluated.total} verified`, versions: { version, digest: file.sha256, scheduleVersion: refs.schedule.version, municipalVersion: refs.municipal?.version ?? null }, metadata: { pilotId: String(pilot._id), milestoneId: String(milestone._id) }, requestId: input.requestId ?? '' });
  // Notify validator(s) and officers.
  const validators = await Assignment.find({ pilotId: pilot._id, stage: 'VALIDATOR', status: { $ne: 'RECUSED' } }).lean();
  for (const v of validators) {
    await notify({ recipientUserId: String(v.reviewerUserId), organisationId: String(pilot.organisationId), eventKey: `claim:${String(claim._id)}:${String(v.reviewerUserId)}`, type: 'EVIDENCE_SUBMITTED', title: `New claim evidence for ${pilot.code}`, body: assessment.status === 'READY_FOR_REVIEW' ? 'A passing claim is awaiting independent validation.' : 'A claim was submitted and needs correction before sign-off.', link: `/validator/reviews/${String(v._id)}`, scopeRole: 'VALIDATOR' });
  }
  await notifyOrganisationRole({ organisationId: String(pilot.organisationId), role: 'OFFICER', eventKey: `claim:${String(claim._id)}:officers`, type: 'EVIDENCE_SUBMITTED', title: `Claim v${version} received for ${pilot.code}`, body: `${assessment.result.matchedCount} of ${assessment.result.total} verified on the current assessment.`, link: `/pilots/${String(pilot._id)}/evidence` });
  return { claim: { id: String(claim._id), version, uploadedAt: claim.uploadedAt, digest: claim.digest, rowCount: claim.rowCount, reason: claim.reason }, assessment: publicAssessment(assessment), diff, pass: assessment.result.pass };
}

export async function submitReviewedMetricClaim(input: { pilotId: string; milestoneId: string; userId: string; userName: string; observed: number; sampleSize?: number | null; note?: string; reason?: string; buffer?: Buffer; originalName?: string; requestId?: string }) {
  const pilot: any = await Pilot.findById(input.pilotId).lean();
  if (!pilot) throw err.notFound('Pilot not found');
  const milestone: any = await Milestone.findOne({ _id: input.milestoneId, pilotId: pilot._id }).lean();
  if (!milestone) throw err.notFound('Milestone not found');
  if (pilot.measureMode !== 'REVIEWED_METRIC') throw err.conflict('WRONG_MODE', 'This pilot uses the pickup comparison, not a reviewed metric');
  if (!['ACTIVE', 'UNDER_REVIEW'].includes(pilot.status)) throw err.conflict('PILOT_NOT_ACTIVE', 'Claims can be uploaded only while the pilot is active');
  const now = await getBusinessNow();
  if (pilot.correctionClosesAt && now.getTime() >= new Date(pilot.correctionClosesAt).getTime()) throw err.conflict('CORRECTION_WINDOW_CLOSED', 'The correction window is closed');
  if (!Number.isFinite(input.observed)) throw err.invalid('Enter the observed value', [{ field: 'observed', message: 'Enter a number' }]);
  const refs = await latestRefs(String(pilot._id));
  if (!refs.schedule) throw new AppError(422, 'SCHEDULE_REQUIRED', 'The department must record the measurement plan first');
  const prevCount = await ClaimVersion.countDocuments({ milestoneId: milestone._id });
  if (prevCount > 0 && (!input.reason || input.reason.trim().length < 5)) throw err.invalid('Explain this correction', [{ field: 'reason', message: 'Give a short reason for the correction' }]);
  const payload = JSON.stringify({ observed: input.observed, sampleSize: input.sampleSize ?? null, note: input.note ?? '', submittedAt: now.toISOString() }, null, 2);
  const jsonBuffer = Buffer.from(payload, 'utf8');
  const file = await savePrivateFile({ buffer: jsonBuffer, originalName: input.originalName ?? 'reviewed-metric-claim.json', kind: 'json', ownerUserId: input.userId, organisationId: String(pilot.startupOrgId), purpose: 'CLAIM_METRIC' });
  const claim = await ClaimVersion.create({ milestoneId: milestone._id, pilotId: pilot._id, startupOrgId: pilot.startupOrgId, version: prevCount + 1, fileId: file._id, digest: file.sha256, uploadedBy: input.userId, uploadedAt: now, rowCount: 1, reason: (input.reason ?? '').trim() });
  const { assessment, diff } = await createAssessmentForClaim({ pilot, milestone, claimVersion: claim, actor: { userId: input.userId, name: input.userName, role: 'STARTUP_MEMBER' }, reason: prevCount === 0 ? 'Reviewed metric observation received' : `Corrected observation version ${prevCount + 1}`, requestId: input.requestId });
  await recordAudit({ organisationId: String(pilot.startupOrgId), actor: { userId: input.userId, name: input.userName, role: 'STARTUP_MEMBER' }, action: prevCount === 0 ? 'CLAIM_SUBMITTED' : 'CLAIM_CORRECTED', entityType: 'ClaimVersion', entityId: String(claim._id), afterStatus: assessment.status, reason: `Reviewed metric observation v${claim.version}: ${assessment.result.arithmetic ?? ''}`, versions: { version: claim.version }, metadata: { pilotId: String(pilot._id), milestoneId: String(milestone._id) }, requestId: input.requestId ?? '' });
  const validators = await Assignment.find({ pilotId: pilot._id, stage: 'VALIDATOR', status: { $ne: 'RECUSED' } }).lean();
  for (const v of validators) await notify({ recipientUserId: String(v.reviewerUserId), organisationId: String(pilot.organisationId), eventKey: `claim:${String(claim._id)}:${String(v.reviewerUserId)}`, type: 'EVIDENCE_SUBMITTED', title: `New reviewed metric submission for ${pilot.code}`, body: 'Manual independent review is required. The arithmetic is shown in the case file.', link: `/validator/reviews/${String(v._id)}`, scopeRole: 'VALIDATOR' });
  return { claim: { id: String(claim._id), version: claim.version, uploadedAt: claim.uploadedAt, digest: claim.digest }, assessment: publicAssessment(assessment), diff };
}

export function publicAssessment(a: any) {
  return {
    id: String(a._id), claimVersionId: String(a.claimVersionId), milestoneId: String(a.milestoneId), pilotId: String(a.pilotId),
    status: a.status, isCurrent: a.isCurrent, result: a.result, diff: a.diff, anomalyReport: a.anomalyReport ?? null, supersedesAssessmentId: a.supersedesAssessmentId ? String(a.supersedesAssessmentId) : null,
    scheduleVersionId: a.scheduleVersionId ? String(a.scheduleVersionId) : null, municipalVersionId: a.municipalVersionId ? String(a.municipalVersionId) : null,
    createdAt: a.createdAt, validatedAt: a.validatedAt
  };
}

export async function compareClaim(input: { claimId: string; userId: string; requestId?: string }) {
  const claim: any = await ClaimVersion.findById(input.claimId).lean();
  if (!claim) throw err.notFound('Claim version not found');
  const pilot: any = await Pilot.findById(claim.pilotId).lean();
  const milestone: any = await Milestone.findById(claim.milestoneId).lean();
  const ctx = await loadPilotForUser(String(pilot._id), input.userId);
  if (ctx.roles.includes('OFFICER') || ctx.roles.includes('STARTUP_MEMBER') || ctx.roles.includes('VALIDATOR')) {
    // allowed to compare an existing claim against the current references
  } else {
    throw err.forbidden('Your role cannot compare claims', 'ROLE_REQUIRED');
  }
  const current: any = await Assessment.findOne({ claimVersionId: claim._id, isCurrent: true }).lean();
  const refs = await latestRefs(String(pilot._id));
  if (current && String(current.scheduleVersionId) === String(refs.schedule?._id) && String(current.municipalVersionId ?? '') === String(refs.municipal?._id ?? '')) {
    return { assessment: publicAssessment(current), unchanged: true };
  }
  const { assessment, diff } = await createAssessmentForClaim({ pilot, milestone, claimVersion: claim, actor: { userId: input.userId, name: '', role: 'system' }, reason: `Claim v${claim.version} compared against the latest authorised references`, requestId: input.requestId });
  return { assessment: publicAssessment(assessment), diff, unchanged: false };
}

// ----------------------------- Validation -----------------------------

async function latestSignOff(assessmentId: string) {
  return Validation.findOne({ assessmentId, decision: 'SIGN_OFF' }).sort({ signedAt: -1 }).lean();
}

async function acceptedCertificate(milestoneId: string) {
  return MilestoneDocument.findOne({ milestoneId, kind: 'CERTIFICATE', status: 'ACCEPTED' }).sort({ version: -1 }).lean();
}

export async function maybeQueueFinance(pilot: any, milestoneId: string, reason: string, actor?: { userId?: string; name?: string }) {
  const milestone: any = await Milestone.findById(milestoneId).lean();
  if (!milestone || String(milestone.pilotId) !== String(pilot._id)) return null;
  const assessment: any = await Assessment.findOne({ milestoneId, isCurrent: true }).sort({ createdAt: -1 }).lean();
  if (!assessment || assessment.status !== 'VALIDATED') return null;
  const signoff = await latestSignOff(String(assessment._id));
  if (!signoff) return null;
  const cert = await acceptedCertificate(milestoneId);
  if (!cert) return null;
  const now = await getBusinessNow();
  let review: any = await PaymentReview.findOne({ milestoneId, type: 'MILESTONE' });
  let event: 'created' | 'requeued' | 'none' = 'none';
  if (!review) {
    try {
      review = await PaymentReview.create({
        pilotId: pilot._id, milestoneId, type: 'MILESTONE', status: 'QUEUED', amountPaise: milestone.amountPaise ?? pilot.amountPaise,
        terms: { milestoneKey: milestone.key, milestoneTitle: milestone.title, conditions: milestone.paymentConditions, evidenceRequirements: milestone.evidenceRequirements },
        dueAt: new Date(now.getTime() + 7 * 86400000), proofDocumentIds: [cert.fileId], currentValidationId: signoff._id,
        queueReason: reason, reviewerHistory: [{ reviewerId: null, reviewerName: 'System', action: 'QUEUED', reason, fromStatus: null, toStatus: 'QUEUED', at: now }]
      });
      event = 'created';
    } catch (e: any) {
      if (e?.code !== 11000) throw e;
      review = await PaymentReview.findOne({ milestoneId, type: 'MILESTONE' });
    }
  }
  if (review) {
    if (review.status === 'HELD' && String(review.queueReason ?? '').startsWith('Paused:')) {
      paymentTransition(review, 'QUEUED', 'Revalidation completed after pause', actor);
      review.queueReason = reason;
      review.currentValidationId = signoff._id;
      review.proofDocumentIds = [cert.fileId];
      review.lockVersion = (review.lockVersion ?? 0) + 1;
      await review.save();
      event = 'requeued';
    } else if (['WAITING_VALIDATION', 'WAITING_PAPERWORK'].includes(review.status)) {
      paymentTransition(review, 'QUEUED', reason, actor);
      review.currentValidationId = signoff._id;
      review.proofDocumentIds = [cert.fileId];
      review.queueReason = reason;
      review.lockVersion = (review.lockVersion ?? 0) + 1;
      await review.save();
      event = 'requeued';
    }
  }
  if (review && event !== 'none') {
    await recordAudit({ organisationId: String(pilot.organisationId), actor: { userId: actor?.userId ?? null, name: actor?.name ?? 'System', role: actor?.userId ? 'OFFICER' : 'system' }, action: event === 'created' ? 'FINANCE_REVIEW_QUEUED' : 'FINANCE_REVIEW_REQUEUED', entityType: 'PaymentReview', entityId: String(review._id), afterStatus: 'QUEUED', reason, versions: { validationId: String(signoff._id), certificateFileId: String(cert.fileId) }, requestId: 'system' });
    await notifyOrganisationRole({ organisationId: String(pilot.organisationId), role: 'FINANCE', eventKey: `finance-${event}:${String(review._id)}:${review.reviewerHistory?.length ?? 0}`, type: 'FINANCE_ACTION', title: `Finance review ${event === 'created' ? 'queued' : 'reopened'} for ${pilot.code}`, body: `${milestone.title}: signed result and accepted certificate are on file.`, link: `/finance/reviews/${String(review._id)}` });
  }
  return review;
}

function paymentTransition(review: any, to: PaymentReviewStatus, reason: string, actor?: { userId?: string; name?: string }) {
  assertTransition(PAYMENT_TRANSITIONS, review.status, to, 'Finance review');
  const now = new Date();
  const from = review.status;
  review.reviewerHistory = [...(review.reviewerHistory ?? []), { reviewerId: actor?.userId ?? null, reviewerName: actor?.name ?? 'System', action: to, reason, fromStatus: from, toStatus: to, at: now }];
  review.status = to;
}

export async function validatorQueue(userId: string, orgId: string) {
  const assignments = await Assignment.find({ reviewerUserId: userId, organisationId: orgId, stage: 'VALIDATOR' }).sort({ createdAt: -1 }).lean();
  const rows = [];
  for (const a of assignments as any[]) {
    const pilot: any = await Pilot.findById(a.pilotId).lean();
    if (!pilot) continue;
    const milestones = await Milestone.find({ pilotId: pilot._id }).sort({ createdAt: 1 }).lean();
    const focus = milestones.find((m: any) => m.latestAssessmentId) ?? milestones[0];
    const assessment: any = focus?.latestAssessmentId ? await Assessment.findById(focus.latestAssessmentId).lean() : null;
    rows.push({
      id: String(a._id), pilotId: String(pilot._id), pilotCode: pilot.code, pilotTitle: pilot.title, pilotStatus: pilot.status,
      milestoneKey: focus?.key ?? '', milestoneTitle: focus?.title ?? '', status: a.status,
      conflictDeclared: a.conflictDeclared, hasConflict: a.hasConflict, recusedAt: a.recusedAt,
      assessmentStatus: assessment?.status ?? null, pass: assessment?.result?.pass ?? null,
      needsValidation: assessment ? assessment.status === 'READY_FOR_REVIEW' : false,
      materialsLocked: !a.conflictDeclared || a.hasConflict || a.status === 'RECUSED'
    });
  }
  return rows;
}

export async function validatorCase(assignmentId: string, userId: string, orgId: string) {
  const a: any = await Assignment.findOne({ _id: assignmentId, reviewerUserId: userId, organisationId: orgId, stage: 'VALIDATOR' }).lean();
  if (!a) throw err.notFound('Validation assignment not found');
  const pilot: any = await Pilot.findById(a.pilotId).lean();
  if (!pilot) throw err.notFound('Pilot not found');
  const agreement: any = await PilotAgreement.findOne({ pilotId: pilot._id }).sort({ version: -1 }).lean();
  const milestones: any[] = await Milestone.find({ pilotId: pilot._id }).sort({ createdAt: 1 }).lean();
  const milestone: any = milestones.find((m: any) => m.latestAssessmentId) ?? milestones[0];
  const assessments = await Assessment.find({ milestoneId: milestone._id }).sort({ createdAt: 1 }).lean();
  const current: any = assessments.find((x: any) => x.isCurrent) ?? assessments[assessments.length - 1] ?? null;
  const refs = await latestRefs(String(pilot._id));
  const claims = await ClaimVersion.find({ milestoneId: milestone._id }).sort({ version: 1 }).lean();
  const validations = await Validation.find({ milestoneId: milestone._id }).sort({ signedAt: 1 }).lean();
  const firstAssessment: any = assessments[0] ?? null;
  const locked = !a.conflictDeclared || a.hasConflict || a.status === 'RECUSED';
  const cert = await MilestoneDocument.findOne({ milestoneId: milestone._id, kind: 'CERTIFICATE' }).sort({ version: -1 }).lean();
  const startupOrg = await Organisation.findById(pilot.startupOrgId).lean();
  return {
    assignment: { id: String(a._id), status: a.status, conflictDeclared: a.conflictDeclared, hasConflict: a.hasConflict, conflictReason: a.conflictReason, recusedAt: a.recusedAt },
    pilot: {
      id: String(pilot._id), code: pilot.code, title: pilot.title, status: pilot.status, measureMode: pilot.measureMode,
      startAt: pilot.startAt, endAt: pilot.endAt, correctionClosesAt: pilot.correctionClosesAt, startupName: startupOrg?.name ?? '',
      targetPercent: pilot.targetPercent, metric: pilot.metric, trialDays: pilot.trialDays
    },
    frozenTerms: {
      agreementVersion: agreement?.version ?? pilot.agreementVersion, agreementStatus: agreement?.status ?? '',
      scope: agreement?.terms?.scope ?? '', outcome: agreement?.terms?.outcome ?? '', targets: agreement?.terms?.targets ?? '',
      allowedData: agreement?.terms?.allowedData ?? '', correctionRights: agreement?.terms?.correctionRights ?? '',
      disputeHandling: agreement?.terms?.disputeHandling ?? ''
    },
    milestone: { id: String(milestone._id), key: milestone.key, title: milestone.title, amountPaise: milestone.amountPaise, target: milestone.target, comparator: milestone.comparator, unit: milestone.unit, baseline: milestone.baseline, paymentConditions: milestone.paymentConditions, evidenceRequirements: milestone.evidenceRequirements, status: milestone.status },
    locked,
    lockReason: locked ? (a.hasConflict ? 'You are recused from this case.' : 'Declare any conflict before opening review materials.') : null,
    materials: locked ? null : {
      terms: agreement?.terms ?? null,
      claims: claims.map((c: any) => ({ id: String(c._id), version: c.version, uploadedAt: c.uploadedAt, digest: c.digest, rowCount: c.rowCount, reason: c.reason })),
      firstSubmission: firstAssessment,
      latestSubmission: current ? publicAssessment(current) : null,
      versions: assessments.map((asm: any) => ({ assessmentId: String(asm._id), status: asm.status, isCurrent: asm.isCurrent, claimVersionId: String(asm.claimVersionId), result: asm.result, diff: asm.diff, createdAt: asm.createdAt })),
      sourceStatus: {
        schedule: refs.schedule ? { id: String(refs.schedule._id), version: refs.schedule.version, digest: refs.schedule.digest, rowCount: refs.schedule.rowCount, locked: refs.schedule.locked, uploadedAt: refs.schedule.uploadedAt, fileId: String(refs.schedule.fileId) } : null,
        municipalLogs: refs.municipal ? { id: String(refs.municipal._id), version: refs.municipal.version, digest: refs.municipal.digest, rowCount: refs.municipal.rowCount, locked: refs.municipal.locked, uploadedAt: refs.municipal.uploadedAt, fileId: String(refs.municipal.fileId) } : null,
        notes: 'A match between two files establishes record consistency only. If the underlying collection is disputed, a human field check is required.'
      },
      discrepancies: current ? {
        mode: current.result?.mode, matched: current.result?.matchedCount, unmatched: current.result?.unmatchedCount, duplicates: current.result?.duplicateCount,
        missingLog: current.result?.flags?.filter((f: any) => f.reason === 'missing log').length ?? 0,
        late: current.result?.flags?.filter((f: any) => f.reason === 'late').length ?? 0,
        unknown: current.result?.flags?.filter((f: any) => f.reason === 'unknown').length ?? 0,
        flags: current.result?.flags ?? [], arithmetic: current.result?.arithmetic ?? null, pass: current.result?.pass ?? null
      } : null,
      validations: validations.map((v: any) => ({ id: String(v._id), decision: v.decision, reason: v.reason, validatorUserId: String(v.validatorUserId), evidenceVersion: v.evidenceVersion, signedAt: v.signedAt })),
      certificateStatus: cert ? cert.status : 'NOT_UPLOADED'
    },
    canSign: !locked && Boolean(current) && current.status === 'READY_FOR_REVIEW' && Boolean(current.result?.pass),
    canReturn: !locked && Boolean(current) && !['SUPERSEDED'].includes(current.status),
    canDispute: !locked && Boolean(current) && current.status !== 'VALIDATED'
  };
}

export async function validateAssessment(input: {
  assessmentId: string; userId: string; userName: string; orgId: string; decision: 'SIGN_OFF' | 'RETURN' | 'DISPUTE';
  reason: string; fieldCheckNotes?: string; identityConfirmed?: boolean; evidenceVersion?: number; requestId?: string;
}) {
  const assessment: any = await Assessment.findById(input.assessmentId).lean();
  if (!assessment) throw err.notFound('Assessment not found');
  const pilot: any = await Pilot.findById(assessment.pilotId).lean();
  if (!pilot || String(pilot.organisationId) !== String(input.orgId)) throw err.notFound('Assessment not found');
  const milestone: any = await Milestone.findById(assessment.milestoneId).lean();
  if (!milestone) throw err.notFound('Milestone not found');
  const assignment: any = await Assignment.findOne({ pilotId: pilot._id, reviewerUserId: input.userId, organisationId: input.orgId, stage: 'VALIDATOR' }).lean();
  if (!assignment) throw err.forbidden('You are not the assigned independent validator for this pilot', 'NOT_ASSIGNED');
  if (assignment.status === 'RECUSED' || assignment.hasConflict) throw err.forbidden('A recused validator cannot review this case', 'RECUSED');
  if (!assignment.conflictDeclared) throw new AppError(403, 'CONFLICT_DECLARATION_REQUIRED', 'Declare any conflict before reviewing this case');
  // Role separation checks on every mutation.
  const m = await membershipsOf(input.userId);
  if (m.some((x) => String(x.organisationId) === String(pilot.startupOrgId) || (String(x.organisationId) === String(pilot.organisationId) && ['OFFICER', 'EXPERT', 'FINANCE'].includes(x.role)))) {
    throw err.forbidden('The validator must be independent of the pilot parties and other pilot roles', 'ROLE_CONFLICT');
  }
  if (String(assessment.pilotId) !== String(pilot._id)) throw err.forbidden('Wrong pilot', 'WRONG_ORGANISATION');
  if (!assessment.isCurrent) throw err.conflict('STALE_ASSESSMENT', 'This assessment was superseded. Review the current assessment.');
  const currentRefs = await latestRefs(String(pilot._id));
  const latestClaim: any = await ClaimVersion.findById(milestone.latestClaimVersionId).lean();
  if (String(milestone.latestAssessmentId) !== String(assessment._id) || String(assessment.claimVersionId) !== String(milestone.latestClaimVersionId)) {
    throw err.conflict('STALE_ASSESSMENT', 'A newer claim or assessment exists. Reload before signing.');
  }
  if (String(assessment.scheduleVersionId) !== String(currentRefs.schedule?._id) || String(assessment.municipalVersionId ?? '') !== String(currentRefs.municipal?._id ?? '')) {
    throw err.conflict('STALE_SOURCES', 'An authorised source changed after this assessment. Revalidate with the current sources.');
  }
  if (input.evidenceVersion !== undefined && input.evidenceVersion !== latestClaim?.version) throw err.conflict('STALE_EVIDENCE', 'The evidence version changed. Reload and sign the current version.');
  if (input.reason.trim().length < 5) throw err.invalid('Give a reason for this decision', [{ field: 'reason', message: 'Give a short reason' }]);
  if (assessment.status === 'VALIDATED' || (await latestSignOff(String(assessment._id)))) throw err.conflict('ALREADY_VALIDATED', 'This assessment is already validated. Final signatures are locked.');
  const now = await getBusinessNow();
  if (input.decision === 'SIGN_OFF') {
    if (!assessment.result?.pass) throw new AppError(422, 'TARGET_NOT_MET', 'Only a current eligible passing result can be signed as achieved');
    if (assessment.status !== 'READY_FOR_REVIEW') throw err.conflict('INVALID_STATE', `Only an assessment ready for review can be signed (status: ${assessment.status})`);
    if (input.identityConfirmed !== true) throw err.invalid('Confirm the reviewer identity and evidence version', [{ field: 'identityConfirmed', message: 'Confirm your identity and the evidence version' }]);
  }
  const validation = await runTransaction(async (session) => {
    const created = (await Validation.create([{
      assessmentId: assessment._id, pilotId: pilot._id, milestoneId: milestone._id, claimVersionId: assessment.claimVersionId,
      scheduleVersionId: assessment.scheduleVersionId, municipalVersionId: assessment.municipalVersionId ?? null,
      validatorUserId: input.userId, decision: input.decision, reason: input.reason.trim(), fieldCheckNotes: input.fieldCheckNotes ?? '',
      evidenceVersion: latestClaim!.version, identityConfirmed: Boolean(input.identityConfirmed), signedAt: now
    }], { session }))[0]!;
    const before = assessment.status;
    if (input.decision === 'SIGN_OFF') {
      await Assessment.updateOne({ _id: assessment._id, status: 'READY_FOR_REVIEW', isCurrent: true }, { $set: { status: 'VALIDATED', validatedAt: now } }, { session });
      await Milestone.updateOne({ _id: milestone._id }, { $set: { status: 'MET' } }, { session });
    } else if (input.decision === 'RETURN') {
      await Assessment.updateOne({ _id: assessment._id }, { $set: { status: 'RETURNED' } }, { session });
      await Milestone.updateOne({ _id: milestone._id }, { $set: { status: 'NEEDS_CORRECTION' } }, { session });
    } else {
      await Assessment.updateOne({ _id: assessment._id }, { $set: { status: 'DISPUTED' } }, { session });
      await Milestone.updateOne({ _id: milestone._id }, { $set: { status: 'DISPUTED' } }, { session });
      await Obligation.updateOne(
        { pilotId: pilot._id, autoKey: `dispute:${String(assessment._id)}` },
        { $set: { pilotId: pilot._id, ownerOrgId: pilot.organisationId, responsiblePerson: 'Department field officer', title: 'Field check: disputed evidence', detail: 'The validator disputed the evidence. A person checks the underlying records. Finance actions are paused until revalidation.', category: 'OTHER', impact: 'DELIVERY', linkedMilestoneId: milestone._id, status: 'DISPUTED', dispute: input.reason.trim(), autoKey: `dispute:${String(assessment._id)}` } },
        { upsert: true, session }
      );
    }
    await recordAudit({
      organisationId: String(pilot.organisationId), actor: { userId: input.userId, name: input.userName, role: 'VALIDATOR' },
      action: input.decision === 'SIGN_OFF' ? 'EVIDENCE_VALIDATED' : input.decision === 'RETURN' ? 'EVIDENCE_RETURNED' : 'EVIDENCE_DISPUTED',
      entityType: 'Assessment', entityId: String(assessment._id), beforeStatus: before, afterStatus: input.decision === 'SIGN_OFF' ? 'VALIDATED' : input.decision === 'RETURN' ? 'RETURNED' : 'DISPUTED',
      reason: input.reason.trim(), versions: { evidenceVersion: latestClaim!.version, scheduleVersion: currentRefs.schedule?.version ?? null, municipalVersion: currentRefs.municipal?.version ?? null },
      metadata: { pilotId: String(pilot._id), milestoneId: String(milestone._id), validationId: String(created._id), fieldCheckNotes: input.fieldCheckNotes ?? '' }, requestId: input.requestId ?? ''
    }, session);
    return created;
  });
  if (input.decision === 'SIGN_OFF') {
    await Obligation.updateOne({ pilotId: pilot._id, autoKey: `dispute:${String(assessment._id)}`, status: { $in: ['DISPUTED', 'OPEN'] } }, { $set: { status: 'RESOLVED', resolution: 'Revalidated and signed after field check' } });
    const review = await maybeQueueFinance(pilot, String(milestone._id), 'Independent sign-off received', { userId: input.userId, name: input.userName });
    await notifyOrganisationRole({ organisationId: String(pilot.startupOrgId), role: 'STARTUP_MEMBER', eventKey: `validated:${String(assessment._id)}`, type: 'EVIDENCE_VALIDATED', title: `Evidence signed for ${pilot.code}`, body: review ? 'The signed result is recorded. The finance review is queued.' : 'The signed result is recorded. The milestone certificate is still needed before finance review.', link: `/pilots/${String(pilot._id)}/evidence` });
    await notifyOrganisationRole({ organisationId: String(pilot.organisationId), role: 'OFFICER', eventKey: `validated:${String(assessment._id)}:officers`, type: 'EVIDENCE_VALIDATED', title: `Evidence signed for ${pilot.code}`, body: 'The independent validator signed the current assessment.', link: `/pilots/${String(pilot._id)}/validation` });
  } else if (input.decision === 'RETURN') {
    await holdFinanceForReview(pilot, String(milestone._id), 'Validator returned the evidence for correction', input.userId);
    await notifyOrganisationRole({ organisationId: String(pilot.startupOrgId), role: 'STARTUP_MEMBER', eventKey: `returned:${String(validation._id)}`, type: 'CORRECTION_REQUESTED', title: `Correction requested for ${pilot.code}`, body: input.reason.trim(), link: `/pilots/${String(pilot._id)}/evidence` });
  } else {
    await holdFinanceForReview(pilot, String(milestone._id), 'Evidence disputed; field check required', input.userId);
    await notifyOrganisationRole({ organisationId: String(pilot.organisationId), role: 'OFFICER', eventKey: `disputed:${String(validation._id)}`, type: 'EVIDENCE_DISPUTED', title: `Evidence disputed for ${pilot.code}`, body: input.reason.trim(), link: `/pilots/${String(pilot._id)}/evidence` });
    await notifyOrganisationRole({ organisationId: String(pilot.startupOrgId), role: 'STARTUP_MEMBER', eventKey: `disputed:${String(validation._id)}:startup`, type: 'EVIDENCE_DISPUTED', title: `Evidence disputed for ${pilot.code}`, body: 'A human field check is required. Upload a corrected snapshot with a reason or wait for the field check.', link: `/pilots/${String(pilot._id)}/evidence` });
  }
  return { validation: { id: String(validation._id), decision: validation.decision, signedAt: validation.signedAt, evidenceVersion: validation.evidenceVersion }, assessmentStatus: input.decision === 'SIGN_OFF' ? 'VALIDATED' : input.decision === 'RETURN' ? 'RETURNED' : 'DISPUTED' };
}

// ----------------------------- Certificate documents -----------------------------

export async function uploadCertificate(input: { pilotId: string; milestoneId: string; userId: string; userName: string; buffer: Buffer; originalName: string; requestId?: string }) {
  const pilot: any = await Pilot.findById(input.pilotId).lean();
  if (!pilot) throw err.notFound('Pilot not found');
  const milestone: any = await Milestone.findOne({ _id: input.milestoneId, pilotId: pilot._id }).lean();
  if (!milestone) throw err.notFound('Milestone not found');
  if (!['ACTIVE', 'UNDER_REVIEW', 'CLOSED'].includes(pilot.status)) throw err.conflict('PILOT_NOT_ACTIVE', 'Documents can be uploaded while the pilot is active');
  const existing = await MilestoneDocument.find({ pilotId: pilot._id, milestoneId: milestone._id, kind: 'CERTIFICATE' }).sort({ version: -1 }).lean();
  const version = (existing[0]?.version ?? 0) + 1;
  const file = await savePrivateFile({ buffer: input.buffer, originalName: input.originalName, kind: input.originalName.toLowerCase().endsWith('.pdf') ? 'pdf' : input.originalName.toLowerCase().endsWith('.png') ? 'png' : 'jpeg', ownerUserId: input.userId, organisationId: String(pilot.startupOrgId), purpose: 'MILESTONE_DOC' });
  const doc = await MilestoneDocument.create({ pilotId: pilot._id, milestoneId: milestone._id, kind: 'CERTIFICATE', version, fileId: file._id, uploadedBy: input.userId, status: 'PENDING', uploadedAt: await getBusinessNow() });
  await recordAudit({ organisationId: String(pilot.startupOrgId), actor: { userId: input.userId, name: input.userName, role: 'STARTUP_MEMBER' }, action: 'MILESTONE_DOCUMENT_UPLOADED', entityType: 'MilestoneDocument', entityId: String(doc._id), afterStatus: 'PENDING', reason: `Milestone certificate version ${version} uploaded; receipt is pending an officer decision`, versions: { version, sha256: file.sha256 }, metadata: { pilotId: String(pilot._id), milestoneId: String(milestone._id) }, requestId: input.requestId ?? '' });
  await notifyOrganisationRole({ organisationId: String(pilot.organisationId), role: 'OFFICER', eventKey: `doc-uploaded:${String(doc._id)}`, type: 'DOCUMENT_UPLOADED', title: `Milestone certificate uploaded for ${pilot.code}`, body: 'Record receipt or return it with a reason.', link: `/pilots/${String(pilot._id)}/finance` });
  return { document: { id: String(doc._id), version, status: doc.status, uploadedAt: doc.uploadedAt, file: { id: String(file._id), name: file.originalName, size: file.size, sha256: file.sha256 } } };
}

export async function decideCertificate(input: { pilotId: string; documentId: string; orgId: string; userId: string; userName: string; accept: boolean; reason?: string; requestId?: string }) {
  const pilot: any = await Pilot.findById(input.pilotId).lean();
  if (!pilot || String(pilot.organisationId) !== String(input.orgId)) throw err.notFound('Pilot not found');
  const doc: any = await MilestoneDocument.findOne({ _id: input.documentId, pilotId: pilot._id });
  if (!doc) throw err.notFound('Document not found');
  if (doc.status !== 'PENDING') throw err.conflict('DOCUMENT_DECIDED', 'This document was already decided');
  if (!input.accept && (!input.reason || input.reason.trim().length < 5)) throw err.invalid('Give a reason for returning the document', [{ field: 'reason', message: 'Give a short reason' }]);
  const now = await getBusinessNow();
  doc.status = input.accept ? 'ACCEPTED' : 'RETURNED';
  doc.decidedBy = input.userId;
  doc.decidedAt = now;
  doc.returnReason = input.accept ? '' : (input.reason ?? '').trim();
  await doc.save();
  if (input.accept) {
    await Obligation.updateOne({ pilotId: pilot._id, autoKey: 'certificate', status: { $in: ['OPEN', 'IN_PROGRESS'] } }, { $set: { status: 'RESOLVED', resolution: `Certificate v${doc.version} accepted`, evidenceRef: 'Milestone document v' + doc.version, endAt: now } });
  }
  await recordAudit({ organisationId: String(pilot.organisationId), actor: { userId: input.userId, name: input.userName, role: 'OFFICER' }, action: input.accept ? 'MILESTONE_DOCUMENT_ACCEPTED' : 'MILESTONE_DOCUMENT_RETURNED', entityType: 'MilestoneDocument', entityId: String(doc._id), beforeStatus: 'PENDING', afterStatus: doc.status, reason: input.accept ? 'Milestone certificate accepted' : input.reason!.trim(), versions: { version: doc.version }, metadata: { pilotId: String(pilot._id), milestoneId: String(doc.milestoneId) }, requestId: input.requestId ?? '' });
  let review = null;
  if (input.accept) review = await maybeQueueFinance(pilot, String(doc.milestoneId), 'Milestone certificate accepted', { userId: input.userId, name: input.userName });
  await notifyOrganisationRole({ organisationId: String(pilot.startupOrgId), role: 'STARTUP_MEMBER', eventKey: `doc-${doc.status.toLowerCase()}:${String(doc._id)}`, type: input.accept ? 'DOCUMENT_ACCEPTED' : 'CORRECTION_REQUESTED', title: input.accept ? `Certificate accepted for ${pilot.code}` : `Certificate returned for ${pilot.code}`, body: input.accept ? (review ? 'The finance review is queued.' : 'The signed result is still needed before finance review is queued.') : doc.returnReason, link: `/pilots/${String(pilot._id)}/finance` });
  return { document: { id: String(doc._id), status: doc.status, decidedAt: doc.decidedAt, returnReason: doc.returnReason }, financeReviewId: review ? String(review._id) : null };
}

// ----------------------------- Finance -----------------------------

export async function financeQueue(userId: string, orgId: string) {
  await requireOrgRole(userId, orgId, 'FINANCE');
  const pilots = await Pilot.find({ organisationId: orgId }).lean();
  const pilotIds = pilots.map((p: any) => p._id);
  const reviews = await PaymentReview.find({ pilotId: { $in: pilotIds } }).sort({ createdAt: -1 }).lean();
  const now = await getBusinessNow();
  const rows = [];
  for (const r of reviews as any[]) {
    const pilot = pilots.find((p: any) => String(p._id) === String(r.pilotId));
    const milestone = await Milestone.findById(r.milestoneId).lean();
    const startup = pilot ? await Organisation.findById(pilot.startupOrgId).lean() : null;
    rows.push({
      id: String(r._id), pilotId: String(r.pilotId), pilotCode: pilot?.code ?? '', title: pilot?.title ?? '',
      startupName: startup?.name ?? '', milestoneKey: milestone?.key ?? '', milestoneTitle: milestone?.title ?? '',
      status: r.status, amountPaise: r.amountPaise, amountINR: r.amountPaise / 100, dueAt: r.dueAt,
      ageingDays: Math.floor((now.getTime() - new Date(r.createdAt).getTime()) / 86400000),
      queueReason: r.queueReason, settlement: r.settlement ?? null
    });
  }
  return rows;
}

export async function financeReviewDetail(reviewId: string, userId: string, orgId: string) {
  await requireOrgRole(userId, orgId, 'FINANCE');
  const review: any = await PaymentReview.findById(reviewId).lean();
  if (!review) throw err.notFound('Finance review not found');
  const pilot: any = await Pilot.findById(review.pilotId).lean();
  if (!pilot || String(pilot.organisationId) !== String(orgId)) throw err.notFound('Finance review not found');
  const milestone = await Milestone.findById(review.milestoneId).lean();
  const startup = await Organisation.findById(pilot.startupOrgId).lean();
  const validation = review.currentValidationId ? await Validation.findById(review.currentValidationId).lean() : null;
  const assessment = validation ? await Assessment.findById(validation.assessmentId).lean() : null;
  const docs = await MilestoneDocument.find({ milestoneId: review.milestoneId, kind: 'CERTIFICATE' }).sort({ version: -1 }).lean();
  const now = await getBusinessNow();
  const outstanding: string[] = [];
  if (!validation) outstanding.push('No current independent sign-off');
  if (!docs.some((d: any) => d.status === 'ACCEPTED')) outstanding.push('Milestone certificate is not accepted');
  if (['HELD'].includes(review.status)) outstanding.push(review.queueReason || 'Review is held');
  return {
    review: {
      id: String(review._id), status: review.status, amountPaise: review.amountPaise, amountINR: review.amountPaise / 100,
      terms: review.terms, dueAt: review.dueAt, queueReason: review.queueReason,
      proofDocumentIds: (review.proofDocumentIds ?? []).map(String),
      reviewerHistory: (review.reviewerHistory ?? []).map((h: any) => ({ reviewerName: h.reviewerName ?? 'System', action: h.action, reason: h.reason, fromStatus: h.fromStatus, toStatus: h.toStatus, at: h.at })),
      settlement: review.settlement ?? null, lockVersion: review.lockVersion,
      ageingDays: Math.floor((now.getTime() - new Date(review.createdAt).getTime()) / 86400000),
      createdAt: review.createdAt
    },
    pilot: { id: String(pilot._id), code: pilot.code, title: pilot.title, status: pilot.status, startupName: startup?.name ?? '', startAt: pilot.startAt, endAt: pilot.endAt },
    milestone: milestone ? { id: String(milestone._id), key: milestone.key, title: milestone.title, amountPaise: milestone.amountPaise, paymentConditions: milestone.paymentConditions, evidenceRequirements: milestone.evidenceRequirements } : null,
    validation: validation ? { id: String(validation._id), decision: validation.decision, reason: validation.reason, evidenceVersion: validation.evidenceVersion, signedAt: validation.signedAt, validatorId: String(validation.validatorUserId) } : null,
    assessment: assessment ? { id: String(assessment._id), status: assessment.status, result: assessment.result } : null,
    documents: docs.map((d: any) => ({ id: String(d._id), version: d.version, status: d.status, fileId: String(d.fileId), uploadedAt: d.uploadedAt, decidedAt: d.decidedAt, returnReason: d.returnReason })),
    outstanding
  };
}

export async function financeDecision(input: { reviewId: string; userId: string; userName: string; orgId: string; action: 'START_REVIEW' | 'APPROVE_FOR_PROCESSING' | 'HOLD' | 'RETURN_FOR_CLARIFICATION'; reason: string; expectedVersion?: number; requestId?: string }) {
  await requireOrgRole(input.userId, input.orgId, 'FINANCE');
  const review: any = await PaymentReview.findById(input.reviewId);
  if (!review) throw err.notFound('Finance review not found');
  const pilot: any = await Pilot.findById(review.pilotId).lean();
  if (!pilot || String(pilot.organisationId) !== String(input.orgId)) throw err.notFound('Finance review not found');
  if (input.expectedVersion !== undefined && review.lockVersion !== input.expectedVersion) throw err.stale();
  if (input.reason.trim().length < 5) throw err.invalid('Give a reason for this decision', [{ field: 'reason', message: 'Give a short reason' }]);
  const target: PaymentReviewStatus = input.action === 'START_REVIEW' ? 'IN_REVIEW' : input.action === 'APPROVE_FOR_PROCESSING' ? 'APPROVED_FOR_PROCESSING' : input.action === 'HOLD' ? 'HELD' : 'RETURNED';
  try {
    assertTransition(PAYMENT_TRANSITIONS, review.status, target, 'Finance review');
  } catch (e: any) {
    throw err.conflict('INVALID_TRANSITION', e.message);
  }
  if (input.action === 'APPROVE_FOR_PROCESSING') {
    if (!review.currentValidationId) throw err.conflict('VALIDATION_REQUIRED', 'Finance cannot approve without a current independent sign-off');
    const validation: any = await Validation.findById(review.currentValidationId).lean();
    if (!validation || validation.decision !== 'SIGN_OFF') throw err.conflict('VALIDATION_REQUIRED', 'The current validation is not a sign-off');
    const cert = await acceptedCertificate(String(review.milestoneId));
    if (!cert) throw err.conflict('CERTIFICATE_REQUIRED', 'The accepted milestone certificate is missing');
  }
  paymentTransition(review, target, input.reason.trim(), { userId: input.userId, name: input.userName });
  if (input.action === 'HOLD' || input.action === 'RETURN_FOR_CLARIFICATION') review.queueReason = input.reason.trim();
  if (target !== 'HELD') review.queueReason = input.action === 'START_REVIEW' ? 'In review' : review.queueReason;
  review.lockVersion = (review.lockVersion ?? 0) + 1;
  await review.save();
  await recordAudit({ organisationId: input.orgId, actor: { userId: input.userId, name: input.userName, role: 'FINANCE' }, action: `FINANCE_${input.action}`, entityType: 'PaymentReview', entityId: String(review._id), beforeStatus: review.reviewerHistory.at(-1)?.fromStatus ?? null, afterStatus: review.status, reason: input.reason.trim(), versions: { lockVersion: review.lockVersion }, requestId: input.requestId });
  await notifyOrganisationRole({ organisationId: String(pilot.startupOrgId), role: 'STARTUP_MEMBER', eventKey: `finance-${review.status.toLowerCase()}:${String(review._id)}:${review.lockVersion}`, type: 'FINANCE_ACTION', title: `Finance review update for ${pilot.code}`, body: `${review.status === 'APPROVED_FOR_PROCESSING' ? 'Approved for processing. This is not a payment.' : review.status === 'RETURNED' ? 'Returned for clarification: ' : review.status === 'HELD' ? 'Held: ' : 'In review.'} ${input.reason.trim()}`, link: `/pilots/${String(pilot._id)}/finance` });
  return { review: { id: String(review._id), status: review.status, lockVersion: review.lockVersion }, amountPaise: review.amountPaise };
}

export async function recordSettlement(input: { reviewId: string; userId: string; userName: string; orgId: string; reference: string; note?: string; expectedVersion?: number; requestId?: string }) {
  await requireOrgRole(input.userId, input.orgId, 'FINANCE');
  const review: any = await PaymentReview.findById(input.reviewId);
  if (!review) throw err.notFound('Finance review not found');
  const pilot: any = await Pilot.findById(review.pilotId).lean();
  if (!pilot || String(pilot.organisationId) !== String(input.orgId)) throw err.notFound('Finance review not found');
  if (input.expectedVersion !== undefined && review.lockVersion !== input.expectedVersion) throw err.stale();
  if (review.status !== 'APPROVED_FOR_PROCESSING') throw err.conflict('INVALID_STATE', 'A simulated settlement can be recorded only after approval for processing');
  if (!input.reference || input.reference.trim().length < 3) throw err.invalid('Enter a simulated settlement reference', [{ field: 'reference', message: 'Enter a reference of at least 3 characters' }]);
  assertTransition(PAYMENT_TRANSITIONS, review.status, 'SETTLED_SIMULATED', 'Finance review');
  const now = await getBusinessNow();
  paymentTransition(review, 'SETTLED_SIMULATED', `Simulated settlement recorded: ${input.reference.trim()}`, { userId: input.userId, name: input.userName });
  review.settlement = { reference: input.reference.trim(), note: input.note?.trim() ?? '', recordedAt: now, recordedBy: input.userId, simulated: true, label: 'Simulated settlement recorded' };
  review.lockVersion = (review.lockVersion ?? 0) + 1;
  await review.save();
  await recordAudit({ organisationId: input.orgId, actor: { userId: input.userId, name: input.userName, role: 'FINANCE' }, action: 'SIMULATED_SETTLEMENT_RECORDED', entityType: 'PaymentReview', entityId: String(review._id), beforeStatus: 'APPROVED_FOR_PROCESSING', afterStatus: 'SETTLED_SIMULATED', reason: `Simulated settlement reference ${input.reference.trim()}. No money moved.`, versions: { lockVersion: review.lockVersion }, requestId: input.requestId });
  await notifyOrganisationRole({ organisationId: String(pilot.startupOrgId), role: 'STARTUP_MEMBER', eventKey: `settlement:${String(review._id)}`, type: 'FINANCE_ACTION', title: `Simulated settlement recorded for ${pilot.code}`, body: `${formatINRFromPaise(review.amountPaise)} · Reference ${input.reference.trim()}. This is a prototype record and not a real payment.`, link: `/startup/payments` });
  return { review: { id: String(review._id), status: review.status, settlement: review.settlement } };
}

// ----------------------------- Obligations, clearances, expansion -----------------------------

export async function obligationsView(pilotId: string, userId: string) {
  const ctx = await loadPilotForUser(pilotId, userId);
  const { pilot } = ctx;
  const rows = await Obligation.find({ pilotId: pilot._id }).sort({ createdAt: 1 }).lean();
  const ownerIds = [...new Set(rows.map((r: any) => String(r.ownerOrgId)))];
  const owners = await Organisation.find({ _id: { $in: ownerIds } }).lean();
  const names = new Map(owners.map((o: any) => [String(o._id), o.name]));
  const intervals: [number, number][] = [];
  for (const r of rows as any[]) {
    if (r.startDay !== null && r.endDay !== null && ['OPEN', 'IN_PROGRESS', 'DISPUTED'].includes(r.status)) intervals.push([r.startDay, r.endDay]);
  }
  const summary = blockedDaySummary(intervals, pilot.trialDays ?? 30);
  const startup = await Organisation.findById(pilot.startupOrgId).lean();
  const dept = await Organisation.findById(pilot.organisationId).lean();
  return {
    pilot: { id: String(pilot._id), code: pilot.code, trialDays: pilot.trialDays, startAt: pilot.startAt, endAt: pilot.endAt },
    ledger: rows.map((r: any) => ({
      id: String(r._id), title: r.title, detail: r.detail, category: r.category, impact: r.impact,
      ownerOrgId: String(r.ownerOrgId), ownerOrganisation: names.get(String(r.ownerOrgId)) ?? '',
      responsiblePerson: r.responsiblePerson, dueAt: r.dueAt, startAt: r.startAt, endAt: r.endAt,
      startDay: r.startDay, endDay: r.endDay, evidenceRef: r.evidenceRef, status: r.status, dispute: r.dispute, resolution: r.resolution,
      linkedMilestoneId: r.linkedMilestoneId ? String(r.linkedMilestoneId) : null, siteKey: r.siteKey, alertSentAt: r.alertSentAt,
      canEdit: ctx.roles.includes('OFFICER') || (ctx.roles.includes('STARTUP_MEMBER') && String(r.ownerOrgId) === String(pilot.startupOrgId) && r.category !== 'WARD_PERMISSION')
    })),
    blocked: {
      trialDays: pilot.trialDays, blockedDays: summary.blockedDays, availableDays: summary.availableDays, overlapDays: summary.overlapDays,
      merged: summary.merged, intervals,
      explanation: summary.overlapDays > 0
        ? `Overlapping intervals count once. The intervals overlap by ${summary.overlapDays} day${summary.overlapDays === 1 ? '' : 's'}, so ${summary.blockedDays} distinct days are blocked and ${summary.availableDays} remain.`
        : `${summary.blockedDays} distinct day${summary.blockedDays === 1 ? '' : 's'} blocked and ${summary.availableDays} available. A human decides any contract extension or responsibility dispute.`
    },
    parties: { department: dept?.name ?? '', startup: startup?.name ?? '' }
  };
}

export async function createObligation(input: { pilotId: string; orgId: string; userId: string; userName: string; body: any; requestId?: string }) {
  const pilot: any = await Pilot.findById(input.pilotId).lean();
  if (!pilot || String(pilot.organisationId) !== String(input.orgId)) throw err.notFound('Pilot not found');
  const b = input.body ?? {};
  if (!b.title || String(b.title).trim().length < 3) throw err.invalid('Give the task a title', [{ field: 'title', message: 'Enter a title' }]);
  const startDay = b.startDay ?? null;
  const endDay = b.endDay ?? null;
  if ((startDay === null) !== (endDay === null)) throw err.invalid('Provide both start and end days for a blocked interval', [{ field: 'endDay', message: 'Provide both day numbers' }]);
  if (startDay !== null) {
    if (!Number.isInteger(startDay) || !Number.isInteger(endDay) || startDay < 0 || endDay <= startDay) throw err.invalid('Blocked days must be whole days with start before end', [{ field: 'startDay', message: 'Whole days, start before end' }]);
  }
  const ownerOrgId = b.ownerOrgId ?? pilot.organisationId;
  if (![String(pilot.organisationId), String(pilot.startupOrgId)].includes(String(ownerOrgId))) throw err.invalid('Owner must be a pilot party', [{ field: 'ownerOrgId', message: 'Select the department or the startup' }]);
  const allowedCategories = ['AUTHORISATION', 'CREDENTIALS', 'MISSING_LOG', 'CERTIFICATE', 'WARD_PERMISSION', 'OTHER'];
  if (b.category && !allowedCategories.includes(b.category)) throw err.invalid('Select a valid category', [{ field: 'category', message: 'Invalid category' }]);
  if (b.impact && !['DELIVERY', 'PAYMENT', 'EXPANSION'].includes(b.impact)) throw err.invalid('Select a valid impact', [{ field: 'impact', message: 'Invalid impact' }]);
  const now = await getBusinessNow();
  const doc = await Obligation.create({
    pilotId: pilot._id, ownerOrgId, responsiblePerson: b.responsiblePerson ?? '', title: String(b.title).trim(), detail: b.detail ?? '',
    category: b.category ?? 'OTHER', impact: b.impact ?? 'DELIVERY', linkedMilestoneId: b.linkedMilestoneId ?? null, siteKey: b.siteKey ?? null,
    startDay, endDay, startAt: b.startAt ? new Date(b.startAt) : null, endAt: b.endAt ? new Date(b.endAt) : null,
    dueAt: b.dueAt ? new Date(b.dueAt) : null, evidenceRef: b.evidenceRef ?? '', status: 'OPEN', createdBy: input.userId
  });
  await recordAudit({ organisationId: String(pilot.organisationId), actor: { userId: input.userId, name: input.userName, role: 'OFFICER' }, action: 'OBLIGATION_CREATED', entityType: 'Obligation', entityId: String(doc._id), afterStatus: 'OPEN', reason: doc.title, metadata: { pilotId: String(pilot._id), impact: doc.impact, category: doc.category }, requestId: input.requestId });
  return doc;
}

export async function updateObligation(input: { obligationId: string; userId: string; userName: string; body: any; requestId?: string }) {
  const doc: any = await Obligation.findById(input.obligationId);
  if (!doc) throw err.notFound('Task not found');
  const pilot: any = await Pilot.findById(doc.pilotId).lean();
  if (!pilot) throw err.notFound('Pilot not found');
  const ctx = await loadPilotForUser(String(pilot._id), input.userId);
  const isOfficer = ctx.roles.includes('OFFICER');
  const isStartupOwner = ctx.roles.includes('STARTUP_MEMBER') && String(doc.ownerOrgId) === String(pilot.startupOrgId);
  if (!isOfficer && !isStartupOwner) throw err.forbidden('Only the responsible party or the department officer can update this task', 'ROLE_REQUIRED');
  if (!isOfficer && doc.category === 'WARD_PERMISSION') throw err.forbidden('Department permissions can be updated only by the department', 'ROLE_REQUIRED');
  const b = input.body ?? {};
  const allowedStatus = ['OPEN', 'IN_PROGRESS', 'RESOLVED', 'DISPUTED'];
  const before = doc.status;
  if (b.status !== undefined) {
    if (!allowedStatus.includes(b.status)) throw err.invalid('Select a valid status', [{ field: 'status', message: 'Invalid status' }]);
    doc.status = b.status;
  }
  for (const k of ['responsiblePerson', 'detail', 'evidenceRef', 'resolution', 'dispute', 'siteKey', 'title']) {
    if (b[k] !== undefined) doc[k] = String(b[k]).slice(0, 2000);
  }
  if (b.dueAt !== undefined) doc.dueAt = b.dueAt ? new Date(b.dueAt) : null;
  if (b.startDay !== undefined || b.endDay !== undefined) {
    const s = b.startDay ?? doc.startDay, e = b.endDay ?? doc.endDay;
    if (s !== null && e !== null) {
      if (!Number.isInteger(s) || !Number.isInteger(e) || s < 0 || e <= s) throw err.invalid('Blocked days must be whole days with start before end', [{ field: 'startDay', message: 'Whole days, start before end' }]);
    }
    doc.startDay = s; doc.endDay = e;
  }
  if (doc.status === 'RESOLVED' && b.resolution === undefined && !doc.resolution) doc.resolution = 'Resolved by ' + input.userName;
  if (doc.status === 'RESOLVED' && !doc.endAt) doc.endAt = await getBusinessNow();
  await doc.save();
  await recordAudit({ organisationId: String(pilot.organisationId), actor: { userId: input.userId, name: input.userName, role: isOfficer ? 'OFFICER' : 'STARTUP_MEMBER' }, action: 'OBLIGATION_UPDATED', entityType: 'Obligation', entityId: String(doc._id), beforeStatus: before, afterStatus: doc.status, reason: b.resolution || b.detail || 'Task updated', metadata: { pilotId: String(pilot._id), impact: doc.impact }, requestId: input.requestId });
  if (doc.status === 'DISPUTED' && b.dispute) {
    await notifyOrganisationRole({ organisationId: String(pilot.organisationId), role: 'OFFICER', eventKey: `obligation-disputed:${String(doc._id)}`, type: 'EVIDENCE_DISPUTED', title: `Task disputed: ${doc.title}`, body: String(b.dispute).slice(0, 200), link: `/pilots/${String(pilot._id)}/obligations` });
  }
  return doc;
}

export async function clearancesView(pilotId: string, userId: string) {
  const ctx = await loadPilotForUser(pilotId, userId);
  const { pilot } = ctx;
  const sites = await SiteClearance.find({ pilotId: pilot._id }).sort({ siteKey: 1 }).lean();
  const clearedSites = sites.filter((s: any) => s.cleared).length;
  const milestones = await Milestone.find({ pilotId: pilot._id }).sort({ createdAt: 1 }).lean();
  let allSigned = milestones.length > 0;
  for (const m of milestones) {
    const current: any = await Assessment.findOne({ milestoneId: m._id, isCurrent: true }).lean();
    if (!current || current.status !== 'VALIDATED') allSigned = false;
  }
  return {
    pilot: { id: String(pilot._id), code: pilot.code, status: pilot.status },
    sites: sites.map((s: any) => ({ id: String(s._id), siteKey: s.siteKey, label: s.label, cleared: s.cleared, evidenceRef: s.evidenceRef, clearedAt: s.clearedAt, clearedBy: s.clearedBy ? String(s.clearedBy) : null })),
    clearedCount: clearedSites, totalCount: sites.length,
    expansionReady: allSigned && clearedSites === sites.length && sites.length > 0,
    allMilestonesSigned: allSigned,
    note: 'Site permissions affect the expansion decision only. They never block review of an already earned milestone.'
  };
}

export async function recordClearance(input: { pilotId: string; orgId: string; userId: string; userName: string; siteKey: string; cleared: boolean; evidenceRef?: string; requestId?: string }) {
  const pilot: any = await Pilot.findById(input.pilotId).lean();
  if (!pilot || String(pilot.organisationId) !== String(input.orgId)) throw err.notFound('Pilot not found');
  const site: any = await SiteClearance.findOne({ pilotId: pilot._id, siteKey: input.siteKey });
  if (!site) throw err.notFound('Site not found');
  if (input.cleared && (!input.evidenceRef || input.evidenceRef.trim().length < 2)) throw err.invalid('Record the permission evidence reference', [{ field: 'evidenceRef', message: 'Enter the evidence reference' }]);
  const now = await getBusinessNow();
  const before = site.cleared;
  site.cleared = input.cleared;
  site.evidenceRef = input.cleared ? input.evidenceRef!.trim() : '';
  site.clearedAt = input.cleared ? now : null;
  site.clearedBy = input.cleared ? input.userId : null;
  await site.save();
  const ob: any = await Obligation.findOne({ pilotId: pilot._id, autoKey: `site:${site.siteKey}` });
  if (input.cleared) {
    await Obligation.updateOne({ pilotId: pilot._id, autoKey: `site:${site.siteKey}` }, { $set: { status: 'RESOLVED', resolution: `Site permission recorded: ${input.evidenceRef!.trim()}`, evidenceRef: input.evidenceRef!.trim(), endAt: now } });
  } else if (ob) {
    await Obligation.updateOne({ _id: ob._id }, { $set: { status: 'OPEN', resolution: '', endAt: null } });
  }
  await recordAudit({ organisationId: String(pilot.organisationId), actor: { userId: input.userId, name: input.userName, role: 'OFFICER' }, action: input.cleared ? 'SITE_CLEARANCE_RECORDED' : 'SITE_CLEARANCE_REMOVED', entityType: 'SiteClearance', entityId: String(site._id), beforeStatus: String(before), afterStatus: String(site.cleared), reason: input.cleared ? `Permission evidence: ${input.evidenceRef}` : 'Clearance marked not cleared', metadata: { pilotId: String(pilot._id), siteKey: site.siteKey }, requestId: input.requestId });
  const view = await clearancesView(input.pilotId, input.userId);
  return { site: { siteKey: site.siteKey, label: site.label, cleared: site.cleared, evidenceRef: site.evidenceRef, clearedAt: site.clearedAt }, ...view };
}

export async function expansionView(pilotId: string, userId: string) {
  const ctx = await loadPilotForUser(pilotId, userId);
  const { pilot } = ctx;
  const clearances = await clearancesView(pilotId, userId);
  const decisions = await ExpansionDecision.find({ pilotId: pilot._id }).sort({ createdAt: -1 }).lean();
  const latest = decisions[0] ?? null;
  const milestones = await Milestone.find({ pilotId: pilot._id }).sort({ createdAt: 1 }).lean();
  const outcomeRows = [];
  for (const m of milestones) {
    const a: any = await Assessment.findOne({ milestoneId: m._id, isCurrent: true }).lean();
    outcomeRows.push({ milestoneId: String(m._id), key: m.key, title: m.title, assessmentStatus: a?.status ?? null, pass: a?.result?.pass ?? null, signed: a?.status === 'VALIDATED' });
  }
  return {
    pilot: { id: String(pilot._id), code: pilot.code, status: pilot.status },
    outcomeRows,
    allSigned: clearances.allMilestonesSigned,
    clearances: { cleared: clearances.clearedCount, total: clearances.totalCount, sites: clearances.sites },
    expansionReadyForReview: clearances.expansionReady,
    label: clearances.expansionReady ? 'Ready for expansion review' : !clearances.allMilestonesSigned ? 'Waiting for signed trial outcomes' : `Waiting for ${clearances.totalCount - clearances.clearedCount} site clearance${clearances.totalCount - clearances.clearedCount === 1 ? '' : 's'}`,
    decisions: decisions.map((d: any) => ({ id: String(d._id), decision: d.decision, reason: d.reason, cost: d.cost, risk: d.risk, capacity: d.capacity, remainingApprovals: d.remainingApprovals, decidedAt: d.createdAt, decidedBy: String(d.decidedBy), agreementVersionId: d.agreementVersionId ? String(d.agreementVersionId) : null })),
    latestDecision: latest ? { decision: latest.decision, reason: latest.reason, decidedAt: latest.createdAt } : null,
    remainingApprovals: clearances.sites.filter((s: any) => !s.cleared).map((s: any) => `Permission for ${s.label}`),
    note: 'No automatic expansion. An authorised officer records a reasoned human decision. Stopping or extending a trial is allowed even after a failed trial.'
  };
}

export async function recordExpansionDecision(input: { pilotId: string; orgId: string; userId: string; userName: string; decision: ExpansionDecisionKind; reason: string; cost?: string; risk?: string; capacity?: string; remainingApprovals?: string; extendDays?: number; requestId?: string }) {
  const pilot: any = await Pilot.findById(input.pilotId);
  if (!pilot || String(pilot.organisationId) !== String(input.orgId)) throw err.notFound('Pilot not found');
  if (!['STOP', 'EXTEND_TRIAL', 'RECOMMEND_WIDER_PROCUREMENT'].includes(input.decision)) throw err.invalid('Select a valid decision', [{ field: 'decision', message: 'Invalid decision' }]);
  if (!input.reason || input.reason.trim().length < 10) throw err.invalid('Record a written reason for the decision', [{ field: 'reason', message: 'Write at least 10 characters' }]);
  if (input.decision === 'RECOMMEND_WIDER_PROCUREMENT') {
    const clearances = await clearancesView(input.pilotId, input.userId);
    if (!clearances.expansionReady) throw new AppError(422, 'EXPANSION_NOT_READY', `Expansion needs all signed trial outcomes and ${clearances.totalCount} of ${clearances.totalCount} sites cleared. ${clearances.totalCount - clearances.clearedCount} site permission(s) are still missing.`, undefined, { cleared: clearances.clearedCount, total: clearances.totalCount });
  }
  const now = await getBusinessNow();
  let agreementVersionId: string | null = null;
  if (input.decision === 'EXTEND_TRIAL') {
    const extendDays = input.extendDays ?? pilot.trialDays ?? 30;
    if (!Number.isInteger(extendDays) || extendDays < 1 || extendDays > 180) throw err.invalid('Extension days must be from 1 to 180', [{ field: 'extendDays', message: 'Use 1 to 180 days' }]);
    const latest: any = await PilotAgreement.findOne({ pilotId: pilot._id }).sort({ version: -1 });
    if (!latest) throw err.notFound('Agreement not found');
    const nextVersion = latest.version + 1;
    const newEnd = new Date(new Date(pilot.endAt).getTime() + extendDays * 86400000);
    latest.status = 'SUPERSEDED';
    await latest.save();
    const created = await PilotAgreement.create({
      pilotId: pilot._id, version: nextVersion, status: 'DRAFT',
      terms: { ...(latest.terms ?? {}), trialEndAt: newEnd.toISOString(), extensionNote: input.reason.trim() },
      milestones: latest.milestones ?? [], acknowledgements: [], reviews: [], createdBy: input.userId
    });
    agreementVersionId = String(created._id);
    pilot.agreementVersionId = created._id;
    pilot.agreementVersion = nextVersion;
    pilot.endAt = newEnd;
    pilot.correctionClosesAt = new Date(newEnd.getTime() + (pilot.correctionWindowDays ?? 7) * 86400000);
    pilot.status = 'AWAITING_ACKNOWLEDGEMENTS';
    pilot.lockVersion += 1;
    await pilot.save();
  }
  const decision = await ExpansionDecision.create({
    pilotId: pilot._id, decision: input.decision, reason: input.reason.trim(), cost: input.cost ?? '', risk: input.risk ?? '',
    capacity: input.capacity ?? '', remainingApprovals: input.remainingApprovals ?? '', decidedBy: input.userId, agreementVersionId
  });
  await recordAudit({ organisationId: String(pilot.organisationId), actor: { userId: input.userId, name: input.userName, role: 'OFFICER' }, action: 'EXPANSION_DECISION_RECORDED', entityType: 'ExpansionDecision', entityId: String(decision._id), afterStatus: input.decision, reason: input.reason.trim(), versions: agreementVersionId ? { newAgreementVersionId: agreementVersionId } : null, metadata: { pilotId: String(pilot._id), cost: input.cost ?? '', risk: input.risk ?? '', capacity: input.capacity ?? '', remainingApprovals: input.remainingApprovals ?? '' }, requestId: input.requestId });
  if (input.decision === 'EXTEND_TRIAL') {
    await notifyOrganisationRole({ organisationId: String(pilot.startupOrgId), role: 'STARTUP_MEMBER', eventKey: `extension:${String(decision._id)}`, type: 'AGREEMENT_ACKNOWLEDGED', title: `Trial extension recorded for ${pilot.code}`, body: 'A new agreement version needs both acknowledgements and the designated reviews before the extended trial is active.', link: `/pilots/${String(pilot._id)}/agreement` });
  }
  return { decision: { id: String(decision._id), decision: decision.decision, reason: decision.reason, decidedAt: decision.createdAt }, agreementVersionId };
}

export async function extendCorrectionWindow(input: { pilotId: string; orgId: string; userId: string; userName: string; newClosesAt: string; reason: string; requestId?: string }) {
  const pilot: any = await Pilot.findById(input.pilotId);
  if (!pilot || String(pilot.organisationId) !== String(input.orgId)) throw err.notFound('Pilot not found');
  if (!input.reason || input.reason.trim().length < 10) throw err.invalid('Record a rationale for the extension', [{ field: 'reason', message: 'Write at least 10 characters' }]);
  const d = new Date(input.newClosesAt);
  if (!Number.isFinite(d.getTime())) throw err.invalid('Enter a valid date and time', [{ field: 'newClosesAt', message: 'Use an ISO date with offset' }]);
  if (pilot.correctionClosesAt && d.getTime() <= new Date(pilot.correctionClosesAt).getTime()) throw err.invalid('The new closing time must be later than the current one', [{ field: 'newClosesAt', message: 'Choose a later time' }]);
  const before = pilot.correctionClosesAt;
  pilot.correctionClosesAt = d;
  pilot.lockVersion += 1;
  await pilot.save();
  await recordAudit({ organisationId: String(pilot.organisationId), actor: { userId: input.userId, name: input.userName, role: 'OFFICER' }, action: 'CORRECTION_WINDOW_EXTENDED', entityType: 'Pilot', entityId: String(pilot._id), reason: input.reason.trim(), versions: { previousClosesAt: before ? new Date(before).toISOString() : null, newClosesAt: d.toISOString() }, requestId: input.requestId });
  await notifyOrganisationRole({ organisationId: String(pilot.startupOrgId), role: 'STARTUP_MEMBER', eventKey: `window-extended:${String(pilot._id)}:${d.toISOString()}`, type: 'CORRECTION_REQUESTED', title: `Correction window extended for ${pilot.code}`, body: `The correction window now closes at ${d.toISOString()}. ${input.reason.trim()}`, link: `/pilots/${String(pilot._id)}/evidence` });
  return { correctionClosesAt: d };
}

// ----------------------------- Pilot workspace aggregate -----------------------------

export async function pilotWorkspace(pilotId: string, userId: string) {
  const ctx = await loadPilotForUser(pilotId, userId);
  const { pilot, roles } = ctx;
  const agreements = await PilotAgreement.find({ pilotId: pilot._id }).sort({ version: -1 }).lean();
  const agreement = agreements[0] ?? null;
  const milestones = await Milestone.find({ pilotId: pilot._id }).sort({ createdAt: 1 }).lean();
  let focus: any = milestones.find((m: any) => m.latestAssessmentId) ?? milestones[0] ?? null;
  const siteClearances = await SiteClearance.find({ pilotId: pilot._id }).sort({ siteKey: 1 }).lean();
  const clearedSites = siteClearances.filter((s: any) => s.cleared).length;
  const totalSites = siteClearances.length || pilot.sites?.length || 0;
  const latestDecision = (await ExpansionDecision.findOne({ pilotId: pilot._id }).sort({ createdAt: -1 }).lean()) as any;

  let allSigned = milestones.length > 0;
  const milestoneViews = [];
  for (const m of milestones) {
    const claimCount = await ClaimVersion.countDocuments({ milestoneId: m._id });
    const current: any = await Assessment.findOne({ milestoneId: m._id, isCurrent: true }).sort({ createdAt: -1 }).lean();
    const signoff = current ? await latestSignOff(String(current._id)) : null;
    const signed = Boolean(current && current.status === 'VALIDATED' && signoff);
    if (!signed) allSigned = false;
    const cert = await MilestoneDocument.findOne({ milestoneId: m._id, kind: 'CERTIFICATE' }).sort({ version: -1 }).lean();
    const acceptedCert = await acceptedCertificate(String(m._id));
    const review: any = await PaymentReview.findOne({ milestoneId: m._id, type: 'MILESTONE' }).lean();
    const latestClaim = await ClaimVersion.findOne({ milestoneId: m._id }).sort({ version: -1 }).lean();
    milestoneViews.push({
      id: String(m._id), key: m.key, title: m.title, amountPaise: m.amountPaise, status: m.status,
      target: m.target, comparator: m.comparator, unit: m.unit, baseline: m.baseline, dueAt: m.dueAt,
      claimCount, latestClaimVersion: latestClaim?.version ?? null,
      assessment: current ? { id: String(current._id), status: current.status, pass: current.result?.pass ?? null, matchedCount: current.result?.matchedCount ?? null, total: current.result?.total ?? 90, required: current.result?.required ?? null, shortfall: current.result?.shortfall ?? null } : null,
      signedOff: signed,
      signoff: signoff ? { id: String(signoff._id), signedAt: signoff.signedAt, reason: signoff.reason, validatorUserId: String(signoff.validatorUserId), evidenceVersion: signoff.evidenceVersion } : null,
      certificate: cert ? { id: String(cert._id), version: cert.version, status: cert.status, accepted: Boolean(acceptedCert), uploadedAt: cert.uploadedAt } : null,
      certificateAccepted: Boolean(acceptedCert),
      financeReview: review ? { id: String(review._id), status: review.status, settlement: review.settlement ?? null, amountPaise: review.amountPaise } : null
    });
    if (!focus || (m.latestAssessmentId && String(m._id) === String(focus._id))) focus = m;
  }
  const focusView = milestoneViews.find((v) => String(v.id) === String(focus?._id)) ?? milestoneViews[0] ?? null;
  const focusAssessment: any = focus ? await Assessment.findOne({ milestoneId: focus._id, isCurrent: true }).sort({ createdAt: -1 }).lean() : null;
  const hasClaim = Boolean(focusView?.claimCount);
  const signedOff = Boolean(focusView?.signedOff);
  const certificateAccepted = Boolean(focusView?.certificateAccepted);
  const reviewStatus = (focusView?.financeReview?.status ?? null) as PaymentReviewStatus | null;
  const baseDecisions = deriveTrialDecisions({
    hasClaim, assessment: focusAssessment ? { pass: Boolean(focusAssessment.result?.pass), status: focusAssessment.status, id: String(focusAssessment._id) } : null,
    signedOff, certificateAccepted, paymentReviewStatus: reviewStatus, clearedSites, totalSites, expansionDecision: (latestDecision?.decision ?? null) as ExpansionDecisionKind | null
  });
  let decisions = baseDecisions;
  if (!latestDecision && !allSigned && baseDecisions.expansion.status !== 'PILOT_PENDING') {
    decisions = { ...baseDecisions, expansion: { ...baseDecisions.expansion, status: 'PILOT_PENDING', answer: 'Not all milestone outcomes are signed yet', tone: 'pending' } };
  }
  const derivedOutstanding = deriveOutstanding({
    hasClaim, latestAssessment: focusAssessment ? { pass: Boolean(focusAssessment.result?.pass), matchedCount: focusAssessment.result?.matchedCount ?? 0, required: focusAssessment.result?.required ?? 0, shortfall: focusAssessment.result?.shortfall ?? 0, flags: focusAssessment.result?.flags ?? [], total: focusAssessment.result?.total ?? 0 } : null,
    signedOff, certificateAccepted, clearedSites, totalSites
  });
  const obligations = await Obligation.find({ pilotId: pilot._id, status: { $in: ['OPEN', 'IN_PROGRESS', 'DISPUTED'] } }).lean();
  const validators = await Assignment.find({ pilotId: pilot._id, stage: 'VALIDATOR' }).lean();
  const dept = await Organisation.findById(pilot.organisationId).lean();
  const startup = await Organisation.findById(pilot.startupOrgId).lean();
  const nextAction = deriveNextAction({ role: roles[0]!, pilot, agreement, focusView, decisions, obligations, validators, allSigned });
  return {
    pilot: {
      id: String(pilot._id), code: pilot.code, title: pilot.title, status: pilot.status, amountPaise: pilot.amountPaise, amountINR: pilot.amountPaise / 100,
      startAt: pilot.startAt, endAt: pilot.endAt, trialDays: pilot.trialDays, measureMode: pilot.measureMode, targetPercent: pilot.targetPercent,
      metric: pilot.metric, correctionClosesAt: pilot.correctionClosesAt, sites: pilot.sites,
      departmentName: dept?.name ?? '', startupName: startup?.name ?? '', roundId: String(pilot.roundId),
      departmentOrgId: String(pilot.organisationId), startupOrgId: String(pilot.startupOrgId)
    },
    role: roles[0], roles, tabs: tabsForRoles(roles),
    agreement: agreement ? { id: String(agreement._id), version: agreement.version, status: agreement.status, terms: agreement.terms, milestones: agreement.milestones, acknowledgements: agreement.acknowledgements, reviews: agreement.reviews, createdAt: agreement.createdAt } : null,
    agreementVersions: agreements.map((a: any) => ({ id: String(a._id), version: a.version, status: a.status, acknowledgements: a.acknowledgements ?? [], reviews: (a.reviews ?? []).map((r: any) => ({ area: r.area, reviewerName: r.reviewerName, reviewedAt: r.reviewedAt })), createdAt: a.createdAt })),
    milestones: milestoneViews,
    focusMilestoneId: focusView?.id ?? null,
    decisions,
    derivedOutstanding,
    openObligations: obligations.map((o: any) => ({ id: String(o._id), title: o.title, ownerOrgId: String(o.ownerOrgId), impact: o.impact, category: o.category, status: o.status, dueAt: o.dueAt, responsiblePerson: o.responsiblePerson })),
    validators: validators.map((v: any) => ({ id: String(v._id), reviewerUserId: String(v.reviewerUserId), status: v.status, conflictDeclared: v.conflictDeclared, hasConflict: v.hasConflict })),
    nextAction,
    allMilestonesSigned: allSigned,
    clearedSites, totalSites
  };
}

function deriveNextAction(input: any): { owner: string; text: string; link: string } {
  const { role, pilot, agreement, focusView, obligations, validators, allSigned } = input;
  if (agreement && ['DRAFT', 'AWAITING_ACKNOWLEDGEMENTS'].includes(agreement.status)) {
    const deptAck = agreement.acknowledgements?.some((a: any) => String(a.partyOrgId) === String(pilot.organisationId));
    const startupAck = agreement.acknowledgements?.some((a: any) => String(a.partyOrgId) === String(pilot.startupOrgId));
    if (!deptAck) return { owner: 'Department officer', text: 'Acknowledge the agreement version in the app', link: `/pilots/${pilot._id}/agreement` };
    if (!startupAck) return { owner: 'Selected startup', text: 'Acknowledge the agreement version in the app', link: `/pilots/${pilot._id}/agreement` };
    const areas = new Set((agreement.reviews ?? []).map((r: any) => r.area));
    if (!['RISK', 'CLAUSES', 'DATA_ACCESS'].every((a) => areas.has(a))) return { owner: 'Department officer or validator', text: 'Record the risk, clauses and data access reviews', link: `/pilots/${pilot._id}/agreement` };
    return { owner: 'Department officer', text: 'Activate the pilot after both acknowledgements and reviews', link: `/pilots/${pilot._id}/agreement` };
  }
  if (role === 'STARTUP_MEMBER') {
    if (focusView && !focusView.claimCount) return { owner: 'Startup', text: 'Upload the first claim file', link: `/pilots/${pilot._id}/evidence` };
    if (focusView?.assessment?.pass === false) return { owner: 'Startup', text: `Add evidence for ${focusView.assessment.shortfall ?? 'the missing'} distinct on-time pickups and resubmit`, link: `/pilots/${pilot._id}/evidence` };
    if (focusView && !focusView.certificateAccepted) return { owner: 'Startup', text: 'Upload the milestone certificate', link: `/pilots/${pilot._id}/finance` };
    const financeOb = obligations.find((o: any) => String(o.ownerOrgId) === String(pilot.startupOrgId));
    if (financeOb) return { owner: 'Startup', text: financeOb.title, link: `/pilots/${pilot._id}/obligations` };
  }
  if (role === 'VALIDATOR') {
    if (focusView?.assessment && !focusView.signedOff) return { owner: 'Independent validator', text: 'Review and sign the current assessment', link: `/pilots/${pilot._id}/validation` };
  }
  if (role === 'FINANCE') {
    if (focusView?.financeReview) return { owner: 'Finance reviewer', text: `Decide finance review (${focusView.financeReview.status})`, link: `/finance/reviews/${focusView.financeReview.id}` };
  }
  if (role === 'OFFICER') {
    const missingCert = focusView && !focusView.certificateAccepted;
    if (!validators.length) return { owner: 'Department officer', text: 'Assign an independent validator for this pilot', link: `/pilots/${pilot._id}/validation` };
    if (missingCert && focusView?.assessment?.pass) return { owner: 'Startup', text: 'Startup supplies the milestone certificate', link: `/pilots/${pilot._id}/finance` };
    if (focusView?.assessment?.pass && !focusView.signedOff) return { owner: 'Independent validator', text: 'Independent validator checks the current evidence', link: `/pilots/${pilot._id}/validation` };
    if (allSigned && !decisionsFinal(input)) return { owner: 'Department officer', text: 'Clear the remaining site permissions or record an expansion decision', link: `/pilots/${pilot._id}/expansion` };
  }
  return { owner: 'All parties', text: 'No action is owed right now. Check the timeline for the record.', link: `/pilots/${pilot._id}/timeline` };
}
function decisionsFinal(input: any): boolean {
  return Boolean(input.decisions?.expansion && ['READY_FOR_REVIEW', 'STOPPED', 'EXTENDED', 'RECOMMENDED'].includes(input.decisions.expansion.status)) && input.clearedSites === input.totalSites;
}

// ----------------------------- Timeline, exports, reason report -----------------------------

export async function pilotTimeline(pilotId: string, userId: string) {
  const ctx = await loadPilotForUser(pilotId, userId);
  const { pilot } = ctx;
  const agreements = await PilotAgreement.find({ pilotId: pilot._id }).lean();
  const milestones = await Milestone.find({ pilotId: pilot._id }).lean();
  const milestoneIds = milestones.map((m: any) => m._id);
  const claims = await ClaimVersion.find({ pilotId: pilot._id }).lean();
  const assessments = await Assessment.find({ pilotId: pilot._id }).lean();
  const validations = await Validation.find({ pilotId: pilot._id }).lean();
  const reviews = await PaymentReview.find({ pilotId: pilot._id }).lean();
  const obligations = await Obligation.find({ pilotId: pilot._id }).lean();
  const decisions = await ExpansionDecision.find({ pilotId: pilot._id }).lean();
  const docs = await MilestoneDocument.find({ pilotId: pilot._id }).lean();
  const refs = await ReferenceVersion.find({ pilotId: pilot._id }).lean();
  const ids = [
    String(pilot._id), ...agreements.map((a: any) => String(a._id)), ...milestoneIds.map(String), ...claims.map((c: any) => String(c._id)),
    ...assessments.map((a: any) => String(a._id)), ...validations.map((v: any) => String(v._id)), ...reviews.map((r: any) => String(r._id)),
    ...obligations.map((o: any) => String(o._id)), ...decisions.map((d: any) => String(d._id)), ...docs.map((d: any) => String(d._id)), ...refs.map((r: any) => String(r._id))
  ];
  const events = await AuditEvent.find({ $or: [{ entityId: { $in: ids } }, { 'metadata.pilotId': String(pilot._id) }] }).sort({ at: 1 }).lean();
  const linkFor = (e: any) => {
    switch (e.entityType) {
      case 'ClaimVersion': case 'Assessment': return `/pilots/${String(pilot._id)}/evidence`;
      case 'PilotAgreement': return `/pilots/${String(pilot._id)}/agreement`;
      case 'ReferenceVersion': return `/pilots/${String(pilot._id)}/evidence`;
      case 'MilestoneDocument': case 'PaymentReview': return `/pilots/${String(pilot._id)}/finance`;
      case 'Obligation': case 'SiteClearance': return `/pilots/${String(pilot._id)}/obligations`;
      case 'ExpansionDecision': return `/pilots/${String(pilot._id)}/expansion`;
      case 'Validation': return `/pilots/${String(pilot._id)}/validation`;
      default: return `/pilots/${String(pilot._id)}`;
    }
  };
  return {
    pilot: { id: String(pilot._id), code: pilot.code, title: pilot.title },
    events: events.map((e: any) => ({
      id: String(e._id), at: e.at, actorName: e.actorName, actorRole: e.actorRole, action: e.action,
      entityType: e.entityType, entityId: e.entityId, beforeStatus: e.beforeStatus, afterStatus: e.afterStatus,
      reason: e.reason, versions: e.versions, link: linkFor(e), requestId: e.requestId
    })),
    versions: {
      agreements: agreements.map((a: any) => ({ id: String(a._id), version: a.version, status: a.status, acks: (a.acknowledgements ?? []).length })),
      references: refs.map((r: any) => ({ id: String(r._id), kind: r.kind, version: r.version, rowCount: r.rowCount, digest: r.digest, uploadedAt: r.uploadedAt })),
      claims: claims.map((c: any) => ({ id: String(c._id), version: c.version, digest: c.digest, uploadedAt: c.uploadedAt, reason: c.reason })),
      assessments: assessments.map((a: any) => ({ id: String(a._id), status: a.status, isCurrent: a.isCurrent, claimVersionId: String(a.claimVersionId), createdAt: a.createdAt }))
    },
    note: 'The replay shows entries as they were recorded. Corrections and disputes add new entries and never overwrite an earlier entry.'
  };
}

export async function buildHandoverRecord(pilotId: string, userId: string) {
  const ctx = await loadPilotForUser(pilotId, userId);
  const { pilot, roles } = ctx;
  const round: any = await Round.findById(pilot.roundId).lean();
  const agreement: any = await PilotAgreement.findOne({ pilotId: pilot._id }).sort({ version: -1 }).lean();
  const selection: any = await Selection.findOne({ roundId: pilot.roundId }).lean();
  const bid: any = await Bid.findById(pilot.selectedBidId).lean();
  const startup = await Organisation.findById(pilot.startupOrgId).lean();
  const dept = await Organisation.findById(pilot.organisationId).lean();
  const milestones = await Milestone.find({ pilotId: pilot._id }).sort({ createdAt: 1 }).lean();
  const assessments = await Assessment.find({ pilotId: pilot._id }).sort({ createdAt: 1 }).lean();
  const validations = await Validation.find({ pilotId: pilot._id }).sort({ signedAt: 1 }).lean();
  const obligations = await Obligation.find({ pilotId: pilot._id }).lean();
  const clearances = await SiteClearance.find({ pilotId: pilot._id }).sort({ siteKey: 1 }).lean();
  const decisions = await ExpansionDecision.find({ pilotId: pilot._id }).sort({ createdAt: 1 }).lean();
  const reviews = await PaymentReview.find({ pilotId: pilot._id }).lean();
  const docs = await MilestoneDocument.find({ pilotId: pilot._id }).lean();
  const currentAssessment: any = assessments.find((a: any) => a.isCurrent) ?? assessments[assessments.length - 1] ?? null;
  const currentReview: any = reviews[0] ?? null;
  const latestExpansion: any = decisions[decisions.length - 1] ?? null;
  const isStartup = roles[0] === 'STARTUP_MEMBER';
  const isFinance = roles[0] === 'FINANCE';
  const rubric = round?.termSnapshot?.weights ?? round?.weights ?? { quality: 50, rollout: 30, costValue: 20 };
  const recommended = latestExpansion?.decision === 'RECOMMEND_WIDER_PROCUREMENT' ? 'Competitive procurement or marketplace assessment after human review (connectors are manual in this prototype)' : latestExpansion?.decision === 'EXTEND_TRIAL' ? 'Extended trial under a new authorised agreement version' : latestExpansion?.decision === 'STOP' ? 'Stop and close the trial' : 'Further human review before any wider procurement step';
  const selectionRationale = selection ? {
    decision: selection.decision, reason: isStartup ? 'Selection recorded by the department.' : selection.reason,
    exceptionalRationale: !isStartup ? selection.exceptionalRationale ?? '' : undefined, decidedAt: selection.decidedAt
  } : null;
  const record = {
    format: 'PilotDocket procurement handover record v1',
    notice: PRODUCT.demoNotice,
    decisionId: `${pilot.code}-HANDOVER`,
    generatedAt: new Date().toISOString(),
    generatedForRole: roles[0],
    pilot: { id: String(pilot._id), code: pilot.code, title: pilot.title, status: pilot.status, amountPaise: pilot.amountPaise, amountINR: pilot.amountPaise / 100, startAt: pilot.startAt, endAt: pilot.endAt, trialDays: pilot.trialDays, measureMode: pilot.measureMode, targetPercent: pilot.targetPercent, metric: pilot.metric },
    parties: { department: dept?.name ?? '', startup: startup?.name ?? '' },
    scopeAndVersion: { roundCode: round?.code, roundVersion: round?.version, agreementVersion: agreement?.version, closeAt: round?.closeAt, scope: round?.scope, outcome: round?.outcome },
    publishedRubric: { weights: rubric, tieProcess: round?.tieProcess, rubricVersion: 'round-v' + (round?.version ?? 1), criteria: [{ key: 'quality', label: 'Technical delivery' }, { key: 'rollout', label: 'Rollout' }, { key: 'costValue', label: 'Cost value (higher is better)' }] },
    selection: selectionRationale,
    bid: { alias: bid?.alias ?? '', version: bid?.version ?? null, receiptNumber: bid?.receiptNumber ?? '', submittedAt: bid?.submittedAt ?? null },
    results: currentAssessment ? {
      mode: currentAssessment.result?.mode, status: currentAssessment.status, pass: currentAssessment.result?.pass ?? null,
      matched: isFinance ? currentAssessment.result?.matchedCount : (isStartup || roles[0] === 'OFFICER' || roles[0] === 'VALIDATOR') ? currentAssessment.result?.matchedCount : null,
      total: currentAssessment.result?.total, required: currentAssessment.result?.required, shortfall: currentAssessment.result?.shortfall,
      duplicates: currentAssessment.result?.duplicateCount, unmatched: currentAssessment.result?.unmatchedCount,
      flags: (currentAssessment.result?.flags ?? []).map((f: any) => ({ line: f.line, pickup_id: f.id, reason: f.reason })),
      arithmetic: currentAssessment.result?.arithmetic ?? null, observed: currentAssessment.result?.observed ?? null,
      exceptions: currentAssessment.result?.flags?.length ? `${currentAssessment.result.flags.length} line-level exceptions recorded` : 'No exceptions on the current assessment',
      diff: currentAssessment.diff ?? null
    } : null,
    validation: validations.length ? validations.map((v: any) => ({ decision: v.decision, evidenceVersion: v.evidenceVersion, signedAt: v.signedAt, reason: v.reason, validatorUserId: isStartup ? undefined : String(v.validatorUserId) })) : [],
    obligations: obligations.map((o: any) => ({ title: o.title, category: o.category, impact: o.impact, ownerOrgId: String(o.ownerOrgId), responsiblePerson: o.responsiblePerson, status: o.status, dueAt: o.dueAt, evidenceRef: o.evidenceRef, dispute: o.dispute, resolution: o.resolution, startDay: o.startDay, endDay: o.endDay })),
    approvals: {
      acknowledgements: (agreement?.acknowledgements ?? []).map((a: any) => ({ role: a.role, version: a.version, acknowledgedAt: a.acknowledgedAt, label: a.label })),
      agreementReviews: (agreement?.reviews ?? []).map((r: any) => ({ area: r.area, role: r.role, reviewedAt: r.reviewedAt })),
      validationSignOffs: validations.filter((v: any) => v.decision === 'SIGN_OFF').length,
      selectionIndependentApproval: !isStartup && selection?.independentApproverId ? 'Recorded' : undefined
    },
    remainingRisks: [
      round?.riskPrompts ?? 'Data access, source log availability and site permission delays are recorded in the risk register.',
      'Free-text proposals are not guaranteed anonymous; identity-leak reports trigger recusal and review.',
      'A missing city log is unverified and never proof of startup misconduct; a human field check decides disputes.'
    ],
    budget: { approvedPaise: pilot.amountPaise, approvedINR: pilot.amountPaise / 100, milestones: milestones.map((m: any) => ({ key: m.key, title: m.title, amountPaise: m.amountPaise, status: m.status })), financeReview: currentReview ? { status: currentReview.status, amountPaise: currentReview.amountPaise, settlement: currentReview.settlement ?? null } : null, certificate: docs.map((d: any) => ({ version: d.version, status: d.status })) },
    ipDataConditions: agreement ? { allowedData: agreement.terms?.allowedData, retentionAndDeletion: agreement.terms?.retentionAndDeletion, priorIP: agreement.terms?.priorIP, newIP: agreement.terms?.newIP, exitAndReuse: agreement.terms?.exitAndReuse, correctionRights: agreement.terms?.correctionRights } : null,
    expansion: { clearances: clearances.map((c: any) => ({ site: c.label, cleared: c.cleared, evidenceRef: c.evidenceRef })), cleared: clearances.filter((c: any) => c.cleared).length, total: clearances.length, decision: latestExpansion ? { decision: latestExpansion.decision, reason: latestExpansion.reason, cost: latestExpansion.cost, risk: latestExpansion.risk, capacity: latestExpansion.capacity, remainingApprovals: latestExpansion.remainingApprovals, decidedAt: latestExpansion.createdAt } : null },
    recommendedNextProcess: recommended,
    owner: dept?.name ?? 'Department officer',
    externalConnectors: { gem: 'Manual review; not configured', startupRegistry: 'Manual review; not configured' }
  };
  if (isFinance) record.publishedRubric = { weights: rubric, rubricVersion: 'round-v' + (round?.version ?? 1), criteria: record.publishedRubric.criteria } as any;
  return record;
}

export async function handoverPdf(record: any): Promise<Buffer> {
  const sections: any[] = [
    { heading: '1. Decision identity and parties', paragraphs: [`Decision ID: ${record.decisionId}`, `Pilot: ${record.pilot.code} · ${record.pilot.title} (${record.pilot.status})`, `Department: ${record.parties.department}`, `Selected startup: ${record.parties.startup}`, `Round: ${record.scopeAndVersion.roundCode} v${record.scopeAndVersion.roundVersion} · Agreement v${record.scopeAndVersion.agreementVersion ?? '-'}`, `Trial: ${record.pilot.trialDays} days · Agreed amount ${formatINRFromPaise(record.pilot.amountPaise)}`] },
    { heading: '2. Scope and published terms', paragraphs: [`Outcome: ${record.scopeAndVersion.outcome ?? ''}`, `Scope: ${record.scopeAndVersion.scope ?? ''}`, `Closing time: ${record.scopeAndVersion.closeAt ? new Date(record.scopeAndVersion.closeAt).toISOString() : ''}`] },
    { heading: '3. Published rubric', table: { headers: ['Criterion', 'Weight'], rows: record.publishedRubric.criteria.map((c: any) => [`${c.label} (${c.key})`, `${record.publishedRubric.weights[c.key]}%`]) }, paragraphs: [`Tie process: ${record.publishedRubric.tieProcess ?? ''}`, `Rubric version: ${record.publishedRubric.rubricVersion}`] },
    { heading: '4. Selection rationale', paragraphs: [record.selection ? `Decision: ${record.selection.decision}. Reason: ${record.selection.reason}${record.selection.exceptionalRationale ? ' · Exceptional rationale: ' + record.selection.exceptionalRationale : ''}` : 'No selection recorded.', `Selected bid: ${record.bid.alias} v${record.bid.version} · Receipt ${record.bid.receiptNumber}`] },
    { heading: '5. Trial results and exceptions', paragraphs: record.results ? [`Assessment status: ${record.results.status}`, record.results.arithmetic ? `Arithmetic: ${record.results.arithmetic}` : `Matched ${record.results.matched ?? '-'} of ${record.results.total ?? '-'}; required ${record.results.required ?? '-'}; duplicates ${record.results.duplicates ?? 0}; unmatched ${record.results.unmatched ?? 0}.`, record.results.exceptions] : ['No assessment on record.'], table: record.results?.flags?.length ? { headers: ['Line', 'Pickup ID', 'Reason'], rows: record.results.flags.map((f: any) => [f.line, f.pickup_id, f.reason]) } : undefined },
    { heading: '6. Independent validation', table: record.validation.length ? { headers: ['Decision', 'Evidence v', 'Signed at', 'Reason'], rows: record.validation.map((v: any) => [v.decision, v.evidenceVersion, v.signedAt ? new Date(v.signedAt).toISOString() : '', v.reason]) } : undefined, paragraphs: record.validation.length ? undefined : ['No validation recorded yet.'] },
    { heading: '7. Obligations and accountability', table: record.obligations.length ? { headers: ['Task', 'Category', 'Impact', 'Owner org', 'Status', 'Due'], rows: record.obligations.map((o: any) => [o.title, o.category, o.impact, o.ownerOrgId, o.status, o.dueAt ? new Date(o.dueAt).toISOString().slice(0, 16).replace('T', ' ') : '']) } : undefined, paragraphs: record.obligations.length ? undefined : ['No obligations recorded.'] },
    { heading: '8. Budget, milestones and finance', paragraphs: [`Approved ceiling: ${formatINRFromPaise(record.budget.approvedPaise)}`, `Milestones: ${record.budget.milestones.map((m: any) => `${m.key} ${m.title} ${formatINRFromPaise(m.amountPaise)} (${m.status})`).join('; ')}`, `Finance review: ${record.budget.financeReview ? record.budget.financeReview.status + (record.budget.financeReview.settlement ? ' · Simulated settlement ' + record.budget.financeReview.settlement.reference : '') : 'Not queued'}`, `Certificate versions: ${record.budget.certificate.length ? record.budget.certificate.map((c: any) => 'v' + c.version + ' ' + c.status).join(', ') : 'None'}`] },
    { heading: '9. IP and data conditions', paragraphs: record.ipDataConditions ? [`Allowed data: ${record.ipDataConditions.allowedData}`, `Retention and deletion: ${record.ipDataConditions.retentionAndDeletion}`, `Prior IP: ${record.ipDataConditions.priorIP}`, `New IP: ${record.ipDataConditions.newIP}`, `Exit and reuse: ${record.ipDataConditions.exitAndReuse}`] : ['Agreement terms are not recorded.'] },
    { heading: '10. Expansion readiness', table: record.expansion.clearances.length ? { headers: ['Site', 'Cleared', 'Evidence'], rows: record.expansion.clearances.map((c: any) => [c.site, c.cleared ? 'Yes' : 'No', c.evidenceRef ?? '']) } : undefined, paragraphs: [`Cleared sites: ${record.expansion.cleared} of ${record.expansion.total}`, record.expansion.decision ? `Decision: ${record.expansion.decision.decision}. Reason: ${record.expansion.decision.reason}. Cost: ${record.expansion.decision.cost || '-'}; risk: ${record.expansion.decision.risk || '-'}; capacity: ${record.expansion.decision.capacity || '-'}; remaining approvals: ${record.expansion.decision.remainingApprovals || '-'}` : 'No expansion decision recorded yet. Missing site permissions do not block finance review of an earned milestone.'] },
    { heading: '11. Remaining risks, next process and owner', bullets: record.remainingRisks, paragraphs: [`Recommended next process: ${record.recommendedNextProcess}`, `Owner: ${record.owner}`, `Live GeM connector: ${record.externalConnectors.gem}`, `Startup registry connector: ${record.externalConnectors.startupRegistry}`, 'This record awards no purchase order and implies no statutory eligibility.'] }
  ];
  return buildPdf({ title: 'Procurement handover record', subtitle: `${record.pilot.code} · ${record.pilot.title}`, meta: [`Decision ID: ${record.decisionId}`, `Generated: ${record.generatedAt}`, `View: ${record.generatedForRole}`, PRODUCT.supportedTruth], sections });
}

export async function entityAccessForFile(file: any, userId: string) {
  // Determine access to private files by role, organisation, assignment and purpose.
  const memberships = await membershipsOf(userId);
  const hasOrgRole = (orgId: string, role: string) => memberships.some((m) => String(m.organisationId) === String(orgId) && m.role === role);
  const user = await User.findById(userId).lean();
  if (!file) return { allowed: false };
  if (String(file.ownerUserId) === String(userId)) return { allowed: true };
  if (file.purpose === 'CHALLENGE_PUBLIC') {
    const round = await Round.findOne({ publicFileIds: file._id, status: { $in: ['OPEN', 'CLOSED', 'EVALUATING', 'DECIDED'] } }).lean();
    if (round) return { allowed: true, public: true };
  }
  if (user?.platformAdmin && ['VERIFICATION_DOC', 'CHALLENGE_PUBLIC'].includes(file.purpose)) return { allowed: true };
  // Find linked pilot from file purpose collections.
  let pilot: any = null;
  if (['CLAIM_CSV', 'CLAIM_METRIC'].includes(file.purpose)) {
    const claim = await ClaimVersion.findOne({ fileId: file._id }).lean();
    if (claim) pilot = await Pilot.findById(claim.pilotId).lean();
  } else if (['REFERENCE_SCHEDULE', 'REFERENCE_MUNICIPAL_LOG'].includes(file.purpose)) {
    const ref = await ReferenceVersion.findOne({ fileId: file._id }).lean();
    if (ref) pilot = await Pilot.findById(ref.pilotId).lean();
  } else if (file.purpose === 'MILESTONE_DOC') {
    const doc = await MilestoneDocument.findOne({ fileId: file._id }).lean();
    if (doc) pilot = await Pilot.findById(doc.pilotId).lean();
  }
  if (pilot) {
    if (hasOrgRole(String(pilot.organisationId), 'OFFICER')) return { allowed: true };
    if (hasOrgRole(String(pilot.startupOrgId), 'STARTUP_MEMBER')) return { allowed: String(pilot.startupOrgId) === String(file.organisationId) && file.purpose !== 'REFERENCE_SCHEDULE' && file.purpose !== 'REFERENCE_MUNICIPAL_LOG' && file.purpose !== 'CHALLENGE_PUBLIC' };
    if (hasOrgRole(String(pilot.organisationId), 'FINANCE') && file.purpose === 'MILESTONE_DOC') return { allowed: true };
    if (hasOrgRole(String(pilot.organisationId), 'VALIDATOR')) {
      const a = await Assignment.findOne({ pilotId: pilot._id, reviewerUserId: userId, stage: 'VALIDATOR', status: { $ne: 'RECUSED' } }).lean();
      if (a && a.conflictDeclared && !a.hasConflict && ['CLAIM_CSV', 'CLAIM_METRIC', 'REFERENCE_SCHEDULE', 'REFERENCE_MUNICIPAL_LOG', 'MILESTONE_DOC'].includes(file.purpose)) return { allowed: true };
    }
    if (hasOrgRole(String(pilot.organisationId), 'EXPERT')) return { allowed: false }; // Experts never receive original attachments.
  }
  if (file.purpose === 'CHALLENGE_PUBLIC') {
    const org = file.organisationId ? await Organisation.findById(file.organisationId).lean() : null;
    if (org && hasOrgRole(String(org._id), 'OFFICER')) return { allowed: true };
  }
  if (file.purpose === 'VERIFICATION_DOC' && String(file.ownerUserId) === String(userId)) return { allowed: true };
  return { allowed: false };
}

export async function reasonReport(assessmentId: string, userId: string, format: 'json' | 'csv' | 'pdf') {
  const assessment: any = await Assessment.findById(assessmentId).lean();
  if (!assessment) throw err.notFound('Assessment not found');
  const ctx = await loadPilotForUser(String(assessment.pilotId), userId);
  const pilot = ctx.pilot;
  const milestone = await Milestone.findById(assessment.milestoneId).lean();
  const claim = await ClaimVersion.findById(assessment.claimVersionId).lean();
  const refs = await latestRefs(String(pilot._id));
  const result = assessment.result ?? {};
  const record = {
    pilotCode: pilot.code, milestone: milestone?.key ?? '', assessmentId: String(assessment._id), status: assessment.status,
    claimVersion: (claim as any)?.version ?? null, targetPercent: result.targetPercent ?? pilot.targetPercent, mode: result.mode,
    matchedCount: result.matchedCount, required: result.required, total: result.total, shortfall: result.shortfall,
    duplicates: result.duplicateCount, unmatched: result.unmatchedCount, pass: result.pass,
    arithmetic: result.arithmetic ?? null,
    scheduleVersion: refs.schedule?.version ?? null, municipalVersion: refs.municipal?.version ?? null,
    flags: result.flags ?? [], diff: assessment.diff ?? null,
    notice: PRODUCT.demoNotice
  };
  if (format === 'json') return { contentType: 'application/json', filename: `${pilot.code}-assessment-${String(assessment._id).slice(-6)}.json`, body: Buffer.from(JSON.stringify(record, null, 2)) };
  if (format === 'csv') {
    const rows = (record.flags ?? []).map((f: any) => [f.line, f.id, f.reason]);
    rows.push(['summary', 'matched', record.matchedCount], ['summary', 'required', record.required], ['summary', 'total', record.total], ['summary', 'pass', record.pass]);
    const csv = buildCsv(['line', 'pickup_id_or_key', 'reason_or_value'], rows);
    return { contentType: 'text/csv', filename: `${pilot.code}-reason-report.csv`, body: Buffer.from(csv, 'utf8') };
  }
  const pdf = await buildPdf({
    title: 'Assessment reason report', subtitle: `${pilot.code} · ${pilot.title}`, meta: [`Assessment ${record.assessmentId}`, `Claim version ${record.claimVersion}`, `Schedule v${record.scheduleVersion} · Municipal log v${record.municipalVersion ?? 'not supplied'}`],
    sections: [
      { heading: 'Result summary', paragraphs: record.mode === 'REVIEWED_METRIC' ? [`Observed ${result.observed} ${result.unit ?? ''}; target ${result.operator ?? ''} ${result.target} ${result.unit ?? ''}.`, `Arithmetic: ${record.arithmetic ?? ''}`, `Pass: ${record.pass ? 'Yes, awaiting independent confirmation' : 'No'}`] : [`${record.matchedCount} of ${record.total} verified · ${record.shortfall > 0 ? `${record.shortfall} short of target` : 'target met'} (target ${record.targetPercent}%).`, `Rows in claim: ${result.rows ?? 0}; duplicates (repeats): ${record.duplicates}; unmatched issues: ${record.unmatched}.`, `Pass: ${record.pass ? 'Yes' : 'No'}. The denominator is the fixed schedule size. Equality with the due time counts as on time.`] },
      { heading: 'Line-level exceptions', table: record.flags.length ? { headers: ['Line', 'Pickup ID', 'Reason'], rows: record.flags.map((f: any) => [f.line, f.id, f.reason]) } : undefined, paragraphs: record.flags.length ? undefined : ['No line-level exceptions on this assessment.'] },
      { heading: 'Changes from the previous version', paragraphs: record.diff ? [`Added IDs: ${record.diff.added.join(', ') || 'none'}`, `Removed IDs: ${record.diff.removed.join(', ') || 'none'}`] : ['No previous assessment to compare.'] }
    ]
  });
  return { contentType: 'application/pdf', filename: `${pilot.code}-reason-report.pdf`, body: pdf };
}

export { formatINRFromPaise, enqueueOutbox };
