import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { asyncHandler, err, parseBody, AppError } from '../errors.js';
import { models } from '../models.js';
import { consumeSingleUseToken, createSingleUseToken, normaliseEmail, requireAuth } from '../security.js';
import { authOf } from '../security.js';
import { sendMail } from '../mail.js';
import { recordAudit } from '../audit.js';
import { runTransaction } from '../db.js';
import { getBusinessNow } from '../clock.js';
import { detectKind, savePrivateFile, uploadMemory } from '../storage.js';

const { User, VerificationRequest, Organisation, StartupProfile, Membership, Invitation, PrivateFile } = models;
export const verificationRouter = Router();
const onboardUpload = uploadMemory();

// Active departments are selectable during officer onboarding. Names here create no authority by themselves.
verificationRouter.get('/organisations/departments', requireAuth, asyncHandler(async (_req, res) => {
  const orgs = await Organisation.find({ type: 'DEPARTMENT', status: 'ACTIVE' }).sort({ name: 1 }).lean();
  res.json({ departments: orgs.map((o: any) => ({ id: String(o._id), name: o.name, state: o.state, district: o.district, domain: o.domain })) });
}));

// Private supporting documents for onboarding (authorisation letter, readiness and financial evidence).
verificationRouter.post('/verification-requests/files', requireAuth, onboardUpload.single('file'), asyncHandler(async (req, res) => {
  const auth = authOf(req);
  if (!req.file) throw err.invalid('Choose a PDF, PNG or JPEG file', [{ field: 'file', message: 'Choose a file' }]);
  const kind = detectKind(req.file.originalname);
  if (!kind || !['pdf', 'png', 'jpeg'].includes(kind)) throw err.invalid('Supporting documents must be PDF, PNG or JPEG', [{ field: 'file', message: 'Use PDF, PNG or JPEG' }]);
  const file = await savePrivateFile({ buffer: req.file.buffer, originalName: req.file.originalname, kind, ownerUserId: String(auth.user._id), organisationId: null, purpose: 'VERIFICATION_DOC' });
  res.status(201).json({ file: { id: String(file._id), name: file.originalName, mime: file.mime, size: file.size, sha256: file.sha256, scanStatus: file.scanStatus } });
}));

export function normaliseName(name: string): string {
  return String(name ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
}

export function normaliseDomain(value: string): string {
  return String(value ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '');
}

export function domainMatches(domain: string, recognised: string): boolean {
  return domain === recognised || domain.endsWith(`.${recognised}`);
}

export async function domainResultForEmail(email: string, orgs: any[]) {
  const domain = normaliseDomain(email.split('@')[1] ?? '');
  const matchedDomain = config.recognisedDepartmentDomains.find((d) => domainMatches(domain, d)) ?? null;
  const suggestedDepartments = orgs
    .filter((o: any) => o.type === 'DEPARTMENT' && o.status === 'ACTIVE' && matchedDomain && (o.domain === matchedDomain || domainMatches(domain, o.domain)))
    .map((o: any) => ({ id: String(o._id), name: o.name }));
  return {
    domain,
    recognisedDomain: matchedDomain,
    suggestsDepartment: suggestedDepartments[0] ?? null,
    enhancedManualChecks: !matchedDomain,
    explanation: matchedDomain
      ? `Email domain ${domain} matches a configured department domain (${matchedDomain}). The domain alone never grants authority.`
      : `Email domain ${domain} is not a configured department domain. Enhanced manual checks are needed before approval.`
  };
}

const departmentDataSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  state: z.string().trim().min(2).max(80),
  district: z.string().trim().min(2).max(80),
  departmentChoice: z.enum(['existing', 'new']),
  existingDepartmentId: z.string().optional().nullable(),
  proposedDepartmentName: z.string().trim().max(160).optional().nullable(),
  officialUnit: z.string().trim().min(2).max(160),
  designation: z.string().trim().min(2).max(120),
  workEmail: z.string().trim().email().max(254),
  officeReference: z.string().trim().min(2).max(160),
  reasonForAccess: z.string().trim().min(10).max(1000),
  authorisationMethod: z.enum(['letter', 'sponsor']),
  sponsorName: z.string().trim().max(120).optional().nullable(),
  sponsorEmail: z.string().trim().max(254).optional().nullable(),
  sponsorDesignation: z.string().trim().max(120).optional().nullable(),
  authorisationLetterFileId: z.string().optional().nullable(),
  consent: z.boolean().optional()
});

const startupDataSchema = z.object({
  representativeName: z.string().trim().min(2).max(120),
  organisationName: z.string().trim().min(2).max(160),
  operatingLocation: z.string().trim().min(2).max(160),
  state: z.string().trim().min(2).max(80),
  district: z.string().trim().min(2).max(80),
  sector: z.string().trim().min(2).max(120),
  foundedDate: z.string().optional().nullable(),
  productSummary: z.string().trim().min(10).max(2000),
  capabilityTags: z.array(z.string().trim().regex(/^[a-z0-9-]{1,25}$/)).min(1).max(8),
  serviceAreas: z.array(z.string().trim().min(1).max(80)).max(12).default([]),
  readinessEvidence: z.string().trim().min(10).max(2000),
  readinessFileIds: z.array(z.string()).max(5).default([]),
  turnoverLakh: z.number().nonnegative().max(10000000),
  turnoverUnit: z.enum(['INR_LAKH', 'INR']).default('INR_LAKH'),
  turnoverPeriod: z.string().trim().min(2).max(80),
  yearsOperating: z.number().nonnegative().max(200),
  recognitionReference: z.string().trim().max(160).optional().nullable(),
  financialFileIds: z.array(z.string()).max(5).default([]),
  contactPermission: z.boolean().default(false),
  directoryOptIn: z.boolean().default(false),
  consent: z.boolean().optional()
});

