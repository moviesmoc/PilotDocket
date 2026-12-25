// Pure, deterministic domain rules for PilotDocket. No I/O and no trusted caller input.

export type Criterion = 'quality' | 'rollout' | 'costValue';
export const CRITERIA: Criterion[] = ['quality', 'rollout', 'costValue'];
export interface Weights { quality: number; rollout: number; costValue: number }

export interface EligibilityPolicy {
  minTurnoverLakh: number;
  minYears: number;
  requireVerified?: boolean;
  requireFieldReady?: boolean;
}

export interface StartupCandidate {
  id: string;
  name?: string;
  turnoverLakh: number | null;
  yearsOperating: number | null;
  identityReviewed: boolean;
  fieldReady: boolean;
  consented?: boolean;
  tags: string[];
}

export type ReasonCode =
  | 'verification'
  | 'field_readiness'
  | 'turnover'
  | 'experience'
  | 'needs_review_turnover'
  | 'needs_review_experience';

export const REASON_LABEL: Record<ReasonCode, string> = {
  verification: 'Identity is not yet reviewed',
  field_readiness: 'Profile is not ready for a field trial',
  turnover: 'Turnover is below the minimum',
  experience: 'Operating years are below the minimum',
  needs_review_turnover: 'Needs review: turnover evidence is missing',
  needs_review_experience: 'Needs review: operating start date is missing'
};

export function isNonNegInt(n: unknown): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
}

export function eligibility(profile: StartupCandidate, policy: EligibilityPolicy, opts: { needsReview?: boolean } = {}): ReasonCode[] {
  const reasons: ReasonCode[] = [];
  const minTurnover = policy.minTurnoverLakh ?? 0;
  const minYears = policy.minYears ?? 0;
  if ((policy.requireVerified ?? true) && !profile.identityReviewed) reasons.push('verification');
  if ((policy.requireFieldReady ?? true) && !profile.fieldReady) reasons.push('field_readiness');
  if (minTurnover > 0) {
    if (profile.turnoverLakh === null || profile.turnoverLakh === undefined) {
      if (opts.needsReview) reasons.push('needs_review_turnover');
    } else if (profile.turnoverLakh < minTurnover) reasons.push('turnover');
  }
  if (minYears > 0) {
    if (profile.yearsOperating === null || profile.yearsOperating === undefined) {
      if (opts.needsReview) reasons.push('needs_review_experience');
    } else if (profile.yearsOperating < minYears) reasons.push('experience');
  }
  return reasons;
}

export interface ImpactScenario {
  key: 'active' | 'withoutTurnover' | 'withoutYears' | 'withoutBoth';
  label: string;
  policy: EligibilityPolicy;
  eligibleIds: string[];
  eligibleCount: number;
  gainedIds: string[];
  gainedCount: number;
  gainedNames: string[];
  notes: string[];
}

export interface ImpactResult {
  denominator: number;
  scenarios: ImpactScenario[];
  excluded: { code: ReasonCode; count: number; hidden: boolean }[];
  unverifiedExcludedCount: number;
}

const IMPACT_LABELS: Record<ImpactScenario['key'], string> = {
  active: 'Active thresholds',
  withoutTurnover: 'Without minimum turnover',
  withoutYears: 'Without minimum operating years',
  withoutBoth: 'Without both optional thresholds'
};

export function impact(policy: EligibilityPolicy, profiles: StartupCandidate[], opts: { needsReview?: boolean } = {}): ImpactResult {
  const pool = profiles.filter((p) => p.consented !== false);
  const denominator = pool.length;
  const fullPolicy: EligibilityPolicy = { requireVerified: true, requireFieldReady: true, ...policy };
  const eligibleFor = (p: EligibilityPolicy) =>
    pool
      .filter((s) => eligibility(s, p, opts).length === 0)
      .map((s) => s.id);
  const baseIds = eligibleFor(fullPolicy);
  const overrides: { key: ImpactScenario['key']; policy: EligibilityPolicy }[] = [
    { key: 'active', policy: fullPolicy },
    { key: 'withoutTurnover', policy: { ...fullPolicy, minTurnoverLakh: 0 } },
    { key: 'withoutYears', policy: { ...fullPolicy, minYears: 0 } },
    { key: 'withoutBoth', policy: { ...fullPolicy, minTurnoverLakh: 0, minYears: 0 } }
  ];
  const scenarios = overrides.map(({ key, policy: p }) => {
    const ids = key === 'active' ? baseIds : eligibleFor(p);
    const gainedIds = key === 'active' ? [] : ids.filter((id) => !baseIds.includes(id));
    const gainedProfiles = pool.filter((s) => gainedIds.includes(s.id));
    const gainedNames = gainedProfiles.filter((s) => s.identityReviewed).map((s) => s.name ?? s.id);
    const notes: string[] = [];
    if (key !== 'active') {
      for (const s of gainedProfiles) {
        const before = eligibility(s, fullPolicy, opts);
        notes.push(
          `${s.identityReviewed ? s.name ?? s.id : 'Unverified record'} becomes eligible because ${before
            .filter((r) => r !== 'verification' && r !== 'field_readiness')
            .map((r) => REASON_LABEL[r].toLowerCase())
            .join(' and ') || 'no remaining requirement'} is removed`
        );
      }
    }
    return {
      key,
      label: IMPACT_LABELS[key],
      policy: p,
      eligibleIds: ids,
      eligibleCount: ids.length,
      gainedIds,
      gainedCount: gainedIds.length,
      gainedNames,
      notes
    };
  });
  const excludedMap = new Map<ReasonCode, number>();
  for (const s of pool) {
    for (const r of eligibility(s, fullPolicy, opts)) excludedMap.set(r, (excludedMap.get(r) ?? 0) + 1);
  }
  const excluded = [...excludedMap.entries()].map(([code, count]) => ({
    code,
    count,
    hidden: code === 'verification'
  }));
  const unverifiedExcludedCount = pool.filter((s) => !s.identityReviewed).length;
  return { denominator, scenarios, excluded, unverifiedExcludedCount };
}

export function normaliseTags(tags: string[]): string[] {
  const out: string[] = [];
  for (const raw of tags) {
    const tag = String(raw).trim().toLowerCase();
    if (tag && !out.includes(tag)) out.push(tag);
  }
  return out;
}

export function parseTagQuery(query: string): string[] {
  return normaliseTags(query.split(/[^a-z0-9-]+/i).filter(Boolean));
}

