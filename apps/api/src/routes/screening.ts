import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, err, parseBody, AppError } from '../errors.js';
import { models } from '../models.js';
import { authOf, requireAuth, requireWorkspace, workspaceOf } from '../security.js';
import { idempotency } from '../idempotency.js';
import { recordAudit, notify } from '../audit.js';
import { getBusinessNow } from '../clock.js';
import { detectKind, savePrivateFile, uploadMemory } from '../storage.js';
import { startupEligibilityBreakdown } from '../services/discovery.js';
import {
  acknowledgeAgreement, activatePilot, assignExperts, assignValidator, declareConflict, expertAssignments, finaliseReview,
  getExpertAssignment, leakReport, recordSelection, reviewAgreement, saveBidDraft, saveReview, selectionBoard,
  startupApplicationDetail, startupOverview, submitBid, updateAgreement, withdrawBid
} from '../services/screening.js';

const { Round, Challenge, Organisation, StartupProfile, StartupProfile: SP, Bid, ApplicationInvitation, ResearchList, Selection, Pilot, Milestone, SavedCall, PrivateFile, VerificationRequest, User, Membership } = models;

// ----------------------------- Startup -----------------------------
export const startupRouter = Router();
startupRouter.use(requireAuth, requireWorkspace(['STARTUP_MEMBER']));

startupRouter.get('/', asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  res.json(await startupOverview(String(auth.organisation._id), String(auth.user._id)));
}));

startupRouter.get('/profile', asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const profile: any = await StartupProfile.findOne({ organisationId: auth.organisation._id }).lean();
  if (!profile) throw err.notFound('Startup profile not found');
  const latestRequest = await VerificationRequest.findOne({ userId: auth.user._id, type: 'STARTUP' }).sort({ updatedAt: -1 }).lean();
  const files = await PrivateFile.find({ _id: { $in: [...(profile.readinessEvidenceFileIds ?? []), ...(profile.financialFileIds ?? [])] } }).lean();
  res.json({
    profile: {
      id: String(profile._id), organisationId: String(profile.organisationId), name: profile.name, tags: profile.tags, sector: profile.sector,
      operatingLocation: profile.operatingLocation, state: profile.state, district: profile.district, foundedDate: profile.foundedDate,
      summary: profile.summary, serviceAreas: profile.serviceAreas, turnoverLakh: profile.turnoverLakh, turnoverUnit: profile.turnoverUnit,
      turnoverPeriod: profile.turnoverPeriod, yearsOperating: profile.yearsOperating, readinessEvidence: profile.readinessEvidence,
      recognitionRef: profile.recognitionRef, recognitionVerified: false, consentedDirectory: profile.consentedDirectory,
      contactPermissions: profile.contactPermissions, identityReviewed: Boolean(profile.identityReviewedAt), fieldReady: profile.fieldReady,
      status: profile.status, reviewHistory: profile.reviewHistory ?? []
    },
    files: files.map((f: any) => ({ id: String(f._id), name: f.originalName, mime: f.mime, size: f.size, purpose: f.purpose })),
    latestRequest: latestRequest ? { id: String(latestRequest._id), status: latestRequest.status, version: latestRequest.version, publicReason: latestRequest.publicReason, requestedCorrections: latestRequest.requestedCorrections ?? [] } : null,
    directoryNote: 'Directory discovery is opt-in. Opting out removes future discovery but does not erase existing applications, bids or agreements.'
  });
}));

