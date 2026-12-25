import { z } from 'zod';
import { stressTestContract, validateWeights } from '@pilotdocket/domain';
import { models } from '../models.js';
import { config } from '../config.js';
import { draftChallengeWithGemini, isGeminiConfigured } from '../gemini.js';
import { err, AppError } from '../errors.js';
import { getBusinessNow } from '../clock.js';
import { runTransaction } from '../db.js';
import { recordAudit, notifyOrganisationRole, enqueueOutbox } from '../audit.js';
import { loadProfiles, weightsOf, computeImpact } from './discovery.js';

const { Challenge, Round, Organisation, Membership, ResearchList, ApplicationInvitation, Clarification, Bid, User, StartupProfile, AuditEvent } = models;

export function slugify(value: string): string {
  return value.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'challenge';
}

export async function uniqueSlug(title: string, excludeId?: string): Promise<string> {
  const base = slugify(title);
  let candidate = base;
  let n = 2;
  while (true) {
    const existing = await Challenge.findOne({ slug: candidate, ...(excludeId ? { _id: { $ne: excludeId } } : {}) }).lean();
    if (!existing) return candidate;
    candidate = `${base}-${n++}`;
  }
}

export async function nextRoundCode(orgId: string): Promise<{ code: string; seq: number; prefix: string }> {
  const org = await Organisation.findById(orgId).lean();
  const first = String(org?.name ?? 'PIL').replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase() || 'PIL';
  const prefix = first.padEnd(3, 'X');
  const count = await Round.countDocuments({ organisationId: orgId });
  const seq = count + 1;
  return { code: `${prefix}-${String(seq).padStart(2, '0')}`, seq, prefix };
}

export const milestoneInputSchema = z.object({
  key: z.string().trim().regex(/^[A-Z0-9]{1,6}$/).default('M1'),
  title: z.string().trim().min(2).max(160),
  amountINR: z.number().positive().max(1_000_000_000),
  measureMode: z.enum(['ON_TIME_PICKUPS', 'REVIEWED_METRIC']).optional(),
  unit: z.string().trim().max(40).optional(),
  baseline: z.number().nullable().optional(),
  target: z.number().nullable().optional(),
  operator: z.enum(['>=', '<=']).optional(),
  source: z.string().trim().max(200).optional(),
  observed: z.number().nullable().optional(),
  validatorUserId: z.string().nullable().optional(),
  paymentConditions: z.string().trim().max(1000).default(''),
  evidenceRequirements: z.string().trim().max(1000).default(''),
  dueAt: z.string().datetime({ offset: true }).nullable().optional()
});

export const metricInputSchema = z.object({
  unit: z.string().trim().min(1).max(40),
  baseline: z.number().nullable().optional(),
  target: z.number(),
  operator: z.enum(['>=', '<=']),
  source: z.string().trim().min(2).max(200),
  observed: z.number().nullable().optional(),
  sampleSize: z.number().int().nonnegative().nullable().optional()
});

export const roundFieldsSchema = z.object({
  title: z.string().trim().min(5).max(250),
  outcome: z.string().trim().min(10).max(500),
  sector: z.string().trim().min(2).max(80),
  geography: z.string().trim().min(2).max(120),
  stage: z.string().trim().min(2).max(80),
  currentIssue: z.string().trim().max(2000).default(''),
  baseline: z.string().trim().max(1000).default(''),
  baselineUnavailableReason: z.string().trim().max(500).default(''),
  responsibleOfficer: z.string().trim().min(2).max(160),
  visibility: z.enum(['PUBLIC']).default('PUBLIC'),
  tags: z.array(z.string().trim().regex(/^[a-z0-9-]{1,25}$/)).min(1).max(8),
  trialDays: z.number().int().min(1).max(365),
  scope: z.string().trim().min(10).max(4000),
  budgetINR: z.number().positive().max(1_000_000_000),
  milestones: z.array(milestoneInputSchema).max(20).default([]),
  targetPercent: z.number().positive().max(100),
  closeAt: z.string().datetime({ offset: true }),
  trialStartAt: z.string().datetime({ offset: true }),
  correctionWindowDays: z.number().int().min(1).max(30).default(7),
  weights: z.object({ quality: z.number().int().min(0).max(100), rollout: z.number().int().min(0).max(100), costValue: z.number().int().min(0).max(100) }),
  eligibility: z.object({ minTurnoverLakh: z.number().int().min(0).max(100000), minYears: z.number().int().min(0).max(100), requireVerified: z.literal(true).default(true), requireFieldReady: z.literal(true).default(true) }),
  eligibilityRationale: z.string().trim().max(1000).default(''),
  discretionaryApproval: z.object({ approvedBy: z.string().optional(), policyRef: z.string().optional(), reason: z.string().trim().min(5).max(500) }).nullable().optional(),
  measurementMode: z.enum(['ON_TIME_PICKUPS', 'REVIEWED_METRIC']).default('ON_TIME_PICKUPS'),
  metric: metricInputSchema.nullable().optional(),
  measurementFormula: z.string().trim().max(1500).default(''),
  evidenceSource: z.string().trim().max(1000).default(''),
  reviewerPlan: z.array(z.string().min(1)).default([]),
  reviewerPlanNote: z.string().trim().max(1000).default(''),
  tieProcess: z.string().trim().min(5).max(1000),
  dataIpTerms: z.string().trim().min(5).max(4000),
  security: z.string().trim().min(5).max(4000),
  riskPrompts: z.string().trim().max(2000).default(''),
  publicFileIds: z.array(z.string()).max(10).default([])
});

export type RoundFields = z.infer<typeof roundFieldsSchema>;

