import { z } from 'zod';
import { config } from './config.js';
import { logger } from './logger.js';

const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

export function isGeminiConfigured(): boolean {
  return Boolean(config.geminiApiKey && config.geminiApiKey.trim().length > 10);
}

const aiDraftSchema = z.object({
  title: z.string().trim().min(5).max(200),
  outcome: z.string().trim().min(10).max(500),
  sector: z.string().trim().min(2).max(60).default('civic'),
  geography: z.string().trim().max(120).optional(),
  tags: z.array(z.string().trim().toLowerCase().regex(/^[a-z0-9-]{1,25}$/)).max(6).default([]),
  scope: z.string().trim().min(10).max(2000).optional(),
  measurementMode: z.enum(['ON_TIME_PICKUPS', 'REVIEWED_METRIC']).default('ON_TIME_PICKUPS'),
  targetPercent: z.number().min(1).max(100).optional(),
  metric: z.object({
    unit: z.string().trim().min(1).max(40),
    baseline: z.number().nullable().optional(),
    target: z.number().nullable().optional(),
    operator: z.enum(['<=', '>=']).default('<='),
    source: z.string().trim().max(200).optional()
  }).nullable().optional(),
  measurementFormula: z.string().trim().min(5).max(1500).optional(),
  evidenceSource: z.string().trim().min(5).max(1000).optional(),
  budgetINR: z.number().positive().max(100_000_000).optional(),
  trialDays: z.number().int().min(7).max(365).optional(),
  dataIpTerms: z.string().trim().max(2000).optional(),
  security: z.string().trim().max(2000).optional(),
  riskPrompts: z.string().trim().max(1500).optional(),
  tieProcess: z.string().trim().max(1000).optional(),
  suggestedMinTurnoverLakh: z.number().min(0).max(10000).default(0),
  suggestedMinYears: z.number().min(0).max(50).default(0),
  missing: z.array(z.string().trim().min(2).max(200)).max(10).default([]),
  clauseWarnings: z.array(z.string().trim().min(4).max(300)).max(8).default([]),
  notes: z.array(z.string().trim().min(4).max(300)).max(8).default([])
});

export type AiChallengeDraft = z.infer<typeof aiDraftSchema>;

function stripCodeFences(raw: string): string {
  return raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
}