verificationRouter.get('/verification-requests/mine', requireAuth, asyncHandler(async (req, res) => {
  const auth = authOf(req);
  const rows = await VerificationRequest.find({ userId: auth.user._id }).sort({ updatedAt: -1 }).lean();
  res.json({
    requests: rows.map((r: any) => ({
      id: String(r._id), type: r.type, status: r.status, version: r.version, caseNumber: r.caseNumber,
      data: r.data, consent: r.consent, submittedAt: r.submittedAt, decidedAt: r.decidedAt,
      publicReason: r.publicReason, requestedCorrections: r.requestedCorrections ?? [],
      decisionHistory: (r.decisionHistory ?? []).map((d: any) => ({
        version: d.version, decision: d.decision, publicReason: d.publicReason, internalNote: d.internalNote,
        reviewer: d.reviewerName, decidedAt: d.decidedAt, method: d.method, evidenceRef: d.evidenceRef
      })),
      lockVersion: r.lockVersion
    }))
  });
}));

verificationRouter.post('/verification-requests', requireAuth, asyncHandler(async (req, res) => {
  const auth = authOf(req);
  if (!auth.user.emailVerifiedAt) throw new AppError(403, 'EMAIL_NOT_VERIFIED', 'Confirm your email address before saving an onboarding request');
  const body = parseBody(z.object({
    type: z.enum(['DEPARTMENT_OFFICER', 'STARTUP']),
    data: z.record(z.any()),
    consent: z.boolean().optional()
  }), req.body);
  if (body.type === 'DEPARTMENT_OFFICER') {
    const partial = departmentDataSchema.partial().safeParse(body.data);
    if (!partial.success) throw err.invalid('Check the onboarding fields', partial.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })));
  } else {
    const partial = startupDataSchema.partial().safeParse(body.data);
    if (!partial.success) throw err.invalid('Check the onboarding fields', partial.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })));
  }
  let doc = await VerificationRequest.findOne({ userId: auth.user._id, type: body.type }).sort({ updatedAt: -1 });
  if (doc && ['SUBMITTED', 'IN_REVIEW', 'APPROVED', 'REJECTED', 'SUSPENDED'].includes(doc.status)) {
    throw err.conflict('REQUEST_LOCKED', `Your request is ${doc.status.toLowerCase()}. It cannot be edited in this state.`);
  }
  if (!doc) {
    doc = await VerificationRequest.create({ userId: auth.user._id, type: body.type, status: 'EMAIL_CONFIRMED', data: body.data });
  } else {
    doc.data = { ...doc.data, ...body.data };
    if (doc.status === 'DRAFT') doc.status = 'EMAIL_CONFIRMED';
    if (body.consent !== undefined) doc.consent = body.consent;
    await doc.save();
  }
  res.status(201).json({ request: { id: String(doc._id), type: doc.type, status: doc.status, version: doc.version, data: doc.data } });
}));