export function roundToApi(round: any) {
  return {
    id: String(round._id),
    challengeId: String(round.challengeId),
    organisationId: String(round.organisationId),
    version: round.version,
    code: round.code,
    status: round.status,
    title: round.title,
    outcome: round.outcome,
    sector: round.sector,
    geography: round.geography,
    stage: round.stage,
    currentIssue: round.currentIssue,
    baseline: round.baseline,
    baselineUnavailableReason: round.baselineUnavailableReason,
    responsibleOfficer: round.responsibleOfficer,
    visibility: round.visibility,
    tags: round.tags,
    trialDays: round.trialDays,
    scope: round.scope,
    budgetPaise: round.budgetPaise,
    budgetINR: (round.budgetPaise ?? 0) / 100,
    milestones: (round.milestones ?? []).map((m: any) => ({
      ...m, amountINR: (m.amountPaise ?? 0) / 100
    })),
    targetPercent: round.targetPercent,
    closeAt: round.closeAt,
    trialStartAt: round.trialStartAt,
    correctionWindowDays: round.correctionWindowDays,
    weights: round.weights,
    eligibility: round.eligibility,
    eligibilityRationale: round.eligibilityRationale,
    discretionaryApproval: round.discretionaryApproval,
    measurementMode: round.measurementMode,
    metric: round.metric,
    measurementFormula: round.measurementFormula,
    evidenceSource: round.evidenceSource,
    reviewerPlan: (round.reviewerPlan ?? []).map(String),
    reviewerPlanNote: round.reviewerPlanNote,
    tieProcess: round.tieProcess,
    dataIpTerms: round.dataIpTerms,
    security: round.security,
    riskPrompts: round.riskPrompts,
    publicFileIds: (round.publicFileIds ?? []).map(String),
    savedListId: round.savedListId ? String(round.savedListId) : null,
    publishedAt: round.publishedAt,
    closedAt: round.closedAt,
    lockVersion: round.lockVersion,
    createdAt: round.createdAt,
    updatedAt: round.updatedAt
  };
}

function normaliseMilestoneInput(m: z.infer<typeof milestoneInputSchema>, idx: number, defaultMode: string) {
  return {
    key: m.key || `M${idx + 1}`,
    title: m.title,
    amountPaise: Math.round(m.amountINR * 100),
    measureMode: m.measureMode ?? defaultMode,
    unit: m.unit ?? (defaultMode === 'ON_TIME_PICKUPS' ? 'percent' : ''),
    baseline: m.baseline ?? null,
    target: m.target ?? null,
    operator: m.operator ?? '>=',
    source: m.source ?? '',
    observed: m.observed ?? null,
    validatorUserId: m.validatorUserId ?? null,
    paymentConditions: m.paymentConditions ?? '',
    evidenceRequirements: m.evidenceRequirements ?? '',
    dueAt: m.dueAt ? new Date(m.dueAt) : null
  };
}

export async function applyRoundPatch(round: any, input: Record<string, any>, opts: { publish?: boolean } = {}) {
  const next = { ...roundToApi(round), ...input } as any;
  // Convert rupee inputs once to integer paise.
  if (input.budgetINR !== undefined) next.budgetPaise = Math.round(Number(input.budgetINR) * 100);
  if (input.milestones !== undefined) next.milestones = input.milestones;
  const mergedMilestones = (next.milestones ?? []).map((m: any, i: number) => normaliseMilestoneInput({
    ...m,
    amountINR: m.amountINR !== undefined ? m.amountINR : (m.amountPaise ?? 0) / 100
  } as any, i, next.measurementMode ?? 'ON_TIME_PICKUPS'));
  if (mergedMilestones.length === 0 && next.budgetPaise > 0 && (opts.publish || input.milestones !== undefined || input.budgetINR !== undefined)) {
    mergedMilestones.push(normaliseMilestoneInput({
      key: 'M1', title: 'Milestone M1', amountINR: next.budgetPaise / 100, paymentConditions: 'Payable after an independently signed passing result and accepted milestone certificate.', evidenceRequirements: 'Claim file, fixed schedule, municipal log, milestone certificate, independent validation.'
    } as any, 0, next.measurementMode ?? 'ON_TIME_PICKUPS'));
  }
  if (input.closeAt !== undefined) next.closeAt = new Date(input.closeAt);
  if (input.trialStartAt !== undefined) next.trialStartAt = new Date(input.trialStartAt);
  if (input.publicFileIds !== undefined) next.publicFileIds = input.publicFileIds;
  if (input.reviewerPlan !== undefined) next.reviewerPlan = input.reviewerPlan;
  if (input.tags !== undefined) next.tags = [...new Set(input.tags)];
  const update: Record<string, any> = {};
  const keys = ['title', 'outcome', 'sector', 'geography', 'stage', 'currentIssue', 'baseline', 'baselineUnavailableReason', 'responsibleOfficer', 'visibility', 'tags', 'trialDays', 'scope', 'budgetPaise', 'milestones', 'targetPercent', 'closeAt', 'trialStartAt', 'correctionWindowDays', 'weights', 'eligibility', 'eligibilityRationale', 'discretionaryApproval', 'measurementMode', 'metric', 'measurementFormula', 'evidenceSource', 'reviewerPlan', 'reviewerPlanNote', 'tieProcess', 'dataIpTerms', 'security', 'riskPrompts', 'publicFileIds'];
  for (const k of keys) if (next[k] !== undefined) update[k] = next[k];
  Object.assign(round, update);
  return mergedMilestones;
}

