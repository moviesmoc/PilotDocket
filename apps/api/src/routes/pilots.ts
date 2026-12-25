import { Router } from 'express';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { detectEvidenceAnomalies } from '@pilotdocket/domain';
import { asyncHandler, err, parseBody, AppError } from '../errors.js';
import { models } from '../models.js';
import { authOf, requireAuth, requireWorkspace, workspaceOf } from '../security.js';
import { idempotency } from '../idempotency.js';
import { uploadMemory } from '../storage.js';
import { getBusinessNow } from '../clock.js';
import {
  buildHandoverRecord, handoverPdf as buildHandoverPdf, clearancesView, compareClaim, createObligation, decideCertificate,
  expansionView, extendCorrectionWindow, financeReviewDetail, loadPilotForUser, obligationsView, pilotTimeline, pilotWorkspace,
  publicAssessment, reasonReport, recordClearance, recordExpansionDecision, submitClaimCsv, submitReviewedMetricClaim,
  updateObligation, uploadCertificate, uploadReference, validateAssessment
} from '../services/pilots.js';

const { Pilot, Milestone, ClaimVersion, Assessment, ReferenceVersion, Validation, MilestoneDocument, SiteClearance, Obligation, PaymentReview, Assignment, Organisation, PrivateFile } = models;
export const pilotsRouter = Router();
const upload = uploadMemory();

function hashUpload(req: any, _res: any, next: any) {
  if (req.file?.buffer) {
    req.body = { ...(req.body ?? {}), __fileSha: createHash('sha256').update(req.file.buffer).digest('hex') };
  }
  next();
}

pilotsRouter.get('/pilots/:id', requireAuth, asyncHandler(async (req, res) => {
  const auth = authOf(req);
  res.json(await pilotWorkspace(req.params.id, String(auth.user._id)));
}));

pilotsRouter.get('/pilots/:id/references', requireAuth, asyncHandler(async (req, res) => {
  const auth = authOf(req);
  await loadPilotForUser(req.params.id, String(auth.user._id));
  const refs = await ReferenceVersion.find({ pilotId: req.params.id }).sort({ kind: 1, version: 1 }).lean();
  res.json({
    references: refs.map((r: any) => ({ id: String(r._id), kind: r.kind, version: r.version, rowCount: r.rowCount, digest: r.digest, uploadedAt: r.uploadedAt, locked: r.locked, uploadedBy: String(r.uploadedBy), fileId: String(r.fileId) })),
    note: 'The schedule is fixed before the trial and locked. The municipal log is versioned; each new version is frozen for a fresh assessment.'
  });
}));

pilotsRouter.post('/pilots/:id/references', requireAuth, requireWorkspace(['OFFICER']), upload.single('file'), hashUpload, idempotency(true), asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  if (!req.file) throw err.invalid('Choose a CSV file', [{ field: 'file', message: 'Choose a CSV file' }]);
  const kind = req.body.kind === 'MUNICIPAL_LOG' ? 'MUNICIPAL_LOG' : req.body.kind === 'SCHEDULE' ? 'SCHEDULE' : null;
  if (!kind) throw err.invalid('Select the reference type', [{ field: 'kind', message: 'Use SCHEDULE or MUNICIPAL_LOG' }]);
  if (!req.file.originalname.toLowerCase().endsWith('.csv')) throw err.invalid('Reference files must be CSV', [{ field: 'file', message: 'Use a .csv file' }]);
  const result = await uploadReference({ pilotId: req.params.id, orgId: String(auth.organisation._id), userId: String(auth.user._id), userName: auth.user.name, kind, buffer: req.file.buffer, originalName: req.file.originalname, requestId: (req as any).requestId });
  res.status(201).json(result);
}));