verificationRouter.post('/verification-requests/:id/submit', requireAuth, asyncHandler(async (req, res) => {
  const auth = authOf(req);
  if (!auth.user.emailVerifiedAt) throw new AppError(403, 'EMAIL_NOT_VERIFIED', 'Confirm your email address before submitting');
  const body = parseBody(z.object({ consent: z.literal(true), data: z.record(z.any()).optional(), expectedVersion: z.number().optional() }), req.body);
  const doc = await VerificationRequest.findOne({ _id: req.params.id, userId: auth.user._id });
  if (!doc) throw err.notFound('Verification request not found');
  if (!['EMAIL_CONFIRMED', 'CHANGES_REQUESTED', 'DRAFT'].includes(doc.status)) {
    throw err.conflict('INVALID_STATE', `A request in ${doc.status} cannot be submitted`);
  }
  if (body.expectedVersion !== undefined && body.expectedVersion !== doc.lockVersion) throw err.stale();
  const mergedData = body.data ? { ...doc.data, ...body.data } : doc.data;

  const orgs = await Organisation.find({ type: 'DEPARTMENT' }).lean();
  const caseNumber = doc.caseNumber;
  if (doc.type === 'DEPARTMENT_OFFICER') {
    const parsed = departmentDataSchema.safeParse({ ...mergedData, consent: true });
    if (!parsed.success) throw err.invalid('Complete the department onboarding fields before submitting', parsed.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })));
    const d = parsed.data;
    const dr = await domainResultForEmail(d.workEmail, orgs);
    if (dr.enhancedManualChecks && d.authorisationMethod === 'letter' && !d.authorisationLetterFileId) {
      throw err.invalid('Upload an authorisation letter for an unrecognised email domain', [{ field: 'authorisationLetterFileId', message: 'An authorisation letter is required for enhanced manual checks' }]);
    }
    if (d.authorisationMethod === 'sponsor' && (!d.sponsorName || !d.sponsorEmail)) {
      throw err.invalid('Provide the named official sponsor', [{ field: 'sponsorName', message: 'Sponsor name and work email are required' }]);
    }
    if (d.authorisationLetterFileId) {
      const f = await PrivateFile.findById(d.authorisationLetterFileId);
      if (!f || String(f.ownerUserId) !== String(auth.user._id)) throw err.forbidden('Authorisation letter does not belong to you', 'FILE_ACCESS');
    }
    await runTransaction(async (session) => {
      if (doc!.status === 'CHANGES_REQUESTED') {
        doc!.priorVersions = [...(doc!.priorVersions ?? []), { version: doc!.version, data: doc!.data, submittedAt: doc!.submittedAt, status: 'SUPERSEDED_BY_CORRECTION' }];
        doc!.version = doc!.version + 1;
      }
      let orgId = doc!.organisationId;
      if (d.departmentChoice === 'existing') {
        if (!d.existingDepartmentId) throw err.invalid('Select an existing department', [{ field: 'existingDepartmentId', message: 'Select a department' }]);
        const org = await Organisation.findOne({ _id: d.existingDepartmentId, type: 'DEPARTMENT', status: 'ACTIVE' }).session(session);
        if (!org) throw err.invalid('Select an approved department', [{ field: 'existingDepartmentId', message: 'Select an approved department' }]);
        orgId = org._id;
        if (!d.sponsorName || !d.sponsorEmail) throw err.invalid('Later officers need a named official sponsor', [{ field: 'sponsorName', message: 'Provide a named official sponsor for an existing department' }]);
      } else {
        const proposed = d.proposedDepartmentName?.trim();
        if (!proposed) throw err.invalid('Enter the department or unit name', [{ field: 'proposedDepartmentName', message: 'Enter the department name' }]);
        const norm = normaliseName(proposed);
        const existingOrg = await Organisation.findOne({ normalizedName: norm, type: 'DEPARTMENT' }).session(session);
        if (existingOrg && existingOrg.status === 'ACTIVE') {
          throw err.conflict('ORG_EXISTS', 'That department is already on record. Select it as an existing department and name an official sponsor.');
        }
        if (existingOrg && existingOrg.status === 'DRAFT') {
          if (String(existingOrg.createdBy) !== String(auth.user._id)) {
            throw err.conflict('ORG_EXISTS', 'Another pending request uses that department name. Ask for an invitation or contact support.');
          }
          orgId = existingOrg._id;
        } else {
          const org = await Organisation.create([{ type: 'DEPARTMENT', name: proposed, normalizedName: norm, state: d.state, district: d.district, domain: dr.domain, status: 'DRAFT', createdBy: auth.user._id }], { session });
          orgId = org[0]!._id;
        }
      }
      doc!.organisationId = orgId;
      doc!.data = { ...d, domainResult: dr };
      doc!.consent = true;
      doc!.status = 'SUBMITTED';
      doc!.caseNumber = doc!.caseNumber || `CASE-DP-${String(doc!._id).slice(-6).toUpperCase()}`;
      doc!.submittedAt = await getBusinessNow();
      doc!.requestedCorrections = [];
      doc!.lockVersion = doc!.lockVersion + 1;
      await doc!.save({ session });
      await recordAudit({
        organisationId: String(orgId), actor: { userId: String(auth.user._id), name: auth.user.name, role: 'applicant' },
        action: 'VERIFICATION_SUBMITTED', entityType: 'VerificationRequest', entityId: String(doc!._id),
        afterStatus: 'SUBMITTED', reason: `Department officer request v${doc!.version}`, versions: { version: doc!.version },
        requestId: (req as any).requestId
      }, session);
    });
  } else {
    const parsed = startupDataSchema.safeParse({ ...mergedData, consent: true });
    if (!parsed.success) throw err.invalid('Complete the startup onboarding fields before submitting', parsed.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })));
    const d = parsed.data;
    for (const fid of [...d.readinessFileIds, ...d.financialFileIds]) {
      const f = await PrivateFile.findById(fid);
      if (!f || String(f.ownerUserId) !== String(auth.user._id)) throw err.forbidden('A supporting file does not belong to you', 'FILE_ACCESS');
    }
    await runTransaction(async (session) => {
      if (doc!.status === 'CHANGES_REQUESTED') {
        doc!.priorVersions = [...(doc!.priorVersions ?? []), { version: doc!.version, data: doc!.data, submittedAt: doc!.submittedAt, status: 'SUPERSEDED_BY_CORRECTION' }];
        doc!.version = doc!.version + 1;
      }
      const norm = normaliseName(d.organisationName);
      let org = await Organisation.findOne({ normalizedName: norm, type: 'STARTUP' }).session(session);
      if (org && String(org.createdBy) !== String(auth.user._id)) {
        const invite = await Invitation.findOne({ email: auth.user.email, role: 'STARTUP_MEMBER', status: 'PENDING', expiresAt: { $gt: new Date() } }).session(session);
        if (!invite || String(invite.organisationId) !== String(org._id)) {
          throw err.conflict('ORG_NAME_TAKEN', 'This organisation name is already on record. Ask an administrator for an invitation or use your registered name.');
        }
      }
      if (!org) {
        const created = await Organisation.create([{ type: 'STARTUP', name: d.organisationName, normalizedName: norm, state: d.state, district: d.district, status: 'DRAFT', createdBy: auth.user._id }], { session });
        org = created[0]!;
      }
      const years = d.yearsOperating;
      const profile = await StartupProfile.findOneAndUpdate(
        { organisationId: org._id },
        {
          $set: {
            userId: auth.user._id, name: d.organisationName, tags: [...new Set(d.capabilityTags.map((t) => t.toLowerCase()))],
            sector: d.sector, operatingLocation: d.operatingLocation, state: d.state, district: d.district,
            foundedDate: d.foundedDate ? new Date(d.foundedDate) : null, summary: d.productSummary,
            serviceAreas: d.serviceAreas, turnoverLakh: d.turnoverLakh, turnoverUnit: d.turnoverUnit,
            turnoverPeriod: d.turnoverPeriod, yearsOperating: years, readinessEvidence: d.readinessEvidence,
            readinessEvidenceFileIds: d.readinessFileIds, financialFileIds: d.financialFileIds,
            recognitionRef: d.recognitionReference ?? '', recognitionVerified: false,
            contactPermissions: { allowContact: d.contactPermission }, consentedDirectory: d.directoryOptIn,
            status: 'SUBMITTED'
          }
        },
        { upsert: true, new: true, session }
      );
      doc!.organisationId = org._id;
      doc!.data = { ...d, profileId: String(profile!._id) };
      doc!.consent = true;
      doc!.status = 'SUBMITTED';
      doc!.caseNumber = doc!.caseNumber || `CASE-ST-${String(doc!._id).slice(-6).toUpperCase()}`;
      doc!.submittedAt = await getBusinessNow();
      doc!.requestedCorrections = [];
      doc!.lockVersion = doc!.lockVersion + 1;
      await doc!.save({ session });
      await recordAudit({
        organisationId: String(org._id), actor: { userId: String(auth.user._id), name: auth.user.name, role: 'applicant' },
        action: 'VERIFICATION_SUBMITTED', entityType: 'VerificationRequest', entityId: String(doc!._id),
        afterStatus: 'SUBMITTED', reason: `Startup membership request v${doc!.version}`, versions: { version: doc!.version },
        requestId: (req as any).requestId
      }, session);
    });
  }
  const admins = await User.find({ platformAdmin: true, status: 'ACTIVE' }).lean();
  for (const a of admins) {
    const { notify } = await import('../audit.js');
    await notify({ recipientUserId: String(a._id), eventKey: `verification-submitted:${String(doc._id)}:v${doc.version}`, type: 'VERIFICATION_SUBMITTED', title: 'New account verification request', body: `${doc.caseNumber} is ready for review.`, link: `/admin/verifications/${String(doc._id)}`, scopeRole: 'PLATFORM_ADMIN' });
  }
  res.json({ request: { id: String(doc._id), status: doc.status, version: doc.version, caseNumber: doc.caseNumber, submittedAt: doc.submittedAt } });
}));