export async function validateRoundForPublish(round: any, now: Date) {
  const missing: { field: string; message: string }[] = [];
  const parsedInput: Record<string, any> = { ...roundToApi(round) };
  // reviewerPlan ids are ObjectIds; convert to strings for schema
  parsedInput.reviewerPlan = (round.reviewerPlan ?? []).map(String);
  parsedInput.publicFileIds = (round.publicFileIds ?? []).map(String);
  parsedInput.closeAt = round.closeAt ? new Date(round.closeAt).toISOString() : '';
  parsedInput.trialStartAt = round.trialStartAt ? new Date(round.trialStartAt).toISOString() : '';
  const res = roundFieldsSchema.safeParse({ ...parsedInput, milestones: (round.milestones ?? []).map((m: any) => ({ ...m, amountINR: (m.amountPaise ?? 0) / 100, dueAt: m.dueAt ? new Date(m.dueAt).toISOString() : m.dueAt })) });
  if (!res.success) {
    for (const issue of res.error.issues) missing.push({ field: issue.path.join('.') || '_', message: issue.message });
  }
  const data = res.success ? res.data : null;
  if (data) {
    if (!data.closeAt || new Date(data.closeAt).getTime() <= now.getTime()) missing.push({ field: 'closeAt', message: 'Closing time must be in the future for a real publish' });
    if (!data.trialStartAt || new Date(data.trialStartAt).getTime() < new Date(data.closeAt).getTime()) missing.push({ field: 'trialStartAt', message: 'Trial start must be on or after the closing time' });
    if (!data.baseline.trim() && !data.baselineUnavailableReason.trim()) missing.push({ field: 'baseline', message: 'Give a baseline or a reason it is unavailable' });
    if (!data.measurementFormula.trim()) missing.push({ field: 'measurementFormula', message: 'State the measurement formula' });
    if (!data.evidenceSource.trim()) missing.push({ field: 'evidenceSource', message: 'Name the evidence source' });
    if (!data.eligibilityRationale.trim()) missing.push({ field: 'eligibilityRationale', message: 'Explain the eligibility gates' });
    try { validateWeights(data.weights); } catch (e: any) { missing.push({ field: 'weights', message: e.message }); }
    const sum = data.milestones.reduce((a, m) => a + Math.round(m.amountINR * 100), 0);
    if (data.milestones.length === 0) missing.push({ field: 'milestones', message: 'At least one milestone is required' });
    if (Math.round(data.budgetINR * 100) !== sum) missing.push({ field: 'milestones', message: 'Milestone amounts must total the pilot budget' });
    if ((data.eligibility.minTurnoverLakh > 0 || data.eligibility.minYears > 0) && !data.discretionaryApproval) {
      missing.push({ field: 'discretionaryApproval', message: 'Keep or change a discretionary gate only with an approved reason' });
    }
    if (data.milestones.some((m) => !m.key)) missing.push({ field: 'milestones', message: 'Each milestone needs a key' });
    const keys = data.milestones.map((m) => m.key);
    if (new Set(keys).size !== keys.length) missing.push({ field: 'milestones', message: 'Milestone keys must be unique' });
    if (data.measurementMode === 'REVIEWED_METRIC') {
      if (!data.metric) missing.push({ field: 'metric', message: 'Define the reviewed metric' });
      else if (data.metric.operator === '<=') {
        if (data.metric.baseline !== null && data.metric.baseline !== undefined && data.metric.target >= data.metric.baseline) {
          missing.push({ field: 'metric.target', message: 'For a <= target, the target must be lower than the baseline' });
        }
      }
    }
  }
  // Reviewer plan must be approved experts in this department.
  if (round.reviewerPlan?.length) {
    for (const id of round.reviewerPlan) {
      const m = await Membership.findOne({ userId: id, organisationId: round.organisationId, role: 'EXPERT', status: 'ACTIVE' }).lean();
      if (!m) missing.push({ field: 'reviewerPlan', message: 'Every planned reviewer must be an active approved expert in this department' });
    }
  }
  if (!round.reviewerPlan?.length) missing.push({ field: 'reviewerPlan', message: 'Plan at least one approved expert reviewer' });
  if (!round.tieProcess?.trim()) missing.push({ field: 'tieProcess', message: 'State how ties are handled' });
  if (!round.reviewerPlanNote?.trim()) missing.push({ field: 'reviewerPlanNote', message: 'Describe the reviewer plan' });
  return { missing, data };
}

export async function createChallengeDraft(input: { organisationId: string; userId: string; userName: string; title?: string; requestId?: string }) {
  const title = (input.title?.trim() || 'Untitled challenge').slice(0, 250);
  const slug = await uniqueSlug(title);
  const { code } = await nextRoundCode(input.organisationId);
  const challenge = await Challenge.create({ organisationId: input.organisationId, title, slug, createdBy: input.userId });
  const round = await Round.create({
    challengeId: challenge._id,
    organisationId: input.organisationId,
    version: 1,
    code,
    status: 'DRAFT',
    title,
    weights: { quality: 50, rollout: 30, costValue: 20 },
    eligibility: { minTurnoverLakh: 0, minYears: 0, requireVerified: true, requireFieldReady: true },
    milestones: [],
    closeAt: null,
    trialStartAt: null
  });
  challenge.currentDraftRoundId = round._id;
  await challenge.save();
  await recordAudit({ organisationId: input.organisationId, actor: { userId: input.userId, name: input.userName, role: 'OFFICER' }, action: 'CHALLENGE_DRAFT_CREATED', entityType: 'Round', entityId: String(round._id), afterStatus: 'DRAFT', reason: `Draft round ${code}`, requestId: input.requestId });
  return { challenge, round };
}