startupRouter.patch('/profile', asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const profile: any = await StartupProfile.findOne({ organisationId: auth.organisation._id });
  if (!profile) throw err.notFound('Startup profile not found');
  const body = parseBody(z.object({
    name: z.string().trim().min(2).max(160).optional(), tags: z.array(z.string().trim().regex(/^[a-z0-9-]{1,25}$/)).min(1).max(8).optional(),
    sector: z.string().trim().min(2).max(120).optional(), operatingLocation: z.string().trim().min(2).max(160).optional(),
    state: z.string().trim().min(2).max(80).optional(), district: z.string().trim().min(2).max(80).optional(),
    foundedDate: z.string().nullable().optional(), summary: z.string().trim().min(10).max(2000).optional(),
    serviceAreas: z.array(z.string().trim().min(1).max(80)).max(12).optional(),
    turnoverLakh: z.number().nonnegative().max(10000000).optional(), turnoverUnit: z.enum(['INR_LAKH', 'INR']).optional(),
    turnoverPeriod: z.string().trim().min(2).max(80).optional(), yearsOperating: z.number().nonnegative().max(200).optional(),
    readinessEvidence: z.string().trim().min(10).max(2000).optional(), recognitionReference: z.string().trim().max(160).optional(),
    contactPermission: z.boolean().optional(), directoryOptIn: z.boolean().optional()
  }), req.body);
  const material = (body.name !== undefined && body.name !== profile.name) || (body.turnoverLakh !== undefined && body.turnoverLakh !== profile.turnoverLakh) ||
    (body.yearsOperating !== undefined && body.yearsOperating !== profile.yearsOperating) ||
    (body.foundedDate !== undefined && String(body.foundedDate ?? '') !== String(profile.foundedDate?.toISOString?.() ?? '')) ||
    (body.recognitionReference !== undefined && body.recognitionReference !== profile.recognitionRef);
  const org = await Organisation.findById(auth.organisation._id);
  if (!org) throw err.notFound('Organisation not found');
  if (body.name !== undefined && body.name !== profile.name) {
    const norm = body.name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const clash = await Organisation.findOne({ normalizedName: norm, type: 'STARTUP', _id: { $ne: org._id } }).lean();
    if (clash) throw err.conflict('ORG_NAME_TAKEN', 'Another startup already uses this name. Contact support to claim it with an invitation.');
    org.name = body.name;
    org.normalizedName = norm;
    await org.save();
    profile.name = body.name;
  }
  if (body.tags !== undefined) profile.tags = [...new Set(body.tags)];
  for (const k of ['sector', 'operatingLocation', 'state', 'district', 'summary', 'serviceAreas', 'turnoverPeriod', 'readinessEvidence']) {
    if ((body as any)[k] !== undefined) profile[k] = (body as any)[k];
  }
  if (body.foundedDate !== undefined) profile.foundedDate = body.foundedDate ? new Date(body.foundedDate) : null;
  if (body.turnoverLakh !== undefined) profile.turnoverLakh = body.turnoverLakh;
  if (body.turnoverUnit !== undefined) profile.turnoverUnit = body.turnoverUnit;
  if (body.yearsOperating !== undefined) profile.yearsOperating = body.yearsOperating;
  if (body.recognitionReference !== undefined) { profile.recognitionRef = body.recognitionReference; profile.recognitionVerified = false; }
  if (body.contactPermission !== undefined) profile.contactPermissions = { ...(profile.contactPermissions ?? {}), allowContact: body.contactPermission };
  if (body.directoryOptIn !== undefined) profile.consentedDirectory = body.directoryOptIn;
  if (material && profile.identityReviewedAt) {
    profile.identityReviewedAt = null;
    profile.identityReviewedBy = null;
    profile.status = 'SUBMITTED';
    const latest = await VerificationRequest.findOne({ userId: auth.user._id, type: 'STARTUP' }).sort({ version: -1 });
    const newVersion = (latest?.version ?? 0) + 1;
    await VerificationRequest.create({
      userId: auth.user._id, type: 'STARTUP', organisationId: auth.organisation._id, version: newVersion, status: 'SUBMITTED',
      caseNumber: `${latest?.caseNumber || 'CASE-ST'}-R${newVersion}`,
      submittedAt: await getBusinessNow(), consent: true,
      data: { representativeName: auth.user.name, organisationName: profile.name, operatingLocation: profile.operatingLocation, state: profile.state, district: profile.district, sector: profile.sector, productSummary: profile.summary, capabilityTags: profile.tags, turnoverLakh: profile.turnoverLakh, yearsOperating: profile.yearsOperating, directoryOptIn: profile.consentedDirectory, materialChange: true }
    });
    const admins = await User.find({ platformAdmin: true, status: 'ACTIVE' }).lean();
    for (const a of admins) await notify({ recipientUserId: String(a._id), eventKey: `material-change:${String(auth.organisation._id)}:v${newVersion}`, type: 'VERIFICATION_SUBMITTED', title: 'Startup identity change needs review', body: `${profile.name} changed material identity details and needs renewed review.`, link: '/admin/verifications', scopeRole: 'PLATFORM_ADMIN' });
  }
  if (body.tags !== undefined || body.name !== undefined || body.sector !== undefined || body.summary !== undefined || body.serviceAreas !== undefined) {
    // Clear cached semantic vector so the next discovery search re-embeds fresh text.
    profile.embedding = [];
    profile.embeddingModel = '';
    profile.embeddedAt = null;
  }
  await profile.save();
  await recordAudit({ organisationId: String(auth.organisation._id), actor: { userId: String(auth.user._id), name: auth.user.name, role: 'STARTUP_MEMBER' }, action: material ? 'STARTUP_PROFILE_MATERIAL_CHANGE' : 'STARTUP_PROFILE_UPDATED', entityType: 'StartupProfile', entityId: String(profile._id), reason: material && profile.identityReviewedAt === null ? 'Material identity change: renewed review required' : 'Profile details updated', requestId: (req as any).requestId });
  res.json({ profile: { status: profile.status, identityReviewed: Boolean(profile.identityReviewedAt), fieldReady: profile.fieldReady, consentedDirectory: profile.consentedDirectory, materialRenewalRequired: material }, message: material ? 'Material identity details changed. Renewed review is required before new bid submissions.' : 'Profile updated.' });
}));

