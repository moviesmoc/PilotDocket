import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { config, rootDir } from './config.js';
import { models } from './models.js';
import { hashPassword } from './security.js';
import { setDemoClock, getBusinessNow } from './clock.js';
import { recordSelection, acknowledgeAgreement, reviewAgreement, activatePilot, assignValidator } from './services/screening.js';

const {
  User, Session, Token, Organisation, Membership, VerificationRequest, Invitation, StartupProfile, ResearchList,
  Challenge, Round, ApplicationInvitation, Clarification, Bid, Assignment, Review, Selection, Pilot, PilotAgreement,
  Milestone, ReferenceVersion, ClaimVersion, Assessment, Validation, MilestoneDocument, Obligation, SiteClearance,
  PaymentReview, ExpansionDecision, PrivateFile, TemplateVersion, AuditEvent, Notification, Outbox, Idempotency,
  SavedCall, Setting
} = models;

export const CHECKPOINTS = ['draft', 'ready_for_scoring', 'active_trial', 'signed_certificate_missing'] as const;
export type Checkpoint = (typeof CHECKPOINTS)[number];

export const CLOSE_AT = '2027-01-14T17:00:00+05:30';
export const TRIAL_START = '2027-01-20T00:00:00+05:30';
const C = {
  draft: '2027-01-10T10:00:00+05:30',
  open: '2027-01-10T11:00:00+05:30',
  closed: '2027-01-15T09:00:00+05:30',
  activation: '2027-01-21T10:00:00+05:30',
  trial: '2027-01-26T10:00:00+05:30'
};

const VAD_ORG = 'Vadodara Urban Services Lab';
const SURAT_ORG = 'Surat Mobility and Cleanliness Cell';
const AHM_ORG = 'Ahmedabad Civic Health Mission';
const CHALLENGE_TITLE = 'Improve on-time waste collection in Vadodara';
const CHALLENGE_SLUG = 'improve-on-time-waste-collection-in-vadodara';

interface StartupSeed { code: string; name: string; rep: string; email: string; lakh: number; years: number; reviewed: boolean; ready: boolean; tags: string[]; sector: string; summary: string }
export const STARTUPS: StartupSeed[] = [
  { code: 'S1', name: 'LoopRoute', rep: 'Asha Verma', email: 'looproute@startups.example', lakh: 18, years: 2, reviewed: true, ready: true, tags: ['routing', 'gps', 'dispatch'], sector: 'Sanitation logistics', summary: 'Loop-based route planning for small municipal fleets with offline driver checklists and simple dispatch alerts.' },
  { code: 'S2', name: 'WardPath', rep: 'Imran Sheikh', email: 'wardpath@startups.example', lakh: 72, years: 5, reviewed: true, ready: true, tags: ['routing', 'gps'], sector: 'Sanitation logistics', summary: 'Ward-level route optimisation built on existing GPS trackers, with a dispatch console and SLA reporting for collection crews.' },
  { code: 'S3', name: 'CivicLoop', rep: 'Pooja Deshmukh', email: 'civicloop@startups.example', lakh: 55, years: 2, reviewed: true, ready: true, tags: ['routing', 'dispatch'], sector: 'Civic operations', summary: 'Dispatch planning for civic field crews that sequences collection stops and escalates missed stops to ward supervisors.' },
  { code: 'S4', name: 'CleanArc', rep: 'Vikram Joshi', email: 'cleanarc@startups.example', lakh: 95, years: 4, reviewed: true, ready: true, tags: ['gps', 'dispatch'], sector: 'Waste operations', summary: 'GPS-based collection verification and dispatch alerts for municipal solid waste teams with ward dashboards.' },
  { code: 'S5', name: 'StreetLeaf', rep: 'Neha Kulkarni', email: 'streetleaf@startups.example', lakh: 12, years: 1, reviewed: true, ready: true, tags: ['dispatch'], sector: 'Sanitation services', summary: 'Lightweight dispatch messaging for street-cleaning and collection supervisors, designed for low-bandwidth field teams.' },
  { code: 'S6', name: 'RouteWorks', rep: 'Karan Bhatt', email: 'routeworks@startups.example', lakh: 22, years: 3, reviewed: true, ready: true, tags: ['routing', 'gps'], sector: 'Fleet routing', summary: 'Vehicle routing and GPS replay for small city fleets, with route deviation alerts and daily trip summaries.' },
  { code: 'S7', name: 'UrbanTrace', rep: 'Ritika Sen', email: 'urbantrace@startups.example', lakh: 83, years: 6, reviewed: true, ready: false, tags: ['routing', 'gps', 'dispatch'], sector: 'Urban analytics', summary: 'Integrated routing, GPS trace and dispatch suite for urban local bodies. Field readiness is not yet confirmed.' },
  { code: 'S8', name: 'WardFleet', rep: 'Sameer Khan', email: 'wardfleet@startups.example', lakh: 66, years: 4, reviewed: false, ready: true, tags: ['routing', 'gps', 'dispatch'], sector: 'Sanitation logistics', summary: 'Ward fleet scheduling with GPS checks. Identity review is still pending, so this profile is aggregate-only.' }
];

export const PEOPLE = [
  { key: 'admin', name: 'Ananya Iyer', email: 'admin@pilotdocket.example', platformAdmin: true },
  { key: 'officer', name: 'Rohan Mehta', email: 'officer@vadodara.example', org: 'vadodara', role: 'OFFICER' },
  { key: 'pendingOfficer', name: 'Sneha Kulkarni', email: 'pending.officer@vadodara.example' },
  { key: 'officerSurat', name: 'Devang Patel', email: 'officer@surat.example', org: 'surat', role: 'OFFICER' },
  { key: 'expert', name: 'Dr. Meera Shah', email: 'expert@reviewers.example', org: 'vadodara', role: 'EXPERT' },
  { key: 'expert2', name: 'Arjun Desai', email: 'expert2@reviewers.example', org: 'vadodara', role: 'EXPERT' },
  { key: 'validator', name: 'Kiran Rao', email: 'validator@validators.example', org: 'vadodara', role: 'VALIDATOR' },
  { key: 'finance', name: 'Nikhil Verma', email: 'finance@reviewers.example', org: 'vadodara', role: 'FINANCE' },
  ...STARTUPS.map((s, i) => ({ key: `s${i + 1}`, name: s.rep, email: s.email, org: `s${i + 1}`, role: 'STARTUP_MEMBER' }))
];

const DEMO_EMAILS = [
  ...PEOPLE.map((p) => p.email),
  'officer@ahmedabad.example',
  'expert@surat.example',
  'expert@ahmedabad.example',
  'prashant.nair@civicworks-mh.example'
];
const DEMO_ORG_NAMES = [VAD_ORG, SURAT_ORG, AHM_ORG, 'Vadodara Sanitation Innovation Cell', 'Maharashtra Civic Water Directorate', ...STARTUPS.map((s) => s.name)];

function credFile() {
  return path.join(rootDir, '.data', 'demo-credentials.json');
}
function textCredFile() {
  return path.join(rootDir, 'docs', 'demo-credentials.txt');
}

function loadOrCreatePasswords(): Record<string, string> {
  const file = credFile();
  if (fs.existsSync(file)) {
    try {
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (data && typeof data === 'object') return data;
    } catch { /* regenerate below */ }
  }
  const out: Record<string, string> = {};
  for (const p of PEOPLE) out[p.email] = `Pd-${randomBytes(9).toString('base64url')}`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(out, null, 2), { mode: 0o600 });
  return out;
}

function writeTextCredentials(passwords: Record<string, string>) {
  const lines: string[] = [];
  lines.push('PilotDocket local demo logins');
  lines.push('Generated locally. Reserved .example addresses. No shared password.');
  lines.push('All records are fictional sample data. No real emails are sent.');
  lines.push('');
  for (const p of PEOPLE) {
    const s = STARTUPS.find((x) => x.email === p.email);
    lines.push(`${p.name} <${p.email}>`);
    lines.push(`  password: ${passwords[p.email]}`);
    lines.push(`  role: ${p.platformAdmin ? 'PLATFORM_ADMIN' : (p.role ?? 'APPLICANT (pending officer)')}${p.org === 'vadodara' ? ' @ Vadodara Urban Services Lab' : p.org === 'surat' ? ' @ Surat Mobility and Cleanliness Cell' : s ? ` @ ${s.name} (${s.code})` : ''}`);
    lines.push('');
  }
  lines.push('Reset: delete .data/demo-credentials.json and run "npm run seed:demo" to generate new passwords.');
  fs.mkdirSync(path.dirname(textCredFile()), { recursive: true });
  fs.writeFileSync(textCredFile(), lines.join('\n') + '\n');
}

