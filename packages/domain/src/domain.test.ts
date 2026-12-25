import { describe, it, expect } from 'vitest';
import {
  eligibility,
  impact,
  discover,
  scoreBid,
  averageReviews,
  validateWeights,
  parseScheduleCsv,
  parseMunicipalCsv,
  evaluatePickupClaim,
  claimDiff,
  blockedDaySummary,
  deriveTrialDecisions,
  deriveOutstanding,
  evaluateReviewedMetric,
  parseTimestamp,
  assertTransition,
  PAYMENT_TRANSITIONS,
  stressTestContract,
  detectEvidenceAnomalies,
  cosineSimilarity
} from './index';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const read = (f: string) => readFileSync(join(here, '../../../reference/data', f), 'utf8');
const cohort = JSON.parse(read('cohort.json')).map((p: any) => ({ ...p, yearsOperating: p.years }));
const schedule = parseScheduleCsv(read('schedule.csv'));
const municipal = parseMunicipalCsv(read('municipal.csv'), schedule);
const weights = { quality: 50, rollout: 30, costValue: 20 };

describe('eligibility impact', () => {
  it('computes 2/3/3/6 interactions without double counting', () => {
    const r = impact({ minTurnoverLakh: 50, minYears: 3 }, cohort);
    expect(r.denominator).toBe(8);
    expect(r.scenarios.map((s) => s.eligibleCount)).toEqual([2, 3, 3, 6]);
    expect(r.scenarios[0]!.eligibleIds).toEqual(['S2', 'S4']);
    expect(r.scenarios[1]!.gainedIds).toEqual(['S6']);
    expect(r.scenarios[2]!.gainedIds).toEqual(['S3']);
    expect(r.scenarios[3]!.gainedIds).toEqual(['S1', 'S3', 'S5', 'S6']);
  });
  it('hides unverified records in the aggregate and keeps S7 out for field readiness', () => {
    const r = impact({ minTurnoverLakh: 50, minYears: 3 }, cohort);
    const allGained = r.scenarios.flatMap((s) => s.gainedIds);
    expect(allGained).not.toContain('S8');
    expect(allGained).not.toContain('S7');
    expect(r.unverifiedExcludedCount).toBe(1);
    expect(r.scenarios[0]!.notes.join(' ')).not.toContain('WardFleet');
    expect(JSON.stringify(r)).not.toContain('WardFleet');
  });
  it('returns needs review for missing required values', () => {
    const p = { ...cohort[0], id: 'S9', turnoverLakh: null, yearsOperating: null, name: 'NoNumbers' };
    const reasons = eligibility(p, { minTurnoverLakh: 50, minYears: 3 }, { needsReview: true });
    expect(reasons).toEqual(['needs_review_turnover', 'needs_review_experience']);
  });
  it('disabled thresholds impose no requirement', () => {
    expect(eligibility(cohort[0], { minTurnoverLakh: 0, minYears: 0 })).toEqual([]);
  });
});

describe('discovery relevance', () => {
  it('scores WardPath 67 for routing gps dispatch and deduplicates query tags', () => {
    const res = discover('routing gps routing dispatch', cohort);
    expect(res.find((r) => r.profile.id === 'S2')!.match).toBe(67);
  });
  it('browse mode has no fake score and filters zero overlap', () => {
    const browse = discover('', cohort);
    expect(browse.every((r) => r.browse && r.match === null)).toBe(true);
    expect(discover('dairy', cohort)).toEqual([]);
  });
  it('sorts by relevance then id', () => {
    const res = discover('routing gps dispatch', cohort);
    expect(res[0]!.profile.id).toBe('S1');
    expect(res.slice(0, 2).map((r) => r.match)).toEqual([100, 100]);
  });
});

describe('scoring', () => {
  it('computes weighted totals for sample marks', () => {
    expect(scoreBid({ quality: 90, rollout: 80, costValue: 70 }, weights).total).toBe(83);
    expect(scoreBid({ quality: 80, rollout: 75, costValue: 90 }, weights).total).toBe(80.5);
  });
  it('rejects invalid marks and weights', () => {
    expect(() => scoreBid({ quality: 101, rollout: 50, costValue: 50 }, weights)).toThrow();
    expect(() => scoreBid({ quality: 85.5, rollout: 50, costValue: 50 }, weights)).toThrow();
    expect(() => validateWeights({ quality: 50, rollout: 30, costValue: 30 })).toThrow();
    expect(() => scoreBid({ quality: 50, rollout: 50, costValue: 50 }, { quality: -10, rollout: 60, costValue: 50 })).toThrow();
  });
  it('averages before display rounding and detects ties exactly', () => {
    const a = averageReviews([8300, 8050]);
    expect(a.mean).toBe(81.75);
    expect(averageReviews([8300, 8300]).meanHundredths).toBe(8300);
  });
});