export interface DiscoveryHit<T extends StartupCandidate> {
  profile: T;
  hits: string[];
  missing: string[];
  match: number | null;
  browse: boolean;
}

export function discover<T extends StartupCandidate>(query: string, profiles: T[]): DiscoveryHit<T>[] {
  const requested = parseTagQuery(query);
  const rows = profiles.map((profile) => {
    const profileTags = normaliseTags(profile.tags);
    const hits = requested.filter((t) => profileTags.includes(t));
    const missing = requested.filter((t) => !profileTags.includes(t));
    const match = requested.length ? Math.round((100 * hits.length) / requested.length) : null;
    return { profile, hits, missing, match, browse: requested.length === 0 };
  });
  const filtered = requested.length ? rows.filter((r) => r.hits.length > 0) : rows;
  return filtered.sort((a, b) => {
    const diff = (b.match ?? 0) - (a.match ?? 0);
    if (diff !== 0) return diff;
    return (a.profile.id ?? '').localeCompare(b.profile.id ?? '');
  });
}

export function validateWeights(weights: Weights): void {
  for (const c of CRITERIA) {
    if (!isNonNegInt(weights[c]) || weights[c] > 100) throw new DomainError('INVALID_WEIGHTS', `Weight for ${c} must be an integer from 0 to 100`);
  }
  const sum = weights.quality + weights.rollout + weights.costValue;
  if (sum !== 100) throw new DomainError('INVALID_WEIGHTS', 'Rubric weights must sum to 100');
}

export function scoreBid(marks: Record<Criterion, number>, weights: Weights): { weightedPoints: number; total: number } {
  validateWeights(weights);
  let weightedPoints = 0;
  for (const c of CRITERIA) {
    const m = marks[c];
    if (!isNonNegInt(m) || m > 100) throw new DomainError('INVALID_MARK', `Score for ${c} must be an integer from 0 to 100`);
    weightedPoints += m * weights[c];
  }
  return { weightedPoints, total: weightedPoints / 100 };
}

export function averageReviews(pointsList: number[]): { mean: number; meanHundredths: number } {
  if (!pointsList.length) throw new DomainError('NO_REVIEWS', 'No final reviews');
  const sum = pointsList.reduce((a, b) => a + b, 0);
  const count = pointsList.length;
  // weightedPoints are integer hundredths of a point (e.g. 90*50 + 80*30 + 70*20 = 8300 = 83.00).
  // Mean hundredths are therefore sum / count rounded half up to a whole hundredth.
  const meanHundredths = Math.round(sum / count);
  return { mean: meanHundredths / 100, meanHundredths };
}

export class DomainError extends Error {
  code: string;
  details?: unknown;
  constructor(code: string, message: string, details?: unknown) {
    super(message);
    this.code = code;
    this.details = details;
  }
}

// ------------------------- CSV handling -------------------------

export class CsvError extends DomainError {
  errors: { row: number | null; message: string }[];
  constructor(message: string, errors: { row: number | null; message: string }[] = []) {
    super('CSV_INVALID', message, errors);
    this.errors = errors;
  }
}

export interface ParsedCsv {
  header: string[];
  rows: { row: number; values: string[] }[];
}

export function parseCsv(input: string, opts: { maxRows?: number } = {}): ParsedCsv {
  const maxRows = opts.maxRows ?? 2000;
  let text = input;
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const records: { row: number; values: string[] }[] = [];
  let i = 0;
  let row = 1;
  let field = '';
  let values: string[] = [];
  let inQuotes = false;
  let fieldStartedQuoted = false;
  let anyCharInRow = false;
  let lastWasCr = false;
  const pushField = (quoted: boolean) => {
    values.push(quoted ? field : field.trim());
    field = '';
    fieldStartedQuoted = false;
  };
  const pushRow = () => {
    if (!anyCharInRow && values.length === 0 && field === '') {
      row++;
      return;
    }
    pushField(fieldStartedQuoted);
    records.push({ row, values });
    values = [];
    row++;
    anyCharInRow = false;
  };
  while (i < text.length) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      field += ch;
      i++;
      continue;
    }
    if (ch === '"' && field === '' && !fieldStartedQuoted) {
      inQuotes = true;
      fieldStartedQuoted = true;
      anyCharInRow = true;
      i++;
      continue;
    }
    if (ch === '"') {
      throw new CsvError(`Unexpected quote on row ${row}`);
    }
    if (ch === ',') {
      anyCharInRow = true;
      pushField(false);
      i++;
      continue;
    }
    if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') {
        i++;
      }
      if (anyCharInRow || values.length > 0 || field !== '') pushRow();
      else row++;
      lastWasCr = ch === '\r';
      i++;
      continue;
    }
    if (lastWasCr) lastWasCr = false;
    field += ch;
    anyCharInRow = true;
    i++;
  }
  if (inQuotes) throw new CsvError(`Unclosed quote on row ${row}`);
  if (anyCharInRow || values.length > 0 || field !== '') pushRow();
  if (!records.length) throw new CsvError('The file is empty');
  const [head, ...rest] = records;
  if (rest.length === 0) throw new CsvError('The file has a header but no data rows');
  if (rest.length > maxRows) throw new CsvError(`Too many rows: maximum is ${maxRows}`);
  return { header: head!.values, rows: rest };
}

const ISO_OFFSET_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/;

export function parseTimestamp(value: string): number | null {
  const m = ISO_OFFSET_RE.exec(value);
  if (!m) return null;
  const [, y, mo, d, h, mi, s, , off] = m;
  const year = Number(y), month = Number(mo), day = Number(d), hour = Number(h), minute = Number(mi), second = Number(s);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) return null;
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
  if (off !== 'Z') {
    const om = /^([+-])(\d{2}):(\d{2})$/.exec(off!)!;
    const oh = Number(om[2]), omin = Number(om[3]);
    if (oh > 14 || omin > 59) return null;
  }
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

export const PICKUP_ID_RE = /^P[0-9]{3}$/;

export interface ScheduleReference {
  due: Map<string, number>;
  ids: string[];
}