async function resetDemoWorkspace() {
  const orgs = await Organisation.find({ normalizedName: { $in: DEMO_ORG_NAMES.map((n) => n.toLowerCase()) } }).lean();
  const orgIds = (orgs as any[]).map((o) => o._id);
  const users = await User.find({ email: { $in: DEMO_EMAILS } }).lean();
  const userIds = (users as any[]).map((u) => u._id);
  const rounds = await Round.find({ organisationId: { $in: orgIds } }).lean();
  const roundIds = (rounds as any[]).map((r) => r._id);
  const pilots = await Pilot.find({ $or: [{ organisationId: { $in: orgIds } }, { startupOrgId: { $in: orgIds } }] }).lean();
  const pilotIds = (pilots as any[]).map((p) => p._id);
  const milestones = await Milestone.find({ pilotId: { $in: pilotIds } }).lean();
  const milestoneIds = (milestones as any[]).map((m) => m._id);

  await Assessment.deleteMany({ pilotId: { $in: pilotIds } });
  await Validation.deleteMany({ pilotId: { $in: pilotIds } });
  await ClaimVersion.deleteMany({ pilotId: { $in: pilotIds } });
  await ReferenceVersion.deleteMany({ pilotId: { $in: pilotIds } });
  await MilestoneDocument.deleteMany({ pilotId: { $in: pilotIds } });
  await Obligation.deleteMany({ pilotId: { $in: pilotIds } });
  await SiteClearance.deleteMany({ pilotId: { $in: pilotIds } });
  await PaymentReview.deleteMany({ pilotId: { $in: pilotIds } });
  await ExpansionDecision.deleteMany({ pilotId: { $in: pilotIds } });
  await PilotAgreement.deleteMany({ pilotId: { $in: pilotIds } });
  await Milestone.deleteMany({ _id: { $in: milestoneIds } });
  await Pilot.deleteMany({ _id: { $in: pilotIds } });
  await Selection.deleteMany({ $or: [{ roundId: { $in: roundIds } }, { pilotId: { $in: pilotIds } }] });
  await Review.deleteMany({ roundId: { $in: roundIds } });
  await Assignment.deleteMany({ $or: [{ roundId: { $in: roundIds } }, { pilotId: { $in: pilotIds } }, { organisationId: { $in: orgIds } }] });
  await Bid.deleteMany({ roundId: { $in: roundIds } });
  await ApplicationInvitation.deleteMany({ roundId: { $in: roundIds } });
  await Clarification.deleteMany({ roundId: { $in: roundIds } });
  await Round.deleteMany({ _id: { $in: roundIds } });
  await Challenge.deleteMany({ organisationId: { $in: orgIds } });
  await SavedCall.deleteMany({ $or: [{ userId: { $in: userIds } }, { roundId: { $in: roundIds } }] });
  await ResearchList.deleteMany({ organisationId: { $in: orgIds } });
  await StartupProfile.deleteMany({ organisationId: { $in: orgIds } });
  await VerificationRequest.deleteMany({ $or: [{ userId: { $in: userIds } }, { organisationId: { $in: orgIds } }] });
  await Invitation.deleteMany({ $or: [{ organisationId: { $in: orgIds } }, { email: { $in: DEMO_EMAILS } }] });
  await Membership.deleteMany({ $or: [{ organisationId: { $in: orgIds } }, { userId: { $in: userIds } }] });
  await Organisation.deleteMany({ _id: { $in: orgIds } });
  await Session.deleteMany({ userId: { $in: userIds } });
  await Token.deleteMany({ userId: { $in: userIds } });
  await Notification.deleteMany({ $or: [{ recipientUserId: { $in: userIds } }, { organisationId: { $in: orgIds } }] });
  await AuditEvent.deleteMany({ $or: [{ organisationId: { $in: orgIds } }, { actorId: { $in: userIds } }] });
  await Outbox.deleteMany({ 'payload.organisationId': { $in: orgIds.map(String) } });
  await Idempotency.deleteMany({ userId: { $in: userIds } });
  await PrivateFile.deleteMany({ $or: [{ organisationId: { $in: orgIds } }, { ownerUserId: { $in: userIds } }] });
  await User.deleteMany({ _id: { $in: userIds } });
  // Templates are global working examples; refresh only the seeded keys.
  await TemplateVersion.deleteMany({ templateKey: { $in: TEMPLATE_SEED.map((t) => t.key) } });
}

export const TEMPLATE_SEED = [
  {
    key: 'problem-statement', title: 'Problem statement and outcome brief', category: 'Challenge design', requiresProfessionalApproval: false,
    fields: [{ key: 'round.code', label: 'Round code', required: true }, { key: 'round.outcome', label: 'Outcome', required: true }, { key: 'round.scope', label: 'Scope', required: true }, { key: 'round.baseline', label: 'Baseline', required: true }],
    body: `# Problem statement — {{round.code}}\n## Department and round\n{{round.organisation}} published round {{round.code}} version {{round.version}}: {{round.title}}.\n## Outcome sought\n{{round.outcome}}\n## Current issue and scope\n{{round.scope}}\n## Baseline\n{{round.baseline}}\n## Trial and target\nA {{round.trialDays}}-day trial with a target of {{round.targetPercent}}% on the published measure. Budget: {{round.budget}}. Milestones: {{round.milestones}}.\n## Evidence source\nName the record custodian, the schedule, the completion log and the claim process before publication. The evidence source must be independent of the bidding startup.\n## Responsible officer\n{{round.owner}} owns clarifications and the decision record.`
  },
  {
    key: 'eligibility-rubric', title: 'Eligibility gates and evaluation rubric', category: 'Challenge design', requiresProfessionalApproval: false,
    fields: [{ key: 'round.eligibility', label: 'Eligibility gates', required: true }, { key: 'round.weights', label: 'Weights', required: true }],
    body: `# Eligibility and evaluation rubric — {{round.code}}\n## Mandatory gates\nVerified startup identity review and confirmed field readiness are always required. They are not discretionary.\n## Optional gates recorded for this round\n{{round.eligibility}}\nThese are fictional policy choices for the prototype. Keeping or changing a discretionary gate needs an approved reason before publication.\n## Evaluation weights\nQuality / rollout / cost value = {{round.weights}}. Each assigned expert scores integers 0–100 with a written reason. Only final scores count. Weighted total = (quality × wq + rollout × wr + cost value × wc) / 100.\n## Review process\nAll non-recused assigned experts must finalise before scores and applicant identities are revealed. Ties go to a documented panel decision with independent approval.\n## What does not affect the score\nDirectory relevance, invitations and saved-list membership never affect eligibility or score.`
  },
  {
    key: 'sandbox-protocol', title: 'Pilot sandbox protocol', category: 'Delivery', requiresProfessionalApproval: false,
    fields: [{ key: 'round.scope', label: 'Pilot scope', required: true }, { key: 'round.trialDays', label: 'Trial days', required: true }],
    body: `# Sandbox protocol — {{round.code}}\n## Boundary\nThis is a time-bounded synthetic trial of {{round.trialDays}} days. It does not connect to live municipal systems and uses no resident personal data. Only the following data fields are allowed: pickup_id, due_at, completed_at and claim pickup IDs.\n## Sites and access\nOperating sites are the agreed synthetic ward labels. Access is least-privilege by role, assignment and purpose. Record each site permission individually.\n## Source custody\nThe department custodian fixes the schedule before the trial. The completion log is versioned and frozen for each assessment. A startup never supplies city reference data.\n## Stop conditions\nPause the trial if data is exposed, a site is unsafe or the custodian withdraws access.\n## Fallback\nMissing log records open a custodian task. A match between two files shows record consistency only; a dispute needs a human field check.`
  },
  {
    key: 'milestone-agreement', title: 'Milestone agreement outline', category: 'Agreement', requiresProfessionalApproval: true,
    fields: [{ key: 'round.budget', label: 'Agreed amount', required: true }, { key: 'round.milestones', label: 'Milestones', required: true }, { key: 'round.closeAt', label: 'Closing time', required: true }],
    body: `# Milestone agreement outline — {{round.code}}\nThis outline needs professional approval before any real use. In-app acknowledgements are not legal signatures.\n## Parties\nDepartment: {{round.organisation}}. Startup: the bid selected on the published rubric.\n## Agreed amount and milestones\nAmount {{round.budget}}. Milestones: {{round.milestones}}. Milestone amounts must total the agreed amount and stay within the approved ceiling.\n## Trial dates\nClosing time {{round.closeAt}}. Trial start and end dates are frozen in the agreement version.\n## Payment conditions\nFinance review needs a current independently signed passing result and an accepted milestone certificate. A certificate belongs to the startup. Site permissions do not block an earned milestone.\n## Changes\nAny change creates a new agreement version and invalidates earlier acknowledgements without overwriting them. Activation needs both acknowledgements and three designated reviews: risk, clauses and data access.`
  },
  {
    key: 'data-ip-clauses', title: 'Data protection and IP clauses', category: 'Agreement', requiresProfessionalApproval: true,
    fields: [{ key: 'round.organisation', label: 'Department', required: true }, { key: 'round.scope', label: 'Scope', required: true }],
    body: `# Data and IP clauses — {{round.code}}\nThese sample clauses need professional approval. They are not legal advice or certification.\n## Allowed data\nOnly the listed pickup fields. No resident names, addresses or personal identifiers.\n## Retention and deletion\nRaw city files stay in private storage for the prototype duration and are deleted after approval of the decision record unless a retention rule requires longer storage.\n## Prior IP\nEach party keeps its background technology, models and existing data.\n## New IP\nOwnership, evaluation licence and reuse rights for new deliverables are agreed before work starts and recorded in the agreement.\n## Exit and reuse\nAt exit, revoke access and record reuse rights. Expansion needs a fresh human decision and never follows automatically.`
  },
  {
    key: 'cybersecurity-checklist', title: 'Cybersecurity checklist for a pilot', category: 'Security', requiresProfessionalApproval: false,
    fields: [{ key: 'round.code', label: 'Round', required: true }, { key: 'round.weights', label: 'Rubric weights', required: false }],
    body: `# Cybersecurity checklist — {{round.code}}\n- [ ] Data fields limited to the agreed allowlist (pickup_id, due_at, completed_at).\n- [ ] No live municipal system access and no resident personal data.\n- [ ] Least-privilege access by person, organisation, assignment and purpose.\n- [ ] Private files stored outside the web root with generated keys and authenticated reads.\n- [ ] Upload type and size checks; no scripts, executables, archives or user SVG.\n- [ ] Scan status recorded truthfully. Synthetic demo fixtures are labelled as unscanned.\n- [ ] Identity, conflict and recusal rules enforced on every review request.\n- [ ] Audit trail append-only with actor, reason, version and request ID.\n- [ ] Exit plan revokes credentials and deletes raw city files.\n- [ ] Named incident contacts recorded in the agreement.`
  },
  {
    key: 'risk-register', title: 'Risk register', category: 'Delivery', requiresProfessionalApproval: false,
    fields: [{ key: 'round.owner', label: 'Risk owner', required: true }, { key: 'round.outcome', label: 'Outcome', required: true }],
    body: `# Risk register — {{round.code}}\nRisk owner: {{round.owner}}. Review the register before activation and at each milestone.\n## 1. Missing municipal completion log\nImpact: delivery and assessment. Mitigation: open a custodian task; flag missing log rows; never treat a missing record as misconduct.\n## 2. Repeat or unknown claim IDs\nImpact: evidence quality. Mitigation: the parser flags repeat and unknown IDs with row lines; the startup corrects within the window with a reason.\n## 3. Disputed field records\nImpact: payment. Mitigation: a validator dispute opens a recorded field check and holds finance review until revalidation.\n## 4. Missing site permission\nImpact: expansion only. Mitigation: record each site separately; do not block an earned milestone.\n## 5. Startup certificate delay\nImpact: payment. Mitigation: assign the certificate action to the startup and notify on upload.\n## 6. Scope or data creep\nImpact: trust and security. Mitigation: a material change needs a new reviewed round or agreement version.`
  },
  {
    key: 'independent-validation-form', title: 'Independent validation form', category: 'Assurance', requiresProfessionalApproval: false,
    fields: [{ key: 'round.code', label: 'Round', required: true }, { key: 'round.targetPercent', label: 'Target percent', required: false }],
    body: `# Independent validation record — {{round.code}}\n## Declarations before opening materials\n- [ ] I am not an officer, bidder, bid evaluator or finance reviewer for this pilot.\n- [ ] I am independent of the selected startup and the department decision-maker.\n- [ ] I recorded any conflict before opening the case.\n## What was reviewed\nCurrent claim version, fixed schedule version, municipal log version, first submission, latest submission and version differences.\n## Decision options\nSign off the current eligible passing result; return for correction; or dispute and require a human field check.\n## Evidence required for every decision\nReason, reviewer identity, timestamp, evidence version and source versions.\n## Limit\nA match between two files establishes record consistency only. It is not proof of underlying field events.`
  },
  {
    key: 'finance-checklist', title: 'Finance review checklist', category: 'Finance', requiresProfessionalApproval: false,
    fields: [{ key: 'round.budget', label: 'Milestone amount', required: true }, { key: 'round.milestones', label: 'Milestones', required: true }],
    body: `# Finance review checklist — {{round.code}}\nAmount for review: the milestone amount within {{round.budget}}. Milestones: {{round.milestones}}.\n## Gate conditions\n- [ ] Current assessment has an independent validator sign-off.\n- [ ] Milestone certificate is uploaded and accepted by an authorised officer.\n- [ ] One finance review exists for this milestone and type.\n## Review actions\nStart review; approve for processing; hold with a reason; or return for clarification. A returned issue reopens the same case.\n## Simulated settlement\nAfter approval, a finance reviewer may record a simulated settlement reference and timestamp. This is not a payment and no bank integration exists.\n## Separation of duties\nThe finance reviewer cannot validate evidence, acknowledge the agreement or record expansion decisions. A missing expansion permission never blocks this review.`
  },
  {
    key: 'procurement-handover', title: 'Procurement handover note', category: 'Handover', requiresProfessionalApproval: true,
    fields: [{ key: 'round.code', label: 'Round', required: true }, { key: 'round.owner', label: 'Owner', required: true }, { key: 'round.weights', label: 'Rubric', required: true }],
    body: `# Procurement handover note — {{round.code}}\nThis is an internal decision record, not a purchase order or statutory eligibility finding. Needs human review before any next process.\n## Decision identity\nRound {{round.code}} version {{round.version}}; owner {{round.owner}}. Published rubric weights {{round.weights}}.\n## Results and exceptions\nThe decision record lists weighted scores, selection rationale, conflicts, recusals and exceptions.\n## Obligations and approvals\nList outstanding obligations by owner, approvals recorded, remaining risks and budget. Confirm whether the live GeM connector and startup database connector are configured; if not, record the external reference manually.\n## Recommended next process\nChoose one: competitive process, marketplace assessment or further trial. Record the reason and owner.\n## Limits\nNo automatic orders, no automatic award transfer to another district and no claim of government certification.`
  }
];