describe('pickup evidence', () => {
  it('validates schedule and municipal log', () => {
    expect(schedule.due.size).toBe(100);
    expect(municipal.size).toBe(91);
  });
  it('rejects malformed, BOM-less, duplicate and unknown reference rows', () => {
    expect(() => parseScheduleCsv('wrong_column\nP001\n')).toThrow();
    expect(() => parseScheduleCsv('pickup_id,due_at\nP001,2027-01-25T10:00:00\n')).toThrow();
    expect(() => parseScheduleCsv('pickup_id,due_at\nP001,2027-01-25T10:00:00+05:30\nP001,2027-01-25T10:00:00+05:30\n')).toThrow();
    expect(() => parseMunicipalCsv('pickup_id,completed_at\nP999,2027-01-25T09:50:00+05:30\n', schedule)).toThrow();
  });
  it('accepts BOM, CRLF and quoted CSV values', () => {
    const csv = '\uFEFF"pickup_id","due_at"\r\n"P001","2027-01-25T10:00:00+05:30"\r\n';
    const parsed = parseScheduleCsv(csv);
    expect(parsed.ids).toEqual(['P001']);
  });
  it('parses timestamps only with explicit offset', () => {
    expect(parseTimestamp('2027-01-25T10:00:00+05:30')).toBe(Date.parse('2027-01-25T04:30:00Z'));
    expect(parseTimestamp('2027-01-25T10:00:00')).toBeNull();
    expect(parseTimestamp('2027-02-30T10:00:00Z')).toBeNull();
  });
  it.each([[88, false, 94], [89, false, 95], [90, true, 96]])('claim %i passes=%s rows=%i', (n, pass, rows) => {
    const r = evaluatePickupClaim(read(`claim-${n}.csv`), schedule, municipal, 90);
    expect(r.rows).toBe(rows);
    expect(r.matchedCount).toBe(n);
    expect(r.duplicateCount).toBe(6);
    expect(r.total).toBe(100);
    expect(r.required).toBe(90);
    expect(r.pass).toBe(pass);
  });
  it('flags repeat, late, missing log, unknown in order', () => {
    const r = evaluatePickupClaim(read('exceptions.csv'), schedule, municipal, 90);
    expect(r.flags.map((f) => f.reason)).toEqual(['repeat', 'late', 'missing log', 'unknown']);
    expect(r.matched).toEqual(['P001']);
  });
  it('handles missing municipal log as unverified, never matched', () => {
    const r = evaluatePickupClaim('pickup_id\nP001\nP002\n', schedule, null, 50);
    expect(r.flags.every((f) => f.reason === 'missing log')).toBe(true);
    expect(r.pass).toBe(false);
    expect(r.hasMissingLog).toBe(true);
  });
  it('counts equality with due time as on time', () => {
    const s = parseScheduleCsv('pickup_id,due_at\nP001,2027-01-25T10:00:00+05:30\n');
    const m = parseMunicipalCsv('pickup_id,completed_at\nP001,2027-01-25T10:00:00+05:30\n', s);
    expect(evaluatePickupClaim('pickup_id\nP001\n', s, m, 100).pass).toBe(true);
  });
  it('uses exact integer comparison for decimal targets', () => {
    const s = parseScheduleCsv(Array.from({ length: 10 }, (_, i) => `P${String(i + 1).padStart(3, '0')},2027-01-25T10:00:00+05:30`).reduce((a, r) => a + r + '\n', 'pickup_id,due_at\n'));
    const m = parseMunicipalCsv('pickup_id,completed_at\nP001,2027-01-25T09:00:00+05:30\nP002,2027-01-25T09:00:00+05:30\nP003,2027-01-25T09:00:00+05:30\n', s);
    const claim = 'pickup_id\nP001\nP002\nP003\n';
    expect(evaluatePickupClaim(claim, s, m, 30.5).pass).toBe(false);
    expect(evaluatePickupClaim(claim, s, m, 30).pass).toBe(true);
  });
  it('rejects malformed claim rows with row numbers and no partial result', () => {
    expect(() => evaluatePickupClaim('pickup_id\nP001\nP1111\n', schedule, municipal, 90)).toThrow(/invalid row/);
    expect(() => evaluatePickupClaim(read('invalid-header.csv'), schedule, municipal, 90)).toThrow();
    expect(() => evaluatePickupClaim('pickup_id,extra\nP001,x\n', schedule, municipal, 90)).toThrow();
  });
  it('computes added and removed IDs at equal totals', () => {
    const a = evaluatePickupClaim(read('claim-88.csv'), schedule, municipal, 90);
    const b = evaluatePickupClaim(read('claim-88.csv').replace('P088', 'P089'), schedule, municipal, 90);
    expect(claimDiff(a.matched, b.matched)).toEqual({ added: ['P089'], removed: ['P088'] });
  });
  it('direct 88 to 90 adds two IDs', () => {
    const a = evaluatePickupClaim(read('claim-88.csv'), schedule, municipal, 90);
    const c = evaluatePickupClaim(read('claim-90.csv'), schedule, municipal, 90);
    expect(claimDiff(a.matched, c.matched)).toEqual({ added: ['P089', 'P090'], removed: [] });
  });
});