export function parseScheduleCsv(input: string, idPattern: RegExp = PICKUP_ID_RE): ScheduleReference {
  const parsed = parseCsv(input);
  if (parsed.header.length !== 2 || parsed.header[0] !== 'pickup_id' || parsed.header[1] !== 'due_at') {
    throw new CsvError('Expected header pickup_id,due_at', [{ row: 1, message: 'Expected header pickup_id,due_at' }]);
  }
  const due = new Map<string, number>();
  const errors: { row: number; message: string }[] = [];
  for (const r of parsed.rows) {
    if (r.values.length !== 2) {
      errors.push({ row: r.row, message: 'Expected exactly two columns' });
      continue;
    }
    const [id, ts] = r.values;
    if (!id || !idPattern.test(id)) {
      errors.push({ row: r.row, message: `Invalid pickup ID "${id ?? ''}"` });
      continue;
    }
    const ms = parseTimestamp(ts ?? '');
    if (ms === null) {
      errors.push({ row: r.row, message: 'Timestamp must include an explicit timezone offset' });
      continue;
    }
    if (due.has(id)) {
      errors.push({ row: r.row, message: `Duplicate reference ID ${id}` });
      continue;
    }
    due.set(id, ms);
  }
  if (errors.length) throw new CsvError(`Schedule file has ${errors.length} invalid row(s)`, errors.slice(0, 20));
  if (due.size === 0) throw new CsvError('Schedule file is empty');
  return { due, ids: [...due.keys()] };
}

export function parseMunicipalCsv(input: string, schedule: ScheduleReference, idPattern: RegExp = PICKUP_ID_RE): Map<string, number> {
  const parsed = parseCsv(input);
  if (parsed.header.length !== 2 || parsed.header[0] !== 'pickup_id' || parsed.header[1] !== 'completed_at') {
    throw new CsvError('Expected header pickup_id,completed_at', [{ row: 1, message: 'Expected header pickup_id,completed_at' }]);
  }
  const actual = new Map<string, number>();
  const errors: { row: number; message: string }[] = [];
  for (const r of parsed.rows) {
    if (r.values.length !== 2) {
      errors.push({ row: r.row, message: 'Expected exactly two columns' });
      continue;
    }
    const [id, ts] = r.values;
    if (!id || !idPattern.test(id)) {
      errors.push({ row: r.row, message: `Invalid pickup ID "${id ?? ''}"` });
      continue;
    }
    if (!schedule.due.has(id)) {
      errors.push({ row: r.row, message: `Reference ID ${id} is not in the fixed schedule` });
      continue;
    }
    const ms = parseTimestamp(ts ?? '');
    if (ms === null) {
      errors.push({ row: r.row, message: 'Timestamp must include an explicit timezone offset' });
      continue;
    }
    if (actual.has(id)) {
      errors.push({ row: r.row, message: `Duplicate log ID ${id}` });
      continue;
    }
    actual.set(id, ms);
  }
  if (errors.length) throw new CsvError(`Municipal log has ${errors.length} invalid row(s)`, errors.slice(0, 20));
  return actual;
}

export type FlagReason = 'repeat' | 'unknown' | 'missing log' | 'late';

export interface ClaimFlag {
  line: number;
  id: string;
  reason: FlagReason;
}

export interface ClaimResult {
  rows: number;
  matched: string[];
  matchedCount: number;
  flags: ClaimFlag[];
  duplicateCount: number;
  unmatchedCount: number;
  total: number;
  required: number;
  shortfall: number;
  pass: boolean;
  targetPercent: number;
  hasMissingLog: boolean;
}

export function evaluatePickupClaim(
  input: string,
  schedule: ScheduleReference,
  municipal: Map<string, number> | null,
  targetPercent: number,
  idPattern: RegExp = PICKUP_ID_RE
): ClaimResult {
  if (!(targetPercent > 0) || targetPercent > 100) throw new DomainError('INVALID_TARGET', 'Target percent must be greater than 0 and at most 100');
  const parsed = parseCsv(input);
  if (parsed.header.length !== 1 || parsed.header[0] !== 'pickup_id') {
    throw new CsvError('Expected a single column header pickup_id', [{ row: 1, message: 'Expected header pickup_id' }]);
  }
  const errors: { row: number; message: string }[] = [];
  const seen = new Set<string>();
  const matched: string[] = [];
  const flags: ClaimFlag[] = [];
  for (const r of parsed.rows) {
    if (r.values.length !== 1) {
      errors.push({ row: r.row, message: 'Expected exactly one column' });
      continue;
    }
    const id = r.values[0] ?? '';
    if (!idPattern.test(id)) {
      errors.push({ row: r.row, message: `Malformed pickup ID on row ${r.row}` });
      continue;
    }
    let reason: FlagReason | null = null;
    if (seen.has(id)) reason = 'repeat';
    else {
      seen.add(id);
      if (!schedule.due.has(id)) reason = 'unknown';
      else if (municipal === null || !municipal.has(id)) reason = 'missing log';
      else if (municipal.get(id)! > schedule.due.get(id)!) reason = 'late';
    }
    if (reason) flags.push({ line: r.row, id, reason });
    else matched.push(id);
  }
  if (errors.length) throw new CsvError(`Claim file has ${errors.length} invalid row(s)`, errors.slice(0, 20));
  const total = schedule.due.size;
  const matchedCount = matched.length;
  // Compare with integer arithmetic. targetPercent has up to two decimals.
  const targetBasis = Math.round(targetPercent * 100);
  const pass = matchedCount * 10000 >= targetBasis * total;
  const required = Math.ceil((total * targetBasis) / 10000);
  return {
    rows: parsed.rows.length,
    matched,
    matchedCount,
    flags,
    duplicateCount: flags.filter((f) => f.reason === 'repeat').length,
    unmatchedCount: flags.filter((f) => f.reason !== 'repeat').length,
    total,
    required,
    shortfall: Math.max(0, required - matchedCount),
    pass,
    targetPercent,
    hasMissingLog: flags.some((f) => f.reason === 'missing log')
  };
}

export function claimDiff(previousMatched: string[], currentMatched: string[]): { added: string[]; removed: string[] } {
  const before = new Set(previousMatched);
  const after = new Set(currentMatched);
  return {
    added: currentMatched.filter((id) => !before.has(id)),
    removed: previousMatched.filter((id) => !after.has(id))
  };
}

export interface ReviewedMetric {
  mode: 'REVIEWED_METRIC';
  unit: string;
  baseline: number | null;
  target: number;
  operator: '>=' | '<=';
  observed: number | null;
  source?: string;
  sampleSize?: number | null;
}