startupRouter.get('/saved', asyncHandler(async (req, res) => {
  const auth = authOf(req);
  const rows = await SavedCall.find({ userId: auth.user._id }).sort({ createdAt: -1 }).lean();
  const items = [];
  for (const s of rows as any[]) {
    const round = await Round.findById(s.roundId).lean();
    if (!round) continue;
    const ch = await Challenge.findById(round.challengeId).lean();
    const org = await Organisation.findById(round.organisationId).lean();
    items.push({ roundId: String(round._id), slug: ch?.slug ?? '', title: round.title, organisationName: org?.name ?? '', closeAt: round.closeAt, status: round.status, savedAt: s.createdAt });
  }
  res.json({ saved: items });
}));

startupRouter.post('/saved/:roundId', asyncHandler(async (req, res) => {
  const auth = authOf(req);
  const round = await Round.findById(req.params.roundId).lean();
  if (!round || !['OPEN', 'CLOSED', 'EVALUATING', 'DECIDED'].includes(round.status)) throw err.notFound('Published call not found');
  try {
    await SavedCall.create({ userId: auth.user._id, roundId: round._id });
  } catch (e: any) {
    if (e?.code !== 11000) throw e;
  }
  res.json({ saved: true });
}));

startupRouter.delete('/saved/:roundId', asyncHandler(async (req, res) => {
  const auth = authOf(req);
  await SavedCall.deleteOne({ userId: auth.user._id, roundId: req.params.roundId });
  res.json({ saved: false });
}));

startupRouter.get('/invitations', asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const invs = await ApplicationInvitation.find({ startupOrgId: auth.organisation._id }).sort({ createdAt: -1 }).lean();
  const now = await getBusinessNow();
  const rows = [];
  for (const inv of invs as any[]) {
    const round = await Round.findById(inv.roundId).lean();
    if (!round) continue;
    const ch = await Challenge.findById(round.challengeId).lean();
    const bid = await Bid.findOne({ roundId: round._id, startupOrgId: auth.organisation._id }).lean();
    rows.push({
      id: String(inv._id), roundId: String(round._id), slug: ch?.slug ?? '', roundCode: round.code, title: round.title,
      outcome: round.outcome, status: inv.status, closeAt: round.closeAt, targetPercent: round.targetPercent,
      budgetPaise: round.budgetPaise, roundStatus: round.status,
      expired: now.getTime() >= new Date(round.closeAt).getTime() || round.status !== 'OPEN',
      applicationStatus: bid?.status ?? null, bidId: bid ? String(bid._id) : null,
      note: 'Declining an invitation does not withdraw an existing application. Invitations use the same public link and rubric as open applicants.'
    });
  }
  res.json({ invitations: rows });
}));