export async function publishRound(input: { roundId: string; orgId: string; userId: string; userName: string; requestId?: string; expectedVersion?: number }) {
  const round = await Round.findOne({ _id: input.roundId, organisationId: input.orgId });
  if (!round) throw err.notFound('Round not found');
  if (input.expectedVersion !== undefined && round.lockVersion !== input.expectedVersion) throw err.stale();
  if (round.status !== 'DRAFT') throw err.conflict('ROUND_NOT_DRAFT', 'Only a draft round can be published');
  const now = await getBusinessNow();
  const { missing, data } = await validateRoundForPublish(round, now);
  if (missing.length || !data) {
    throw err.invalid('The round is not ready to publish', missing.length ? missing.map((m) => ({ field: m.field, message: m.message })) : [{ field: '_', message: 'Complete the draft' }]);
  }
  const challenge = await Challenge.findById(round.challengeId);
  if (!challenge) throw err.notFound('Challenge not found');
  const slug = challenge.publishedRoundId ? challenge.slug : await uniqueSlug(data.title, String(challenge._id));
  const milestones = data.milestones.map((m, i) => {
    const existing = (round.milestones ?? [])[i] ?? {};
    return {
      ...normaliseMilestoneInput(m, i, data.measurementMode),
      target: m.target ?? (m.measureMode === 'REVIEWED_METRIC' || data.measurementMode === 'REVIEWED_METRIC' ? data.metric?.target ?? null : data.targetPercent),
      validatorUserId: m.validatorUserId ?? existing.validatorUserId ?? null
    };
  });
  if (data.measurementMode === 'REVIEWED_METRIC' && data.metric) {
    for (const m of milestones) {
      m.measureMode = 'REVIEWED_METRIC';
      m.unit = data.metric.unit;
      m.operator = data.metric.operator;
      m.target = data.metric.target;
      m.baseline = data.metric.baseline ?? null;
      m.source = data.metric.source;
      m.observed = data.metric.observed ?? null;
    }
  }
  const trialStart = new Date(data.trialStartAt);
  const correctionCloses = new Date(trialStart.getTime() + (data.trialDays + data.correctionWindowDays) * 86400000);
  const termSnapshot = {
    roundId: String(round._id),
    code: round.code,
    version: round.version,
    title: data.title,
    outcome: data.outcome,
    scope: data.scope,
    sector: data.sector,
    geography: data.geography,
    stage: data.stage,
    tags: data.tags,
    targetPercent: data.targetPercent,
    weights: data.weights,
    eligibility: data.eligibility,
    eligibilityRationale: data.eligibilityRationale,
    closeAt: new Date(data.closeAt).toISOString(),
    trialStartAt: trialStart.toISOString(),
    trialDays: data.trialDays,
    correctionWindowDays: data.correctionWindowDays,
    correctionClosesAt: correctionCloses.toISOString(),
    timezone: 'Asia/Kolkata',
    budgetPaise: Math.round(data.budgetINR * 100),
    milestones,
    measurementMode: data.measurementMode,
    metric: data.metric ?? null,
    measurementFormula: data.measurementFormula,
    evidenceSource: data.evidenceSource,
    dataIpTerms: data.dataIpTerms,
    security: data.security,
    riskPrompts: data.riskPrompts,
    reviewerPlan: data.reviewerPlan,
    tieProcess: data.tieProcess,
    frozenAt: now.toISOString()
  };

  // Saved list items become durable invitations on publish.
  let savedItems: any[] = [];
  if (round.savedListId) {
    const list = await ResearchList.findOne({ _id: round.savedListId, organisationId: input.orgId }).lean();
    savedItems = list?.items ?? [];
  }
  const invitationsCreated: string[] = [];
  await runTransaction(async (session) => {
    await Round.updateOne(
      { _id: round._id, status: 'DRAFT', lockVersion: round.lockVersion },
      {
        $set: {
          status: 'OPEN', publishedAt: now, slug: slug,
          title: data.title, outcome: data.outcome, sector: data.sector, geography: data.geography, stage: data.stage,
          currentIssue: data.currentIssue, baseline: data.baseline, baselineUnavailableReason: data.baselineUnavailableReason,
          responsibleOfficer: data.responsibleOfficer, visibility: data.visibility, tags: data.tags, trialDays: data.trialDays,
          scope: data.scope, budgetPaise: Math.round(data.budgetINR * 100), milestones, targetPercent: data.targetPercent,
          closeAt: new Date(data.closeAt), trialStartAt: trialStart, correctionWindowDays: data.correctionWindowDays,
          weights: data.weights, eligibility: data.eligibility, eligibilityRationale: data.eligibilityRationale,
          discretionaryApproval: data.discretionaryApproval ?? null, measurementMode: data.measurementMode, metric: data.metric ?? null,
          measurementFormula: data.measurementFormula, evidenceSource: data.evidenceSource, reviewerPlan: data.reviewerPlan,
          reviewerPlanNote: data.reviewerPlanNote, tieProcess: data.tieProcess, dataIpTerms: data.dataIpTerms,
          security: data.security, riskPrompts: data.riskPrompts, publicFileIds: data.publicFileIds,
          termSnapshot, lockVersion: round.lockVersion + 1
        }
      },
      { session }
    );
    await Challenge.updateOne({ _id: challenge._id }, { $set: { title: data.title, slug, publishedRoundId: round._id, currentDraftRoundId: null } }, { session });
    for (const item of savedItems) {
      const savedProfile = await StartupProfile.findById(item.profileId).session(session).lean();
      const startupOrgId = savedProfile?.organisationId ?? item.startupOrgId;
      if (!startupOrgId) continue;
      const res = await ApplicationInvitation.updateOne(
        { roundId: round._id, startupOrgId },
        { $setOnInsert: { roundId: round._id, startupOrgId, invitedBy: input.userId, status: 'INVITED', statusHistory: [{ status: 'INVITED', at: now, by: input.userId, note: 'Saved list attached to published round' }] } },
        { upsert: true, session }
      );
      if (res.upsertedCount) invitationsCreated.push(String(startupOrgId));
    }
    await recordAudit({
      organisationId: input.orgId, actor: { userId: input.userId, name: input.userName, role: 'OFFICER' },
      action: 'ROUND_PUBLISHED', entityType: 'Round', entityId: String(round._id), beforeStatus: 'DRAFT', afterStatus: 'OPEN',
      reason: `Published ${round.code} v${round.version}`, versions: { termSnapshot: { version: round.version, closeAt: termSnapshot.closeAt, targetPercent: termSnapshot.targetPercent } },
      metadata: { invitationsFromSavedList: invitationsCreated.length }, requestId: input.requestId
    }, session);
  });
  // Durable invitation notifications and outbox email (no sensitive content).
  for (const startupOrgId of invitationsCreated) {
    await notifyOrganisationRole({
      organisationId: startupOrgId, role: 'STARTUP_MEMBER', eventKey: `invitation:${String(round._id)}`,
      type: 'INVITATION_RECEIVED', title: `Invitation: ${data.title}`, body: `Your startup is invited to apply to ${round.code}. The public closing time is fixed for every applicant.`, link: `/startup/invitations`
    });
    await enqueueOutbox({ type: 'EMAIL_INVITATION', dedupeKey: `invite-email:${String(round._id)}:${startupOrgId}`, payload: { organisationId: startupOrgId, roundId: String(round._id) } });
  }
  const updated = await Round.findById(round._id).lean();
  return { round: updated, publicUrl: `/challenges/${slug}`, invitationsCreated };
}

