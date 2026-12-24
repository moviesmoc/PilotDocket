import { eligibility, impact, discover, REASON_LABEL, type EligibilityPolicy, type StartupCandidate, type Weights } from '@pilotdocket/domain';
import { models } from '../models.js';
import { err } from '../errors.js';

const { StartupProfile, Organisation } = models;

export interface ProfileRow {
  id: string;
  profileId: string;
  organisationId: string;
  code: string;
  name: string;
  tags: string[];
  sector: string;
  operatingLocation: string;
  state: string;
  district: string;
  summary: string;
  serviceAreas: string[];
  turnoverLakh: number | null;
  yearsOperating: number | null;
  foundedDate: Date | null;
  readinessEvidence: string;
  recognitionRef: string;
  recognitionVerified: boolean;
  consentedDirectory: boolean;
  identityReviewed: boolean;
  fieldReady: boolean;
  status: string;
  orgStatus: string;
  orgName: string;
}

export async function loadProfiles(opts: { includeUnverified?: boolean } = {}): Promise<ProfileRow[]> {
  const profiles = await StartupProfile.find({}).sort({ code: 1, createdAt: 1 }).lean();
  const out: ProfileRow[] = [];
  for (const p of profiles as any[]) {
    if (!opts.includeUnverified && (!p.identityReviewedAt || !p.consentedDirectory)) continue;
    const org = await Organisation.findById(p.organisationId).lean();
    if (!opts.includeUnverified && (!org || org.status !== 'ACTIVE')) continue;
    out.push({
      id: p.code || String(p._id),
      profileId: String(p._id),
      organisationId: String(p.organisationId),
      code: p.code || '',
      name: p.name,
      tags: p.tags ?? [],
      sector: p.sector ?? '',
      operatingLocation: p.operatingLocation ?? '',
      state: p.state ?? '',
      district: p.district ?? '',
      summary: p.summary ?? '',
      serviceAreas: p.serviceAreas ?? [],
      turnoverLakh: p.turnoverLakh ?? null,
      yearsOperating: p.yearsOperating ?? null,
      foundedDate: p.foundedDate ?? null,
      readinessEvidence: p.readinessEvidence ?? '',
      recognitionRef: p.recognitionRef ?? '',
      recognitionVerified: false,
      consentedDirectory: Boolean(p.consentedDirectory),
      identityReviewed: Boolean(p.identityReviewedAt),
      fieldReady: Boolean(p.fieldReady),
      status: p.status,
      orgStatus: org?.status ?? '',
      orgName: org?.name ?? p.name
    });
  }
  return out;
}

function toCandidate(p: ProfileRow): StartupCandidate {
  return {
    id: p.id,
    name: p.name,
    turnoverLakh: p.turnoverLakh,
    yearsOperating: p.yearsOperating,
    identityReviewed: p.identityReviewed,
    fieldReady: p.fieldReady,
    consented: p.consentedDirectory,
    tags: p.tags
  };
}

export async function computeImpact(policy: EligibilityPolicy) {
  // Aggregate over the consented pool, including unverified records that are never named.
  const all = await StartupProfile.find({ consentedDirectory: true }).sort({ code: 1 }).lean();
  const orgs: any[] = await Organisation.find({}).lean();
  const orgMap = new Map<string, any>(orgs.map((o: any) => [String(o._id), o]));
  const rows: ProfileRow[] = (all as any[]).map((p) => {
    const org = orgMap.get(String(p.organisationId));
    return {
      id: p.code || String(p._id), profileId: String(p._id), organisationId: String(p.organisationId), code: p.code || '',
      name: p.name, tags: p.tags ?? [], sector: p.sector ?? '', operatingLocation: p.operatingLocation ?? '', state: p.state ?? '',
      district: p.district ?? '', summary: p.summary ?? '', serviceAreas: p.serviceAreas ?? [], turnoverLakh: p.turnoverLakh ?? null,
      yearsOperating: p.yearsOperating ?? null, foundedDate: p.foundedDate ?? null, readinessEvidence: p.readinessEvidence ?? '',
      recognitionRef: p.recognitionRef ?? '', recognitionVerified: false, consentedDirectory: true,
      identityReviewed: Boolean(p.identityReviewedAt), fieldReady: Boolean(p.fieldReady), status: p.status,
      orgStatus: org?.status ?? '', orgName: org?.name ?? p.name
    };
  });
  const result = impact(policy, rows.map(toCandidate), { needsReview: true });
  return {
    ...result,
    policy: { ...policy, requireVerified: true, requireFieldReady: true },
    includedDescription: 'Consented startup profiles in this illustrative local cohort. This is not a claim about the whole market.',
    excludedRecordsNote: result.unverifiedExcludedCount > 0 ? `${result.unverifiedExcludedCount} unverified record is counted in the denominator and excluded from named results.` : ''
  };
}

export interface SearchFilters {
  tags?: string;
  sector?: string;
  region?: string;
  fieldReady?: string;
  minTurnoverLakh?: number;
  minYears?: number;
}