// ------------------------- Admin -------------------------
export const adminRouter = Router();

async function duplicateWarnings(requestDoc: any) {
  const warnings: string[] = [];
  const data = requestDoc.data ?? {};
  const sameEmail = await VerificationRequest.find({ _id: { $ne: requestDoc._id }, type: requestDoc.type, status: { $in: ['SUBMITTED', 'IN_REVIEW', 'APPROVED'] } }).lean();
  if (requestDoc.type === 'DEPARTMENT_OFFICER') {
    const domain = normaliseDomain(String(data.workEmail ?? '').split('@')[1] ?? '');
    for (const other of sameEmail) {
      const od = normaliseDomain(String(other.data?.workEmail ?? '').split('@')[1] ?? '');
      if (domain && od === domain) warnings.push(`Another ${other.type} request (${other.caseNumber || String(other._id).slice(-6)}) uses the same email domain ${domain}.`);
    }
    if (requestDoc.organisationId) {
      const members = await Membership.find({ organisationId: requestDoc.organisationId, role: 'OFFICER', status: 'ACTIVE' }).lean();
      if (members.length > 0) warnings.push('This department already has active officers. Confirm the independently recorded invitation or sponsor check.');
    }
  } else {
    const norm = normaliseName(String(data.organisationName ?? ''));
    for (const other of sameEmail) {
      if (normaliseName(String(other.data?.organisationName ?? '')) === norm) warnings.push(`Another startup request uses the same organisation name (${other.caseNumber || 'pending'}).`);
    }
    if (data.recognitionReference) warnings.push('A recognition reference was entered by the applicant. It is not verified and never implies DPIIT or government certification.');
  }
  const existingMemberships = requestDoc.organisationId ? await Membership.find({ organisationId: requestDoc.organisationId, status: { $in: ['ACTIVE', 'SUSPENDED'] } }).lean() : [];
  return { warnings, existingMemberCount: existingMemberships.length };
}

adminRouter.get('/verifications', asyncHandler(async (req, res) => {
  const q = z.object({
    type: z.enum(['DEPARTMENT_OFFICER', 'STARTUP']).optional(),
    status: z.string().optional(),
    age: z.enum(['any', 'over2', 'over7']).default('any'),
    page: z.coerce.number().int().min(1).default(1)
  }).parse(req.query);
  const filter: any = {};
  if (q.type) filter.type = q.type;
  if (q.status) filter.status = q.status;
  if (q.age === 'over2') filter.submittedAt = { $lte: new Date(Date.now() - 2 * 86400000) };
  if (q.age === 'over7') filter.submittedAt = { $lte: new Date(Date.now() - 7 * 86400000) };
  if (q.status !== 'DRAFT' && !q.status) filter.status = { $in: ['SUBMITTED', 'IN_REVIEW', 'APPROVED', 'CHANGES_REQUESTED', 'REJECTED', 'SUSPENDED'] };
  const limit = 20;
  const [rows, total] = await Promise.all([
    VerificationRequest.find(filter).sort({ updatedAt: -1, submittedAt: -1 }).skip((q.page - 1) * limit).limit(limit).lean(),
    VerificationRequest.countDocuments(filter)
  ]);
  const items = [];
  for (const r of rows as any[]) {
    const user = await User.findById(r.userId).lean();
    const org = r.organisationId ? await Organisation.findById(r.organisationId).lean() : null;
    items.push({
      id: String(r._id), caseNumber: r.caseNumber, type: r.type, status: r.status, version: r.version,
      materialChange: Boolean(r.data?.materialChange),
      applicantName: user?.name ?? r.data?.fullName ?? '', applicantEmail: user?.email ?? '',
      organisationName: org?.name ?? r.data?.proposedDepartmentName ?? r.data?.organisationName ?? '',
      submittedAt: r.submittedAt, decidedAt: r.decidedAt, publicReason: r.publicReason, lockVersion: r.lockVersion
    });
  }
  res.json({ items, total, page: q.page, pageSize: limit });
}));