export async function inviteOrAttach(input: { roundId: string; orgId: string; userId: string; userName: string; startupOrgId: string; requestId?: string }) {
  const round = await Round.findOne({ _id: input.roundId, organisationId: input.orgId });
  if (!round) throw err.notFound('Round not found');
  const profile = await StartupProfile.findOne({ organisationId: input.startupOrgId }).lean();
  const org = await Organisation.findById(input.startupOrgId).lean();
  if (!profile || !org || org.status !== 'ACTIVE' || !profile.identityReviewedAt || !profile.consentedDirectory) {
    throw err.invalid('This startup is not an approved, consented directory profile', [{ field: 'startupOrgId', message: 'Select an approved consented startup' }]);
  }
  if (round.status === 'DRAFT') {
    // Draft saves are silent. Attach the profile to a private department list.
    let list = round.savedListId ? await ResearchList.findById(round.savedListId) : null;
    if (!list) {
      list = await ResearchList.findOneAndUpdate({ organisationId: input.orgId }, { $setOnInsert: { organisationId: input.orgId, name: 'Research list', notes: '' } }, { upsert: true, new: true });
      round.savedListId = list!._id;
      await round.save();
    }
    const exists = list.items.some((i: any) => String(i.profileId) === String(profile._id));
    if (!exists) {
      list.items.push({ profileId: profile._id, note: '', addedBy: input.userId, addedAt: new Date() });
      await list.save();
    }
    await recordAudit({ organisationId: input.orgId, actor: { userId: input.userId, name: input.userName, role: 'OFFICER' }, action: 'SAVED_LIST_UPDATED', entityType: 'Round', entityId: String(round._id), reason: `Saved ${profile.name} to private list; no invitation sent`, requestId: input.requestId });
    return { mode: 'saved-to-list', created: !exists, roundId: String(round._id), startupOrgId: input.startupOrgId, message: 'Saved to the round list. Nothing is sent until the round is published.' };
  }
  if (round.status !== 'OPEN') throw err.conflict('ROUND_CLOSED', 'Invitations are only possible while the round is open');
  const now = await getBusinessNow();
  if (now.getTime() >= new Date(round.closeAt!).getTime()) throw err.conflict('ROUND_CLOSED', 'The common closing time has passed. A late invitation keeps the original close time and is not possible.');
  try {
    const inv = await ApplicationInvitation.create({ roundId: round._id, startupOrgId: input.startupOrgId, invitedBy: input.userId, status: 'INVITED', statusHistory: [{ status: 'INVITED', at: now, by: input.userId }] });
    await recordAudit({ organisationId: input.orgId, actor: { userId: input.userId, name: input.userName, role: 'OFFICER' }, action: 'APPLICATION_INVITATION_CREATED', entityType: 'ApplicationInvitation', entityId: String(inv._id), afterStatus: 'INVITED', reason: `Invited ${profile.name} to ${round.code} at the same public URL`, requestId: input.requestId });
    await notifyOrganisationRole({ organisationId: input.startupOrgId, role: 'STARTUP_MEMBER', eventKey: `invitation:${String(round._id)}`, type: 'INVITATION_RECEIVED', title: `Invitation: ${round.title}`, body: `${round.code} closes at the published time. An invitation uses the same application form and rubric as open applicants.`, link: '/startup/invitations' });
    return { mode: 'invited', created: true, invitationId: String(inv._id) };
  } catch (e: any) {
    if (e?.code === 11000) {
      const existing = await ApplicationInvitation.findOne({ roundId: round._id, startupOrgId: input.startupOrgId }).lean();
      return { mode: 'invited', created: false, invitationId: existing ? String(existing._id) : null, message: 'Invitation already exists' };
    }
    throw e;
  }
}

export async function ensureRoundClosed(round: any, actor?: { userId?: string; name?: string; role?: string }) {
  if (!round || round.status !== 'OPEN') return round;
  const now = await getBusinessNow();
  if (now.getTime() < new Date(round.closeAt).getTime()) return round;
  const updated = await Round.findOneAndUpdate({ _id: round._id, status: 'OPEN' }, { $set: { status: 'CLOSED', closedAt: new Date(round.closeAt), lockVersion: (round.lockVersion ?? 0) + 1 } }, { new: true });
  if (updated) {
    await recordAudit({ organisationId: String(round.organisationId), actor: actor ?? { role: 'system' }, action: 'ROUND_CLOSED', entityType: 'Round', entityId: String(round._id), beforeStatus: 'OPEN', afterStatus: 'CLOSED', reason: `Common closing time reached: ${new Date(round.closeAt).toISOString()}`, requestId: 'scheduler' });
  }
  return updated ?? round;
}