startupRouter.post('/invitations/:id/respond', asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const body = parseBody(z.object({ accept: z.boolean() }), req.body);
  const inv: any = await ApplicationInvitation.findOne({ _id: req.params.id, startupOrgId: auth.organisation._id });
  if (!inv) throw err.notFound('Invitation not found');
  if (inv.status === 'DECLINED') throw err.conflict('INVALID_STATE', 'This invitation was already declined');
  const now = await getBusinessNow();
  const round = await Round.findById(inv.roundId).lean();
  if (body.accept) {
    if (inv.status !== 'INVITED') { res.json({ status: inv.status }); return; }
    if (!round || round.status !== 'OPEN' || now.getTime() >= new Date(round.closeAt).getTime()) throw err.conflict('ROUND_CLOSED', 'This invitation is expired because the round closed');
    inv.status = 'ACCEPTED';
  } else {
    inv.status = 'DECLINED';
  }
  inv.statusHistory = [...(inv.statusHistory ?? []), { status: inv.status, at: now, by: auth.user._id }];
  await inv.save();
  await recordAudit({ organisationId: String(auth.organisation._id), actor: { userId: String(auth.user._id), name: auth.user.name, role: 'STARTUP_MEMBER' }, action: body.accept ? 'INVITATION_ACCEPTED_BY_STARTUP' : 'INVITATION_DECLINED', entityType: 'ApplicationInvitation', entityId: String(inv._id), afterStatus: inv.status, reason: body.accept ? 'Invitation accepted; apply through the same public form' : 'Invitation declined; existing applications are not withdrawn', requestId: (req as any).requestId });
  res.json({ status: inv.status });
}));

startupRouter.get('/applications', asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const bids = await Bid.find({ startupOrgId: auth.organisation._id }).sort({ updatedAt: -1 }).lean();
  const rows = [];
  for (const b of bids as any[]) {
    const round = await Round.findById(b.roundId).lean();
    if (!round) continue;
    const ch = await Challenge.findById(round.challengeId).lean();
    rows.push({
      id: String(b._id), roundId: String(round._id), roundCode: round.code, title: round.title, slug: ch?.slug ?? '',
      status: b.status, alias: b.alias, version: b.version, source: b.source, receiptNumber: b.receiptNumber,
      submittedAt: b.submittedAt, closeAt: round.closeAt, roundStatus: round.status
    });
  }
  res.json({ applications: rows });
}));

startupRouter.get('/applications/:id', asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  res.json(await startupApplicationDetail(String(auth.organisation._id), req.params.id));
}));

startupRouter.get('/challenges/:id/apply', asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const round: any = await Round.findById(req.params.id).lean();
  if (!round || !['OPEN', 'CLOSED', 'EVALUATING', 'DECIDED'].includes(round.status)) throw err.notFound('Challenge call not found');
  const ch = await Challenge.findById(round.challengeId).lean();
  const org = await Organisation.findById(round.organisationId).lean();
  const profile: any = await StartupProfile.findOne({ organisationId: auth.organisation._id }).lean();
  const policy = round.eligibility ?? { minTurnoverLakh: 0, minYears: 0, requireVerified: true, requireFieldReady: true };
  const breakdown = profile ? await startupEligibilityBreakdown(profile, policy, round) : null;
  const invitation = await ApplicationInvitation.findOne({ roundId: round._id, startupOrgId: auth.organisation._id }).lean();
  const bid = await Bid.findOne({ roundId: round._id, startupOrgId: auth.organisation._id }).lean();
  const now = await getBusinessNow();
  const open = round.status === 'OPEN' && now.getTime() < new Date(round.closeAt).getTime();
  res.json({
    round: {
      id: String(round._id), code: round.code, version: round.version, title: round.title, outcome: round.outcome, scope: round.scope,
      organisationName: org?.name ?? '', closeAt: round.closeAt, trialStartAt: round.trialStartAt, trialDays: round.trialDays,
      targetPercent: round.targetPercent, budgetPaise: round.budgetPaise, budgetINR: round.budgetPaise / 100, status: round.status,
      effectiveOpen: open, weights: round.weights, tags: round.tags, measurementMode: round.measurementMode, metric: round.metric,
      eligibility: policy, eligibilityRationale: round.eligibilityRationale, milestones: round.milestones, slug: ch?.slug ?? ''
    },
    eligibility: breakdown,
    profilePresent: Boolean(profile),
    invitation: invitation ? { id: String(invitation._id), status: invitation.status } : null,
    application: bid ? { id: String(bid._id), status: bid.status, version: bid.version, lockVersion: bid.lockVersion, technical: bid.technical, declarations: bid.declarations, evidenceFileIds: (bid.evidenceFileIds ?? []).map(String), identityFileIds: (bid.identityFileIds ?? []).map(String), receiptNumber: bid.receiptNumber, submittedAt: bid.submittedAt, alias: bid.alias } : null,
    canSubmit: open && Boolean(breakdown?.eligible)
  });
}));