adminRouter.get('/verifications/:id', asyncHandler(async (req, res) => {
  const r: any = await VerificationRequest.findById(req.params.id).lean();
  if (!r) throw err.notFound('Verification request not found');
  const user = await User.findById(r.userId).lean();
  const org = r.organisationId ? await Organisation.findById(r.organisationId).lean() : null;
  const orgs = await Organisation.find({ type: 'DEPARTMENT' }).lean();
  const domainResult = r.type === 'DEPARTMENT_OFFICER' ? await domainResultForEmail(r.data?.workEmail ?? user?.email ?? '', orgs) : null;
  const dup = await duplicateWarnings(r);
  let profile = null;
  if (r.type === 'STARTUP') profile = await StartupProfile.findOne({ organisationId: r.organisationId }).lean();
  const fileRefs = [
    r.data?.authorisationLetterFileId,
    ...(r.data?.readinessFileIds ?? []),
    ...(r.data?.financialFileIds ?? [])
  ].filter(Boolean);
  const files = await PrivateFile.find({ _id: { $in: fileRefs } }).lean();
  res.json({
    request: {
      id: String(r._id), caseNumber: r.caseNumber, type: r.type, status: r.status, version: r.version,
      data: r.data, consent: r.consent, submittedAt: r.submittedAt, decidedAt: r.decidedAt, publicReason: r.publicReason,
      requestedCorrections: r.requestedCorrections ?? [], priorVersions: r.priorVersions ?? [],
      decisionHistory: r.decisionHistory ?? [], lockVersion: r.lockVersion
    },
    applicant: { id: String(user?._id ?? r.userId), name: user?.name ?? '', email: user?.email ?? '', emailVerified: Boolean(user?.emailVerifiedAt) },
    organisation: org ? { id: String(org._id), name: org.name, type: org.type, status: org.status, state: org.state, district: org.district } : null,
    domainResult,
    duplicateWarnings: dup.warnings,
    existingMemberCount: dup.existingMemberCount,
    profile: profile ? { tags: profile.tags, sector: profile.sector, turnoverLakh: profile.turnoverLakh, yearsOperating: profile.yearsOperating, fieldReady: profile.fieldReady, consentedDirectory: profile.consentedDirectory, summary: profile.summary } : null,
    files: files.map((f: any) => ({ id: String(f._id), name: f.originalName, mime: f.mime, size: f.size, sha256: f.sha256, scanStatus: f.scanStatus })),
    checklistItems: [
      { key: 'identity', label: 'Identity and contact details confirmed' },
      { key: 'role', label: 'Role and designation confirmed with the organisation' },
      { key: 'authority', label: 'Authority to request access confirmed (letter or named sponsor)' },
      { key: 'officialContact', label: 'Official contact checked through an independent channel' }
    ]
  });
}));