function csvSchedule(): string {
  const rows = ['pickup_id,due_at'];
  for (let i = 1; i <= 100; i++) rows.push(`P${String(i).padStart(3, '0')},2027-01-25T10:00:00+05:30`);
  return rows.join('\n') + '\n';
}
function csvMunicipal(): string {
  const rows = ['pickup_id,completed_at'];
  for (let i = 1; i <= 90; i++) rows.push(`P${String(i).padStart(3, '0')},2027-01-25T09:50:00+05:30`);
  rows.push('P091,2027-01-25T10:08:00+05:30');
  return rows.join('\n') + '\n';
}
function csvClaim(upTo: number): string {
  const rows = ['pickup_id'];
  for (let i = 1; i <= upTo; i++) rows.push(`P${String(i).padStart(3, '0')}`);
  if (upTo >= 88) for (let i = 1; i <= 6; i++) rows.push(`P${String(i).padStart(3, '0')}`);
  return rows.join('\n') + '\n';
}

const TECH_LOOPROUTE = {
  solution: 'LoopRoute will sequence the 100 scheduled pickups into closed ward loops, give each crew a simple printed or mobile checklist, and send a dispatch alert when a stop is at risk of running late.',
  implementationSteps: '1. Import the fixed schedule and group pickups by ward. 2. Build daily loops with a 20-minute buffer. 3. Train two crew supervisors. 4. Review missed-stop alerts each evening with the ward officer.',
  timeline: 'Week 1 setup and crew training; weeks 2 to 4 live trial on the five synthetic ward labels; final week reconciliation.',
  risks: 'Crews may skip checklist updates under load. Mitigation: a supervisor call list and a daily exception review.',
  deliverables: 'Loop plan, crew checklist, daily exception log and a final claim snapshot of distinct on-time pickups.',
  costBreakdown: 'Route planning setup ₹18,000; field training ₹12,000; trial support ₹15,000; final reconciliation ₹5,000. Total ₹50,000.',
  expectedOutcomes: 'At least 90 of 100 scheduled pickups completed on time, verified against the fixed schedule and municipal log.'
};
const TECH_WARDPATH = {
  solution: 'WardPath will optimise routes for each ward using the city GPS feed, with a dispatch console that shows late-risk stops and an SLA report for supervisors.',
  implementationSteps: '1. Integrate the ward route list. 2. Configure GPS checkpoints. 3. Train dispatch supervisors. 4. Run daily reviews and publish an SLA summary.',
  timeline: 'Week 1 route configuration; weeks 2 to 4 live trial; final week reporting and handover.',
  risks: 'GPS tracker gaps on older vehicles. Mitigation: manual checkpoint confirmation and a daily data-quality report.',
  deliverables: 'Optimised ward routes, dispatch console, GPS checkpoints and a weekly SLA report.',
  costBreakdown: 'Route optimisation ₹22,000; GPS configuration ₹12,000; training ₹10,000; reporting ₹6,000. Total ₹50,000.',
  expectedOutcomes: 'At least 90% on-time completion across the scheduled pickups, with GPS-confirmed checkpoints.'
};

