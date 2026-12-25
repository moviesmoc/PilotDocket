import mongoose, { Schema, type Model, type Document } from 'mongoose';

type AnyDoc = Document & Record<string, any>;
function reg(name: string, def: Schema<any>, opts: { collection?: string } = {}): any {
  const schema = def;
  schema.set('versionKey', false);
  schema.set('timestamps', schema.options.timestamps ?? false);
  return (mongoose.models[name] as Model<any>) || mongoose.model<any>(name, schema, opts.collection);
}

const oid = Schema.Types.ObjectId;

export const User = reg('User', new Schema({
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  name: { type: String, required: true },
  passwordHash: { type: String, required: true },
  emailVerifiedAt: { type: Date, default: null },
  platformAdmin: { type: Boolean, default: false },
  status: { type: String, enum: ['ACTIVE', 'LOCKED', 'SUSPENDED'], default: 'ACTIVE' },
  failedLogins: { type: Number, default: 0 },
  lockedUntil: { type: Date, default: null },
  notificationPrefs: { inApp: { type: Boolean, default: true }, email: { type: Boolean, default: false } }
}, { timestamps: true }));

export const Session = reg('Session', new Schema({
  userId: { type: oid, ref: 'User', required: true, index: true },
  familyId: { type: String, required: true, index: true },
  refreshHash: { type: String, required: true },
  refreshExpiresAt: { type: Date, required: true },
  revokedAt: { type: Date, default: null },
  revokeReason: { type: String, default: null },
  activeMembershipId: { type: oid, ref: 'Membership', default: null },
  userAgent: { type: String, default: '' },
  ip: { type: String, default: '' },
  lastUsedAt: { type: Date, default: Date.now }
}, { timestamps: true }));

export const Token = reg('Token', new Schema({
  userId: { type: oid, ref: 'User', required: true, index: true },
  purpose: { type: String, enum: ['EMAIL_VERIFY', 'PASSWORD_RESET', 'INVITE'], required: true },
  tokenHash: { type: String, required: true, unique: true },
  expiresAt: { type: Date, required: true },
  usedAt: { type: Date, default: null },
  otpHash: { type: String, default: null },
  otpExpiresAt: { type: Date, default: null },
  otpAttempts: { type: Number, default: 0 },
  otpMaxAttempts: { type: Number, default: 5 },
  meta: { type: Schema.Types.Mixed, default: {} }
}, { timestamps: true }));
Token.schema.index({ userId: 1, purpose: 1, createdAt: -1 });

export const Organisation = reg('Organisation', new Schema({
  type: { type: String, enum: ['DEPARTMENT', 'STARTUP'], required: true },
  name: { type: String, required: true },
  normalizedName: { type: String, required: true, index: true },
  state: { type: String, default: '' },
  district: { type: String, default: '' },
  domain: { type: String, default: '', lowercase: true },
  status: { type: String, enum: ['DRAFT', 'ACTIVE', 'SUSPENDED'], default: 'DRAFT' },
  createdBy: { type: oid, ref: 'User', default: null },
  approvedAt: { type: Date, default: null }
}, { timestamps: true }));
Organisation.schema.index({ normalizedName: 1, type: 1 });

export const Membership = reg('Membership', new Schema({
  userId: { type: oid, ref: 'User', required: true, index: true },
  organisationId: { type: oid, ref: 'Organisation', required: true, index: true },
  role: { type: String, enum: ['OFFICER', 'STARTUP_MEMBER', 'EXPERT', 'VALIDATOR', 'FINANCE'], required: true },
  status: { type: String, enum: ['PENDING', 'ACTIVE', 'SUSPENDED'], default: 'PENDING' },
  invitedBy: { type: oid, ref: 'User', default: null },
  approvedBy: { type: oid, ref: 'User', default: null },
  approvedAt: { type: Date, default: null },
  suspendedAt: { type: Date, default: null },
  suspendReason: { type: String, default: null }
}, { timestamps: true }));
Membership.schema.index({ userId: 1, organisationId: 1, role: 1 }, { unique: true });