export function evaluateReviewedMetric(metric: ReviewedMetric): { pass: boolean; arithmetic: string; awaitingReview: boolean } {
  if (!Number.isFinite(metric.target)) throw new DomainError('INVALID_METRIC', 'Target must be a number');
  if (metric.observed === null || metric.observed === undefined || !Number.isFinite(metric.observed)) {
    return { pass: false, arithmetic: 'Observed value is missing', awaitingReview: true };
  }
  if (metric.operator !== '<=' && metric.operator !== '>=') throw new DomainError('INVALID_METRIC', 'Operator must be <= or >=');
  const pass = metric.operator === '<=' ? metric.observed <= metric.target : metric.observed >= metric.target;
  return {
    pass,
    arithmetic: `${metric.observed} ${metric.unit} ${metric.operator} ${metric.target} ${metric.unit}`,
    awaitingReview: true
  };
}

// ------------------------- Blocked days -------------------------

export interface BlockedSummary {
  blockedDays: number;
  availableDays: number;
  overlapDays: number;
  merged: [number, number][];
}

export function blockedDaySummary(intervals: [number, number][], trialDays: number): BlockedSummary {
  if (!isNonNegInt(trialDays) || trialDays === 0) throw new DomainError('INVALID_TRIAL', 'Trial days must be a positive integer');
  const days = new Set<number>();
  const clipped: [number, number][] = [];
  let totalLength = 0;
  for (const [start, end] of intervals) {
    if (!isNonNegInt(start) || !isNonNegInt(end) || start >= end) {
      throw new DomainError('INVALID_INTERVAL', 'Blocked interval must have whole start and end days with start before end');
    }
    const clippedStart = Math.min(start, trialDays);
    const clippedEnd = Math.min(end, trialDays);
    if (clippedStart >= clippedEnd) continue;
    clipped.push([clippedStart, clippedEnd]);
    totalLength += clippedEnd - clippedStart;
    for (let d = clippedStart; d < clippedEnd; d++) days.add(d);
  }
  clipped.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const [s, e] of clipped) {
    const last = merged[merged.length - 1];
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else merged.push([s, e]);
  }
  const blockedDays = days.size;
  return { blockedDays, availableDays: trialDays - blockedDays, overlapDays: totalLength - blockedDays, merged };
}

// ------------------------- Decision derivation -------------------------

export type PaymentReviewStatus =
  | 'WAITING_VALIDATION'
  | 'WAITING_PAPERWORK'
  | 'QUEUED'
  | 'IN_REVIEW'
  | 'HELD'
  | 'APPROVED_FOR_PROCESSING'
  | 'RETURNED'
  | 'SETTLED_SIMULATED';

export type ExpansionDecisionKind = 'STOP' | 'EXTEND_TRIAL' | 'RECOMMEND_WIDER_PROCUREMENT';

export interface TrialDecisionInput {
  hasClaim: boolean;
  assessment: { pass: boolean; status: string; id?: string } | null;
  signedOff: boolean;
  certificateAccepted: boolean;
  paymentReviewStatus?: PaymentReviewStatus | null;
  clearedSites: number;
  totalSites: number;
  expansionDecision?: ExpansionDecisionKind | null;
}

export interface DecisionAnswer {
  key: 'performance' | 'payment' | 'expansion';
  question: string;
  status: string;
  answer: string;
  tone: 'neutral' | 'pending' | 'good' | 'bad';
  evidence: string;
  owner: string;
}

export interface TrialDecisions {
  performance: DecisionAnswer;
  payment: DecisionAnswer;
  expansion: DecisionAnswer;
}

const PAYMENT_LABEL: Record<PaymentReviewStatus, string> = {
  WAITING_VALIDATION: 'Waiting for validated result',
  WAITING_PAPERWORK: 'Waiting for certificate',
  QUEUED: 'Queued for finance review',
  IN_REVIEW: 'In finance review',
  HELD: 'Held by finance',
  APPROVED_FOR_PROCESSING: 'Approved for processing',
  RETURNED: 'Returned for clarification',
  SETTLED_SIMULATED: 'Simulated settlement recorded'
};

export function deriveTrialDecisions(input: TrialDecisionInput): TrialDecisions {
  // 1. Performance
  let performance: DecisionAnswer;
  if (!input.hasClaim) {
    performance = { key: 'performance', question: 'Did the trial meet the target?', status: 'AWAITING_EVIDENCE', answer: 'Awaiting the first startup claim', tone: 'pending', evidence: 'No claim version', owner: 'Startup' };
  } else if (!input.assessment) {
    performance = { key: 'performance', question: 'Did the trial meet the target?', status: 'AWAITING_ASSESSMENT', answer: 'Assessment pending', tone: 'pending', evidence: 'Claim received', owner: 'Department custodian' };
  } else if (!input.assessment.pass) {
    performance = { key: 'performance', question: 'Did the trial meet the target?', status: 'BELOW_TARGET', answer: 'Below target on the latest assessment', tone: 'bad', evidence: input.assessment.id ?? 'Latest assessment', owner: 'Startup' };
  } else if (!input.signedOff) {
    performance = { key: 'performance', question: 'Did the trial meet the target?', status: 'AWAITING_SIGNOFF', answer: 'Target met on the latest claim; awaiting independent validation', tone: 'pending', evidence: input.assessment.id ?? 'Latest assessment', owner: 'Independent validator' };
  } else {
    performance = { key: 'performance', question: 'Did the trial meet the target?', status: 'SIGNED', answer: 'Met the target and signed by the independent validator', tone: 'good', evidence: input.assessment.id ?? 'Validated assessment', owner: 'Independent validator (done)' };
  }

  // 2. Payment
  let payment: DecisionAnswer;
  if (!input.signedOff) {
    payment = { key: 'payment', question: 'Can finance review the milestone?', status: 'AWAITING_VALIDATED_RESULT', answer: 'Finance needs the current independently signed result first', tone: 'pending', evidence: 'Validation record', owner: 'Independent validator' };
  } else if (!input.certificateAccepted) {
    payment = { key: 'payment', question: 'Can finance review the milestone?', status: 'CERTIFICATE_DUE', answer: 'Signed result on file; the startup milestone certificate is missing', tone: 'pending', evidence: 'Milestone documents', owner: 'Startup' };
  } else {
    const st = input.paymentReviewStatus ?? 'QUEUED';
    const good = st === 'APPROVED_FOR_PROCESSING' || st === 'SETTLED_SIMULATED';
    payment = {
      key: 'payment',
      question: 'Can finance review the milestone?',
      status: st,
      answer: PAYMENT_LABEL[st],
      tone: good ? 'good' : st === 'HELD' || st === 'RETURNED' ? 'bad' : 'pending',
      evidence: 'Finance review ' + st,
      owner: st === 'QUEUED' ? 'Finance reviewer' : st === 'IN_REVIEW' ? 'Finance reviewer' : st === 'RETURNED' ? 'Finance reviewer' : 'Finance reviewer'
    };
  }

  // 3. Expansion
  let expansion: DecisionAnswer;
  if (input.expansionDecision === 'STOP') {
    expansion = { key: 'expansion', question: 'Can the department consider expansion?', status: 'STOPPED', answer: 'Officer recorded Stop for this pilot', tone: 'bad', evidence: 'Expansion decision', owner: 'Department officer' };
  } else if (input.expansionDecision === 'EXTEND_TRIAL') {
    expansion = { key: 'expansion', question: 'Can the department consider expansion?', status: 'EXTENDED', answer: 'Officer recorded Extend trial; a new agreement version is needed', tone: 'pending', evidence: 'Expansion decision', owner: 'Department officer' };
  } else if (input.expansionDecision === 'RECOMMEND_WIDER_PROCUREMENT') {
    expansion = { key: 'expansion', question: 'Can the department consider expansion?', status: 'RECOMMENDED', answer: 'Recommended for wider procurement review', tone: 'good', evidence: 'Expansion decision', owner: 'Department officer' };
  } else if (!input.signedOff) {
    expansion = { key: 'expansion', question: 'Can the department consider expansion?', status: 'PILOT_PENDING', answer: 'Pilot outcome is not yet signed', tone: 'pending', evidence: 'Validation record', owner: 'Independent validator' };
  } else if (input.clearedSites < input.totalSites) {
    const remaining = input.totalSites - input.clearedSites;
    expansion = {
      key: 'expansion',
      question: 'Can the department consider expansion?',
      status: 'WAITING_FOR_CLEARANCES',
      answer: `${input.clearedSites} of ${input.totalSites} sites cleared; ${remaining} departmental permission${remaining === 1 ? '' : 's'} outstanding`,
      tone: 'pending',
      evidence: 'Site clearances',
      owner: 'Department officer'
    };
  } else {
    expansion = { key: 'expansion', question: 'Can the department consider expansion?', status: 'READY_FOR_REVIEW', answer: 'Ready for expansion review', tone: 'good', evidence: 'Site clearances and signed result', owner: 'Department officer' };
  }
  return { performance, payment, expansion };
}