pilotsRouter.get('/pilots/:id/evidence', requireAuth, asyncHandler(async (req, res) => {
  const auth = authOf(req);
  const ctx = await loadPilotForUser(req.params.id, String(auth.user._id));
  const { pilot, roles } = ctx;
  const now = await getBusinessNow();
  const milestones = await Milestone.find({ pilotId: pilot._id }).sort({ createdAt: 1 }).lean();
  const focusId = req.query.milestoneId ? String(req.query.milestoneId) : (milestones.find((m: any) => m.latestAssessmentId)?._id ?? milestones[0]?._id);
  const focus: any = milestones.find((m: any) => String(m._id) === String(focusId)) ?? milestones[0] ?? null;
  const claims = focus ? await ClaimVersion.find({ milestoneId: focus._id }).sort({ version: 1 }).lean() : [];
  const assessments = focus ? await Assessment.find({ milestoneId: focus._id }).sort({ createdAt: 1 }).lean() : [];
  const validations = focus ? await Validation.find({ milestoneId: focus._id }).sort({ signedAt: 1 }).lean() : [];
  const refs = await ReferenceVersion.find({ pilotId: pilot._id }).sort({ kind: 1, version: 1 }).lean();
  const refById = new Map<string, any>((refs as any[]).map((r: any) => [String(r._id), r]));
  const enrichAnomaly = (a: any) => {
    if (a.anomalyReport) return a.anomalyReport;
    if (a.result?.mode !== 'ON_TIME_PICKUPS') return null;
    const schedRef = refById.get(String(a.scheduleVersionId ?? ''));
    if (!schedRef) return null;
    const munRef = a.municipalVersionId ? refById.get(String(a.municipalVersionId)) : null;
    const dueById = new Map<string, number>((schedRef.data ?? []).map((row: any) => [row.id, Number(row.due)]));
    const completedById = munRef ? new Map<string, number>((munRef.data ?? []).map((row: any) => [row.id, Number(row.completed)])) : null;
    return detectEvidenceAnomalies({
      scheduleIds: (schedRef.data ?? []).map((row: any) => row.id),
      dueById,
      completedById,
      claimResult: {
        rows: a.result.rows ?? 0,
        duplicateCount: a.result.duplicateCount ?? 0,
        matched: a.result.matched ?? [],
        flags: a.result.flags ?? []
      }
    });
  };
  const startupMember = roles.includes('STARTUP_MEMBER');
  const windowOpen = !pilot.correctionClosesAt || now.getTime() < new Date(pilot.correctionClosesAt).getTime();
  const canUpload = startupMember && ['ACTIVE', 'UNDER_REVIEW'].includes(pilot.status) && windowOpen;
  res.json({
    pilot: { id: String(pilot._id), code: pilot.code, title: pilot.title, status: pilot.status, measureMode: pilot.measureMode, targetPercent: pilot.targetPercent, metric: pilot.metric, trialDays: pilot.trialDays, startAt: pilot.startAt, endAt: pilot.endAt, correctionClosesAt: pilot.correctionClosesAt },
    milestone: focus ? { id: String(focus._id), key: focus.key, title: focus.title, amountPaise: focus.amountPaise, target: focus.target, comparator: focus.comparator, unit: focus.unit, baseline: focus.baseline, status: focus.status, latestClaimVersionId: focus.latestClaimVersionId ? String(focus.latestClaimVersionId) : null, latestAssessmentId: focus.latestAssessmentId ? String(focus.latestAssessmentId) : null } : null,
    references: refs.map((r: any) => ({ id: String(r._id), kind: r.kind, version: r.version, rowCount: r.rowCount, digest: r.digest, uploadedAt: r.uploadedAt, locked: r.locked })),
    claims: claims.map((c: any) => ({ id: String(c._id), version: c.version, uploadedAt: c.uploadedAt, digest: c.digest, rowCount: c.rowCount, reason: c.reason })),
    assessments: assessments.map((a: any) => ({
      ...publicAssessment(a),
      anomalyReport: enrichAnomaly(a),
      claimVersion: (claims.find((c: any) => String(c._id) === String(a.claimVersionId)) as any)?.version ?? null
    })),
    validations: validations.map((v: any) => ({ id: String(v._id), assessmentId: String(v.assessmentId), decision: v.decision, reason: v.reason, evidenceVersion: v.evidenceVersion, signedAt: v.signedAt, fieldCheckNotes: roles.includes('OFFICER') || roles.includes('VALIDATOR') ? v.fieldCheckNotes : undefined, validatorName: undefined })),
    permissions: { canUpload, canUploadReviewedMetric: canUpload && pilot.measureMode === 'REVIEWED_METRIC', requiresReason: claims.length > 0, windowOpen, roles, canValidate: roles.includes('VALIDATOR') && ctx.validatorAssignment?.conflictDeclared && !ctx.validatorAssignment?.hasConflict && ctx.validatorAssignment?.status !== 'RECUSED' },
    now: now.toISOString()
  });
}));