adminRouter.post('/verifications/:id/decide', asyncHandler(async (req, res) => {
  const auth = authOf(req);
  const body = parseBody(z.object({
    decision: z.enum(['APPROVE', 'CHANGES_REQUESTED', 'REJECT']),
    method: z.string().trim().min(2).max(80),
    evidenceRef: z.string().trim().min(2).max(200),
    publicReason: z.string().trim().min(5).max(1000),
    internalNote: z.string().trim().max(2000).default(''),
    checklist: z.object({ identity: z.boolean(), role: z.boolean(), authority: z.boolean(), officialContact: z.boolean(), fieldReadiness: z.boolean().optional() }).optional(),
    requestedCorrections: z.array(z.string().trim().min(3).max(300)).max(10).default([]),
    expectedVersion: z.number().int().nonnegative()
  }), req.body);
  const r: any = await VerificationRequest.findById(req.params.id);
  if (!r) throw err.notFound('Verification request not found');
  if (r.lockVersion !== body.expectedVersion) throw err.stale();
  if (!['SUBMITTED', 'IN_REVIEW'].includes(r.status)) throw err.conflict('INVALID_STATE', `A request in ${r.status} cannot be decided`);
  if (String(r.userId) === String(auth.user._id)) throw err.forbidden('You cannot review your own request', 'SELF_REVIEW');
  const reviewerMemberships = await Membership.find({ userId: auth.user._id, status: 'ACTIVE' }).lean();
  if (r.organisationId && reviewerMemberships.some((m: any) => String(m.organisationId) === String(r.organisationId))) {
    throw err.forbidden('You cannot decide an affiliation for your own organisation', 'OWN_ORGANISATION');
  }
  if (body.decision === 'APPROVE') {
    const c = body.checklist;
    if (!c || !c.identity || !c.role || !c.authority || !c.officialContact) {
      throw err.invalid('Complete every confirmation on the checklist before approval', [{ field: 'checklist', message: 'All four confirmations are required' }]);
    }
    if (r.type === 'STARTUP' && c.fieldReadiness === undefined) {
      throw err.invalid('Record field readiness for a startup', [{ field: 'checklist.fieldReadiness', message: 'Record field readiness' }]);
    }
  } else if ((body.requestedCorrections ?? []).length === 0) {
    throw err.invalid('List the corrections the applicant must make', [{ field: 'requestedCorrections', message: 'Add at least one correction' }]);
  }
  if (body.decision === 'REJECT' && body.publicReason.length < 10) throw err.invalid('Give a clear public reason for rejection', [{ field: 'publicReason', message: 'Give a fuller reason' }]);

  const beforeStatus = r.status;
  const now = await getBusinessNow();
  await runTransaction(async (session) => {
    const decisionEntry = {
      version: r.version, reviewerId: auth.user._id, reviewerName: auth.user.name, decision: body.decision,
      method: body.method, evidenceRef: body.evidenceRef, publicReason: body.publicReason, internalNote: body.internalNote,
      checklist: body.checklist ?? null, decidedAt: now
    };
    r.decisionHistory.push(decisionEntry);
    r.status = body.decision === 'APPROVE' ? 'APPROVED' : body.decision === 'CHANGES_REQUESTED' ? 'CHANGES_REQUESTED' : 'REJECTED';
    r.decidedAt = now;
    r.publicReason = body.publicReason;
    r.requestedCorrections = body.decision === 'CHANGES_REQUESTED' ? (body.requestedCorrections ?? []) : [];
    r.currentReviewerId = auth.user._id;
    r.lockVersion = r.lockVersion + 1;
    await r.save({ session });

    if (body.decision === 'APPROVE') {
      let org = r.organisationId ? await Organisation.findById(r.organisationId).session(session) : null;
      if (!org) {
        const data = r.data;
        const name = r.type === 'STARTUP' ? data.organisationName : data.proposedDepartmentName;
        const created = await Organisation.create([{ type: r.type === 'STARTUP' ? 'STARTUP' : 'DEPARTMENT', name, normalizedName: normaliseName(name), state: data.state, district: data.district, status: 'ACTIVE', createdBy: r.userId, approvedAt: now }], { session });
        org = created[0]!;
        r.organisationId = org._id;
      } else {
        org.status = 'ACTIVE';
        org.approvedAt = now;
      }
      await org.save({ session });
      const role = r.type === 'STARTUP' ? 'STARTUP_MEMBER' : 'OFFICER';
      await Membership.updateOne(
        { userId: r.userId, organisationId: org._id, role },
        { $set: { status: 'ACTIVE', approvedBy: auth.user._id, approvedAt: now } },
        { upsert: true, session }
      );
      if (r.type === 'STARTUP') {
        await StartupProfile.updateOne(
          { organisationId: org._id },
          { $set: { status: 'APPROVED', identityReviewedAt: now, identityReviewedBy: auth.user._id, fieldReady: Boolean(body.checklist?.fieldReadiness), userId: r.userId } },
          { session }
        );
      }
      await recordAudit({
        organisationId: String(org._id), actor: { userId: String(auth.user._id), name: auth.user.name, role: 'PLATFORM_ADMIN' },
        action: 'VERIFICATION_APPROVED', entityType: 'VerificationRequest', entityId: String(r._id),
        beforeStatus, afterStatus: 'APPROVED', reason: body.publicReason, versions: { requestVersion: r.version, method: body.method, evidenceRef: body.evidenceRef },
        metadata: { privateInternalNote: body.internalNote }, requestId: (req as any).requestId
      }, session);
      const { notify } = await import('../audit.js');
      await notify({
        recipientUserId: String(r.userId), organisationId: String(org._id), eventKey: `verification-approved:${String(r._id)}:v${r.version}:${r.lockVersion}`,
        type: 'VERIFICATION_APPROVED', title: 'Account request approved', body: `Your request ${r.caseNumber} was approved. Sign in and open your workspace.`, link: '/sign-in', scopeRole: role, email: true
      }, session);
    } else {
      await recordAudit({
        organisationId: r.organisationId ? String(r.organisationId) : null, actor: { userId: String(auth.user._id), name: auth.user.name, role: 'PLATFORM_ADMIN' },
        action: 'VERIFICATION_DECIDED', entityType: 'VerificationRequest', entityId: String(r._id),
        beforeStatus, afterStatus: r.status, reason: body.publicReason, versions: { requestVersion: r.version, method: body.method, evidenceRef: body.evidenceRef },
        metadata: { privateInternalNote: body.internalNote }, requestId: (req as any).requestId
      }, session);
      const { notify } = await import('../audit.js');
      await notify({
        recipientUserId: String(r.userId), organisationId: r.organisationId ? String(r.organisationId) : null,
        eventKey: `verification-${r.status.toLowerCase()}:${String(r._id)}:v${r.version}:${r.lockVersion}`,
        type: r.status === 'CHANGES_REQUESTED' ? 'CORRECTION_REQUESTED' : 'VERIFICATION_REJECTED',
        title: r.status === 'CHANGES_REQUESTED' ? 'Corrections requested on your account request' : 'Account request not approved',
        body: body.publicReason, link: '/verification-status', scopeRole: r.type === 'STARTUP' ? 'STARTUP_MEMBER' : 'OFFICER', email: true
      }, session);
    }
  });
  res.json({ request: { id: String(r._id), status: r.status, version: r.version, lockVersion: r.lockVersion, publicReason: r.publicReason } });
}));