export function deriveOutstanding(input: {
  hasClaim: boolean;
  latestAssessment: { pass: boolean; matchedCount: number; required: number; shortfall: number; flags: { reason: FlagReason }[]; total: number } | null;
  signedOff: boolean;
  certificateAccepted: boolean;
  clearedSites: number;
  totalSites: number;
  siteLabels?: string[];
}): { owner: 'STARTUP' | 'DEPARTMENT' | 'VALIDATOR' | 'CUSTODIAN'; title: string; detail: string; impact: 'DELIVERY' | 'PAYMENT' | 'EXPANSION' }[] {
  const out: { owner: 'STARTUP' | 'DEPARTMENT' | 'VALIDATOR' | 'CUSTODIAN'; title: string; detail: string; impact: 'DELIVERY' | 'PAYMENT' | 'EXPANSION' }[] = [];
  if (!input.hasClaim) {
    out.push({ owner: 'STARTUP', title: 'Upload the first claim file', detail: 'The startup supplies a complete pickup_id snapshot.', impact: 'DELIVERY' });
  } else if (input.latestAssessment && !input.latestAssessment.pass) {
    const a = input.latestAssessment;
    out.push({
      owner: 'STARTUP',
      title: a.shortfall > 0 ? `Add evidence for ${a.shortfall} distinct on-time pickup${a.shortfall === 1 ? '' : 's'}` : 'Correct the claim or request review',
      detail: `${a.matchedCount} of ${a.total} verified; ${a.required} required.`,
      impact: 'DELIVERY'
    });
  } else if (input.hasClaim && input.latestAssessment?.pass && !input.signedOff) {
    out.push({ owner: 'VALIDATOR', title: 'Independent reviewer checks the current evidence', detail: 'The latest passing claim has not been signed yet.', impact: 'DELIVERY' });
  }
  const missingLogs = input.latestAssessment?.flags.filter((f) => f.reason === 'missing log').length ?? 0;
  if (missingLogs > 0) {
    out.push({ owner: 'CUSTODIAN', title: `Check ${missingLogs} missing completion log${missingLogs === 1 ? '' : 's'}`, detail: 'Municipal custodian verifies missing city completion records before the claim is treated as verified.', impact: 'DELIVERY' });
  }
  if (!input.certificateAccepted) {
    out.push({ owner: 'STARTUP', title: 'Supply the milestone certificate', detail: 'Finance review needs the agreed milestone document.', impact: 'PAYMENT' });
  }
  if (input.clearedSites < input.totalSites) {
    const n = input.totalSites - input.clearedSites;
    out.push({ owner: 'DEPARTMENT', title: `Department obtains ${n} site clearance${n === 1 ? '' : 's'}`, detail: 'Expansion needs every target site cleared. This does not block an earned milestone.', impact: 'EXPANSION' });
  }
  return out;
}

// ------------------------- State transitions -------------------------

export type StateMap = Record<string, string[]>;

export const ROUND_TRANSITIONS: StateMap = {
  DRAFT: ['OPEN'],
  OPEN: ['CLOSED'],
  CLOSED: ['EVALUATING', 'DECIDED'],
  EVALUATING: ['DECIDED']
};

export const BID_TRANSITIONS: StateMap = {
  DRAFT: ['SUBMITTED', 'WITHDRAWN'],
  SUBMITTED: ['WITHDRAWN', 'SELECTED', 'UNSUCCESSFUL'],
  WITHDRAWN: ['SUBMITTED'],
  SELECTED: [],
  UNSUCCESSFUL: []
};

export const VERIFICATION_TRANSITIONS: StateMap = {
  DRAFT: ['EMAIL_CONFIRMED'],
  EMAIL_CONFIRMED: ['SUBMITTED'],
  SUBMITTED: ['IN_REVIEW', 'WITHDRAWN'],
  IN_REVIEW: ['APPROVED', 'CHANGES_REQUESTED', 'REJECTED'],
  CHANGES_REQUESTED: ['SUBMITTED'],
  APPROVED: ['SUSPENDED'],
  SUSPENDED: ['APPROVED'],
  REJECTED: []
};