export async function draftChallengeWithGemini(problemText: string): Promise<AiChallengeDraft | null> {
  if (!isGeminiConfigured()) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 16_000);
  const prompt = [
    'You assist Indian public-sector officers in drafting transparent, outcome-based startup pilot challenges (not prescriptive tenders).',
    'Never invent verified facts, government names, or fake baseline numbers. If the officer did not mention a baseline or exact figure, leave baseline null and list it inside "missing".',
    'Use ONLY lowercase kebab-case tags (a-z, 0-9, hyphen) matching typical civic tech tags (e.g. routing, gps, dispatch, waste, water, iot, telemetry, leak-detection, lighting, transit, cold-chain, analytics).',
    'Scan the officer text for potentially restrictive, biased, or ambiguous wording (e.g. naming a vendor, high turnover/experience gates, missing zone-coverage floor, missing evidence source) and list warnings in "clauseWarnings".',
    'Return ONLY a single valid JSON object matching these exact keys:',
    '{',
    '  "title": string (concise, 5-120 chars),',
    '  "outcome": string (measurable trial outcome, 15-400 chars),',
    '  "sector": string (e.g. sanitation, water, mobility, health, energy),',
    '  "geography": string (city/zone if mentioned, else ""),',
    '  "tags": string[] (1-5 lowercase kebab-case tags),',
    '  "scope": string (controlled pilot scope),',
    '  "measurementMode": "ON_TIME_PICKUPS" | "REVIEWED_METRIC",',
    '  "targetPercent": number (1-100, e.g. 90 for on-time pickups),',
    '  "metric": null | { "unit": string, "baseline": number|null, "target": number|null, "operator": "<="|">=", "source": string },',
    '  "measurementFormula": string,',
    '  "evidenceSource": string,',
    '  "budgetINR": number (rupees if mentioned or sensible pilot estimate),',
    '  "trialDays": integer (e.g. 30 or 45),',
    '  "dataIpTerms": string (department owns operational logs; startup retains software IP),',
    '  "security": string (HTTPS, RBAC, audit logs, minimal non-PII data),',
    '  "riskPrompts": string,',
    '  "tieProcess": string,',
    '  "suggestedMinTurnoverLakh": number (0 by default to avoid excluding early-stage startups unless stated),',
    '  "suggestedMinYears": number (0 by default unless stated),',
    '  "missing": string[] (specific items still needed from the officer),',
    '  "clauseWarnings": string[] (restrictive or loophole risks detected),',
    '  "notes": string[] (1-3 brief tips for the officer)',
    '}',
    '',
    'Officer problem description:',
    problemText.slice(0, 2500)
  ].join('\n');

  try {
    const url = `${GEMINI_BASE}/${encodeURIComponent(config.geminiModel)}:generateContent?key=${encodeURIComponent(config.geminiApiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.2,
          responseMimeType: 'application/json'
        }
      })
    });
    if (!res.ok) {
      logger.warn({ event: 'gemini_draft_http_error', status: res.status, model: config.geminiModel }, 'Gemini draft request returned non-OK status');
      return null;
    }
    const payload: any = await res.json();
    const rawText: string = payload?.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
    if (!rawText) return null;
    const json = JSON.parse(stripCodeFences(rawText));
    // Sanitize minor tag quirks before strict Zod parse.
    if (Array.isArray(json.tags)) {
      json.tags = json.tags
        .map((t: unknown) => String(t ?? '').trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 25))
        .filter(Boolean)
        .slice(0, 6);
    }
    const parsed = aiDraftSchema.safeParse(json);
    if (!parsed.success) {
      logger.warn({ event: 'gemini_draft_schema_mismatch', issues: parsed.error.issues.slice(0, 4) }, 'Gemini draft JSON failed Zod validation');
      return null;
    }
    return parsed.data;
  } catch (e: any) {
    logger.warn({ event: 'gemini_draft_failed', reason: e?.name === 'AbortError' ? 'timeout' : 'error' }, 'Gemini draft request failed; falling back to local rules');
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function embedText(text: string): Promise<number[] | null> {
  if (!isGeminiConfigured()) return null;
  const cleaned = String(text ?? '').trim().slice(0, 2000);
  if (!cleaned) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    const url = `${GEMINI_BASE}/${encodeURIComponent(config.geminiEmbeddingModel)}:embedContent?key=${encodeURIComponent(config.geminiApiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        content: { parts: [{ text: cleaned }] },
        outputDimensionality: 768
      })
    });
    if (!res.ok) {
      logger.warn({ event: 'gemini_embed_http_error', status: res.status, model: config.geminiEmbeddingModel }, 'Gemini embedding request returned non-OK status');
      return null;
    }
    const payload: any = await res.json();
    const values = payload?.embedding?.values;
    if (!Array.isArray(values) || values.length === 0) return null;
    return values.map(Number).filter((n) => Number.isFinite(n));
  } catch (e: any) {
    logger.warn({ event: 'gemini_embed_failed', reason: e?.name === 'AbortError' ? 'timeout' : 'error' }, 'Gemini embedding request failed');
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function startupEmbeddingText(p: {
  name?: string; sector?: string; tags?: string[]; summary?: string; serviceAreas?: string[]; operatingLocation?: string;
}): string {
  return [
    p.name ? `Startup: ${p.name}` : '',
    p.sector ? `Sector: ${p.sector}` : '',
    p.tags?.length ? `Capabilities: ${p.tags.join(', ')}` : '',
    p.summary ? `Summary: ${p.summary}` : '',
    p.serviceAreas?.length ? `Service areas: ${p.serviceAreas.join(', ')}` : '',
    p.operatingLocation ? `Location: ${p.operatingLocation}` : ''
  ].filter(Boolean).join('. ');
}