export async function closeRoundManually(input: { roundId: string; orgId: string; userId: string; userName: string; requestId?: string }) {
  const round = await Round.findOne({ _id: input.roundId, organisationId: input.orgId });
  if (!round) throw err.notFound('Round not found');
  if (round.status === 'CLOSED' || round.status === 'EVALUATING' || round.status === 'DECIDED') return roundToApi(round);
  if (round.status !== 'OPEN') throw err.conflict('INVALID_STATE', 'Only an open round can be closed');
  const now = await getBusinessNow();
  if (now.getTime() < new Date(round.closeAt!).getTime()) throw err.conflict('BIDDING_OPEN', 'The round cannot close before its published closing time');
  round.status = 'CLOSED';
  round.closedAt = new Date(round.closeAt);
  round.lockVersion = round.lockVersion + 1;
  await round.save();
  await recordAudit({ organisationId: input.orgId, actor: { userId: input.userId, name: input.userName, role: 'OFFICER' }, action: 'ROUND_CLOSED', entityType: 'Round', entityId: String(round._id), beforeStatus: 'OPEN', afterStatus: 'CLOSED', reason: 'Closed by officer after the published closing time', requestId: input.requestId });
  return roundToApi(round);
}

// Local, deterministic outcome-writing assistant. No model decides anything.
export function draftAssist(text: string) {
  const lower = text.toLowerCase();
  const isWaste = /waste|pickup|collection|garbage|bin|sanitation|ward misses/.test(lower);
  const isWater = /water|leak|leakage|response time|pipe/.test(lower);
  const template = isWaste ? 'collection' : isWater ? 'water-leak' : 'generic';
  const known: Record<string, any> = {};
  const notes: string[] = [];
  if (isWaste) {
    known.sector = 'sanitation';
    known.tags = ['routing', 'gps', 'dispatch'];
    known.measurementMode = 'ON_TIME_PICKUPS';
    known.measurementFormula = 'A scheduled pickup counts once when the fixed city log has a completion timestamp at or before the due time. Pass when 100 × matched IDs ≥ target percent × scheduled IDs.';
    known.evidenceSource = 'Department schedule (pickup_id, due_at), municipal completion log (pickup_id, completed_at), startup claim (pickup_id).';
    known.outcome = 'Test route planning against 100 scheduled pickups in a controlled 30-day trial.';
    known.scope = 'One route-planning pilot over an agreed list of stops. The department custodian fixes the schedule before the trial. The startup supplies only its claim of on-time pickups.';
    known.title = /vadodara/i.test(text) ? 'Improve on-time waste collection in Vadodara' : 'Improve on-time waste collection in the selected ward';
    notes.push('Collection template suggested from words about missed waste pickups. Baseline, target, budget, deadlines and responsible officer are left empty until you enter them.');
  } else if (isWater) {
    known.sector = 'water';
    known.tags = ['dispatch', 'gps'];
    known.measurementMode = 'REVIEWED_METRIC';
    known.metric = { unit: 'hours', baseline: null, target: null, operator: '<=', source: '', observed: null };
    known.measurementFormula = 'Median response time from verified complaint timestamp to crew arrival, compared with the agreed target using <=.';
    known.evidenceSource = 'Independent incident log summary and field-check notes.';
    known.outcome = 'Reduce the median response time to a water leak in a controlled trial.';
    notes.push('Water-leak template suggested. Enter baseline, target, source and observed value after agreement.');
  } else {
    known.tags = [];
    notes.push('Generic template. Add the baseline or a reason it is unavailable, a measurable target, unit, evidence source, deadline and responsible party.');
  }
  const missing: string[] = [];
  const check = (label: string, ok: boolean) => { if (!ok) missing.push(label); };
  check('Baseline or reason it is unavailable', /\b\d+(\.\d+)?\s*%|\bbaseline\b|\bfrom\b/i.test(text) || false);
  check('Target value and unit', /\b\d+(\.\d+)?\s*%|\b\d+(\.\d+)?\s*hours?\b/i.test(text));
  check('Denominator or sample size', /\b100\b|\b\d+\s*(pickups|stops|sites|samples)\b/i.test(text));
  check('Evidence source', /log|schedule|record|register|source/i.test(text));
  check('Deadline or trial duration', /\bdays?\b|\bweek|\bmonths?\b|\bby \d/i.test(text));
  check('Responsible party', /officer|custodian|team|department|manager|owner/i.test(text));
  return {
    label: 'Suggestions from local rules. Review every field before you save or publish.',
    template,
    detectedTemplate: template,
    suggestions: known,
    missing,
    notes,
    clauseWarnings: [] as string[],
    aiConfigured: false,
    provider: 'local_rules',
    model: null,
    aiNotice: 'Server-side AI drafting is not configured. Transparent local rules were used.'
  };
}