export const ASSESSMENT_TRANSITIONS: StateMap = {
  RECEIVED: ['NEEDS_CORRECTION', 'DISPUTED', 'READY_FOR_REVIEW'],
  NEEDS_CORRECTION: ['DISPUTED', 'SUPERSEDED'],
  READY_FOR_REVIEW: ['VALIDATED', 'RETURNED', 'DISPUTED', 'SUPERSEDED'],
  RETURNED: ['SUPERSEDED', 'DISPUTED'],
  DISPUTED: ['SUPERSEDED', 'RETURNED'],
  VALIDATED: ['SUPERSEDED'],
  SUPERSEDED: []
};

export const PILOT_TRANSITIONS: StateMap = {
  AGREEMENT_DRAFT: ['AWAITING_ACKNOWLEDGEMENTS'],
  AWAITING_ACKNOWLEDGEMENTS: ['ACTIVE', 'AGREEMENT_DRAFT'],
  ACTIVE: ['UNDER_REVIEW', 'CLOSED', 'EXTENDED'],
  UNDER_REVIEW: ['ACTIVE', 'CLOSED', 'EXTENDED'],
  CLOSED: ['EXTENDED'],
  EXTENDED: ['ACTIVE']
};

export const PAYMENT_TRANSITIONS: StateMap = {
  WAITING_VALIDATION: ['WAITING_PAPERWORK', 'QUEUED', 'HELD'],
  WAITING_PAPERWORK: ['QUEUED', 'WAITING_VALIDATION', 'HELD'],
  QUEUED: ['IN_REVIEW', 'HELD', 'RETURNED', 'APPROVED_FOR_PROCESSING'],
  IN_REVIEW: ['HELD', 'RETURNED', 'APPROVED_FOR_PROCESSING'],
  HELD: ['IN_REVIEW', 'QUEUED', 'RETURNED', 'APPROVED_FOR_PROCESSING'],
  RETURNED: ['QUEUED', 'IN_REVIEW', 'HELD', 'APPROVED_FOR_PROCESSING'],
  APPROVED_FOR_PROCESSING: ['SETTLED_SIMULATED', 'HELD', 'RETURNED'],
  SETTLED_SIMULATED: []
};

export function canTransition(map: StateMap, from: string, to: string): boolean {
  return (map[from] ?? []).includes(to);
}

export function assertTransition(map: StateMap, from: string, to: string, label = 'record'): void {
  if (!canTransition(map, from, to)) {
    throw new DomainError('INVALID_TRANSITION', `${label} cannot move from ${from} to ${to}`);
  }
}

export function formatINRFromPaise(paise: number, opts: { withSymbol?: boolean } = {}): string {
  const rupees = paise / 100;
  const hasPaise = paise % 100 !== 0;
  const body = new Intl.NumberFormat('en-IN', { minimumFractionDigits: hasPaise ? 2 : 0, maximumFractionDigits: hasPaise ? 2 : 0 }).format(rupees);
  return opts.withSymbol === false ? body : `₹${body}`;
}

// ------------------------- Tender stress test -------------------------
// Deterministic check for whether an aggregate percentage target hides a
// loophole where an entire zone/ward can receive zero service and still pass.

export interface StressAreaInput {
  id: string;
  label: string;
  scheduled: number;
  departmentAccessGranted?: boolean;
}

export interface StressAreaAllocation {
  id: string;
  label: string;
  scheduled: number;
  delivered: number;
  coveragePercent: number;
  departmentAccessGranted: boolean;
  neglected: boolean;
}

export interface StressTestResult {
  targetPercent: number;
  minAreaCoveragePercent: number;
  totalScheduled: number;
  requiredOverall: number;
  maxAchievableWithAccess: number;
  loopholeFound: boolean;
  impossibleUnderAccess: boolean;
  neglectedAreas: string[];
  adversarialOverallPercent: number;
  adversarialPassesOverall: boolean;
  adversarialPassesFloor: boolean;
  allocations: StressAreaAllocation[];
  summary: string;
  recommendation: string;
}