export async function searchProfiles(filters: SearchFilters) {
  const visible = await loadProfiles();
  let pool = visible.filter((p) => p.status === 'APPROVED');
  if (filters.sector) pool = pool.filter((p) => p.sector.toLowerCase() === String(filters.sector).toLowerCase());
  if (filters.region) {
    const r = String(filters.region).toLowerCase();
    pool = pool.filter((p) => [p.state, p.district, p.operatingLocation].some((v) => v.toLowerCase().includes(r)));
  }
  if (filters.fieldReady === 'yes') pool = pool.filter((p) => p.fieldReady);
  if (filters.fieldReady === 'no') pool = pool.filter((p) => !p.fieldReady);
  const candidates = pool.map(toCandidate);
  const hits = discover(filters.tags ?? '', candidates);
  const rows = hits.map((h) => {
    const p = pool.find((x) => x.id === h.profile.id)!;
    const blockers: string[] = [];
    if (!p.identityReviewed) blockers.push('Identity is not yet reviewed');
    if (!p.fieldReady) blockers.push('Profile is not ready for a field trial');
    if (typeof filters.minTurnoverLakh === 'number' && filters.minTurnoverLakh > 0 && (p.turnoverLakh === null || p.turnoverLakh < filters.minTurnoverLakh)) blockers.push('Turnover is below the requested minimum');
    if (typeof filters.minYears === 'number' && filters.minYears > 0 && (p.yearsOperating === null || p.yearsOperating < filters.minYears)) blockers.push('Operating years are below the requested minimum');
    return {
      profileId: p.profileId,
      code: p.code,
      name: p.name,
      sector: p.sector,
      operatingLocation: p.operatingLocation,
      tags: p.tags,
      matchedTags: h.hits,
      missingTags: h.missing,
      relevance: h.match,
      browse: h.browse,
      availability: p.fieldReady ? 'Field ready' : 'Not field ready',
      fieldReady: p.fieldReady,
      identityReviewed: p.identityReviewed,
      gateBlockers: blockers,
      explanation: h.browse ? 'Browse mode: no tag query, no relevance score' : `${h.hits.length} of ${h.hits.length + h.missing.length} requested tags present`
    };
  });
  return { rows, total: rows.length, queryTags: filters.tags ? String(filters.tags).split(/[^a-z0-9-]+/i).filter(Boolean) : [], browse: !String(filters.tags ?? '').trim() };
}

export async function startupEligibilityBreakdown(profile: any, policy: EligibilityPolicy, round?: any) {
  const p: StartupCandidate = {
    id: String(profile._id), name: profile.name, turnoverLakh: profile.turnoverLakh ?? null,
    yearsOperating: profile.yearsOperating ?? null, identityReviewed: Boolean(profile.identityReviewedAt),
    fieldReady: Boolean(profile.fieldReady), consented: Boolean(profile.consentedDirectory), tags: profile.tags ?? []
  };
  const reasons = eligibility(p, policy, { needsReview: true });
  const checks = [
    { key: 'verification', label: 'Startup identity reviewed', required: policy.requireVerified ?? true, met: p.identityReviewed, value: p.identityReviewed ? 'Reviewed' : 'Pending review', reason: reasons.includes('verification') ? REASON_LABEL.verification : null },
    { key: 'field_readiness', label: 'Ready for a field trial', required: policy.requireFieldReady ?? true, met: p.fieldReady, value: p.fieldReady ? 'Ready' : 'Not ready', reason: reasons.includes('field_readiness') ? REASON_LABEL.field_readiness : null },
    { key: 'turnover', label: `Minimum turnover ${policy.minTurnoverLakh} lakh`, required: (policy.minTurnoverLakh ?? 0) > 0, met: (policy.minTurnoverLakh ?? 0) === 0 || (p.turnoverLakh !== null && p.turnoverLakh >= (policy.minTurnoverLakh ?? 0)), value: p.turnoverLakh === null ? 'Not provided' : `₹${p.turnoverLakh} lakh`, reason: reasons.includes('turnover') || reasons.includes('needs_review_turnover') ? REASON_LABEL[reasons.includes('turnover') ? 'turnover' : 'needs_review_turnover'] : null },
    { key: 'experience', label: `Minimum operating years ${policy.minYears}`, required: (policy.minYears ?? 0) > 0, met: (policy.minYears ?? 0) === 0 || (p.yearsOperating !== null && p.yearsOperating >= (policy.minYears ?? 0)), value: p.yearsOperating === null ? 'Not provided' : `${p.yearsOperating} years`, reason: reasons.includes('experience') || reasons.includes('needs_review_experience') ? REASON_LABEL[reasons.includes('experience') ? 'experience' : 'needs_review_experience'] : null }
  ];
  return {
    eligible: reasons.length === 0,
    reasons,
    reasonLabels: reasons.map((r) => REASON_LABEL[r]),
    checks,
    roundId: round ? String(round._id) : null,
    roundTitle: round?.title ?? null,
    appealRoute: 'Contact the challenge responsible officer through /help and quote the challenge code. A person reviews disputed eligibility evidence.',
    missingEvidence: reasons.some((r) => r.startsWith('needs_review')) ? 'Provide turnover unit and period, or the founding date, in /startup/profile and submit for review.' : reasons.includes('verification') ? 'Your startup identity review is pending. Check /verification-status.' : null
  };
}

export function weightsOf(round: any): Weights {
  const w = round.weights ?? {};
  return { quality: Number(w.quality ?? 50), rollout: Number(w.rollout ?? 30), costValue: Number(w.costValue ?? 20) };
}

export async function requireVisibleProfile(profileId: string): Promise<ProfileRow> {
  const profiles = await loadProfiles();
  const p = profiles.find((x) => x.profileId === profileId || x.id === profileId);
  if (!p) throw err.notFound('Startup profile not found or not available for discovery');
  return p;
}