export const VerificationRequest = reg('VerificationRequest', new Schema({
  userId: { type: oid, ref: 'User', required: true, index: true },
  type: { type: String, enum: ['DEPARTMENT_OFFICER', 'STARTUP'], required: true },
  organisationId: { type: oid, ref: 'Organisation', default: null },
  version: { type: Number, default: 1 },
  status: { type: String, enum: ['DRAFT', 'EMAIL_CONFIRMED', 'SUBMITTED', 'IN_REVIEW', 'APPROVED', 'CHANGES_REQUESTED', 'REJECTED', 'WITHDRAWN', 'SUSPENDED'], default: 'DRAFT' },
  data: { type: Schema.Types.Mixed, default: {} },
  priorVersions: { type: [Schema.Types.Mixed], default: [] },
  consent: { type: Boolean, default: false },
  caseNumber: { type: String, default: '' },
  submittedAt: { type: Date, default: null },
  decidedAt: { type: Date, default: null },
  decisionHistory: { type: [Schema.Types.Mixed], default: [] },
  requestedCorrections: { type: [String], default: [] },
  publicReason: { type: String, default: '' },
  currentReviewerId: { type: oid, ref: 'User', default: null },
  lockVersion: { type: Number, default: 0 }
}, { timestamps: true }));
VerificationRequest.schema.index({ userId: 1, type: 1 });

export const Invitation = reg('Invitation', new Schema({
  email: { type: String, required: true, lowercase: true },
  role: { type: String, enum: ['EXPERT', 'VALIDATOR', 'FINANCE', 'OFFICER', 'STARTUP_MEMBER'], required: true },
  organisationId: { type: oid, ref: 'Organisation', required: true },
  invitedBy: { type: oid, ref: 'User', required: true },
  invitedByName: { type: String, default: '' },
  status: { type: String, enum: ['PENDING', 'ACCEPTED', 'REVOKED', 'EXPIRED'], default: 'PENDING' },
  expiresAt: { type: Date, required: true },
  acceptedAt: { type: Date, default: null },
  acceptedBy: { type: oid, ref: 'User', default: null }
}, { timestamps: true }));
Invitation.schema.index({ email: 1, organisationId: 1, role: 1, status: 1 });

export const StartupProfile = reg('StartupProfile', new Schema({
  organisationId: { type: oid, ref: 'Organisation', required: true, unique: true },
  userId: { type: oid, ref: 'User', default: null },
  code: { type: String, default: '' },
  name: { type: String, required: true },
  tags: { type: [String], default: [] },
  sector: { type: String, default: '' },
  operatingLocation: { type: String, default: '' },
  state: { type: String, default: '' },
  district: { type: String, default: '' },
  foundedDate: { type: Date, default: null },
  summary: { type: String, default: '' },
  serviceAreas: { type: [String], default: [] },
  turnoverLakh: { type: Number, default: null },
  turnoverUnit: { type: String, default: 'INR_LAKH' },
  turnoverPeriod: { type: String, default: '' },
  yearsOperating: { type: Number, default: null },
  readinessEvidence: { type: String, default: '' },
  readinessEvidenceFileIds: { type: [oid], default: [] },
  financialFileIds: { type: [oid], default: [] },
  recognitionRef: { type: String, default: '' },
  recognitionVerified: { type: Boolean, default: false },
  contactPermissions: { type: Schema.Types.Mixed, default: {} },
  consentedDirectory: { type: Boolean, default: false },
  identityReviewedAt: { type: Date, default: null },
  identityReviewedBy: { type: oid, ref: 'User', default: null },
  fieldReady: { type: Boolean, default: false },
  status: { type: String, enum: ['DRAFT', 'SUBMITTED', 'IN_REVIEW', 'APPROVED', 'CHANGES_REQUESTED', 'REJECTED', 'SUSPENDED'], default: 'DRAFT' },
  reviewHistory: { type: [Schema.Types.Mixed], default: [] },
  embedding: { type: [Number], default: [] },
  embeddingModel: { type: String, default: '' },
  embeddedAt: { type: Date, default: null }
}, { timestamps: true }));

export const ResearchList = reg('ResearchList', new Schema({
  organisationId: { type: oid, ref: 'Organisation', required: true, unique: true },
  name: { type: String, default: 'Research list' },
  notes: { type: String, default: '' },
  items: { type: [{ profileId: { type: oid, ref: 'StartupProfile' }, note: String, addedBy: oid, addedAt: Date }], default: [] }
}, { timestamps: true }));