export function stressTestContract(input: {
  targetPercent: number;
  minAreaCoveragePercent?: number;
  areas: StressAreaInput[];
}): StressTestResult {
  const targetPercent = input.targetPercent;
  const minAreaCoveragePercent = input.minAreaCoveragePercent ?? 0;
  if (!(targetPercent > 0) || targetPercent > 100) {
    throw new DomainError('INVALID_TARGET', 'Target percent must be between 1 and 100');
  }
  if (minAreaCoveragePercent < 0 || minAreaCoveragePercent > 100) {
    throw new DomainError('INVALID_COVERAGE', 'Minimum area coverage must be between 0 and 100');
  }
  if (!input.areas.length) {
    throw new DomainError('INVALID_AREAS', 'Provide at least one operating zone or area');
  }
  const clean = input.areas.map((a) => ({
    id: a.id,
    label: a.label,
    scheduled: Math.max(0, Math.round(a.scheduled)),
    departmentAccessGranted: a.departmentAccessGranted !== false
  }));
  const totalScheduled = clean.reduce((s, a) => s + a.scheduled, 0);
  if (totalScheduled <= 0) throw new DomainError('INVALID_AREAS', 'Total scheduled units must be greater than 0');

  const requiredOverall = Math.ceil((totalScheduled * Math.round(targetPercent * 100)) / 10000);
  const maxAchievableWithAccess = clean.reduce((s, a) => s + (a.departmentAccessGranted ? a.scheduled : 0), 0);
  const impossibleUnderAccess = maxAchievableWithAccess < requiredOverall;

  // Adversarial strategy: hit the aggregate target using the largest areas first
  // so that the smallest area(s) receive as little service as legally possible.
  const sortedSmallestFirst = [...clean].sort((a, b) => a.scheduled - b.scheduled);
  let remainingSkipBudget = Math.max(0, maxAchievableWithAccess - requiredOverall);
  const skippedByArea = new Map<string, number>();

  for (const a of sortedSmallestFirst) {
    if (!a.departmentAccessGranted) {
      skippedByArea.set(a.id, a.scheduled);
      continue;
    }
    const minRequiredHere = Math.ceil((a.scheduled * Math.round(minAreaCoveragePercent * 100)) / 10000);
    const skippable = Math.max(0, a.scheduled - minRequiredHere);
    const skip = Math.min(skippable, remainingSkipBudget);
    skippedByArea.set(a.id, skip);
    remainingSkipBudget -= skip;
  }

  const allocations: StressAreaAllocation[] = clean.map((a) => {
    const skipped = skippedByArea.get(a.id) ?? 0;
    const delivered = a.departmentAccessGranted ? Math.max(0, a.scheduled - skipped) : 0;
    const coveragePercent = a.scheduled > 0 ? Math.round((delivered * 1000) / a.scheduled) / 10 : 0;
    const neglected = a.scheduled > 0 && delivered === 0;
    return {
      id: a.id,
      label: a.label,
      scheduled: a.scheduled,
      delivered,
      coveragePercent,
      departmentAccessGranted: a.departmentAccessGranted,
      neglected
    };
  });

  const deliveredTotal = allocations.reduce((s, a) => s + a.delivered, 0);
  const adversarialOverallPercent = Math.round((deliveredTotal * 1000) / totalScheduled) / 10;
  const adversarialPassesOverall = deliveredTotal * 10000 >= Math.round(targetPercent * 100) * totalScheduled;
  const adversarialPassesFloor = allocations.every(
    (a) => a.scheduled === 0 || a.delivered * 10000 >= Math.round(minAreaCoveragePercent * 100) * a.scheduled
  );
  const neglectedAreas = allocations.filter((a) => a.neglected).map((a) => a.label);
  const loopholeFound = adversarialPassesOverall && neglectedAreas.length > 0;

  let summary = '';
  let recommendation = '';
  if (impossibleUnderAccess) {
    const blockedLabels = clean.filter((a) => !a.departmentAccessGranted).map((a) => a.label).join(', ');
    summary = `Target is mathematically unreachable: only ${maxAchievableWithAccess} of ${totalScheduled} scheduled units have department access (${requiredOverall} required). Blocked zone(s): ${blockedLabels}.`;
    recommendation = 'Grant access to blocked zone(s) before starting the trial clock, or adjust the pilot denominator to cleared zones only.';
  } else if (loopholeFound) {
    summary = `Contract loophole found: a vendor can hit ${adversarialOverallPercent}% (${deliveredTotal}/${totalScheduled}) and legally pass while leaving ${neglectedAreas.join(', ')} at 0% service.`;
    recommendation = `Add a minimum per-zone coverage floor (e.g., ≥ ${Math.max(60, Math.min(80, targetPercent - 15))}% per zone) before publishing.`;
  } else if (minAreaCoveragePercent > 0) {
    summary = `Floor closed the zero-service loophole: every accessible zone must deliver at least ${minAreaCoveragePercent}% coverage alongside the ${targetPercent}% overall target.`;
    recommendation = 'Keep both the overall target and the per-zone floor frozen in the published agreement.';
  } else {
    summary = `No zero-service loophole at ${targetPercent}% for this zone distribution, though smaller zones can still receive disproportionately lower coverage.`;
    recommendation = 'Consider setting a per-zone floor if equitable coverage across every ward matters.';
  }

  return {
    targetPercent,
    minAreaCoveragePercent,
    totalScheduled,
    requiredOverall,
    maxAchievableWithAccess,
    loopholeFound,
    impossibleUnderAccess,
    neglectedAreas,
    adversarialOverallPercent,
    adversarialPassesOverall,
    adversarialPassesFloor,
    allocations,
    summary,
    recommendation
  };
}

// ---------- Unsupervised Evidence Anomaly Detector (pure statistical ML) ----------

export type AnomalySeverity = 'LOW' | 'ELEVATED' | 'HIGH';

export interface AnomalyFlag {
  code: 'BURST_LOGGING' | 'SYNTHETIC_UNIFORMITY' | 'SLA_CUTOFF_CLUSTER' | 'DUPLICATE_CONCENTRATION' | 'MISSING_LOG_STREAK';
  severity: AnomalySeverity;
  metric: string;
  title: string;
  detail: string;
}

export interface AnomalyReport {
  score: number;
  severity: AnomalySeverity;
  sampleSize: number;
  advisory: true;
  method: string;
  disclaimer: string;
  metrics: {
    medianGapSeconds: number | null;
    madGapSeconds: number | null;
    gapCv: number | null;
    slaCutoffSharePercent: number | null;
    duplicateSharePercent: number;
    maxMissingStreak: number;
  };
  flags: AnomalyFlag[];
}

function medianOf(nums: number[]): number {
  if (!nums.length) return 0;
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[mid - 1]! + s[mid]!) / 2 : s[mid]!;
}