adminRouter.post('/memberships/:id/suspend', asyncHandler(async (req, res) => {
  const auth = authOf(req);
  const body = parseBody(z.object({ reinstate: z.boolean().default(false), reason: z.string().trim().min(5).max(1000), reviewNote: z.string().trim().max(1000).default('') }), req.body);
  const membership: any = await Membership.findById(req.params.id);
  if (!membership) throw err.notFound('Membership not found');
  if (String(membership.userId) === String(auth.user._id)) throw err.forbidden('You cannot change your own membership', 'SELF_REVIEW');
  if (!body.reinstate) {
    if (membership.status !== 'ACTIVE') throw err.conflict('INVALID_STATE', 'Only an active membership can be suspended');
    membership.status = 'SUSPENDED';
    membership.suspendedAt = new Date();
    membership.suspendReason = body.reason;
    await membership.save();
    await models.Session.updateMany({ $or: [{ activeMembershipId: membership._id }, { userId: membership.userId }], revokedAt: null }, { $set: { revokedAt: new Date(), revokeReason: 'MEMBERSHIP_SUSPENDED' } });
    await VerificationRequest.updateMany({ userId: membership.userId, organisationId: membership.organisationId }, { $set: { status: 'SUSPENDED' } });
    await recordAudit({ organisationId: String(membership.organisationId), actor: { userId: String(auth.user._id), name: auth.user.name, role: 'PLATFORM_ADMIN' }, action: 'MEMBERSHIP_SUSPENDED', entityType: 'Membership', entityId: String(membership._id), beforeStatus: 'ACTIVE', afterStatus: 'SUSPENDED', reason: body.reason, requestId: (req as any).requestId });
    res.json({ membership: { id: String(membership._id), status: membership.status } });
    return;
  }
  if (membership.status !== 'SUSPENDED') throw err.conflict('INVALID_STATE', 'Only a suspended membership can be reinstated');
  if ((body.reviewNote ?? '').length < 5) throw err.invalid('Record the independent reinstatement review', [{ field: 'reviewNote', message: 'Add a review note' }]);
  membership.status = 'ACTIVE';
  membership.suspendReason = null;
  membership.suspendedAt = null;
  await membership.save();
  await VerificationRequest.updateMany({ userId: membership.userId, organisationId: membership.organisationId, status: 'SUSPENDED' }, { $set: { status: 'APPROVED' } });
  await recordAudit({ organisationId: String(membership.organisationId), actor: { userId: String(auth.user._id), name: auth.user.name, role: 'PLATFORM_ADMIN' }, action: 'MEMBERSHIP_REINSTATED', entityType: 'Membership', entityId: String(membership._id), beforeStatus: 'SUSPENDED', afterStatus: 'ACTIVE', reason: body.reason, versions: { reviewNote: body.reviewNote }, requestId: (req as any).requestId });
  res.json({ membership: { id: String(membership._id), status: membership.status } });
}));

adminRouter.get('/organisations', asyncHandler(async (req, res) => {
  const rows = await Organisation.find({}).sort({ createdAt: -1 }).lean();
  const out = [];
  for (const o of rows as any[]) {
    const members = await Membership.find({ organisationId: o._id }).lean();
    const profile = o.type === 'STARTUP' ? await StartupProfile.findOne({ organisationId: o._id }).lean() : null;
    out.push({
      id: String(o._id), name: o.name, type: o.type, status: o.status, state: o.state, district: o.district, domain: o.domain,
      createdAt: o.createdAt, members: members.map((m: any) => ({ id: String(m._id), role: m.role, status: m.status })),
      profile: profile ? { identityReviewed: Boolean(profile.identityReviewedAt), fieldReady: profile.fieldReady, sector: profile.sector, tags: profile.tags } : null
    });
  }
  res.json({ organisations: out });
}));

adminRouter.post('/organisations/:id/status', asyncHandler(async (req, res) => {
  const auth = authOf(req);
  const body = parseBody(z.object({ status: z.enum(['ACTIVE', 'SUSPENDED']), reason: z.string().trim().min(5).max(500) }), req.body);
  const org = await Organisation.findById(req.params.id);
  if (!org) throw err.notFound('Organisation not found');
  const before = org.status;
  org.status = body.status;
  await org.save();
  if (body.status === 'SUSPENDED') {
    const members = await Membership.find({ organisationId: org._id }).lean();
    const userIds = members.map((m: any) => m.userId);
    await models.Session.updateMany({ userId: { $in: userIds }, revokedAt: null }, { $set: { revokedAt: new Date(), revokeReason: 'ORGANISATION_SUSPENDED' } });
  }
  await recordAudit({ organisationId: String(org._id), actor: { userId: String(auth.user._id), name: auth.user.name, role: 'PLATFORM_ADMIN' }, action: 'ORGANISATION_STATUS', entityType: 'Organisation', entityId: String(org._id), beforeStatus: before, afterStatus: org.status, reason: body.reason, requestId: (req as any).requestId });
  res.json({ organisation: { id: String(org._id), status: org.status } });
}));