export const Challenge = reg('Challenge', new Schema({
  organisationId: { type: oid, ref: 'Organisation', required: true, index: true },
  title: { type: String, required: true },
  slug: { type: String, required: true, unique: true },
  createdBy: { type: oid, ref: 'User', required: true },
  publishedRoundId: { type: oid, ref: 'Round', default: null },
  currentDraftRoundId: { type: oid, ref: 'Round', default: null }
}, { timestamps: true }));

export const Round = reg('Round', new Schema({
  challengeId: { type: oid, ref: 'Challenge', required: true, index: true },
  organisationId: { type: oid, ref: 'Organisation', required: true, index: true },
  version: { type: Number, default: 1 },
  code: { type: String, required: true },
  status: { type: String, enum: ['DRAFT', 'OPEN', 'CLOSED', 'EVALUATING', 'DECIDED'], default: 'DRAFT' },
  title: { type: String, required: true },
  outcome: { type: String, default: '' },
  sector: { type: String, default: '' },
  geography: { type: String, default: '' },
  stage: { type: String, default: '' },
  currentIssue: { type: String, default: '' },
  baseline: { type: String, default: '' },
  baselineUnavailableReason: { type: String, default: '' },
  responsibleOfficer: { type: String, default: '' },
  visibility: { type: String, default: 'PUBLIC' },
  tags: { type: [String], default: [] },
  trialDays: { type: Number, default: 30 },
  scope: { type: String, default: '' },
  budgetPaise: { type: Number, default: 0 },
  milestones: { type: [Schema.Types.Mixed], default: [] },
  targetPercent: { type: Number, default: 90 },
  closeAt: { type: Date, default: null },
  trialStartAt: { type: Date, default: null },
  correctionWindowDays: { type: Number, default: 7 },
  weights: { type: Schema.Types.Mixed, default: { quality: 50, rollout: 30, costValue: 20 } },
  eligibility: { type: Schema.Types.Mixed, default: { minTurnoverLakh: 0, minYears: 0, requireVerified: true, requireFieldReady: true } },
  eligibilityRationale: { type: String, default: '' },
  discretionaryApproval: { type: Schema.Types.Mixed, default: null },
  measurementFormula: { type: String, default: '' },
  evidenceSource: { type: String, default: '' },
  reviewerPlan: { type: [oid], default: [] },
  reviewerPlanNote: { type: String, default: '' },
  tieProcess: { type: String, default: '' },
  dataIpTerms: { type: String, default: '' },
  security: { type: String, default: '' },
  riskPrompts: { type: String, default: '' },
  publicFileIds: { type: [oid], default: [] },
  savedListId: { type: oid, ref: 'ResearchList', default: null },
  measurementMode: { type: String, enum: ['ON_TIME_PICKUPS', 'REVIEWED_METRIC'], default: 'ON_TIME_PICKUPS' },
  metric: { type: Schema.Types.Mixed, default: null },
  publishedAt: { type: Date, default: null },
  closedAt: { type: Date, default: null },
  termSnapshot: { type: Schema.Types.Mixed, default: null },
  lockVersion: { type: Number, default: 0 }
}, { timestamps: true }));
Round.schema.index({ challengeId: 1, version: 1 }, { unique: true });

export const ApplicationInvitation = reg('ApplicationInvitation', new Schema({
  roundId: { type: oid, ref: 'Round', required: true, index: true },
  startupOrgId: { type: oid, ref: 'Organisation', required: true, index: true },
  invitedBy: { type: oid, ref: 'User', required: true },
  status: { type: String, enum: ['INVITED', 'ACCEPTED', 'DECLINED'], default: 'INVITED' },
  statusHistory: { type: [Schema.Types.Mixed], default: [] }
}, { timestamps: true }));
ApplicationInvitation.schema.index({ roundId: 1, startupOrgId: 1 }, { unique: true });

export const Clarification = reg('Clarification', new Schema({
  roundId: { type: oid, ref: 'Round', required: true, index: true },
  question: { type: String, required: true },
  answer: { type: String, required: true },
  publicFileId: { type: oid, ref: 'PrivateFile', default: null },
  createdBy: { type: oid, ref: 'User', required: true }
}, { timestamps: true }));