pilotsRouter.post('/milestones/:id/claims', requireAuth, requireWorkspace(['STARTUP_MEMBER']), upload.single('file'), hashUpload, idempotency(true), asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const milestone = await Milestone.findById(req.params.id).lean();
  if (!milestone) throw err.notFound('Milestone not found');
  const pilot: any = await Pilot.findById(milestone.pilotId).lean();
  if (!pilot || String(pilot.startupOrgId) !== String(auth.organisation._id)) throw err.forbidden('Only the selected startup can submit claims', 'WRONG_ORGANISATION');
  if (pilot.measureMode === 'REVIEWED_METRIC') {
    const body = req.body ?? {};
    const observed = Number(body.observed);
    if (body.observed === undefined || body.observed === '' || !Number.isFinite(observed)) throw err.invalid('Enter the observed value', [{ field: 'observed', message: 'Enter a number' }]);
    const sampleSize = body.sampleSize !== undefined && body.sampleSize !== '' ? Number(body.sampleSize) : null;
    if (sampleSize !== null && (!Number.isFinite(sampleSize) || sampleSize < 0)) throw err.invalid('Sample size must be a non-negative number', [{ field: 'sampleSize', message: 'Enter a non-negative number' }]);
    let supportFileId: string | null = null;
    if (req.file) {
      const kind = req.file.originalname.toLowerCase().endsWith('.pdf') ? 'pdf' : req.file.originalname.toLowerCase().endsWith('.png') ? 'png' : 'jpeg';
      const { savePrivateFile } = await import('../storage.js');
      const f = await savePrivateFile({ buffer: req.file.buffer, originalName: req.file.originalname, kind: kind as any, ownerUserId: String(auth.user._id), organisationId: String(auth.organisation._id), purpose: 'CLAIM_SUPPORT' });
      supportFileId = String(f._id);
    }
    const result = await submitReviewedMetricClaim({ pilotId: String(pilot._id), milestoneId: String(milestone._id), userId: String(auth.user._id), userName: auth.user.name, observed, sampleSize, note: String(body.note ?? ''), reason: String(body.reason ?? ''), requestId: (req as any).requestId });
    if (supportFileId) await ClaimVersion.updateOne({ _id: result.claim.id }, { $set: { supportFileId } });
    res.status(201).json(result);
    return;
  }
  if (!req.file) throw err.invalid('Choose a CSV claim file', [{ field: 'file', message: 'Upload a pickup_id CSV file' }]);
  if (!req.file.originalname.toLowerCase().endsWith('.csv')) throw err.invalid('Claim files must be CSV', [{ field: 'file', message: 'Use a .csv file' }]);
  const result = await submitClaimCsv({ pilotId: String(pilot._id), milestoneId: String(milestone._id), userId: String(auth.user._id), userName: auth.user.name, buffer: req.file.buffer, originalName: req.file.originalname, reason: String(req.body?.reason ?? ''), requestId: (req as any).requestId });
  res.status(201).json(result);
}));

pilotsRouter.post('/claims/:id/compare', asyncHandler(async (req, res) => {
  const auth = authOf(req);
  res.json(await compareClaim({ claimId: req.params.id, userId: String(auth.user._id), requestId: (req as any).requestId }));
}));

pilotsRouter.post('/assessments/:id/validate', requireAuth, requireWorkspace(['VALIDATOR']), idempotency(true), asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const body = parseBody(z.object({ decision: z.enum(['SIGN_OFF', 'RETURN', 'DISPUTE']).default('SIGN_OFF'), reason: z.string().trim().max(2000), fieldCheckNotes: z.string().trim().max(2000).optional(), identityConfirmed: z.boolean().optional(), evidenceVersion: z.number().int().optional() }), req.body);
  const result = await validateAssessment({ assessmentId: req.params.id, userId: String(auth.user._id), userName: auth.user.name, orgId: String(auth.organisation._id), ...body, decision: body.decision ?? 'SIGN_OFF', requestId: (req as any).requestId });
  res.json(result);
}));