startupRouter.put('/challenges/:id/apply', asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const body = parseBody(z.object({
    technical: z.record(z.any()).optional(), declarations: z.record(z.any()).optional(),
    evidenceFileIds: z.array(z.string()).optional(), identityFileIds: z.array(z.string()).optional(),
    expectedVersion: z.number().int().nonnegative().optional()
  }), req.body);
  const bid = await saveBidDraft({ orgId: String(auth.organisation._id), userId: String(auth.user._id), userName: auth.user.name, roundId: req.params.id, ...body, requestId: (req as any).requestId });
  res.json({ application: { id: String(bid._id), status: bid.status, version: bid.version, lockVersion: bid.lockVersion, alias: bid.alias, technical: bid.technical, declarations: bid.declarations, evidenceFileIds: (bid.evidenceFileIds ?? []).map(String), identityFileIds: (bid.identityFileIds ?? []).map(String) } });
}));

startupRouter.get('/pilots', asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const pilots = await Pilot.find({ startupOrgId: auth.organisation._id }).sort({ createdAt: -1 }).lean();
  const rows = [];
  for (const p of pilots as any[]) {
    const dept = await Organisation.findById(p.organisationId).lean();
    const ms = await Milestone.find({ pilotId: p._id }).lean();
    rows.push({ id: String(p._id), code: p.code, title: p.title, status: p.status, departmentName: dept?.name ?? '', amountPaise: p.amountPaise, startAt: p.startAt, endAt: p.endAt, milestones: ms.map((m: any) => ({ key: m.key, title: m.title, status: m.status, amountPaise: m.amountPaise })) });
  }
  res.json({ pilots: rows });
}));

startupRouter.get('/payments', asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const pilots = await Pilot.find({ startupOrgId: auth.organisation._id }).lean();
  const rows = [];
  for (const p of pilots as any[]) {
    const reviews = await models.PaymentReview.find({ pilotId: p._id }).sort({ createdAt: -1 }).lean();
    for (const r of reviews as any[]) {
      const ms = await Milestone.findById(r.milestoneId).lean();
      rows.push({
        id: String(r._id), pilotId: String(p._id), pilotCode: p.code, pilotTitle: p.title, milestoneKey: ms?.key ?? '', milestoneTitle: ms?.title ?? '',
        status: r.status, amountPaise: r.amountPaise, amountINR: r.amountPaise / 100, createdAt: r.createdAt, dueAt: r.dueAt,
        settlement: r.settlement ?? null,
        timeline: (r.reviewerHistory ?? []).filter((h: any) => ['QUEUED', 'IN_REVIEW', 'HELD', 'RETURNED', 'APPROVED_FOR_PROCESSING', 'SETTLED_SIMULATED'].includes(h.toStatus)).map((h: any) => ({
          status: h.toStatus, at: h.at, reason: h.reason,
          label: h.toStatus === 'SETTLED_SIMULATED' ? 'Simulated settlement recorded' : h.toStatus === 'APPROVED_FOR_PROCESSING' ? 'Approved for processing (not a payment)' : h.toStatus === 'HELD' ? 'Held for review' : h.toStatus === 'RETURNED' ? 'Returned for clarification' : h.toStatus === 'QUEUED' ? 'Queued for finance review' : 'In finance review'
        }))
      });
    }
  }
  res.json({ payments: rows, note: 'All payments are simulated records. No money moves and no bank integration exists.' });
}));

// ----------------------------- Bids and agreements (role checked in service) -----------------------------
export const bidRouter = Router();
bidRouter.use(requireAuth, requireWorkspace(['STARTUP_MEMBER']));