export const Bid = reg('Bid', new Schema({
  roundId: { type: oid, ref: 'Round', required: true, index: true },
  startupOrgId: { type: oid, ref: 'Organisation', required: true, index: true },
  version: { type: Number, default: 1 },
  alias: { type: String, required: true },
  status: { type: String, enum: ['DRAFT', 'SUBMITTED', 'WITHDRAWN', 'SELECTED', 'UNSUCCESSFUL'], default: 'DRAFT' },
  source: { type: String, enum: ['OPEN', 'INVITED'], default: 'OPEN' },
  technical: { type: Schema.Types.Mixed, default: {} },
  declarations: { type: Schema.Types.Mixed, default: {} },
  evidenceFileIds: { type: [oid], default: [] },
  identityFileIds: { type: [oid], default: [] },
  receiptNumber: { type: String, default: '' },
  feedback: { type: String, default: '' },
  submittedAt: { type: Date, default: null },
  withdrawnAt: { type: Date, default: null },
  versions: { type: [Schema.Types.Mixed], default: [] },
  statusHistory: { type: [Schema.Types.Mixed], default: [] },
  lockVersion: { type: Number, default: 0 }
}, { timestamps: true }));
Bid.schema.index({ roundId: 1, startupOrgId: 1 }, { unique: true });

export const Assignment = reg('Assignment', new Schema({
  roundId: { type: oid, ref: 'Round', default: null, index: true },
  organisationId: { type: oid, ref: 'Organisation', required: true, index: true },
  reviewerUserId: { type: oid, ref: 'User', required: true, index: true },
  stage: { type: String, enum: ['EXPERT', 'VALIDATOR'], required: true },
  bidId: { type: oid, ref: 'Bid', default: null },
  pilotId: { type: oid, ref: 'Pilot', default: null },
  status: { type: String, enum: ['ASSIGNED', 'RECUSED', 'COMPLETED'], default: 'ASSIGNED' },
  conflictDeclared: { type: Boolean, default: false },
  hasConflict: { type: Boolean, default: false },
  conflictReason: { type: String, default: '' },
  conflictDeclaredAt: { type: Date, default: null },
  recusedAt: { type: Date, default: null },
  assignedBy: { type: oid, ref: 'User', default: null }
}, { timestamps: true }));
Assignment.schema.index({ reviewerUserId: 1, bidId: 1, stage: 1 }, { unique: true, partialFilterExpression: { bidId: { $type: 'objectId' } } });
Assignment.schema.index({ reviewerUserId: 1, pilotId: 1, stage: 1 }, { unique: true, partialFilterExpression: { pilotId: { $type: 'objectId' } } });

export const Review = reg('Review', new Schema({
  assignmentId: { type: oid, ref: 'Assignment', required: true, unique: true },
  bidId: { type: oid, ref: 'Bid', required: true, index: true },
  reviewerUserId: { type: oid, ref: 'User', required: true },
  roundId: { type: oid, ref: 'Round', required: true },
  weights: { type: Schema.Types.Mixed, required: true },
  rubricVersion: { type: String, default: 'v1' },
  marks: { type: Schema.Types.Mixed, default: {} },
  status: { type: String, enum: ['DRAFT', 'FINAL'], default: 'DRAFT' },
  weightedPoints: { type: Number, default: 0 },
  total: { type: Number, default: 0 },
  finalisedAt: { type: Date, default: null }
}, { timestamps: true }));

export const Selection = reg('Selection', new Schema({
  roundId: { type: oid, ref: 'Round', required: true, unique: true },
  decision: { type: String, enum: ['SELECT', 'NO_SELECTION', 'RETURN_FOR_REVIEW'], required: true },
  selectedBidId: { type: oid, ref: 'Bid', default: null },
  reason: { type: String, required: true },
  exceptionalRationale: { type: String, default: '' },
  independentApproverId: { type: oid, ref: 'User', default: null },
  approvalPolicyRef: { type: String, default: '' },
  decidedBy: { type: oid, ref: 'User', required: true },
  decidedAt: { type: Date, default: Date.now },
  pilotId: { type: oid, ref: 'Pilot', default: null }
}, { timestamps: true }));