const ROUND_PAYLOAD = {
  title: CHALLENGE_TITLE,
  outcome: 'Test whether better route planning and dispatch raises on-time household waste collection across five wards.',
  sector: 'sanitation',
  geography: 'Vadodara, Gujarat',
  stage: 'Field pilot',
  currentIssue: 'Crews miss scheduled collection windows on several routes. The department cannot tell whether the cause is route design, dispatch or missing field records.',
  baseline: 'Baseline is not asserted before the trial. The fixed schedule of 100 pickups sets the denominator; the target is 90% on time.',
  baselineUnavailableReason: '',
  responsibleOfficer: 'Rohan Mehta',
  visibility: 'PUBLIC' as const,
  tags: ['routing', 'gps', 'dispatch'],
  trialDays: 30,
  scope: 'A 30-day synthetic trial of route planning and dispatch for 100 scheduled pickups in five fictional ward labels (Ward A to Ward E). No live municipal systems and no resident personal data. The department fixes the schedule before the trial; the municipal completion log arrives after trial activity.',
  budgetINR: 50000,
  milestones: [{
    key: 'M1', title: 'Verified on-time pickup milestone', amountINR: 50000, measureMode: 'ON_TIME_PICKUPS' as const,
    unit: 'percent', baseline: null, target: 90, operator: '>=' as const,
    paymentConditions: 'Payable after an independently signed passing result and an accepted milestone certificate.',
    evidenceRequirements: 'Claim snapshot, fixed schedule, municipal completion log, milestone certificate and independent validation record.',
    dueAt: '2027-02-19T00:00:00+05:30'
  }],
  targetPercent: 90,
  closeAt: CLOSE_AT,
  trialStartAt: TRIAL_START,
  correctionWindowDays: 7,
  weights: { quality: 50, rollout: 30, costValue: 20 },
  eligibilityRationale: 'Verified startup identity and confirmed field readiness are always required. Turnover and operating years are fictional optional policy gates. They are reset to zero before publication so no eligible applicant is excluded without an approved reason.',
  measurementMode: 'ON_TIME_PICKUPS' as const,
  metric: null,
  measurementFormula: '100 × matched distinct on-time pickups ≥ target % × scheduled pickups. Scheduled pickups = 100 fixed IDs; target 90%. Repeat, unknown, missing-log and late IDs do not count.',
  evidenceSource: 'Department custodian: fixed schedule.csv (pickup_id, due_at) and municipal.csv (pickup_id, completed_at). Startup: pickup_id claim snapshots only.',
  reviewerPlanNote: 'One independent approved expert scores both bids after close. A second approved expert is available for recusal and tie tests.',
  tieProcess: 'A tie for first place is recorded as a panel decision. Any selection outside rank one needs a written exceptional rationale and independent approval by another active officer.',
  dataIpTerms: 'Department keeps the schedule and municipal log. Startup keeps background technology. New deliverables and evaluation licence are agreed in the pilot agreement. No resident personal data.',
  security: 'Synthetic fields only: pickup_id, due_at, completed_at. Private files outside the web root with authenticated reads. No live municipal integration. No production credentials.',
  riskPrompts: 'Missing municipal log, repeat claim IDs, disputed field records, site permission gaps and certificate delay. All are recorded as owned obligations.'
};

function parseAt(s: string): Date {
  const d = new Date(s);
  if (!Number.isFinite(d.getTime())) throw new Error(`Bad date ${s}`);
  return d;
}

/**
 * Rebuilds the fictional VAD-01 demo workspace at a checkpoint.
 * Never drops the database: only records that belong to the demo organisations, demo users and seeded templates are replaced.
 * State transitions use the same services and invariants as the running app.
 */