adminRouter.get('/people', asyncHandler(async (req, res) => {
  const users = await User.find({}).sort({ createdAt: -1 }).lean();
  const out = [];
  for (const u of users as any[]) {
    const memberships = await Membership.find({ userId: u._id }).lean();
    const enriched = [];
    for (const m of memberships as any[]) {
      const org = await Organisation.findById(m.organisationId).lean();
      enriched.push({ id: String(m._id), role: m.role, status: m.status, organisationId: String(m.organisationId), organisationName: org?.name ?? '', organisationStatus: org?.status ?? '' });
    }
    out.push({ id: String(u._id), name: u.name, email: u.email, emailVerified: Boolean(u.emailVerifiedAt), platformAdmin: Boolean(u.platformAdmin), status: u.status, memberships: enriched, createdAt: u.createdAt });
  }
  res.json({ people: out });
}));

adminRouter.get('/invitations', asyncHandler(async (_req, res) => {
  const rows = await Invitation.find({}).sort({ createdAt: -1 }).lean();
  const out = [];
  for (const i of rows as any[]) {
    const org = await Organisation.findById(i.organisationId).lean();
    out.push({ id: String(i._id), email: i.email, role: i.role, organisationId: String(i.organisationId), organisationName: org?.name ?? '', status: i.status, expiresAt: i.expiresAt, acceptedAt: i.acceptedAt, createdAt: i.createdAt });
  }
  res.json({ invitations: out });
}));

adminRouter.post('/invitations', asyncHandler(async (req, res) => {
  const auth = authOf(req);
  const body = parseBody(z.object({
    email: z.string().trim().email().max(254),
    role: z.enum(['EXPERT', 'VALIDATOR', 'FINANCE', 'OFFICER']),
    organisationId: z.string().min(1),
    expiresInDays: z.number().int().min(1).max(30).default(7)
  }), req.body);
  const org = await Organisation.findOne({ _id: body.organisationId, type: 'DEPARTMENT', status: 'ACTIVE' });
  if (!org) throw err.invalid('Select an active department organisation', [{ field: 'organisationId', message: 'Select an active department' }]);
  const email = normaliseEmail(body.email);
  const existingPending = await Invitation.findOne({ email, role: body.role, organisationId: org._id, status: 'PENDING' });
  if (existingPending) throw err.conflict('INVITATION_EXISTS', 'A pending invitation already exists for this email and role');
  const days = body.expiresInDays ?? 7;
  const invitation = await Invitation.create({ email, role: body.role, organisationId: org._id, invitedBy: auth.user._id, invitedByName: auth.user.name, expiresAt: new Date(Date.now() + days * 86400000) });
  const raw = await createSingleUseToken(String(auth.user._id), 'INVITE', days * 86400000, { invitationId: String(invitation._id) });
  await sendMail({ to: email, subject: `Invitation to join ${org.name} on PilotDocket`, text: `You were invited as ${body.role}. This invitation is bound to this email address, works once and expires in ${days} days.`, link: `${config.appOrigin}/accept-invite?token=${raw}` });
  await recordAudit({ organisationId: String(org._id), actor: { userId: String(auth.user._id), name: auth.user.name, role: 'PLATFORM_ADMIN' }, action: 'INVITATION_CREATED', entityType: 'Invitation', entityId: String(invitation._id), afterStatus: 'PENDING', reason: `${body.role} invitation for ${email}`, requestId: (req as any).requestId });
  res.status(201).json({ invitation: { id: String(invitation._id), email, role: body.role, status: invitation.status, expiresAt: invitation.expiresAt } });
}));

adminRouter.post('/invitations/:id/revoke', asyncHandler(async (req, res) => {
  const auth = authOf(req);
  const invitation = await Invitation.findById(req.params.id);
  if (!invitation) throw err.notFound('Invitation not found');
  if (invitation.status !== 'PENDING') throw err.conflict('INVALID_STATE', 'Only a pending invitation can be revoked');
  invitation.status = 'REVOKED';
  await invitation.save();
  await recordAudit({ organisationId: String(invitation.organisationId), actor: { userId: String(auth.user._id), name: auth.user.name, role: 'PLATFORM_ADMIN' }, action: 'INVITATION_REVOKED', entityType: 'Invitation', entityId: String(invitation._id), beforeStatus: 'PENDING', afterStatus: 'REVOKED', requestId: (req as any).requestId });
  res.json({ invitation: { id: String(invitation._id), status: invitation.status } });
}));

adminRouter.get('/audit', asyncHandler(async (req, res) => {
  const q = z.object({
    entityType: z.string().optional(), entityId: z.string().optional(), action: z.string().optional(),
    organisationId: z.string().optional(), page: z.coerce.number().int().min(1).default(1)
  }).parse(req.query);
  const filter: any = {};
  if (q.entityType) filter.entityType = q.entityType;
  if (q.entityId) filter.entityId = q.entityId;
  if (q.action) filter.action = q.action;
  if (q.organisationId) filter.organisationId = q.organisationId;
  const limit = 50;
  const [events, total] = await Promise.all([
    models.AuditEvent.find(filter).sort({ at: -1 }).skip((q.page - 1) * limit).limit(limit).lean(),
    models.AuditEvent.countDocuments(filter)
  ]);
  res.json({
    events: events.map((e: any) => ({
      id: String(e._id), at: e.at, actorName: e.actorName, actorRole: e.actorRole, action: e.action,
      entityType: e.entityType, entityId: e.entityId, beforeStatus: e.beforeStatus, afterStatus: e.afterStatus,
      reason: e.reason, versions: e.versions, metadata: e.metadata, organisationId: e.organisationId ? String(e.organisationId) : null, requestId: e.requestId
    })),
    total, page: q.page, pageSize: limit
  });
}));