export const Pilot = reg('Pilot', new Schema({
  roundId: { type: oid, ref: 'Round', required: true, unique: true },
  challengeId: { type: oid, ref: 'Challenge', required: true },
  organisationId: { type: oid, ref: 'Organisation', required: true, index: true },
  startupOrgId: { type: oid, ref: 'Organisation', required: true, index: true },
  selectedBidId: { type: oid, ref: 'Bid', required: true },
  agreementVersionId: { type: oid, ref: 'PilotAgreement', default: null },
  agreementVersion: { type: Number, default: 1 },
  status: { type: String, enum: ['AGREEMENT_DRAFT', 'AWAITING_ACKNOWLEDGEMENTS', 'ACTIVE', 'UNDER_REVIEW', 'CLOSED', 'EXTENDED'], default: 'AGREEMENT_DRAFT' },
  title: { type: String, required: true },
  code: { type: String, required: true },
  amountPaise: { type: Number, required: true },
  startAt: { type: Date, default: null },
  endAt: { type: Date, default: null },
  trialDays: { type: Number, default: 30 },
  measureMode: { type: String, enum: ['ON_TIME_PICKUPS', 'REVIEWED_METRIC'], default: 'ON_TIME_PICKUPS' },
  targetPercent: { type: Number, default: 90 },
  metric: { type: Schema.Types.Mixed, default: null },
  sites: { type: [{ key: String, label: String, required: Boolean }], default: [] },
  correctionClosesAt: { type: Date, default: null },
  correctionWindowDays: { type: Number, default: 7 },
  lockVersion: { type: Number, default: 0 }
}, { timestamps: true }));

export const PilotAgreement = reg('PilotAgreement', new Schema({
  pilotId: { type: oid, ref: 'Pilot', required: true, index: true },
  version: { type: Number, required: true },
  status: { type: String, enum: ['DRAFT', 'AWAITING_ACKNOWLEDGEMENTS', 'ACTIVE', 'SUPERSEDED'], default: 'DRAFT' },
  terms: { type: Schema.Types.Mixed, default: {} },
  milestones: { type: [Schema.Types.Mixed], default: [] },
  acknowledgements: { type: [Schema.Types.Mixed], default: [] },
  reviews: { type: [Schema.Types.Mixed], default: [] },
  createdBy: { type: oid, ref: 'User', required: true },
  lockVersion: { type: Number, default: 0 }
}, { timestamps: true }));
PilotAgreement.schema.index({ pilotId: 1, version: 1 }, { unique: true });

export const Milestone = reg('Milestone', new Schema({
  pilotId: { type: oid, ref: 'Pilot', required: true, index: true },
  key: { type: String, required: true },
  title: { type: String, required: true },
  amountPaise: { type: Number, required: true },
  measureMode: { type: String, default: 'ON_TIME_PICKUPS' },
  comparator: { type: String, default: '>=' },
  target: { type: Number, default: 90 },
  unit: { type: String, default: 'percent' },
  baseline: { type: Number, default: null },
  validatorUserId: { type: oid, ref: 'User', default: null },
  paymentConditions: { type: String, default: '' },
  evidenceRequirements: { type: String, default: '' },
  dueAt: { type: Date, default: null },
  status: { type: String, default: 'PENDING' },
  latestClaimVersionId: { type: oid, ref: 'ClaimVersion', default: null },
  latestAssessmentId: { type: oid, ref: 'Assessment', default: null }
}, { timestamps: true }));
Milestone.schema.index({ pilotId: 1, key: 1 }, { unique: true });

export const ReferenceVersion = reg('ReferenceVersion', new Schema({
  pilotId: { type: oid, ref: 'Pilot', required: true, index: true },
  kind: { type: String, enum: ['SCHEDULE', 'MUNICIPAL_LOG'], required: true },
  version: { type: Number, required: true },
  fileId: { type: oid, ref: 'PrivateFile', required: true },
  digest: { type: String, required: true },
  uploadedBy: { type: oid, ref: 'User', required: true },
  uploadedAt: { type: Date, default: Date.now },
  locked: { type: Boolean, default: false },
  rowCount: { type: Number, default: 0 },
  data: { type: [Schema.Types.Mixed], default: [] }
}, { timestamps: true }));
ReferenceVersion.schema.index({ pilotId: 1, kind: 1, version: 1 }, { unique: true });