bidRouter.post('/:id/submit', idempotency(true), asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const body = parseBody(z.object({ expectedVersion: z.number().int().nonnegative().optional() }), req.body ?? {});
  const result = await submitBid({ orgId: String(auth.organisation._id), userId: String(auth.user._id), userName: auth.user.name, bidId: req.params.id, requestId: (req as any).requestId, expectedVersion: body.expectedVersion });
  res.json({ ...result, note: 'Bid counts only after final submission. The receipt is immutable.' });
}));

bidRouter.post('/:id/withdraw', idempotency(true), asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const body = parseBody(z.object({ reason: z.string().trim().min(5).max(500) }), req.body);
  const bid = await withdrawBid({ orgId: String(auth.organisation._id), userId: String(auth.user._id), userName: auth.user.name, bidId: req.params.id, reason: body.reason, requestId: (req as any).requestId });
  res.json({ bid: { id: String(bid._id), status: bid.status, withdrawnAt: bid.withdrawnAt } });
}));

// Supporting bid attachments: technical evidence is separate from identity documents and is never sent to experts as an original file.
const bidUpload = uploadMemory();
bidRouter.post('/:id/files', bidUpload.single('file'), asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const bid: any = await Bid.findOne({ _id: req.params.id, startupOrgId: auth.organisation._id });
  if (!bid) throw err.notFound('Application not found');
  if (['SELECTED', 'UNSUCCESSFUL'].includes(bid.status)) throw err.conflict('INVALID_STATE', 'Decided applications cannot take new attachments');
  if (!req.file) throw err.invalid('Choose a PDF, PNG or JPEG file', [{ field: 'file', message: 'Choose a file' }]);
  const kind = detectKind(req.file.originalname);
  if (!kind || !['pdf', 'png', 'jpeg'].includes(kind)) throw err.invalid('Attachments must be PDF, PNG or JPEG', [{ field: 'file', message: 'Use PDF, PNG or JPEG' }]);
  const docKind = req.body.kind === 'identity' ? 'identity' : 'technical';
  const file = await savePrivateFile({ buffer: req.file.buffer, originalName: req.file.originalname, kind, ownerUserId: String(auth.user._id), organisationId: String(auth.organisation._id), purpose: docKind === 'identity' ? 'BID_IDENTITY' : 'BID_EVIDENCE' });
  if (docKind === 'identity') bid.identityFileIds = [...(bid.identityFileIds ?? []), file._id];
  else bid.evidenceFileIds = [...(bid.evidenceFileIds ?? []), file._id];
  await bid.save();
  await recordAudit({ organisationId: String(auth.organisation._id), actor: { userId: String(auth.user._id), name: auth.user.name, role: 'STARTUP_MEMBER' }, action: 'BID_FILE_ATTACHED', entityType: 'Bid', entityId: String(bid._id), reason: `${docKind === 'identity' ? 'Identity' : 'Anonymous technical'} attachment added`, requestId: (req as any).requestId });
  res.status(201).json({ file: { id: String(file._id), name: file.originalName, mime: file.mime, size: file.size, kind: docKind } });
}));

export const agreementRouter = Router();
agreementRouter.use(requireAuth);

agreementRouter.post('/:id/acknowledge', idempotency(true), asyncHandler(async (req, res) => {
  const auth = authOf(req);
  if (!auth.session.activeMembershipId) throw new AppError(403, 'NO_WORKSPACE', 'Select an approved workspace first');
  const membership = await models.Membership.findOne({ _id: auth.session.activeMembershipId, userId: auth.user._id, status: 'ACTIVE' }).lean();
  if (!membership || !['OFFICER', 'STARTUP_MEMBER'].includes(membership.role)) throw err.forbidden('Only the department officer or the selected startup can acknowledge this agreement', 'ROLE_REQUIRED');
  const agreement = await acknowledgeAgreement({ agreementId: req.params.id, userId: String(auth.user._id), userName: auth.user.name, role: membership.role, orgId: String(membership.organisationId), requestId: (req as any).requestId });
  res.json({ agreement: { id: String(agreement._id), version: agreement.version, status: agreement.status, acknowledgements: agreement.acknowledgements } });
}));

// ----------------------------- Expert -----------------------------
export const expertRouter = Router();
expertRouter.use(requireAuth, requireWorkspace(['EXPERT']));

expertRouter.get('/', asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  res.json({ assignments: await expertAssignments(String(auth.user._id), String(auth.organisation._id)) });
}));