export async function draftAssistEnhanced(text: string) {
  const ai = isGeminiConfigured() ? await draftChallengeWithGemini(text) : null;
  const base = ai
    ? {
        label: 'AI-assisted draft generated by Gemini. Review every field before you save or publish.',
        template: ai.sector || 'ai-draft',
        detectedTemplate: ai.sector || 'ai-draft',
        suggestions: {
          title: ai.title,
          outcome: ai.outcome,
          sector: ai.sector,
          ...(ai.geography ? { geography: ai.geography } : {}),
          tags: ai.tags,
          ...(ai.scope ? { scope: ai.scope } : {}),
          measurementMode: ai.measurementMode,
          ...(ai.targetPercent !== undefined ? { targetPercent: ai.targetPercent } : {}),
          ...(ai.metric ? { metric: ai.metric } : {}),
          ...(ai.measurementFormula ? { measurementFormula: ai.measurementFormula } : {}),
          ...(ai.evidenceSource ? { evidenceSource: ai.evidenceSource } : {}),
          ...(ai.budgetINR !== undefined ? { budgetINR: ai.budgetINR } : {}),
          ...(ai.trialDays !== undefined ? { trialDays: ai.trialDays } : {}),
          ...(ai.dataIpTerms ? { dataIpTerms: ai.dataIpTerms } : {}),
          ...(ai.security ? { security: ai.security } : {}),
          ...(ai.riskPrompts ? { riskPrompts: ai.riskPrompts } : {}),
          ...(ai.tieProcess ? { tieProcess: ai.tieProcess } : {})
        },
        missing: ai.missing,
        notes: ai.notes,
        clauseWarnings: ai.clauseWarnings,
        aiConfigured: true,
        provider: 'gemini',
        model: config.geminiModel,
        aiNotice: `Generated via ${config.geminiModel} and automatically checked by deterministic loophole & eligibility engines. Human review is mandatory.`,
        suggestedMinTurnoverLakh: ai.suggestedMinTurnoverLakh,
        suggestedMinYears: ai.suggestedMinYears
      }
    : { ...draftAssist(text), suggestedMinTurnoverLakh: 0, suggestedMinYears: 0 };

  // Pipe every draft (AI or rule-based) through deterministic domain audit engines.
  const targetForStress = Number((base.suggestions as any)?.targetPercent ?? 90);
  const stressTest = stressTestContract({
    targetPercent: Math.min(100, Math.max(1, targetForStress)),
    minAreaCoveragePercent: 0,
    areas: [
      { id: 'A', label: 'Zone A', scheduled: 40, departmentAccessGranted: true },
      { id: 'B', label: 'Zone B', scheduled: 30, departmentAccessGranted: true },
      { id: 'C', label: 'Zone C', scheduled: 20, departmentAccessGranted: true },
      { id: 'D', label: 'Zone D', scheduled: 10, departmentAccessGranted: true }
    ]
  });
  const eligibilityImpact = await computeImpact({
    minTurnoverLakh: base.suggestedMinTurnoverLakh ?? 0,
    minYears: base.suggestedMinYears ?? 0,
    requireVerified: true,
    requireFieldReady: true
  });
  const activeScenario = eligibilityImpact.scenarios.find((s: any) => s.key === 'active');

  return {
    ...base,
    audit: {
      stressTest: {
        loopholeFound: stressTest.loopholeFound,
        targetPercent: stressTest.targetPercent,
        neglectedAreas: stressTest.neglectedAreas,
        summary: stressTest.summary,
        recommendation: stressTest.recommendation
      },
      eligibilityImpact: {
        minTurnoverLakh: base.suggestedMinTurnoverLakh ?? 0,
        minYears: base.suggestedMinYears ?? 0,
        eligibleCount: activeScenario?.eligibleCount ?? 0,
        denominator: eligibilityImpact.denominator
      }
    }
  };
}