pilotsRouter.post('/assessments/:id/dispute', requireAuth, requireWorkspace(['VALIDATOR']), idempotency(true), asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const body = parseBody(z.object({ reason: z.string().trim().min(5).max(2000), fieldCheckNotes: z.string().trim().max(2000).optional() }), req.body);
  const result = await validateAssessment({ assessmentId: req.params.id, userId: String(auth.user._id), userName: auth.user.name, orgId: String(auth.organisation._id), decision: 'DISPUTE', reason: body.reason, fieldCheckNotes: body.fieldCheckNotes, requestId: (req as any).requestId });
  res.json(result);
}));

pilotsRouter.post('/milestones/:id/documents', requireAuth, requireWorkspace(['STARTUP_MEMBER']), upload.single('file'), hashUpload, idempotency(true), asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const milestone = await Milestone.findById(req.params.id).lean();
  if (!milestone) throw err.notFound('Milestone not found');
  const pilot: any = await Pilot.findById(milestone.pilotId).lean();
  if (!pilot || String(pilot.startupOrgId) !== String(auth.organisation._id)) throw err.forbidden('Only the selected startup can upload milestone documents', 'WRONG_ORGANISATION');
  if (!req.file) throw err.invalid('Choose a PDF, PNG or JPEG document', [{ field: 'file', message: 'Choose a document' }]);
  if (!/\.(pdf|png|jpe?g)$/i.test(req.file.originalname)) throw err.invalid('Milestone documents must be PDF, PNG or JPEG', [{ field: 'file', message: 'Allowed: PDF, PNG, JPEG' }]);
  const result = await uploadCertificate({ pilotId: String(pilot._id), milestoneId: String(milestone._id), userId: String(auth.user._id), userName: auth.user.name, buffer: req.file.buffer, originalName: req.file.originalname, requestId: (req as any).requestId });
  res.status(201).json(result);
}));

pilotsRouter.post('/pilots/:id/documents/:docId/decision', requireAuth, requireWorkspace(['OFFICER']), idempotency(true), asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const body = parseBody(z.object({ accept: z.boolean(), reason: z.string().trim().max(1000).optional() }), req.body);
  const result = await decideCertificate({ pilotId: req.params.id, documentId: req.params.docId, orgId: String(auth.organisation._id), userId: String(auth.user._id), userName: auth.user.name, accept: body.accept, reason: body.reason, requestId: (req as any).requestId });
  res.json(result);
}));

pilotsRouter.get('/pilots/:id/obligations', requireAuth, asyncHandler(async (req, res) => {
  const auth = authOf(req);
  res.json(await obligationsView(req.params.id, String(auth.user._id)));
}));

pilotsRouter.post('/pilots/:id/obligations', requireAuth, requireWorkspace(['OFFICER']), asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const doc = await createObligation({ pilotId: req.params.id, orgId: String(auth.organisation._id), userId: String(auth.user._id), userName: auth.user.name, body: req.body, requestId: (req as any).requestId });
  res.status(201).json({ obligation: { id: String(doc._id), title: doc.title, status: doc.status } });
}));

pilotsRouter.patch('/obligations/:id', asyncHandler(async (req, res) => {
  const auth = authOf(req);
  const doc = await updateObligation({ obligationId: req.params.id, userId: String(auth.user._id), userName: auth.user.name, body: req.body, requestId: (req as any).requestId });
  res.json({ obligation: { id: String(doc._id), status: doc.status, resolution: doc.resolution, dispute: doc.dispute, dueAt: doc.dueAt, evidenceRef: doc.evidenceRef } });
}));

pilotsRouter.get('/pilots/:id/clearances', requireAuth, asyncHandler(async (req, res) => {
  const auth = authOf(req);
  res.json(await clearancesView(req.params.id, String(auth.user._id)));
}));

pilotsRouter.post('/pilots/:id/clearances', requireAuth, requireWorkspace(['OFFICER']), asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const body = parseBody(z.object({ siteKey: z.string().min(1), cleared: z.boolean(), evidenceRef: z.string().trim().max(500).optional() }), req.body);
  res.json(await recordClearance({ pilotId: req.params.id, orgId: String(auth.organisation._id), userId: String(auth.user._id), userName: auth.user.name, siteKey: body.siteKey, cleared: body.cleared, evidenceRef: body.evidenceRef, requestId: (req as any).requestId }));
}));