expertRouter.get('/assignments/:id', asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  res.json(await getExpertAssignment(req.params.id, String(auth.user._id), String(auth.organisation._id)));
}));

expertRouter.post('/assignments/:id/conflict', asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const body = parseBody(z.object({ hasConflict: z.boolean(), reason: z.string().trim().max(1000).optional() }), req.body);
  const a = await declareConflict({ assignmentId: req.params.id, userId: String(auth.user._id), orgId: String(auth.organisation._id), hasConflict: body.hasConflict, reason: body.reason, requestId: (req as any).requestId });
  res.json({ assignment: { id: String(a._id), status: a.status, conflictDeclared: a.conflictDeclared, hasConflict: a.hasConflict } });
}));

expertRouter.post('/assignments/:id/leak-report', asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const body = parseBody(z.object({ reason: z.string().trim().min(5).max(1000) }), req.body);
  res.json(await leakReport({ assignmentId: req.params.id, userId: String(auth.user._id), orgId: String(auth.organisation._id), reason: body.reason, requestId: (req as any).requestId }));
}));

expertRouter.put('/assignments/:id/reviews', asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const body = parseBody(z.object({ marks: z.record(z.any()) }), req.body);
  const review = await saveReview({ assignmentId: req.params.id, userId: String(auth.user._id), orgId: String(auth.organisation._id), marks: body.marks, requestId: (req as any).requestId });
  res.json({ review: { id: String(review!._id), status: review!.status, marks: review!.marks, total: review!.total, weightedPoints: review!.weightedPoints } });
}));

expertRouter.post('/reviews/:id/finalise', idempotency(true), asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const review = await finaliseReview({ reviewId: req.params.id, userId: String(auth.user._id), orgId: String(auth.organisation._id), requestId: (req as any).requestId });
  res.json({ review: { id: String(review._id), status: review.status, total: review.total, weightedPoints: review.weightedPoints, finalisedAt: review.finalisedAt, locked: true } });
}));

// ----------------------------- Validator -----------------------------
export const validatorRouter = Router();
validatorRouter.use(requireAuth, requireWorkspace(['VALIDATOR']));

validatorRouter.get('/', asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const { validatorQueue } = await import('../services/pilots.js');
  res.json({ assignments: await validatorQueue(String(auth.user._id), String(auth.organisation._id)) });
}));

validatorRouter.get('/reviews/:id', asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const { validatorCase } = await import('../services/pilots.js');
  res.json(await validatorCase(req.params.id, String(auth.user._id), String(auth.organisation._id)));
}));

validatorRouter.post('/assignments/:id/conflict', asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const body = parseBody(z.object({ hasConflict: z.boolean(), reason: z.string().trim().max(1000).optional() }), req.body);
  const a = await declareConflict({ assignmentId: req.params.id, userId: String(auth.user._id), orgId: String(auth.organisation._id), hasConflict: body.hasConflict, reason: body.reason, requestId: (req as any).requestId });
  res.json({ assignment: { id: String(a._id), status: a.status, conflictDeclared: a.conflictDeclared, hasConflict: a.hasConflict } });
}));

// ----------------------------- Officer screening actions -----------------------------
export const officerScreeningRouter = Router();
officerScreeningRouter.use(requireAuth, requireWorkspace(['OFFICER']));

officerScreeningRouter.post('/rounds/:id/assignments', asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const body = parseBody(z.object({ reviewerUserIds: z.array(z.string().min(1)).min(1).max(5), bidIds: z.array(z.string()).optional() }), req.body);
  res.status(201).json(await assignExperts({ roundId: req.params.id, orgId: String(auth.organisation._id), userId: String(auth.user._id), userName: auth.user.name, reviewerUserIds: body.reviewerUserIds, bidIds: body.bidIds, requestId: (req as any).requestId }));
}));

officerScreeningRouter.get('/rounds/:id/selection', asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  res.json(await selectionBoard(req.params.id, String(auth.organisation._id)));
}));