describe('reviewed metric', () => {
  it('uses <= correctly for water leak response', () => {
    const r = evaluateReviewedMetric({ mode: 'REVIEWED_METRIC', unit: 'hours', baseline: 18, target: 12, operator: '<=', observed: 11.5 });
    expect(r.pass).toBe(true);
    expect(r.arithmetic).toContain('11.5 hours <= 12 hours');
    expect(evaluateReviewedMetric({ mode: 'REVIEWED_METRIC', unit: 'hours', baseline: 18, target: 12, operator: '<=', observed: 13 }).pass).toBe(false);
    expect(evaluateReviewedMetric({ mode: 'REVIEWED_METRIC', unit: 'hours', baseline: 18, target: 12, operator: '>=', observed: 11.5 }).pass).toBe(false);
  });
});

describe('blocked days', () => {
  it('unions overlapping intervals and explains overlap', () => {
    const r = blockedDaySummary([[0, 8], [5, 12]], 30);
    expect(r.blockedDays).toBe(12);
    expect(r.availableDays).toBe(18);
    expect(r.overlapDays).toBe(3);
    expect(r.merged).toEqual([[0, 12]]);
  });
  it('rejects invalid intervals', () => {
    expect(() => blockedDaySummary([[13, 5]], 30)).toThrow();
    expect(() => blockedDaySummary([[5, 5]], 30)).toThrow();
  });
});

describe('independent decisions', () => {
  it('certificate and site holds are independent', () => {
    const base = { hasClaim: true, assessment: { pass: true, status: 'READY_FOR_REVIEW' }, signedOff: true, certificateAccepted: false, clearedSites: 2, totalSites: 5 };
    const a = deriveTrialDecisions(base);
    expect(a.performance.status).toBe('SIGNED');
    expect(a.payment.status).toBe('CERTIFICATE_DUE');
    expect(a.expansion.status).toBe('WAITING_FOR_CLEARANCES');
    const b = deriveTrialDecisions({ ...base, certificateAccepted: true, paymentReviewStatus: 'QUEUED' });
    expect(b.payment.status).toBe('QUEUED');
    expect(b.expansion.status).toBe('WAITING_FOR_CLEARANCES');
    const c = deriveTrialDecisions({ ...base, certificateAccepted: true, paymentReviewStatus: 'QUEUED', clearedSites: 5 });
    expect(c.expansion.status).toBe('READY_FOR_REVIEW');
    expect(c.payment.status).toBe('QUEUED');
  });
  it('below target is not signed', () => {
    const d = deriveTrialDecisions({ hasClaim: true, assessment: { pass: false, status: 'NEEDS_CORRECTION' }, signedOff: false, certificateAccepted: true, clearedSites: 5, totalSites: 5 });
    expect(d.performance.status).toBe('BELOW_TARGET');
    expect(d.payment.status).toBe('AWAITING_VALIDATED_RESULT');
    expect(d.expansion.status).toBe('PILOT_PENDING');
  });
  it('derives outstanding actions with owners', () => {
    const out = deriveOutstanding({ hasClaim: true, latestAssessment: { pass: true, matchedCount: 90, required: 90, shortfall: 0, flags: [{ reason: 'missing log' }], total: 100 }, signedOff: false, certificateAccepted: false, clearedSites: 2, totalSites: 5 });
    expect(out.map((o) => o.owner)).toEqual(['VALIDATOR', 'CUSTODIAN', 'STARTUP', 'DEPARTMENT']);
  });
});

describe('state transitions', () => {
  it('allows only explicit payment transitions', () => {
    expect(() => assertTransition(PAYMENT_TRANSITIONS, 'QUEUED', 'SETTLED_SIMULATED', 'finance review')).toThrow();
    expect(() => assertTransition(PAYMENT_TRANSITIONS, 'APPROVED_FOR_PROCESSING', 'SETTLED_SIMULATED', 'finance review')).not.toThrow();
  });
});