export const ClaimVersion = reg('ClaimVersion', new Schema({
  milestoneId: { type: oid, ref: 'Milestone', required: true, index: true },
  pilotId: { type: oid, ref: 'Pilot', required: true, index: true },
  startupOrgId: { type: oid, ref: 'Organisation', required: true },
  version: { type: Number, required: true },
  fileId: { type: oid, ref: 'PrivateFile', required: true },
  digest: { type: String, required: true },
  uploadedBy: { type: oid, ref: 'User', required: true },
  uploadedAt: { type: Date, default: Date.now },
  rowCount: { type: Number, default: 0 },
  reason: { type: String, default: '' },
  supportFileId: { type: oid, ref: 'PrivateFile', default: null }
}, { timestamps: true }));
ClaimVersion.schema.index({ milestoneId: 1, version: 1 }, { unique: true });

export const Assessment = reg('Assessment', new Schema({
  claimVersionId: { type: oid, ref: 'ClaimVersion', required: true, index: true },
  milestoneId: { type: oid, ref: 'Milestone', required: true, index: true },
  pilotId: { type: oid, ref: 'Pilot', required: true, index: true },
  scheduleVersionId: { type: oid, ref: 'ReferenceVersion', required: true },
  municipalVersionId: { type: oid, ref: 'ReferenceVersion', default: null },
  result: { type: Schema.Types.Mixed, required: true },
  diff: { type: Schema.Types.Mixed, default: null },
  anomalyReport: { type: Schema.Types.Mixed, default: null },
  status: { type: String, enum: ['RECEIVED', 'NEEDS_CORRECTION', 'READY_FOR_REVIEW', 'VALIDATED', 'RETURNED', 'DISPUTED', 'SUPERSEDED'], default: 'RECEIVED' },
  supersedesAssessmentId: { type: oid, ref: 'Assessment', default: null },
  isCurrent: { type: Boolean, default: true },
  validatedAt: { type: Date, default: null }
}, { timestamps: true }));
Assessment.schema.index({ milestoneId: 1, isCurrent: 1 });

export const Validation = reg('Validation', new Schema({
  assessmentId: { type: oid, ref: 'Assessment', required: true, index: true },
  pilotId: { type: oid, ref: 'Pilot', required: true, index: true },
  milestoneId: { type: oid, ref: 'Milestone', required: true, index: true },
  claimVersionId: { type: oid, ref: 'ClaimVersion', required: true },
  scheduleVersionId: { type: oid, ref: 'ReferenceVersion', required: true },
  municipalVersionId: { type: oid, ref: 'ReferenceVersion', default: null },
  validatorUserId: { type: oid, ref: 'User', required: true },
  decision: { type: String, enum: ['SIGN_OFF', 'RETURN', 'DISPUTE'], required: true },
  reason: { type: String, required: true },
  fieldCheckNotes: { type: String, default: '' },
  evidenceVersion: { type: Number, required: true },
  identityConfirmed: { type: Boolean, default: false },
  signedAt: { type: Date, default: Date.now }
}, { timestamps: true }));

export const MilestoneDocument = reg('MilestoneDocument', new Schema({
  pilotId: { type: oid, ref: 'Pilot', required: true, index: true },
  milestoneId: { type: oid, ref: 'Milestone', required: true, index: true },
  kind: { type: String, default: 'CERTIFICATE' },
  version: { type: Number, default: 1 },
  fileId: { type: oid, ref: 'PrivateFile', required: true },
  uploadedBy: { type: oid, ref: 'User', required: true },
  uploadedAt: { type: Date, default: Date.now },
  status: { type: String, enum: ['PENDING', 'ACCEPTED', 'RETURNED'], default: 'PENDING' },
  decidedBy: { type: oid, ref: 'User', default: null },
  decidedAt: { type: Date, default: null },
  returnReason: { type: String, default: '' }
}, { timestamps: true }));