export function detectEvidenceAnomalies(input: {
  scheduleIds: string[];
  dueById: Map<string, number> | Record<string, number>;
  completedById: Map<string, number> | Record<string, number> | null;
  claimResult: Pick<ClaimResult, 'rows' | 'duplicateCount' | 'flags' | 'matched'>;
}): AnomalyReport {
  const dueMap = input.dueById instanceof Map ? input.dueById : new Map(Object.entries(input.dueById));
  const compMap = !input.completedById
    ? null
    : input.completedById instanceof Map
      ? input.completedById
      : new Map(Object.entries(input.completedById));

  const flags: AnomalyFlag[] = [];
  let score = 0;

  // 1. Duplicate concentration (from claim CSV rows)
  const totalRows = Math.max(1, input.claimResult.rows);
  const dupCount = input.claimResult.duplicateCount ?? 0;
  const duplicateSharePercent = Math.round((dupCount * 1000) / totalRows) / 10;
  if (dupCount >= 3) {
    const repeatIds = input.claimResult.flags.filter((f) => f.reason === 'repeat').map((f) => f.id);
    const uniqueRepeats = new Set(repeatIds).size;
    const sev: AnomalySeverity = duplicateSharePercent >= 10 || dupCount >= 6 ? 'ELEVATED' : 'LOW';
    score += dupCount >= 6 ? 20 : 12;
    flags.push({
      code: 'DUPLICATE_CONCENTRATION',
      severity: sev,
      metric: `${dupCount} repeats (${duplicateSharePercent}%)`,
      title: 'Repeated IDs in claim snapshot',
      detail: `${dupCount} duplicate row(s) across ${uniqueRepeats} unique pickup ID(s) were stripped before scoring. Verify whether the export job re-appended a batch.`
    });
  }

  // 2. Missing-log contiguous streaks in schedule order
  const missingSet = new Set(input.claimResult.flags.filter((f) => f.reason === 'missing log').map((f) => f.id));
  let maxMissingStreak = 0;
  let curStreak = 0;
  for (const id of input.scheduleIds) {
    if (missingSet.has(id)) {
      curStreak++;
      if (curStreak > maxMissingStreak) maxMissingStreak = curStreak;
    } else {
      curStreak = 0;
    }
  }
  if (maxMissingStreak >= 3) {
    score += maxMissingStreak >= 6 ? 18 : 10;
    flags.push({
      code: 'MISSING_LOG_STREAK',
      severity: maxMissingStreak >= 6 ? 'ELEVATED' : 'LOW',
      metric: `${maxMissingStreak} consecutive IDs`,
      title: 'Contiguous missing municipal log streak',
      detail: `${maxMissingStreak} scheduled stops in a row have no independent city completion record. Check custodian ingestion or device outage — never treat missing city logs as proven startup misconduct.`
    });
  }

  // Timestamp-based unsupervised checks on independent municipal log
  const timestamps: number[] = [];
  const leadTimesMs: number[] = [];
  if (compMap) {
    for (const [id, completedMs] of compMap.entries()) {
      if (!Number.isFinite(completedMs)) continue;
      timestamps.push(completedMs);
      const dueMs = dueMap.get(id);
      if (dueMs !== undefined && Number.isFinite(dueMs) && completedMs <= dueMs) {
        leadTimesMs.push(dueMs - completedMs);
      }
    }
  }
  timestamps.sort((a, b) => a - b);

  let medianGapSeconds: number | null = null;
  let madGapSeconds: number | null = null;
  let gapCv: number | null = null;
  let slaCutoffSharePercent: number | null = null;

  if (timestamps.length >= 6) {
    const gapsSec: number[] = [];
    let identicalTimestamps = 0;
    let maxSameMinute = 0;
    const minuteBuckets = new Map<number, number>();
    for (let i = 0; i < timestamps.length; i++) {
      const bucket = Math.floor(timestamps[i]! / 60000);
      const cnt = (minuteBuckets.get(bucket) ?? 0) + 1;
      minuteBuckets.set(bucket, cnt);
      if (cnt > maxSameMinute) maxSameMinute = cnt;
      if (i > 0) {
        const diffSec = (timestamps[i]! - timestamps[i - 1]!) / 1000;
        gapsSec.push(diffSec);
        if (diffSec === 0) identicalTimestamps++;
      }
    }

    const med = medianOf(gapsSec);
    const mad = medianOf(gapsSec.map((g) => Math.abs(g - med)));
    medianGapSeconds = Math.round(med * 10) / 10;
    madGapSeconds = Math.round(mad * 10) / 10;

    // 3. Burst logging via Modified Z-score (MAD) + same-minute density
    let burstOutliers = 0;
    if (mad > 0) {
      for (const g of gapsSec) {
        const modZ = (0.6745 * (med - g)) / mad;
        if (modZ >= 3.5 && g <= 10) burstOutliers++;
      }
    }
    if (identicalTimestamps >= 3 || burstOutliers >= 4 || maxSameMinute >= Math.max(8, Math.ceil(timestamps.length * 0.25))) {
      const sev: AnomalySeverity = identicalTimestamps >= 5 || maxSameMinute >= Math.ceil(timestamps.length * 0.4) ? 'HIGH' : 'ELEVATED';
      score += sev === 'HIGH' ? 35 : 22;
      flags.push({
        code: 'BURST_LOGGING',
        severity: sev,
        metric: `${maxSameMinute} in 1 min · ${identicalTimestamps} identical`,
        title: 'Timestamp burst clustering detected',
        detail: `Up to ${maxSameMinute} completions share the same minute (${identicalTimestamps} exact-same timestamp pairs, ${burstOutliers} MAD burst outliers). Field-check for bulk backfilling.`
      });
    }

    // 4. Synthetic uniform spacing (low coefficient of variation across positive gaps)
    const positiveGaps = gapsSec.filter((g) => g > 0);
    if (positiveGaps.length >= 5) {
      const mean = positiveGaps.reduce((a, b) => a + b, 0) / positiveGaps.length;
      const variance = positiveGaps.reduce((a, b) => a + (b - mean) ** 2, 0) / positiveGaps.length;
      const cv = mean > 0 ? Math.sqrt(variance) / mean : 0;
      gapCv = Math.round(cv * 1000) / 1000;
      if (cv < 0.05) {
        score += 28;
        flags.push({
          code: 'SYNTHETIC_UNIFORMITY',
          severity: 'HIGH',
          metric: `CV = ${gapCv} (mean ${Math.round(mean)}s)`,
          title: 'Suspiciously uniform completion intervals',
          detail: `Completion gaps show very low variance (CV = ${gapCv} < 0.05), which is atypical for manual street operations. Confirm logs came from real-time device events.`
        });
      }
    }
  }

  // 5. SLA-cutoff clustering (last 10 min before due_at)
  if (leadTimesMs.length >= 6) {
    const within10Min = leadTimesMs.filter((ms) => ms <= 10 * 60 * 1000).length;
    const share = Math.round((within10Min * 1000) / leadTimesMs.length) / 10;
    slaCutoffSharePercent = share;
    if (share >= 60) {
      score += share >= 80 ? 25 : 16;
      flags.push({
        code: 'SLA_CUTOFF_CLUSTER',
        severity: share >= 80 ? 'HIGH' : 'ELEVATED',
        metric: `${share}% in final 10 min`,
        title: 'Clustering near SLA cutoff deadline',
        detail: `${within10Min} of ${leadTimesMs.length} on-time records (${share}%) landed within the last 10 minutes before the due timestamp. Spot-check timestamps during independent validation.`
      });
    }
  }

  const boundedScore = Math.max(0, Math.min(100, Math.round(score)));
  const severity: AnomalySeverity = boundedScore >= 55 ? 'HIGH' : boundedScore >= 25 ? 'ELEVATED' : 'LOW';

  return {
    score: boundedScore,
    severity,
    sampleSize: timestamps.length,
    advisory: true,
    method: 'Unsupervised statistical checks (MAD Modified Z-score, CV uniformity, SLA cutoff density)',
    disclaimer: 'Advisory signal for independent validation only. Never auto-rejects a submission or decides payment.',
    metrics: { medianGapSeconds, madGapSeconds, gapCv, slaCutoffSharePercent, duplicateSharePercent, maxMissingStreak },
    flags
  };
}

// ---------- Vector Cosine Similarity (used by Semantic Startup Matching) ----------

export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || !b.length || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const av = a[i]!;
    const bv = b[i]!;
    dot += av * bv;
    normA += av * av;
    normB += bv * bv;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom === 0 || !Number.isFinite(denom)) return 0;
  return dot / denom;
}