export async function seedDemo(opts: { checkpoint?: Checkpoint; quiet?: boolean; showcase?: boolean } = {}) {
  const checkpoint = opts.checkpoint ?? 'signed_certificate_missing';
  const showcase = Boolean(opts.showcase);
  if (!CHECKPOINTS.includes(checkpoint)) throw new Error(`Unknown checkpoint. Use one of: ${CHECKPOINTS.join(', ')}`);
  if (config.isProduction) throw new Error('Demo seed is refused in production');
  if (!config.demoMode) throw new Error('Demo seed needs DEMO_MODE=1 in a non-production environment');
  const log = (...a: any[]) => { if (!opts.quiet) console.log(...a); };

  const passwords = loadOrCreatePasswords();
  writeTextCredentials(passwords);
  await resetDemoWorkspace();

  const now0 = parseAt(C.draft);
  const [servicesMod] = await Promise.all([import('./services/challenges.js')]);
  const { applyRoundPatch, createChallengeDraft, publishRound, inviteOrAttach, closeRoundManually } = servicesMod;
  const screening = await import('./services/screening.js');
  const { saveBidDraft, submitBid, assignExperts, declareConflict, saveReview, finaliseReview } = screening;

  // ------------------------------ Users ------------------------------
  const users: Record<string, any> = {};
  for (const p of PEOPLE) {
    users[p.key] = await User.create({
      email: p.email, name: p.name, passwordHash: await hashPassword(passwords[p.email]!),
      emailVerifiedAt: now0, platformAdmin: Boolean(p.platformAdmin), status: 'ACTIVE'
    });
  }
  const admin = users.admin;

  // ------------------------------ Organisations ------------------------------
  const norm = (n: string) => n.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const dept = await Organisation.create({ type: 'DEPARTMENT', name: VAD_ORG, normalizedName: norm(VAD_ORG), state: 'Gujarat', district: 'Vadodara', domain: 'vadodara.example', status: 'ACTIVE', createdBy: admin._id, approvedAt: parseAt('2026-12-01T10:00:00+05:30') });
  const surat = await Organisation.create({ type: 'DEPARTMENT', name: SURAT_ORG, normalizedName: norm(SURAT_ORG), state: 'Gujarat', district: 'Surat', domain: 'surat.example', status: 'ACTIVE', createdBy: admin._id, approvedAt: parseAt('2026-12-01T10:00:00+05:30') });
  const orgs: Record<string, any> = { vadodara: dept, surat };

  for (const [i, s] of STARTUPS.entries()) {
    const key = `s${i + 1}`;
    orgs[key] = await Organisation.create({
      type: 'STARTUP', name: s.name, normalizedName: norm(s.name), state: 'Gujarat', district: i % 2 ? 'Surat' : 'Vadodara',
      status: 'ACTIVE', createdBy: users[key]._id, approvedAt: s.reviewed ? parseAt('2026-12-10T10:00:00+05:30') : null
    });
    const profile: any = await StartupProfile.create({
      organisationId: orgs[key]._id, userId: users[key]._id, code: s.code, name: s.name, tags: s.tags, sector: s.sector,
      operatingLocation: `${i % 2 ? 'Surat' : 'Vadodara'}, Gujarat`, state: 'Gujarat', district: i % 2 ? 'Surat' : 'Vadodara',
      foundedDate: parseAt(`${2026 - s.years}-04-01T00:00:00+05:30`), summary: s.summary,
      serviceAreas: ['Vadodara', 'Surat'], turnoverLakh: s.lakh, turnoverUnit: 'INR_LAKH', turnoverPeriod: 'FY 2025-26 (synthetic)',
      yearsOperating: s.years, readinessEvidence: s.ready ? 'Field readiness confirmed through a synthetic reference call and a sample deployment checklist. Not a government certification.' : 'Field readiness is not confirmed yet. A field visit is pending.',
      recognitionRef: '', recognitionVerified: false, contactPermissions: { allowContact: true },
      consentedDirectory: true, identityReviewedAt: s.reviewed ? parseAt('2026-12-10T10:00:00+05:30') : null,
      identityReviewedBy: s.reviewed ? admin._id : null, fieldReady: s.ready, status: s.reviewed ? 'APPROVED' : 'SUBMITTED',
      reviewHistory: s.reviewed ? [{ action: 'APPROVED', at: parseAt('2026-12-10T10:00:00+05:30'), reviewerName: admin.name, version: 1, identityReviewed: true, fieldReady: s.ready, note: 'Synthetic seed review' }] : []
    });
    await StartupProfile.updateOne({ _id: profile._id }, { $set: { createdAt: parseAt(`2026-12-10T09:${String(10 + i).padStart(2, '0')}:00+05:30`) } });
  }

  // ------------------------------ Memberships ------------------------------
  for (const p of PEOPLE) {
    if (!p.role || !p.org) continue;
    await Membership.create({
      userId: users[p.key]._id, organisationId: orgs[p.org]._id, role: p.role, status: 'ACTIVE',
      approvedBy: admin._id, approvedAt: parseAt('2026-12-10T10:00:00+05:30')
    });
  }

  // ------------------------------ Pending officer request ------------------------------
  const pendingUser = users.pendingOfficer;
  const pendingOrg = await Organisation.create({ type: 'DEPARTMENT', name: 'Vadodara Sanitation Innovation Cell', normalizedName: norm('Vadodara Sanitation Innovation Cell'), state: 'Gujarat', district: 'Vadodara', domain: 'vadodara.example', status: 'DRAFT', createdBy: pendingUser._id });
  await VerificationRequest.create({
    userId: pendingUser._id, type: 'DEPARTMENT_OFFICER', organisationId: pendingOrg._id, version: 1, status: 'SUBMITTED',
    caseNumber: 'CASE-DP-SEED01', consent: true, submittedAt: parseAt('2027-01-08T11:30:00+05:30'), lockVersion: 1,
    data: {
      fullName: pendingUser.name, state: 'Gujarat', district: 'Vadodara', departmentChoice: 'new',
      proposedDepartmentName: 'Vadodara Sanitation Innovation Cell', officialUnit: 'Solid Waste Management Cell',
      designation: 'Deputy Municipal Commissioner', workEmail: pendingUser.email, officeReference: 'VMC/SWM/2026/17',
      reasonForAccess: 'Wants to publish a sanitation pilot call and evaluate applications for the new innovation cell.',
      authorisationMethod: 'sponsor', sponsorName: 'Rohan Mehta', sponsorEmail: 'officer@vadodara.example', sponsorDesignation: 'Trial Officer',
      consent: true
    }
  });

  // ------------------------------ Templates ------------------------------
  for (const t of TEMPLATE_SEED) {
    await TemplateVersion.create({ templateKey: t.key, version: 1, title: t.title, category: t.category, body: t.body, fields: t.fields, requiresProfessionalApproval: t.requiresProfessionalApproval, updatedBy: admin._id });
  }

  // ------------------------------ Challenge draft (VAD-01) ------------------------------
  await setDemoClock(C.draft, 'Checkpoint: draft round');
  const { challenge, round } = await createChallengeDraft({ organisationId: String(dept._id), userId: String(users.officer._id), userName: users.officer.name, title: 'Untitled challenge' });
  const draftPayload: any = {
    ...ROUND_PAYLOAD,
    eligibility: { minTurnoverLakh: 50, minYears: 3, requireVerified: true, requireFieldReady: true },
    reviewerPlan: [String(users.expert._id)],
    publicFileIds: []
  };
  const draftMilestones = await applyRoundPatch(round, draftPayload);
  if (draftPayload.milestones !== undefined) round.milestones = draftMilestones;
  challenge.title = ROUND_PAYLOAD.title;
  round.lockVersion += 1;
  await round.save();
  await challenge.save();
  // Saving before publication is silent: attach WardPath to the private draft list.
  const attach = await inviteOrAttach({ roundId: String(round._id), orgId: String(dept._id), userId: String(users.officer._id), userName: users.officer.name, startupOrgId: String(orgs.s2._id) });
  if (attach.mode !== 'saved-to-list') throw new Error('Draft attach must not create an invitation');

  log(`Seeded base data. Round ${round.code} (${checkpoint}).`);
  if (checkpoint === 'draft') {
    await setDemoClock(C.draft, 'Checkpoint: draft round');
    return { checkpoint, roundId: String(round._id), challengeId: String(challenge._id), orgIds: orgs, users };
  }

  // ------------------------------ Publish (reset optional thresholds) ------------------------------
  await setDemoClock(C.open, 'Checkpoint: round open');
  const roundForPublish: any = await Round.findById(round._id);
  await applyRoundPatch(roundForPublish, { eligibilityRationale: ROUND_PAYLOAD.eligibilityRationale, reviewerPlan: [String(users.expert._id)] });
  // Reset both optional thresholds to zero and preview before publication.
  await applyRoundPatch(roundForPublish, { eligibility: { minTurnoverLakh: 0, minYears: 0, requireVerified: true, requireFieldReady: true } });
  roundForPublish.lockVersion += 1;
  await roundForPublish.save();
  const published = await publishRound({ roundId: String(round._id), orgId: String(dept._id), userId: String(users.officer._id), userName: users.officer.name }).catch((e: any) => {
    console.error('publishRound failed:', e.message, JSON.stringify(e.details ?? e.errors ?? e.issues ?? e.fieldErrors ?? e.meta ?? {}));
    throw e;
  });
  log(`Published ${published.round.code} at ${published.publicUrl}; invitations from saved list: ${published.invitationsCreated.length}.`);

  // ------------------------------ Bids ------------------------------
  const loopBid0 = await saveBidDraft({ orgId: String(orgs.s1._id), userId: String(users.s1._id), userName: users.s1.name, roundId: String(round._id), technical: TECH_LOOPROUTE, declarations: { authorised: true, truthful: true, conflictFree: true } });
  const wardBid0 = await saveBidDraft({ orgId: String(orgs.s2._id), userId: String(users.s2._id), userName: users.s2.name, roundId: String(round._id), technical: TECH_WARDPATH, declarations: { authorised: true, truthful: true, conflictFree: true } });

  if (checkpoint === 'ready_for_scoring') {
    // Leave one complete draft and one submitted bid? No: both submitted, closed, ready for expert scoring.
  }
  // Deterministic fixture aliases for the reproducible demo only.
  await Bid.updateOne({ _id: loopBid0._id }, { $set: { alias: 'Bid A' } });
  await Bid.updateOne({ _id: wardBid0._id }, { $set: { alias: 'Bid B' } });
  // WardPath invitation is accepted when it submits; LoopRoute applies through the open route.
  await submitBid({ orgId: String(orgs.s1._id), userId: String(users.s1._id), userName: users.s1.name, bidId: String(loopBid0._id) });
  await submitBid({ orgId: String(orgs.s2._id), userId: String(users.s2._id), userName: users.s2.name, bidId: String(wardBid0._id) });

  await setDemoClock(C.closed, 'Checkpoint: round closed');
  await closeRoundManually({ roundId: String(round._id), orgId: String(dept._id), userId: String(users.officer._id), userName: users.officer.name });
  const assigned = await assignExperts({ roundId: String(round._id), orgId: String(dept._id), userId: String(users.officer._id), userName: users.officer.name, reviewerUserIds: [String(users.expert._id)] });
  log(`Closed round and assigned ${assigned.assignments.length} expert assignment(s).`);
  if (checkpoint === 'ready_for_scoring') {
    await setDemoClock(C.closed, 'Checkpoint: ready for scoring');
    return { checkpoint, roundId: String(round._id), challengeId: String(challenge._id), orgIds: orgs, users, pilotId: null };
  }

  // ------------------------------ Expert scoring ------------------------------
  const loopAssign = assigned.assignments.find((a: any) => a.bidId === String(loopBid0._id));
  const wardAssign = assigned.assignments.find((a: any) => a.bidId === String(wardBid0._id));
  if (!loopAssign || !wardAssign) throw new Error('Expert assignments missing for seeding');
  await declareConflict({ assignmentId: loopAssign.id, userId: String(users.expert._id), orgId: String(dept._id), hasConflict: false });
  await declareConflict({ assignmentId: wardAssign.id, userId: String(users.expert._id), orgId: String(dept._id), hasConflict: false });

  const loopReview = await saveReview({
    assignmentId: loopAssign.id, userId: String(users.expert._id), orgId: String(dept._id), marks: {
      quality: { mark: 90, reason: 'Closed-loop route design with a printed checklist that works without live connectivity and clear daily exception handling.' },
      rollout: { mark: 80, reason: 'Two crew supervisors can be trained in week one; the plan depends on a simple evening review that is realistic for the ward team.' },
      costValue: { mark: 70, reason: 'Costs are transparent, but the training and support share of ₹27,000 is high for a 30-day synthetic trial.' }
    }
  });
  await finaliseReview({ reviewId: String(loopReview._id), userId: String(users.expert._id), orgId: String(dept._id) });
  const wardReview = await saveReview({
    assignmentId: wardAssign.id, userId: String(users.expert._id), orgId: String(dept._id), marks: {
      quality: { mark: 80, reason: 'Route optimisation and SLA reporting are solid, but the proposal depends on existing GPS trackers with uneven reliability.' },
      rollout: { mark: 75, reason: 'Dispatch console rollout is practical, though GPS gaps need manual checkpoint confirmation that adds supervisor effort.' },
      costValue: { mark: 90, reason: 'Clear split of setup, configuration and training delivers strong value within the ₹50,000 ceiling.' }
    }
  });
  await finaliseReview({ reviewId: String(wardReview._id), userId: String(users.expert._id), orgId: String(dept._id) });
  log('Expert finalised scores: Bid A = 83.0, Bid B = 80.5.');

  // ------------------------------ Selection ------------------------------
  const selection = await recordSelection({
    roundId: String(round._id), orgId: String(dept._id), userId: String(users.officer._id), userName: users.officer.name,
    decision: 'SELECT', selectedBidId: String(loopBid0._id),
    reason: 'LoopRoute ranks first with 83.0 against 80.5 for WardPath. Its quality advantage (90 vs 80) and rollout advantage (80 vs 75) on the published rubric outweigh WardPath’s stronger cost-value score. The panel selected the top-ranked bid.'
  });
  const selectionResult: any = selection;
  const pilotId = String(selectionResult.pilotId);
  const pilot: any = await Pilot.findById(pilotId);
  const agreement: any = await PilotAgreement.findById(pilot.agreementVersionId);
  log(`Selected Bid A; pilot ${pilot.code} created with agreement v${agreement.version}.`);

  // ------------------------------ Agreement, reviews, acknowledgements, activation ------------------------------
  await setDemoClock(C.activation, 'Checkpoint: agreement and activation');
  await reviewAgreement({ agreementId: String(agreement._id), userId: String(users.officer._id), userName: users.officer.name, orgId: String(dept._id), role: 'OFFICER', area: 'RISK', note: 'Reviewed the risk register: missing log, repeat claim IDs and field check fallback are recorded as owned actions.' });
  await reviewAgreement({ agreementId: String(agreement._id), userId: String(users.officer._id), userName: users.officer.name, orgId: String(dept._id), role: 'OFFICER', area: 'CLAUSES', note: 'Clauses checked for the synthetic trial. This acknowledgement is not a legal signature and needs professional approval for real use.' });
  await reviewAgreement({ agreementId: String(agreement._id), userId: String(users.officer._id), userName: users.officer.name, orgId: String(dept._id), role: 'OFFICER', area: 'DATA_ACCESS', note: 'Only pickup_id, due_at and completed_at are allowed. No resident personal data and no live municipal system access.' });
  await acknowledgeAgreement({ agreementId: String(agreement._id), userId: String(users.officer._id), userName: users.officer.name, role: 'OFFICER', orgId: String(dept._id) });
  await acknowledgeAgreement({ agreementId: String(agreement._id), userId: String(users.s1._id), userName: users.s1.name, role: 'STARTUP_MEMBER', orgId: String(orgs.s1._id) });
  const val = await assignValidator({ pilotId, orgId: String(dept._id), userId: String(users.officer._id), userName: users.officer.name, validatorUserId: String(users.validator._id) });
  await activatePilot({ pilotId, orgId: String(dept._id), userId: String(users.officer._id), userName: users.officer.name });
  // Ward A and Ward B start clear; C, D and E remain open departmental actions.
  for (const key of ['A', 'B']) {
    await SiteClearance.updateOne({ pilotId: pilot._id, siteKey: key }, { $set: { cleared: true, evidenceRef: `Synthetic permission letter WARD-${key}/2027`, clearedBy: users.officer._id, clearedAt: parseAt(C.activation) } });
    await Obligation.updateOne({ pilotId: pilot._id, autoKey: `site:${key}` }, { $set: { status: 'RESOLVED', resolution: `Site permission recorded for Ward ${key}.`, evidenceRef: `Synthetic permission letter WARD-${key}/2027` } });
  }
  log(`Pilot activated. Validator assignment ${val.assignmentId}. Ward A and B clear; C, D and E open.`);

  // ------------------------------ References ------------------------------
  await setDemoClock(C.trial, 'Checkpoint: active trial');
  const { uploadReference, submitClaimCsv, validateAssessment } = await import('./services/pilots.js');
  await uploadReference({ pilotId, orgId: String(dept._id), userId: String(users.officer._id), userName: users.officer.name, kind: 'SCHEDULE', buffer: Buffer.from(csvSchedule(), 'utf8'), originalName: 'schedule.csv' });
  await uploadReference({ pilotId, orgId: String(dept._id), userId: String(users.officer._id), userName: users.officer.name, kind: 'MUNICIPAL_LOG', buffer: Buffer.from(csvMunicipal(), 'utf8'), originalName: 'municipal.csv' });
  if (checkpoint === 'active_trial') {
    await setDemoClock(C.trial, 'Checkpoint: active trial');
    return { checkpoint, roundId: String(round._id), challengeId: String(challenge._id), orgIds: orgs, users, pilotId };
  }

  // ------------------------------ Claims, correction and validation ------------------------------
  const milestone: any = await Milestone.findOne({ pilotId: pilot._id }).sort({ createdAt: 1 });
  const claim88 = await submitClaimCsv({ pilotId, milestoneId: String(milestone._id), userId: String(users.s1._id), userName: users.s1.name, buffer: Buffer.from(csvClaim(88), 'utf8'), originalName: 'claim-88.csv' });
  const claim89 = await submitClaimCsv({ pilotId, milestoneId: String(milestone._id), userId: String(users.s1._id), userName: users.s1.name, buffer: Buffer.from(csvClaim(89), 'utf8'), originalName: 'claim-89.csv', reason: 'Added P089 after checking the crew log. The first 88 IDs and six repeats are unchanged.' });
  const claim90 = await submitClaimCsv({ pilotId, milestoneId: String(milestone._id), userId: String(users.s1._id), userName: users.s1.name, buffer: Buffer.from(csvClaim(90), 'utf8'), originalName: 'claim-90.csv', reason: 'Added P090 to complete the corrected snapshot. P089 from the previous version is unchanged.' });
  log(`Claims v1=${claim88.assessment.result.matchedCount}, v2=${claim89.assessment.result.matchedCount}, v3=${claim90.assessment.result.matchedCount}.`);
  await declareConflict({ assignmentId: String(val.assignmentId), userId: String(users.validator._id), orgId: String(dept._id), hasConflict: false });
  await validateAssessment({
    assessmentId: String(claim90.assessment.id), userId: String(users.validator._id), userName: users.validator.name, orgId: String(dept._id),
    decision: 'SIGN_OFF', identityConfirmed: true, evidenceVersion: 3,
    reason: 'Checked claim v3 against the locked schedule v1 and municipal log v1. P001 to P090 are distinct and completed before the 10:00 due time. Six repeated IDs are excluded. 90 of 100 reaches the 90% target.',
    fieldCheckNotes: 'No field check needed. Record consistency confirmed between the fixed schedule and the municipal log.'
  });
  await setDemoClock(C.trial, 'Checkpoint: signed, certificate missing');
  // Guarantee the startup certificate obligation exists and no certificate has arrived.
  await Obligation.updateOne(
    { pilotId: pilot._id, autoKey: 'certificate' },
    { $setOnInsert: { pilotId: pilot._id, ownerOrgId: orgs.s1._id, responsiblePerson: 'Startup representative', title: 'Supply the milestone certificate', detail: 'Finance review needs the agreed milestone document.', category: 'CERTIFICATE', impact: 'PAYMENT', linkedMilestoneId: milestone._id, status: 'OPEN', dueAt: pilot.endAt, createdBy: users.officer._id, autoKey: 'certificate' } },
    { upsert: true }
  );
  if (showcase) {
    await seedShowcaseRecords({
      admin, officerVad: users.officer, deptVad: dept, officerSurat: users.officerSurat, deptSurat: surat,
      orgs, users, vadPilot: pilot, vadMilestone: milestone, passwords, log
    });
  }
  log('Signed claim v3 (90 of 100). Certificate not uploaded. Finance and expansion are on hold.');
  return { checkpoint, roundId: String(round._id), challengeId: String(challenge._id), orgIds: orgs, users, pilotId, milestoneId: String(milestone._id), agreementId: String(agreement._id) };
}