export const Obligation = reg('Obligation', new Schema({
  pilotId: { type: oid, ref: 'Pilot', required: true, index: true },
  ownerOrgId: { type: oid, ref: 'Organisation', required: true },
  responsiblePerson: { type: String, default: '' },
  title: { type: String, required: true },
  detail: { type: String, default: '' },
  category: { type: String, enum: ['AUTHORISATION', 'CREDENTIALS', 'MISSING_LOG', 'CERTIFICATE', 'WARD_PERMISSION', 'OTHER'], default: 'OTHER' },
  impact: { type: String, enum: ['DELIVERY', 'PAYMENT', 'EXPANSION'], default: 'DELIVERY' },
  linkedMilestoneId: { type: oid, ref: 'Milestone', default: null },
  siteKey: { type: String, default: null },
  startDay: { type: Number, default: null },
  endDay: { type: Number, default: null },
  startAt: { type: Date, default: null },
  endAt: { type: Date, default: null },
  dueAt: { type: Date, default: null },
  evidenceRef: { type: String, default: '' },
  status: { type: String, enum: ['OPEN', 'IN_PROGRESS', 'RESOLVED', 'DISPUTED'], default: 'OPEN' },
  dispute: { type: String, default: '' },
  resolution: { type: String, default: '' },
  autoKey: { type: String, default: null },
  alertSentAt: { type: Date, default: null },
  createdBy: { type: oid, ref: 'User', default: null }
}, { timestamps: true }));
Obligation.schema.index({ pilotId: 1, autoKey: 1 }, { unique: true, partialFilterExpression: { autoKey: { $type: 'string' } } });
Obligation.schema.index({ pilotId: 1, status: 1, dueAt: 1 });

export const SiteClearance = reg('SiteClearance', new Schema({
  pilotId: { type: oid, ref: 'Pilot', required: true, index: true },
  siteKey: { type: String, required: true },
  label: { type: String, required: true },
  cleared: { type: Boolean, default: false },
  evidenceRef: { type: String, default: '' },
  clearedAt: { type: Date, default: null },
  clearedBy: { type: oid, ref: 'User', default: null }
}, { timestamps: true }));
SiteClearance.schema.index({ pilotId: 1, siteKey: 1 }, { unique: true });

export const PaymentReview = reg('PaymentReview', new Schema({
  pilotId: { type: oid, ref: 'Pilot', required: true, index: true },
  milestoneId: { type: oid, ref: 'Milestone', required: true, index: true },
  type: { type: String, default: 'MILESTONE' },
  status: { type: String, enum: ['WAITING_VALIDATION', 'WAITING_PAPERWORK', 'QUEUED', 'IN_REVIEW', 'HELD', 'APPROVED_FOR_PROCESSING', 'RETURNED', 'SETTLED_SIMULATED'], default: 'WAITING_VALIDATION' },
  amountPaise: { type: Number, required: true },
  terms: { type: Schema.Types.Mixed, default: {} },
  dueAt: { type: Date, default: null },
  proofDocumentIds: { type: [oid], default: [] },
  reviewerHistory: { type: [Schema.Types.Mixed], default: [] },
  settlement: { type: Schema.Types.Mixed, default: null },
  queueReason: { type: String, default: '' },
  currentValidationId: { type: oid, ref: 'Validation', default: null },
  lockVersion: { type: Number, default: 0 }
}, { timestamps: true }));
PaymentReview.schema.index({ milestoneId: 1, type: 1 }, { unique: true });

export const ExpansionDecision = reg('ExpansionDecision', new Schema({
  pilotId: { type: oid, ref: 'Pilot', required: true, index: true },
  decision: { type: String, enum: ['STOP', 'EXTEND_TRIAL', 'RECOMMEND_WIDER_PROCUREMENT'], required: true },
  reason: { type: String, required: true },
  cost: { type: String, default: '' },
  risk: { type: String, default: '' },
  capacity: { type: String, default: '' },
  remainingApprovals: { type: String, default: '' },
  decidedBy: { type: oid, ref: 'User', required: true },
  agreementVersionId: { type: oid, ref: 'PilotAgreement', default: null }
}, { timestamps: true }));

export const PrivateFile = reg('PrivateFile', new Schema({
  key: { type: String, required: true, unique: true },
  originalName: { type: String, required: true },
  mime: { type: String, required: true },
  size: { type: Number, required: true },
  sha256: { type: String, required: true },
  ownerUserId: { type: oid, ref: 'User', required: true },
  organisationId: { type: oid, ref: 'Organisation', default: null },
  purpose: { type: String, required: true },
  scanStatus: { type: String, enum: ['DEMO_UNSCANNED_SYNTHETIC', 'QUARANTINED'], default: 'DEMO_UNSCANNED_SYNTHETIC' },
  retentionUntil: { type: Date, default: null }
}, { timestamps: true }));

export const FileBlob = reg('FileBlob', new Schema({
  key: { type: String, required: true, unique: true },
  data: { type: Buffer, required: true }
}, { timestamps: true }));