pilotsRouter.get('/pilots/:id/expansion', requireAuth, asyncHandler(async (req, res) => {
  const auth = authOf(req);
  res.json(await expansionView(req.params.id, String(auth.user._id)));
}));

const expansionSchema = z.object({
  decision: z.enum(['STOP', 'EXTEND_TRIAL', 'RECOMMEND_WIDER_PROCUREMENT']), reason: z.string().trim().max(2000),
  cost: z.string().trim().max(1000).optional(), risk: z.string().trim().max(1000).optional(), capacity: z.string().trim().max(1000).optional(),
  remainingApprovals: z.string().trim().max(1000).optional(), extendDays: z.number().int().min(1).max(180).optional()
});

pilotsRouter.post('/pilots/:id/decisions', requireAuth, requireWorkspace(['OFFICER']), idempotency(true), asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const body = parseBody(expansionSchema, req.body);
  res.status(201).json(await recordExpansionDecision({ pilotId: req.params.id, orgId: String(auth.organisation._id), userId: String(auth.user._id), userName: auth.user.name, ...body, requestId: (req as any).requestId }));
}));

pilotsRouter.post('/pilots/:id/expansion', requireAuth, requireWorkspace(['OFFICER']), idempotency(true), asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const body = parseBody(expansionSchema, req.body);
  res.status(201).json(await recordExpansionDecision({ pilotId: req.params.id, orgId: String(auth.organisation._id), userId: String(auth.user._id), userName: auth.user.name, ...body, requestId: (req as any).requestId }));
}));

pilotsRouter.post('/pilots/:id/correction-extension', requireAuth, requireWorkspace(['OFFICER']), asyncHandler(async (req, res) => {
  const auth = workspaceOf(req);
  const body = parseBody(z.object({ newClosesAt: z.string().min(10), reason: z.string().trim().max(1000) }), req.body);
  res.json(await extendCorrectionWindow({ pilotId: req.params.id, orgId: String(auth.organisation._id), userId: String(auth.user._id), userName: auth.user.name, newClosesAt: body.newClosesAt, reason: body.reason, requestId: (req as any).requestId }));
}));

pilotsRouter.get('/pilots/:id/events', requireAuth, asyncHandler(async (req, res) => {
  const auth = authOf(req);
  res.json(await pilotTimeline(req.params.id, String(auth.user._id)));
}));

pilotsRouter.get('/pilots/:id/export', requireAuth, asyncHandler(async (req, res) => {
  const auth = authOf(req);
  const format = req.query.format === 'pdf' ? 'pdf' : 'json';
  const record = await buildHandoverRecord(req.params.id, String(auth.user._id));
  if (format === 'json') {
    res.setHeader('Content-Disposition', `attachment; filename="${record.pilot.code}-handover.json"`);
    res.json(record);
    return;
  }
  const pdf = await buildHandoverPdf(record);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Length', String(pdf.length));
  res.setHeader('Content-Disposition', `attachment; filename="${record.pilot.code}-handover.pdf"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(pdf);
}));

pilotsRouter.get('/assessments/:id/report', requireAuth, asyncHandler(async (req, res) => {
  const auth = authOf(req);
  const assessment = await Assessment.findById(req.params.id).lean();
  if (!assessment) throw err.notFound('Assessment not found');
  const ctx = await loadPilotForUser(String(assessment.pilotId), String(auth.user._id));
  if (ctx.roles.length === 1 && ctx.roles[0] === 'FINANCE') throw err.forbidden('Finance receives the authorised review record, not the raw reason report', 'ROLE_REQUIRED');
  const format = req.query.format === 'csv' ? 'csv' : req.query.format === 'pdf' ? 'pdf' : 'json';
  const report = await reasonReport(req.params.id, String(auth.user._id), format);
  res.setHeader('Content-Type', report.contentType);
  res.setHeader('Content-Disposition', `attachment; filename="${report.filename}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(report.body);
}));

export { PrivateFile, SiteClearance, Obligation, PaymentReview, Assignment, Organisation, AppError };