describe('tender stress test', () => {
  const areas = [
    { id: 'A', label: 'Ward A', scheduled: 40, departmentAccessGranted: true },
    { id: 'B', label: 'Ward B', scheduled: 30, departmentAccessGranted: true },
    { id: 'C', label: 'Ward C', scheduled: 20, departmentAccessGranted: true },
    { id: 'D', label: 'Ward D', scheduled: 10, departmentAccessGranted: true }
  ];
  it('flags zero-service loophole at 90% without per-zone floor', () => {
    const r = stressTestContract({ targetPercent: 90, minAreaCoveragePercent: 0, areas });
    expect(r.loopholeFound).toBe(true);
    expect(r.neglectedAreas).toEqual(['Ward D']);
    expect(r.adversarialPassesOverall).toBe(true);
    expect(r.impossibleUnderAccess).toBe(false);
  });
  it('closes loophole with a per-zone coverage floor', () => {
    const r = stressTestContract({ targetPercent: 90, minAreaCoveragePercent: 70, areas });
    expect(r.loopholeFound).toBe(false);
    expect(r.neglectedAreas).toEqual([]);
    expect(r.allocations.find((a) => a.id === 'D')?.delivered).toBeGreaterThanOrEqual(7);
  });
  it('detects impossible target when department blocks access', () => {
    const blocked = areas.map((a) => a.id === 'C' ? { ...a, departmentAccessGranted: false } : a);
    const r = stressTestContract({ targetPercent: 90, minAreaCoveragePercent: 0, areas: blocked });
    expect(r.impossibleUnderAccess).toBe(true);
    expect(r.maxAchievableWithAccess).toBe(80);
  });
});

describe('evidence anomaly detector and vector math', () => {
  const base = Date.parse('2027-01-25T09:00:00+05:30');
  it('flags synthetic uniform spacing and duplicate concentration', () => {
    const ids = Array.from({ length: 12 }, (_, i) => `P${String(i + 1).padStart(3, '0')}`);
    const dueById = new Map(ids.map((id) => [id, base + 3600_000]));
    const completedById = new Map(ids.map((id, i) => [id, base + i * 60_000]));
    const r = detectEvidenceAnomalies({
      scheduleIds: ids,
      dueById,
      completedById,
      claimResult: {
        rows: 18,
        duplicateCount: 6,
        matched: ids,
        flags: ids.slice(0, 6).map((id, i) => ({ line: i + 13, id, reason: 'repeat' as const }))
      }
    });
    expect(r.advisory).toBe(true);
    expect(r.flags.some((f) => f.code === 'SYNTHETIC_UNIFORMITY')).toBe(true);
    expect(r.flags.some((f) => f.code === 'DUPLICATE_CONCENTRATION')).toBe(true);
    expect(r.score).toBeGreaterThanOrEqual(45);
  });

  it('flags burst logging and SLA cutoff clustering', () => {
    const ids = Array.from({ length: 10 }, (_, i) => `P${String(i + 1).padStart(3, '0')}`);
    const dueMs = base + 3600_000;
    const dueById = new Map(ids.map((id) => [id, dueMs]));
    // 9 completions crammed inside the same minute right before due_at.
    const completedById = new Map(ids.map((id, i) => [id, i < 9 ? dueMs - 120_000 : dueMs - 1800_000]));
    const r = detectEvidenceAnomalies({
      scheduleIds: ids,
      dueById,
      completedById,
      claimResult: { rows: 10, duplicateCount: 0, matched: ids, flags: [] }
    });
    expect(r.flags.some((f) => f.code === 'BURST_LOGGING')).toBe(true);
    expect(r.flags.some((f) => f.code === 'SLA_CUTOFF_CLUSTER')).toBe(true);
    expect(r.severity).toBe('HIGH');
  });

  it('returns low risk for spread-out natural timestamps and computes cosine similarity', () => {
    const ids = Array.from({ length: 10 }, (_, i) => `P${String(i + 1).padStart(3, '0')}`);
    const dueMs = base + 7200_000;
    const dueById = new Map(ids.map((id) => [id, dueMs]));
    const offsets = [2, 9, 13, 27, 31, 49, 58, 63, 79, 97];
    const completedById = new Map(ids.map((id, i) => [id, base + offsets[i]! * 60_000]));
    const r = detectEvidenceAnomalies({
      scheduleIds: ids,
      dueById,
      completedById,
      claimResult: { rows: 10, duplicateCount: 0, matched: ids, flags: [] }
    });
    expect(r.severity).toBe('LOW');
    expect(r.score).toBeLessThan(25);
    expect(cosineSimilarity([1, 0, 0], [1, 0, 0])).toBeCloseTo(1, 5);
    expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0, 5);
    expect(cosineSimilarity([], [1, 2])).toBe(0);
  });
});
