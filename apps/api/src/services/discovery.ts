import { cosineSimilarity, eligibility, impact, discover, REASON_LABEL, type EligibilityPolicy, type StartupCandidate, type Weights } from '@pilotdocket/domain';
import { models } from '../models.js';
import { err } from '../errors.js';
import { config } from '../config.js';
import { embedText, isGeminiConfigured, startupEmbeddingText } from '../gemini.js';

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
  q?: string;
  sector?: string;
  region?: string;
  fieldReady?: string;
  minTurnoverLakh?: number;
  minYears?: number;
}

function lexicalScore(queryText: string, p: ProfileRow): number {
  const words = [...new Set(queryText.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3))];
  if (!words.length) return 0;
  const hay = `${p.name} ${p.sector} ${p.summary} ${p.tags.join(' ')} ${p.serviceAreas.join(' ')}`.toLowerCase();
  const matched = words.filter((w) => hay.includes(w)).length;
  return Math.round((matched * 100) / words.length);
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

  const semanticQuery = String(filters.q ?? '').trim();
  const hasTags = Boolean(String(filters.tags ?? '').trim());
  const candidates = pool.map(toCandidate);
  const hits = hasTags ? discover(filters.tags ?? '', candidates) : pool.map((p) => ({ profile: toCandidate(p), match: null, hits: [] as string[], missing: [] as string[], browse: true }));

  // Semantic embedding scores (only when officer types a natural-language query `q`).
  let semanticMode: 'gemini' | 'lexical_fallback' | 'none' = 'none';
  const semanticScores = new Map<string, number>();
  const rawCosine = new Map<string, number>();
  if (semanticQuery) {
    const queryVec = isGeminiConfigured() ? await embedText(semanticQuery) : null;
    if (queryVec && queryVec.length > 0) {
      semanticMode = 'gemini';
      const docs = await StartupProfile.find({ _id: { $in: pool.map((p) => p.profileId) } }).lean();
      const docMap = new Map<string, any>((docs as any[]).map((d) => [String(d._id), d]));
      await Promise.all(
        pool.map(async (p) => {
          const doc = docMap.get(p.profileId);
          let vec: number[] | null = Array.isArray(doc?.embedding) && doc.embedding.length === queryVec.length && doc.embeddingModel === config.geminiEmbeddingModel
            ? doc.embedding
            : null;
          if (!vec) {
            vec = await embedText(startupEmbeddingText(p));
            if (vec && vec.length > 0) {
              await StartupProfile.updateOne(
                { _id: p.profileId },
                { $set: { embedding: vec, embeddingModel: config.geminiEmbeddingModel, embeddedAt: new Date() } }
              );
            }
          }
          if (vec && vec.length === queryVec.length) {
            const cos = cosineSimilarity(queryVec, vec);
            rawCosine.set(p.profileId, Math.round(cos * 1000) / 1000);
            // Scale cosine similarity into a readable 0–100 score (typical Gemini text cosine sits around 0.45–0.85).
            const scaled = Math.max(0, Math.min(100, Math.round(((cos - 0.35) / 0.5) * 100)));
            semanticScores.set(p.profileId, scaled);
          } else {
            semanticScores.set(p.profileId, lexicalScore(semanticQuery, p));
          }
        })
      );
    } else {
      semanticMode = 'lexical_fallback';
      for (const p of pool) semanticScores.set(p.profileId, lexicalScore(semanticQuery, p));
    }
  }

  let rows = hits.map((h) => {
    const p = pool.find((x) => x.id === h.profile.id)!;
    const blockers: string[] = [];
    if (!p.identityReviewed) blockers.push('Identity is not yet reviewed');
    if (!p.fieldReady) blockers.push('Profile is not ready for a field trial');
    if (typeof filters.minTurnoverLakh === 'number' && filters.minTurnoverLakh > 0 && (p.turnoverLakh === null || p.turnoverLakh < filters.minTurnoverLakh)) blockers.push('Turnover is below the requested minimum');
    if (typeof filters.minYears === 'number' && filters.minYears > 0 && (p.yearsOperating === null || p.yearsOperating < filters.minYears)) blockers.push('Operating years are below the requested minimum');
    const semScore = semanticQuery ? (semanticScores.get(p.profileId) ?? 0) : null;
    const cos = semanticQuery ? (rawCosine.get(p.profileId) ?? null) : null;
    const tagScore = h.browse ? null : h.match;
    const combinedRelevance = semScore !== null && tagScore !== null
      ? Math.round(semScore * 0.65 + tagScore * 0.35)
      : semScore !== null
        ? semScore
        : tagScore;
    const browse = !hasTags && !semanticQuery;
    const explanation = browse
      ? 'Browse mode: no tag or semantic query'
      : semScore !== null
        ? semanticMode === 'gemini'
          ? `Meaning match ${semScore}%${cos !== null ? ` (cosine ${cos})` : ''}${tagScore !== null ? ` · ${h.hits.length}/${h.hits.length + h.missing.length} tags` : ''} — discovery only, zero bonus marks`
          : `Keyword similarity ${semScore}% (fallback — Gemini not configured)${tagScore !== null ? ` · ${h.hits.length}/${h.hits.length + h.missing.length} tags` : ''}`
        : `${h.hits.length} of ${h.hits.length + h.missing.length} requested tags present`;
    return {
      profileId: p.profileId,
      code: p.code,
      name: p.name,
      sector: p.sector,
      operatingLocation: p.operatingLocation,
      summary: p.summary,
      tags: p.tags,
      matchedTags: h.hits,
      missingTags: h.missing,
      relevance: combinedRelevance,
      tagScore,
      semanticScore: semScore,
      semanticCosine: cos,
      browse,
      availability: p.fieldReady ? 'Field ready' : 'Not field ready',
      fieldReady: p.fieldReady,
      identityReviewed: p.identityReviewed,
      turnoverBand: p.turnoverLakh === null ? null : p.turnoverLakh >= 50 ? '₹50 lakh or more' : 'Below ₹50 lakh',
      yearsOperating: p.yearsOperating ?? 0,
      gateBlockers: blockers,
      explanation
    };
  });

  if (semanticQuery) {
    rows = rows.sort((a, b) => (b.relevance ?? 0) - (a.relevance ?? 0));
  }

  return {
    rows,
    total: rows.length,
    queryTags: filters.tags ? String(filters.tags).split(/[^a-z0-9-]+/i).filter(Boolean) : [],
    semanticQuery,
    semanticMode,
    semanticModel: semanticMode === 'gemini' ? config.geminiEmbeddingModel : null,
    browse: !hasTags && !semanticQuery
  };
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