async function seedShowcaseRecords(ctx: {
  admin: any; officerVad: any; deptVad: any; officerSurat: any; deptSurat: any;
  orgs: Record<string, any>; users: Record<string, any>; vadPilot: any; vadMilestone: any;
  passwords: Record<string, string>; log: (...a: any[]) => void;
}) {
  const { admin, officerVad, deptVad, officerSurat, deptSurat, orgs, users, vadPilot, passwords, log } = ctx;
  const norm = (n: string) => n.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const { createChallengeDraft, applyRoundPatch, publishRound } = await import('./services/challenges.js');

  // 1. Add realistic overlapping blocked-day obligations to VAD-01 ([0,8) and [5,12) => 12 blocked, 3 overlap, 18 available)
  await Obligation.updateOne(
    { pilotId: vadPilot._id, autoKey: 'delay-site-access' },
    {
      $setOnInsert: {
        pilotId: vadPilot._id, ownerOrgId: deptVad._id, responsiblePerson: 'Rohan Mehta (Zone Ops)',
        title: 'Site depot access handoff delayed',
        detail: 'Access to Ward B/C collection depot bays was cleared 8 days after trial start.',
        category: 'AUTHORISATION', impact: 'DELIVERY', status: 'IN_PROGRESS',
        startDay: 0, endDay: 8, dueAt: parseAt('2027-01-28T17:00:00+05:30'),
        evidenceRef: 'DEPOT-LOG/VAD-01/04', autoKey: 'delay-site-access', createdBy: officerVad._id
      }
    },
    { upsert: true }
  );
  await Obligation.updateOne(
    { pilotId: vadPilot._id, autoKey: 'delay-data-creds' },
    {
      $setOnInsert: {
        pilotId: vadPilot._id, ownerOrgId: deptVad._id, responsiblePerson: 'IT Cell Custodian',
        title: 'GPS telemetry export credentials delayed',
        detail: 'Read-only export credentials for municipal vehicle timestamps were delivered on day 12, overlapping depot access by 3 days.',
        category: 'CREDENTIALS', impact: 'DELIVERY', status: 'IN_PROGRESS',
        startDay: 5, endDay: 12, dueAt: parseAt('2027-02-01T17:00:00+05:30'),
        evidenceRef: 'IT-TICKET/2027-118', autoKey: 'delay-data-creds', createdBy: officerVad._id
      }
    },
    { upsert: true }
  );

  // 2. Third department + officer (Ahmedabad Civic Health Mission)
  const ahmEmail = 'officer@ahmedabad.example';
  const ahmPassword = passwords[ahmEmail] ?? `Pd-${randomBytes(9).toString('base64url')}`;
  passwords[ahmEmail] = ahmPassword;
  const ahmUser = await User.create({
    email: ahmEmail, name: 'Dr. Kavita Joshi', passwordHash: await hashPassword(ahmPassword),
    emailVerifiedAt: parseAt('2026-12-05T10:00:00+05:30'), platformAdmin: false, status: 'ACTIVE'
  });
  const ahmDept = await Organisation.create({
    type: 'DEPARTMENT', name: AHM_ORG, normalizedName: norm(AHM_ORG), state: 'Gujarat', district: 'Ahmedabad',
    domain: 'ahmedabad.example', status: 'ACTIVE', createdBy: admin._id, approvedAt: parseAt('2026-12-05T10:00:00+05:30')
  });
  await Membership.create({
    userId: ahmUser._id, organisationId: ahmDept._id, role: 'OFFICER', status: 'ACTIVE',
    approvedBy: admin._id, approvedAt: parseAt('2026-12-05T10:00:00+05:30')
  });
  const srtExpert = await User.create({
    email: 'expert@surat.example', name: 'Prof. Rajesh Trivedi', passwordHash: await hashPassword(`Pd-${randomBytes(9).toString('base64url')}`),
    emailVerifiedAt: parseAt('2026-12-05T10:00:00+05:30'), platformAdmin: false, status: 'ACTIVE'
  });
  await Membership.create({
    userId: srtExpert._id, organisationId: deptSurat._id, role: 'EXPERT', status: 'ACTIVE',
    approvedBy: admin._id, approvedAt: parseAt('2026-12-05T10:00:00+05:30')
  });
  const ahmExpert = await User.create({
    email: 'expert@ahmedabad.example', name: 'Dr. Nidhi Parekh', passwordHash: await hashPassword(`Pd-${randomBytes(9).toString('base64url')}`),
    emailVerifiedAt: parseAt('2026-12-05T10:00:00+05:30'), platformAdmin: false, status: 'ACTIVE'
  });
  await Membership.create({
    userId: ahmExpert._id, organisationId: ahmDept._id, role: 'EXPERT', status: 'ACTIVE',
    approvedBy: admin._id, approvedAt: parseAt('2026-12-05T10:00:00+05:30')
  });

  // 3. Additional pending verification requests for a rich Admin review queue
  const extEmail = 'prashant.nair@civicworks-mh.example';
  const extUser = await User.create({
    email: extEmail, name: 'Prashant Nair', passwordHash: await hashPassword(`Pd-${randomBytes(9).toString('base64url')}`),
    emailVerifiedAt: parseAt('2027-01-22T09:15:00+05:30'), platformAdmin: false, status: 'ACTIVE'
  });
  const extOrg = await Organisation.create({
    type: 'DEPARTMENT', name: 'Maharashtra Civic Water Directorate', normalizedName: norm('Maharashtra Civic Water Directorate'),
    state: 'Maharashtra', district: 'Pune', domain: 'civicworks-mh.example', status: 'DRAFT', createdBy: extUser._id
  });
  await VerificationRequest.create({
    userId: extUser._id, type: 'DEPARTMENT_OFFICER', organisationId: extOrg._id, version: 1, status: 'SUBMITTED',
    caseNumber: 'CASE-DP-SEED02', consent: true, submittedAt: parseAt('2027-01-22T10:40:00+05:30'), lockVersion: 1,
    data: {
      fullName: extUser.name, state: 'Maharashtra', district: 'Pune', departmentChoice: 'new',
      proposedDepartmentName: 'Maharashtra Civic Water Directorate', officialUnit: 'Urban Water Loss Cell',
      designation: 'Executive Engineer', workEmail: extEmail, officeReference: 'MCWD/PNE/2027/09',
      reasonForAccess: 'Wants to run a leakage-detection pilot call for Ward 12 feeder lines using outcome-based verification.',
      authorisationMethod: 'letter', sponsorName: '', sponsorEmail: '', sponsorDesignation: '', consent: true
    }
  });
  // S8 WardFleet pending startup verification request so Admin sees both request types
  await VerificationRequest.create({
    userId: users.s8._id, type: 'STARTUP', organisationId: orgs.s8._id, version: 1, status: 'SUBMITTED',
    caseNumber: 'CASE-ST-SEED08', consent: true, submittedAt: parseAt('2027-01-20T14:15:00+05:30'), lockVersion: 1,
    data: {
      representativeName: users.s8.name, organisationName: 'WardFleet', operatingLocation: 'Surat, Gujarat',
      state: 'Gujarat', district: 'Surat', sector: 'Sanitation logistics',
      productSummary: 'Ward fleet scheduling with GPS checks. Awaiting independent identity review.',
      capabilityTags: ['routing', 'gps', 'dispatch'], turnoverLakh: 66, yearsOperating: 4,
      readinessEvidence: 'Synthetic fleet checklist uploaded. Pending reviewer callback.', directoryOptIn: true, contactPermission: true
    }
  });

  // 4. Helper to create and publish multi-sector OPEN calls
  const createPublished = async (opts: {
    orgId: string; userId: string; userName: string; payload: any;
  }) => {
    const { challenge, round } = await createChallengeDraft({ organisationId: opts.orgId, userId: opts.userId, userName: opts.userName, title: opts.payload.title });
    const ms = await applyRoundPatch(round, opts.payload);
    round.milestones = ms;
    challenge.title = opts.payload.title;
    round.lockVersion += 1;
    await round.save();
    await challenge.save();
    const pub = await publishRound({ roundId: String(round._id), orgId: opts.orgId, userId: opts.userId, userName: opts.userName }).catch((e: any) => {
      console.error(`publishRound failed for ${opts.payload.title}:`, e?.message, JSON.stringify(e?.fieldErrors ?? e?.details ?? {}));
      throw e;
    });
    return { challenge, round: pub.round._id ? pub.round : round };
  };

  // VAD-02: OPEN Water-Leak Challenge (REVIEWED_METRIC <= 12 h)
  const vad2 = await createPublished({
    orgId: String(deptVad._id), userId: String(officerVad._id), userName: officerVad.name,
    payload: {
      title: 'Reduce median water-leak response time in Vadodara',
      outcome: 'Cut median leak-report-to-shutoff response time from 18 hours to 12 hours or less across two urban feeder zones.',
      sector: 'water', geography: 'Vadodara, Gujarat', stage: 'Field pilot',
      currentIssue: 'Citizen leak reports wait an average of 18 hours before maintenance crews isolate the affected feeder line, increasing non-revenue water loss.',
      baseline: '18 hours median response time over the previous synthetic quarter (Zone 2 & Zone 3 logs).',
      baselineUnavailableReason: '', responsibleOfficer: officerVad.name, visibility: 'PUBLIC' as const,
      tags: ['routing', 'dispatch', 'gps'],
      trialDays: 45,
      scope: 'Controlled 45-day trial across Zone 2 and Zone 3 feeder valves. Startups receive anonymised ticket timestamps and crew dispatch slots only.',
      budgetINR: 120000,
      milestones: [
        { key: 'M1', title: 'Alert routing and valve-map setup', amountINR: 40000, measureMode: 'REVIEWED_METRIC' as const, unit: 'hours', baseline: 18, target: 15, operator: '<=' as const, paymentConditions: 'After verified test run and setup report.', evidenceRequirements: 'Integration test summary and officer sign-off.', dueAt: '2027-03-10T17:00:00+05:30' },
        { key: 'M2', title: 'Median leak response time verification', amountINR: 80000, measureMode: 'REVIEWED_METRIC' as const, unit: 'hours', baseline: 18, target: 12, operator: '<=' as const, paymentConditions: 'Independently validated median response time <= 12 hours plus milestone certificate.', evidenceRequirements: 'Anonymised ticket log, crew isolation timestamps and validator sign-off.', dueAt: '2027-04-05T17:00:00+05:30' }
      ],
      targetPercent: 90, closeAt: '2027-02-18T17:00:00+05:30', trialStartAt: '2027-02-25T09:00:00+05:30', correctionWindowDays: 7,
      weights: { quality: 45, rollout: 30, costValue: 25 },
      eligibility: { minTurnoverLakh: 0, minYears: 0, requireVerified: true, requireFieldReady: true },
      eligibilityRationale: 'Optional turnover and experience gates are waived to let early-stage water-tech startups compete on response-time delivery.',
      measurementMode: 'REVIEWED_METRIC' as const,
      metric: { unit: 'hours', baseline: 18, target: 12, operator: '<=', source: 'Municipal SCADA & ticket log summary', observed: null },
      measurementFormula: 'Observed median response time (hours) <= 12 hours, verified independently against anonymised municipal ticket logs.',
      evidenceSource: 'Water Supply Control Room ticket timestamps (read-only export).',
      reviewerPlan: [String(users.expert._id), String(users.expert2._id)],
      reviewerPlanNote: 'Two technical experts review anonymised proposals independently after close.',
      tieProcess: 'Panel decision with recorded rationale and independent officer approval.',
      dataIpTerms: 'Municipal water logs remain department property. Startups retain background IP.',
      security: 'No SCADA write access, no consumer billing records, read-only anonymised CSV exports.',
      riskPrompts: 'Sensor outage, unlogged emergency shutoffs, field crew shift handover delays.'
    }
  });
  await Clarification.create([
    { roundId: vad2.round._id, question: 'Will historical ticket CSV exports include street addresses or resident phone numbers?', answer: 'No. Only anonymised ticket IDs, feeder zone codes, report timestamps and shutoff timestamps are supplied.', createdBy: officerVad._id },
    { roundId: vad2.round._id, question: 'Can startups without prior municipal water contracts apply?', answer: 'Yes. Optional turnover and years-operating gates are set to zero; identity review and field readiness are still required.', createdBy: officerVad._id }
  ]);

  // VAD-03: DRAFT challenge for live officer wizard + Impact Simulator + Stress Test demo
  const vad3Draft = await createChallengeDraft({ organisationId: String(deptVad._id), userId: String(officerVad._id), userName: officerVad.name, title: 'Optimise street-light fault dispatch in Zone East' });
  const vad3Ms = await applyRoundPatch(vad3Draft.round, {
    title: 'Optimise street-light fault dispatch in Zone East',
    outcome: 'Resolve at least 90% of scheduled street-light fault tickets across four maintenance wards within SLA.',
    sector: 'mobility', geography: 'Vadodara, Gujarat', stage: 'Field pilot',
    currentIssue: 'Repair vans spend extra hours travelling across Zone East without priority routing, leaving high-traffic junctions dark overnight.',
    baseline: 'Not yet asserted; baseline will be logged during week one.', baselineUnavailableReason: '',
    responsibleOfficer: officerVad.name, visibility: 'PUBLIC' as const, tags: ['routing', 'gps', 'dispatch'],
    trialDays: 30, scope: '30-day controlled pilot covering 100 scheduled fault inspections across Wards A–D.',
    budgetINR: 75000,
    milestones: [{ key: 'M1', title: 'Zone East fault dispatch SLA', amountINR: 75000, measureMode: 'ON_TIME_PICKUPS' as const, unit: 'percent', baseline: null, target: 90, operator: '>=' as const, paymentConditions: 'Validated SLA completion and certificate.', evidenceRequirements: 'Inspection schedule, municipal log and validator sign-off.', dueAt: '2027-04-20T17:00:00+05:30' }],
    targetPercent: 90, closeAt: '2027-03-05T17:00:00+05:30', trialStartAt: '2027-03-15T09:00:00+05:30', correctionWindowDays: 7,
    weights: { quality: 50, rollout: 30, costValue: 20 },
    eligibility: { minTurnoverLakh: 50, minYears: 3, requireVerified: true, requireFieldReady: true },
    eligibilityRationale: 'Draft starts with illustrative ₹50 lakh / 3 year thresholds so the officer can simulate impact before publication.',
    measurementMode: 'ON_TIME_PICKUPS' as const, metric: null,
    measurementFormula: 'Distinct on-time fault inspections verified against locked schedule >= 90%, plus optional per-ward floor.',
    evidenceSource: 'Electrical Maintenance Desk log and fixed inspection schedule.',
    reviewerPlan: [String(users.expert._id)],
    reviewerPlanNote: 'One independent expert reviewer assigned post-close.',
    tieProcess: 'Documented panel review.', dataIpTerms: 'Standard prototype data and IP outline.',
    security: 'Anonymised pole IDs only; no live grid controls.', riskPrompts: 'Depot clearance delays and missing inspection logs.'
  });
  vad3Draft.round.milestones = vad3Ms;
  vad3Draft.challenge.title = 'Optimise street-light fault dispatch in Zone East';
  vad3Draft.round.lockVersion += 1;
  await vad3Draft.round.save();
  await vad3Draft.challenge.save();

  // SRT-01: OPEN Mobility call (Surat)
  const srt1 = await createPublished({
    orgId: String(deptSurat._id), userId: String(officerSurat._id), userName: officerSurat.name,
    payload: {
      title: 'Real-time bus-stop crowding alerts on BRTS corridors',
      outcome: 'Detect peak-hour queue surges at 12 pilot stations and alert corridor dispatchers within 3 minutes.',
      sector: 'mobility', geography: 'Surat, Gujarat', stage: 'Field pilot',
      currentIssue: 'Corridor dispatchers rely on manual radio updates during evening peaks, leading to bunched buses and crowded platforms.',
      baseline: 'Manual reporting averages 14 minutes delay before an extra bus is dispatched.', baselineUnavailableReason: '',
      responsibleOfficer: officerSurat.name, visibility: 'PUBLIC' as const, tags: ['gps', 'routing', 'dispatch'],
      trialDays: 45, scope: '45-day non-personal crowd estimation and alert pilot across 12 BRTS stops. No facial recognition or stored video.',
      budgetINR: 250000,
      milestones: [
        { key: 'M1', title: 'Pilot station alert setup', amountINR: 100000, measureMode: 'REVIEWED_METRIC' as const, unit: 'minutes', baseline: 14, target: 5, operator: '<=' as const, paymentConditions: 'Station calibration and privacy sign-off.', evidenceRequirements: 'Anonymous count feed validation report.', dueAt: '2027-03-25T17:00:00+05:30' },
        { key: 'M2', title: 'Peak-hour dispatch alert latency', amountINR: 150000, measureMode: 'REVIEWED_METRIC' as const, unit: 'minutes', baseline: 14, target: 3, operator: '<=' as const, paymentConditions: 'Independent latency verification and certificate.', evidenceRequirements: 'Dispatcher timestamp audit and validator sign-off.', dueAt: '2027-04-28T17:00:00+05:30' }
      ],
      targetPercent: 90, closeAt: '2027-02-24T17:00:00+05:30', trialStartAt: '2027-03-04T09:00:00+05:30', correctionWindowDays: 7,
      weights: { quality: 50, rollout: 25, costValue: 25 },
      eligibility: { minTurnoverLakh: 0, minYears: 0, requireVerified: true, requireFieldReady: true },
      eligibilityRationale: 'Open to eligible startups regardless of prior turnover to encourage privacy-first sensing approaches.',
      measurementMode: 'REVIEWED_METRIC' as const,
      metric: { unit: 'minutes', baseline: 14, target: 3, operator: '<=', source: 'BRTS dispatch desk log', observed: null },
      measurementFormula: 'Median surge-to-dispatch alert latency <= 3 minutes with zero personal data retained.',
      evidenceSource: 'BRTS operations control desk timestamp logs.',
      reviewerPlan: [String(srtExpert._id)],
      reviewerPlanNote: 'Two independent reviewers score anonymously.',
      tieProcess: 'Panel decision with recorded reason.',
      dataIpTerms: 'No video frames retained; anonymous aggregate counts only.',
      security: 'Edge-only anonymised counting; strict network isolation from ticketing.',
      riskPrompts: 'Power dropouts at station shelters and calibration drift during rain.'
    }
  });
  await Clarification.create({ roundId: srt1.round._id, question: 'Is camera-based counting allowed if video never leaves the edge device?', answer: 'Yes, provided zero frames are persisted or transmitted and the privacy checklist passes review before activation.', createdBy: officerSurat._id });

  // AHM-01: OPEN Health call (Ahmedabad)
  await createPublished({
    orgId: String(ahmDept._id), userId: String(ahmUser._id), userName: ahmUser.name,
    payload: {
      title: 'Cold-chain temperature audit for urban primary clinics',
      outcome: 'Alert clinic pharmacists within 10 minutes of a vaccine-storage drift outside 2°C–8°C across 15 clinics.',
      sector: 'health', geography: 'Ahmedabad, Gujarat', stage: 'Field pilot',
      currentIssue: 'Paper temperature logs are checked twice daily, leaving overnight cooling faults undetected until morning.',
      baseline: 'Up to 12 hours detection lag during overnight excursions.', baselineUnavailableReason: '',
      responsibleOfficer: ahmUser.name, visibility: 'PUBLIC' as const, tags: ['dispatch', 'gps'],
      trialDays: 60, scope: '60-day trial in 15 urban primary health centres with calibrated temperature telemetry and SMS/app escalation.',
      budgetINR: 180000,
      milestones: [
        { key: 'M1', title: 'Sensor calibration & onboarding', amountINR: 60000, measureMode: 'REVIEWED_METRIC' as const, unit: 'minutes', baseline: 720, target: 30, operator: '<=' as const, paymentConditions: 'Calibration certificates accepted.', evidenceRequirements: 'Clinic deployment log.', dueAt: '2027-03-30T17:00:00+05:30' },
        { key: 'M2', title: '30-day uptime and alert check', amountINR: 60000, measureMode: 'REVIEWED_METRIC' as const, unit: 'minutes', baseline: 720, target: 15, operator: '<=' as const, paymentConditions: 'Independent mid-trial check.', evidenceRequirements: 'Simulated drift test timestamps.', dueAt: '2027-04-30T17:00:00+05:30' },
        { key: 'M3', title: 'Final cold-chain SLA validation', amountINR: 60000, measureMode: 'REVIEWED_METRIC' as const, unit: 'minutes', baseline: 720, target: 10, operator: '<=' as const, paymentConditions: 'Final validation and handover certificate.', evidenceRequirements: '60-day excursion log and validator sign-off.', dueAt: '2027-05-30T17:00:00+05:30' }
      ],
      targetPercent: 90, closeAt: '2027-03-02T17:00:00+05:30', trialStartAt: '2027-03-10T09:00:00+05:30', correctionWindowDays: 7,
      weights: { quality: 55, rollout: 25, costValue: 20 },
      eligibility: { minTurnoverLakh: 0, minYears: 0, requireVerified: true, requireFieldReady: true },
      eligibilityRationale: 'Capability-first evaluation with mandatory identity and field readiness checks.',
      measurementMode: 'REVIEWED_METRIC' as const,
      metric: { unit: 'minutes', baseline: 720, target: 10, operator: '<=', source: 'Clinic cold-chain excursion log', observed: null },
      measurementFormula: 'Observed median excursion-to-alert time <= 10 minutes across simulated and live events.',
      evidenceSource: 'Independent clinic temperature audit log.',
      reviewerPlan: [String(ahmExpert._id)],
      reviewerPlanNote: 'Clinical ops and IoT specialists score anonymously.',
      tieProcess: 'Panel decision with recorded rationale.',
      dataIpTerms: 'No patient records involved; equipment telemetry only.',
      security: 'Isolated cellular/Wi-Fi telemetry gateway with encrypted payloads.',
      riskPrompts: 'Low battery notifications and clinic power outages.'
    }
  });

  log('Seeded multi-city showcase: VAD-02 (OPEN water), VAD-03 (DRAFT street-lights), SRT-01 (OPEN mobility), AHM-01 (OPEN health), Ahmedabad dept, 2 extra verification requests, and VAD-01 overlapping blocked-day obligations.');
}

export function assertSeedTargetAllowed() {
  if (config.isProduction) throw new Error('Demo seed and demo clock are disabled in production');
  const local = /(^|@|\/\/)(localhost|127\.0\.0\.1)(:|\/|$)/.test(config.mongoUri);
  if (!local && !config.allowDemoSeed) throw new Error('Refusing to seed a non-local database. Set ALLOW_DEMO_SEED=1 only for an approved demo database.');
  if (!config.demoMode) throw new Error('Set DEMO_MODE=1 for local demo seeding');
}