export const TemplateVersion = reg('TemplateVersion', new Schema({
  templateKey: { type: String, required: true, index: true },
  version: { type: Number, required: true },
  title: { type: String, required: true },
  category: { type: String, default: '' },
  body: { type: String, required: true },
  fields: { type: [Schema.Types.Mixed], default: [] },
  requiresProfessionalApproval: { type: Boolean, default: false },
  updatedBy: { type: oid, ref: 'User', default: null }
}, { timestamps: true }));
TemplateVersion.schema.index({ templateKey: 1, version: 1 }, { unique: true });

export const AuditEvent = reg('AuditEvent', new Schema({
  organisationId: { type: oid, ref: 'Organisation', default: null, index: true },
  actorId: { type: oid, ref: 'User', default: null },
  actorRole: { type: String, default: 'system' },
  actorName: { type: String, default: '' },
  action: { type: String, required: true, index: true },
  entityType: { type: String, required: true },
  entityId: { type: String, default: '' },
  beforeStatus: { type: String, default: null },
  afterStatus: { type: String, default: null },
  reason: { type: String, default: '' },
  versions: { type: Schema.Types.Mixed, default: null },
  metadata: { type: Schema.Types.Mixed, default: null },
  requestId: { type: String, default: '' },
  at: { type: Date, default: Date.now }
}, { timestamps: false }));
AuditEvent.schema.index({ entityType: 1, entityId: 1, at: 1 });

export const Notification = reg('Notification', new Schema({
  recipientUserId: { type: oid, ref: 'User', required: true, index: true },
  organisationId: { type: oid, ref: 'Organisation', default: null },
  eventKey: { type: String, required: true },
  type: { type: String, required: true },
  title: { type: String, required: true },
  body: { type: String, default: '' },
  link: { type: String, default: '' },
  scopeRole: { type: String, default: '' },
  readAt: { type: Date, default: null }
}, { timestamps: true }));
Notification.schema.index({ recipientUserId: 1, eventKey: 1 }, { unique: true });

export const Outbox = reg('Outbox', new Schema({
  type: { type: String, required: true, index: true },
  dedupeKey: { type: String, required: true, unique: true },
  payload: { type: Schema.Types.Mixed, default: {} },
  status: { type: String, enum: ['PENDING', 'DONE', 'FAILED'], default: 'PENDING' },
  attempts: { type: Number, default: 0 },
  maxAttempts: { type: Number, default: 5 },
  nextAttemptAt: { type: Date, default: Date.now, index: true },
  lastError: { type: String, default: '' },
  processedAt: { type: Date, default: null }
}, { timestamps: true }));

export const Idempotency = reg('Idempotency', new Schema({
  key: { type: String, required: true, unique: true },
  scope: { type: String, required: true },
  requestHash: { type: String, required: true },
  userId: { type: oid, ref: 'User', default: null },
  state: { type: String, enum: ['PENDING', 'DONE'], default: 'PENDING' },
  statusCode: { type: Number, default: 0 },
  response: { type: Schema.Types.Mixed, default: null },
  expiresAt: { type: Date, default: () => new Date(Date.now() + 24 * 3600 * 1000) }
}, { timestamps: true }));

export const SavedCall = reg('SavedCall', new Schema({
  userId: { type: oid, ref: 'User', required: true, index: true },
  roundId: { type: oid, ref: 'Round', required: true }
}, { timestamps: true }));
SavedCall.schema.index({ userId: 1, roundId: 1 }, { unique: true });

export const Setting = reg('Setting', new Schema({
  key: { type: String, required: true, unique: true },
  value: { type: Schema.Types.Mixed, default: null },
  label: { type: String, default: '' }
}, { timestamps: true }));

export const models = {
  User, Session, Token, Organisation, Membership, VerificationRequest, Invitation, StartupProfile, ResearchList,
  Challenge, Round, ApplicationInvitation, Clarification, Bid, Assignment, Review, Selection,
  Pilot, PilotAgreement, Milestone, ReferenceVersion, ClaimVersion, Assessment, Validation, MilestoneDocument,
  Obligation, SiteClearance, PaymentReview, ExpansionDecision, PrivateFile, FileBlob, TemplateVersion, AuditEvent,
  Notification, Outbox, Idempotency, Setting, SavedCall
};
