import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

export const rootDir = path.resolve(fileURLToPath(new URL('../../..', import.meta.url)));

for (const p of [path.join(rootDir, '.env'), path.join(rootDir, 'apps/api/.env')]) {
  if (fs.existsSync(p)) dotenv.config({ path: p, override: false });
}

const env = process.env;
const bool = (v: string | undefined, d: boolean) => (v === undefined || v === '' ? d : v === '1' || v.toLowerCase() === 'true');
const abs = (p: string) => (path.isAbsolute(p) ? p : path.resolve(rootDir, p));

export const config = {
  nodeEnv: env.NODE_ENV ?? 'development',
  isProduction: env.NODE_ENV === 'production',
  isTest: env.NODE_ENV === 'test',
  isVercel: env.VERCEL === '1' || Boolean(env.VERCEL_ENV),
  port: Number(env.PORT) || 4000,
  host: env.HOST ?? (env.NODE_ENV === 'production' || env.NODE_ENV === 'staging' ? '0.0.0.0' : '127.0.0.1'),
  trustProxy: bool(env.TRUST_PROXY, env.NODE_ENV === 'production' || env.NODE_ENV === 'staging' || Boolean(env.VERCEL)),
  webOrigin: env.WEB_ORIGIN ?? (env.VERCEL_URL ? `https://${env.VERCEL_URL}` : 'http://127.0.0.1:5173'),
  appOrigin: env.APP_ORIGIN ?? env.WEB_ORIGIN ?? (env.VERCEL_URL ? `https://${env.VERCEL_URL}` : 'http://127.0.0.1:5173'),
  apiOrigin: env.API_ORIGIN ?? (env.VERCEL_URL ? `https://${env.VERCEL_URL}` : `http://127.0.0.1:${Number(env.PORT ?? 4000)}`),
  extraOrigins: [
    env.VERCEL_URL ? `https://${env.VERCEL_URL}` : '',
    env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}` : ''
  ].filter(Boolean),
  mongoUri: env.MONGODB_URI ?? 'mongodb://127.0.0.1:27017/pilotdocket?replicaSet=rs0',
  mongoDbName: env.MONGODB_DB_NAME ?? 'pilotdocket',
  localMongoFallback: bool(env.LOCAL_MONGO_FALLBACK, false) && env.NODE_ENV !== 'production',
  jwtSecret: env.JWT_SECRET ?? (env.NODE_ENV === 'production' ? '' : 'dev-only-insecure-secret-change-me-please-32chars'),
  accessTtlSeconds: Number(env.ACCESS_TOKEN_TTL_SECONDS ?? 900),
  refreshTtlDays: Number(env.REFRESH_TOKEN_TTL_DAYS ?? 14),
  cookieSecure: bool(env.COOKIE_SECURE, env.NODE_ENV === 'production'),
  demoMode: bool(env.DEMO_MODE, false) && env.NODE_ENV !== 'production',
  demoClockEnabled: bool(env.DEMO_CLOCK_ENABLED, false) && env.NODE_ENV !== 'production',
  recognisedDepartmentDomains: (env.RECOGNISED_DEPARTMENT_DOMAINS ?? 'vadodara.example,surat.example')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean),
  storageBackend: (env.STORAGE_BACKEND ?? (env.VERCEL ? 'mongo' : 'disk')).toLowerCase() === 'mongo' ? 'mongo' : 'disk',
  storageDir: abs(env.STORAGE_DIR ?? (env.VERCEL ? '/tmp/pilotdocket-files' : '.data/files')),
  mailDir: abs(env.MAIL_DIR ?? (env.VERCEL ? '/tmp/pilotdocket-mail' : '.data/mail')),
  uploadMaxMb: Number(env.UPLOAD_MAX_MB ?? 5),
  smtpHost: env.SMTP_HOST ?? '',
  smtpPort: Number(env.SMTP_PORT ?? 587),
  smtpUser: env.SMTP_USER ?? '',
  smtpPass: env.SMTP_PASS ?? '',
  smtpFrom: env.SMTP_FROM ?? 'PilotDocket <no-reply@pilotdocket.example>',
  gemConnectorUrl: env.GEM_CONNECTOR_URL ?? '',
  startupRegistryConnectorUrl: env.STARTUP_REGISTRY_CONNECTOR_URL ?? '',
  geminiApiKey: env.GEMINI_API_KEY ?? '',
  geminiModel: env.GEMINI_MODEL ?? 'gemini-2.5-flash',
  geminiEmbeddingModel: env.GEMINI_EMBEDDING_MODEL ?? 'gemini-embedding-001',
  rateLimitMax: Number(env.RATE_LIMIT_MAX ?? 1000),
  authRateLimitMax: Number(env.AUTH_RATE_LIMIT_MAX ?? 100),
  allowDemoSeed: bool(env.ALLOW_DEMO_SEED, false),
  adminEmail: env.ADMIN_EMAIL ?? '',
  adminName: env.ADMIN_NAME ?? '',
  adminPassword: env.ADMIN_PASSWORD ?? ''
};

export const LIMITS = {
  CSV_BYTES: 2 * 1024 * 1024,
  CSV_ROWS: 2000,
  JSON_BYTES: 256 * 1024,
  EVIDENCE_BYTES: 5 * 1024 * 1024
};

export const PRODUCT = {
  name: 'PilotDocket',
  tagline: 'Put a startup solution to the test.',
  event: 'Hack-A-Throne 2027 · PS12',
  problem: 'Startup friendly public procurement mechanism that enables government departments to identify, pilot, procure and scale innovative solutions from eligible startups',
  demoNotice: 'Independent prototype · Sample data',
  supportedTruth: 'Not a government service. No real payments, signatures or registry checks.'
};