officerScreeningRouter.post('/rounds/:id/selection', idempotency(true), asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const body = parseBody(z.object({
    decision: z.enum(['SELECT', 'NO_SELECTION', 'RETURN_FOR_REVIEW']), selectedBidId: z.string().optional(),
    reason: z.string().trim().max(2000), exceptionalRationale: z.string().trim().max(2000).optional(),
    independentApproverId: z.string().optional(), approvalPolicyRef: z.string().trim().max(200).optional()
  }), req.body);
  const result = await recordSelection({ roundId: req.params.id, orgId: String(auth.organisation._id), userId: String(auth.user._id), userName: auth.user.name, ...body, requestId: (req as any).requestId });
  const board = await selectionBoard(req.params.id, String(auth.organisation._id));
  res.json({ result, board });
}));

officerScreeningRouter.patch('/agreements/:id', asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const body = parseBody(z.object({ terms: z.record(z.any()).optional(), milestones: z.array(z.record(z.any())).optional() }), req.body);
  const result = await updateAgreement({ agreementId: req.params.id, orgId: String(auth.organisation._id), userId: String(auth.user._id), userName: auth.user.name, body, requestId: (req as any).requestId });
  res.json({ agreement: { id: String(result.agreement._id), version: result.agreement.version, status: result.agreement.status, terms: result.agreement.terms, milestones: result.agreement.milestones }, pilot: { id: String(result.pilot._id), status: result.pilot.status, agreementVersion: result.pilot.agreementVersion } });
}));

officerScreeningRouter.post('/agreements/:id/review', asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const body = parseBody(z.object({ area: z.enum(['RISK', 'CLAUSES', 'DATA_ACCESS']), note: z.string().trim().min(5).max(2000) }), req.body);
  const agreement = await reviewAgreement({ agreementId: req.params.id, userId: String(auth.user._id), userName: auth.user.name, orgId: String(auth.organisation._id), role: 'OFFICER', area: body.area, note: body.note, requestId: (req as any).requestId });
  res.json({ agreement: { id: String(agreement._id), version: agreement.version, reviews: agreement.reviews } });
}));

officerScreeningRouter.post('/pilots/:id/activate', idempotency(true), asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  res.json(await activatePilot({ pilotId: req.params.id, orgId: String(auth.organisation._id), userId: String(auth.user._id), userName: auth.user.name, requestId: (req as any).requestId }));
}));

officerScreeningRouter.post('/pilots/:id/validators', asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const body = parseBody(z.object({ validatorUserId: z.string().min(1) }), req.body);
  res.status(201).json(await assignValidator({ pilotId: req.params.id, orgId: String(auth.organisation._id), userId: String(auth.user._id), userName: auth.user.name, validatorUserId: body.validatorUserId, requestId: (req as any).requestId }));
}));

// ----------------------------- Finance -----------------------------
export const financeRouter = Router();
financeRouter.use(requireAuth, requireWorkspace(['FINANCE']));

financeRouter.get('/', asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const { financeQueue } = await import('../services/pilots.js');
  res.json({ reviews: await financeQueue(String(auth.user._id), String(auth.organisation._id)) });
}));

financeRouter.get('/reviews/:id', asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const { financeReviewDetail } = await import('../services/pilots.js');
  res.json(await financeReviewDetail(req.params.id, String(auth.user._id), String(auth.organisation._id)));
}));

financeRouter.post('/reviews/:id/decision', idempotency(true), asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const { financeDecision } = await import('../services/pilots.js');
  const body = parseBody(z.object({ action: z.enum(['START_REVIEW', 'APPROVE_FOR_PROCESSING', 'HOLD', 'RETURN_FOR_CLARIFICATION']), reason: z.string().trim().max(1000), expectedVersion: z.number().int().nonnegative().optional() }), req.body);
  res.json(await financeDecision({ reviewId: req.params.id, userId: String(auth.user._id), userName: auth.user.name, orgId: String(auth.organisation._id), ...body, requestId: (req as any).requestId }));
}));

financeRouter.post('/reviews/:id/settlement', idempotency(true), asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const { recordSettlement } = await import('../services/pilots.js');
  const body = parseBody(z.object({ reference: z.string().trim().min(3).max(120), note: z.string().trim().max(500).optional(), expectedVersion: z.number().int().nonnegative().optional() }), req.body);
  res.json(await recordSettlement({ reviewId: req.params.id, userId: String(auth.user._id), userName: auth.user.name, orgId: String(auth.organisation._id), ...body, requestId: (req as any).requestId }));
}));

export { SP, ResearchList, Selection, ApplicationInvitation };