export async function govDashboard(orgId: string) {
  const now = await getBusinessNow();
  const rounds = await Round.find({ organisationId: orgId }).sort({ updatedAt: -1 }).lean();
  const challenges: any[] = await Challenge.find({ organisationId: orgId }).lean();
  const challengeMap = new Map<string, any>(challenges.map((c: any) => [String(c._id), c]));
  const items: any[] = [];
  let openChallenges = 0;
  for (const r of rounds as any[]) {
    const ch = challengeMap.get(String(r.challengeId));
    if (r.status === 'DRAFT') {
      items.push({ kind: 'DRAFT', priority: 1, title: `Unpublished draft: ${r.title}`, why: 'A draft round is not visible to startups until it is published.', owner: r.responsibleOfficer || 'Responsible officer', dueAt: r.closeAt, link: `/gov/challenges/${String(ch?._id ?? r._id)}/edit`, action: 'Finish and publish' });
    } else if (r.status === 'OPEN') {
      if (ch?.publishedRoundId && String(ch.publishedRoundId) !== String(r._id)) continue;
      openChallenges++;
      const close = new Date(r.closeAt).getTime();
      const days = Math.ceil((close - now.getTime()) / 86400000);
      if (days <= 7) {
        items.push({ kind: 'CLOSING', priority: days <= 1 ? 0 : 2, title: `Closing soon: ${r.title}`, why: days < 0 ? 'The closing time passed. The round closes on the next check.' : `Closes in ${days} day${days === 1 ? '' : 's'} at the published time.`, owner: r.responsibleOfficer || 'Responsible officer', dueAt: r.closeAt, link: `/gov/challenges/${String(ch?._id ?? r._id)}`, action: 'Review invitations and clarifications' });
      }
    } else if (r.status === 'CLOSED' || r.status === 'EVALUATING') {
      if (ch?.publishedRoundId && String(ch.publishedRoundId) !== String(r._id)) continue;
      const selection = await models.Selection.findOne({ roundId: r._id }).lean();
      if (!selection) {
        const bidCount = await Bid.countDocuments({ roundId: r._id, status: 'SUBMITTED' });
        items.push({ kind: 'AWAITING_SELECTION', priority: 1, title: `Bids awaiting selection: ${r.title}`, why: `${bidCount} submitted bid${bidCount === 1 ? '' : 's'} need evaluation and a recorded selection decision.`, owner: 'Selection panel officer', dueAt: r.closeAt, link: `/gov/challenges/${String(ch?._id ?? r._id)}?tab=selection`, action: 'Open evaluation and selection' });
      }
    }
  }
  const pilots = await models.Pilot.find({ organisationId: orgId }).lean();
  let activePilots = 0;
  for (const p of pilots as any[]) {
    if (['ACTIVE', 'UNDER_REVIEW', 'AGREEMENT_DRAFT', 'AWAITING_ACKNOWLEDGEMENTS'].includes(p.status)) activePilots++;
    const disputed = await models.Assessment.countDocuments({ pilotId: p._id, status: 'DISPUTED', isCurrent: true });
    if (disputed > 0) items.push({ kind: 'DISPUTED_EVIDENCE', priority: 0, title: `Disputed evidence: ${p.code}`, why: 'An independent field check is needed before the result can be used.', owner: 'Independent validator', dueAt: null, link: `/pilots/${String(p._id)}/evidence`, action: 'Review the dispute' });
    const obligations = await models.Obligation.find({ pilotId: p._id, status: { $in: ['OPEN', 'IN_PROGRESS', 'DISPUTED'] } }).lean();
    for (const o of obligations as any[]) {
      if (o.impact === 'EXPANSION' && o.category === 'WARD_PERMISSION') continue;
      if (o.category === 'CERTIFICATE') {
        items.push({ kind: 'CERTIFICATE_DUE', priority: 2, title: `Milestone certificate pending: ${p.code}`, why: 'Signed outcome is waiting on the startup certificate before finance can review.', owner: o.responsiblePerson || 'Startup representative', dueAt: o.dueAt ?? null, link: `/pilots/${String(p._id)}/finance`, action: 'Check certificate status' });
      } else if (o.dueAt && new Date(o.dueAt).getTime() - now.getTime() <= 7 * 86400000) {
        items.push({ kind: 'EXPIRING_TASK', priority: new Date(o.dueAt).getTime() < now.getTime() ? 0 : 3, title: `Due soon: ${o.title}`, why: `${o.impact === 'PAYMENT' ? 'Blocks finance review.' : 'Blocks trial delivery.'} Owner: ${o.responsiblePerson || 'Unassigned'}.`, owner: o.responsiblePerson || 'Unassigned', dueAt: o.dueAt, link: `/pilots/${String(p._id)}/obligations`, action: 'Resolve or update the task' });
      } else if (o.status === 'OPEN' || o.status === 'DISPUTED') {
        items.push({ kind: o.status === 'DISPUTED' ? 'DISPUTED_TASK' : 'OPEN_OBLIGATION', priority: o.status === 'DISPUTED' ? 1 : 3, title: `${o.title} (${p.code})`, why: `Affects ${String(o.impact ?? 'DELIVERY').toLowerCase()}. Resolve or record evidence on the ledger.`, owner: o.responsiblePerson || 'Unassigned', dueAt: o.dueAt ?? null, link: `/pilots/${String(p._id)}/obligations`, action: 'Open obligation ledger' });
      }
    }
    const uncleared = await models.SiteClearance.countDocuments({ pilotId: p._id, cleared: false });
    const signedCount = await models.Validation.countDocuments({ pilotId: p._id, decision: 'SIGN_OFF' });
    if (uncleared > 0 && signedCount > 0) {
      items.push({ kind: 'MISSING_PERMISSIONS', priority: 2, title: `${uncleared} site permission${uncleared === 1 ? '' : 's'} outstanding: ${p.code}`, why: 'Clearing these permissions changes the expansion decision only. It does not block finance review of an earned milestone.', owner: 'Department officer', dueAt: null, link: `/pilots/${String(p._id)}/expansion`, action: 'Record site clearances' });
    }
  }
  const draftChallenges = rounds.filter((r: any) => r.status === 'DRAFT').length;
  const totalBids = await Bid.countDocuments({ roundId: { $in: rounds.map((r: any) => r._id) }, status: { $ne: 'DRAFT' } });
  items.sort((a, b) => a.priority - b.priority);
  return {
    generatedAt: now.toISOString(),
    counts: { openChallenges, draftChallenges, activePilots, totalBids, items: items.length },
    worklist: items.slice(0, 12),
    primaryActions: { newChallenge: '/gov/challenges/new', searchStartups: '/gov/startups' }
  };
}

export async function listGovChallenges(orgId: string) {
  const challenges = await Challenge.find({ organisationId: orgId }).sort({ updatedAt: -1 }).lean();
  const out = [];
  for (const c of challenges as any[]) {
    const rounds = await Round.find({ challengeId: c._id }).sort({ version: -1 }).lean();
    const pending = rounds.filter((r: any) => r.status === 'DRAFT' || r.status === 'OPEN' || r.status === 'CLOSED' || r.status === 'EVALUATING').length;
    out.push({
      id: String(c._id), title: c.title, slug: c.slug, createdAt: c.createdAt,
      publishedRound: rounds.find((r: any) => String(r._id) === String(c.publishedRoundId)) ?? null,
      draftRound: rounds.find((r: any) => r.status === 'DRAFT') ?? null,
      rounds: rounds.map((r: any) => ({ id: String(r._id), version: r.version, code: r.code, status: r.status, closeAt: r.closeAt, targetPercent: r.targetPercent, budgetPaise: r.budgetPaise })),
      openWork: pending
    });
  }
  return out;
}

export async function roundImpact(round: any, override?: { minTurnoverLakh?: number; minYears?: number }) {
  const base = round.eligibility ?? { minTurnoverLakh: 0, minYears: 0 };
  const policy = {
    minTurnoverLakh: override?.minTurnoverLakh ?? base.minTurnoverLakh ?? 0,
    minYears: override?.minYears ?? base.minYears ?? 0,
    requireVerified: true,
    requireFieldReady: true
  };
  const result = await computeImpact(policy);
  const now = await getBusinessNow();
  return { ...result, asOf: now.toISOString(), roundCode: round.code, authoredThresholds: { minTurnoverLakh: base.minTurnoverLakh ?? 0, minYears: base.minYears ?? 0 }, requiresApproval: (policy.minTurnoverLakh > 0 || policy.minYears > 0) && !round.discretionaryApproval };
}

export { loadProfiles, weightsOf, Bid, AuditEvent, User };
