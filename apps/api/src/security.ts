import { createHash, createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import argon2 from 'argon2';
import jwt from 'jsonwebtoken';
import { config } from './config.js';
import { AppError, asyncHandler, err } from './errors.js';
import { Membership, Organisation, Session, Token, User } from './models.js';
import { logger } from './logger.js';
import { realNow } from './clock.js';

export const COOKIE = { access: 'pd_at', refresh: 'pd_rt', csrf: 'pd_csrf' } as const;

export interface AuthContext {
  user: any;
  session: any;
  membership?: any | null;
  organisation?: any | null;
  role?: string | null;
}

export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

export async function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 });
}

export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, password);
  } catch {
    return false;
  }
}

export function passwordProblem(pw: unknown): string | null {
  if (typeof pw !== 'string') return 'Enter a password';
  if (pw.length < 10) return 'Use at least 10 characters for the password';
  if (pw.length > 128) return 'The password is too long';
  return null;
}

function cookieBase() {
  return { sameSite: 'lax' as const, secure: config.cookieSecure, path: '/' };
}

export function ensureCsrfCookie(req: Request, res: Response): string {
  const existing = req.cookies?.[COOKIE.csrf];
  if (typeof existing === 'string' && existing.length >= 20) return existing;
  const token = randomToken(24);
  res.cookie(COOKIE.csrf, token, { ...cookieBase(), httpOnly: false });
  return token;
}

function signAccess(userId: string, sessionId: string): string {
  return jwt.sign({ sub: userId, sid: sessionId, typ: 'access' }, config.jwtSecret, {
    algorithm: 'HS256',
    expiresIn: config.accessTtlSeconds,
    issuer: 'pilotdocket',
    audience: 'pilotdocket-web'
  });
}

function setSessionCookies(res: Response, sessionId: string, userId: string, refreshToken: string): void {
  res.cookie(COOKIE.access, signAccess(userId, sessionId), { ...cookieBase(), httpOnly: true, maxAge: config.accessTtlSeconds * 1000 });
  res.cookie(COOKIE.refresh, `${sessionId}.${refreshToken}`, { ...cookieBase(), httpOnly: true, maxAge: config.refreshTtlDays * 86400 * 1000 });
}

export async function createSession(req: Request, res: Response, user: any): Promise<any> {
  const refreshToken = randomToken(48);
  const session = await Session.create({
    userId: user._id,
    familyId: randomUUID(),
    refreshHash: sha256(refreshToken),
    refreshExpiresAt: new Date(realNow().getTime() + config.refreshTtlDays * 86400 * 1000),
    userAgent: String(req.headers['user-agent'] ?? '').slice(0, 300),
    ip: String(req.ip ?? '').slice(0, 80)
  });
  setSessionCookies(res, String(session._id), String(user._id), refreshToken);
  ensureCsrfCookie(req, res);
  return session;
}

export async function rotateSession(req: Request, res: Response): Promise<{ session: any; user: any }> {
  const raw = req.cookies?.[COOKIE.refresh];
  if (typeof raw !== 'string' || !raw.includes('.')) throw err.unauthenticated('Session expired. Sign in again.');
  const idx = raw.indexOf('.');
  const sessionId = raw.slice(0, idx);
  const token = raw.slice(idx + 1);
  let session: any;
  try {
    session = await Session.findById(sessionId);
  } catch {
    throw err.unauthenticated('Session expired. Sign in again.');
  }
  if (!session) throw err.unauthenticated('Session expired. Sign in again.');
  const incoming = Buffer.from(sha256(token));
  const stored = Buffer.from(session.refreshHash);
  const matches = incoming.length === stored.length && timingSafeEqual(incoming, stored);
  if (!matches) {
    // Confirmed replay of an old refresh token: revoke the whole family.
    await Session.updateMany({ familyId: session.familyId, revokedAt: null }, { $set: { revokedAt: new Date(), revokeReason: 'REFRESH_REPLAY' } });
    logger.warn({ event: 'refresh_replay', sessionId: String(session._id) }, 'Refresh token replay detected; family revoked');
    throw err.unauthenticated('Session revoked. Sign in again.');
  }
  if (session.revokedAt) throw err.unauthenticated('Session revoked. Sign in again.');
  if (session.refreshExpiresAt.getTime() <= realNow().getTime()) throw err.unauthenticated('Session expired. Sign in again.');
  const user = await User.findById(session.userId);
  if (!user || user.status !== 'ACTIVE') throw err.unauthenticated('Account is not available. Contact support.');
  const nextToken = randomToken(48);
  session.refreshHash = sha256(nextToken);
  session.refreshExpiresAt = new Date(realNow().getTime() + config.refreshTtlDays * 86400 * 1000);
  session.lastUsedAt = realNow();
  await session.save();
  setSessionCookies(res, String(session._id), String(user._id), nextToken);
  ensureCsrfCookie(req, res);
  return { session, user };
}

export async function revokeSession(sessionId: string, reason: string): Promise<void> {
  await Session.updateOne({ _id: sessionId, revokedAt: null }, { $set: { revokedAt: new Date(), revokeReason: reason } });
}

export async function revokeAllUserSessions(userId: string, reason: string): Promise<void> {
  await Session.updateMany({ userId, revokedAt: null }, { $set: { revokedAt: new Date(), revokeReason: reason } });
}

export async function revokeMembershipSessions(membershipId: string, reason: string): Promise<void> {
  await Session.updateMany({ activeMembershipId: membershipId, revokedAt: null }, { $set: { revokedAt: new Date(), revokeReason: reason } });
}

export function clearAuthCookies(res: Response): void {
  res.clearCookie(COOKIE.access, { path: '/' });
  res.clearCookie(COOKIE.refresh, { path: '/' });
}

export function csrfMiddleware(req: Request, res: Response, next: NextFunction): void {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    ensureCsrfCookie(req, res);
    next();
    return;
  }
  const allowed = new Set([config.webOrigin, config.appOrigin, config.apiOrigin, ...config.extraOrigins].filter(Boolean));
  const origin = req.headers.origin;
  if (origin && !allowed.has(origin)) {
    next(new AppError(403, 'CSRF_ORIGIN', 'Request origin is not allowed'));
    return;
  }
  const hasAuthCookie = Boolean(req.cookies?.[COOKIE.access] || req.cookies?.[COOKIE.refresh]);
  if (hasAuthCookie) {
    if (!origin) {
      next(new AppError(403, 'CSRF_ORIGIN', 'Trusted Origin header is required for authenticated changes'));
      return;
    }
    const header = req.headers['x-csrf-token'];
    const cookie = req.cookies?.[COOKIE.csrf];
    if (typeof header !== 'string' || typeof cookie !== 'string' || header.length < 20 || header !== cookie) {
      next(new AppError(403, 'CSRF_TOKEN', 'CSRF token is missing or invalid. Reload and try again.'));
      return;
    }
  }
  next();
}

export const optionalAuth = asyncHandler(async (req: Request, _res: Response, next: NextFunction) => {
  const token = req.cookies?.[COOKIE.access];
  if (typeof token === 'string' && token) {
    try {
      const payload = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'], issuer: 'pilotdocket', audience: 'pilotdocket-web' }) as jwt.JwtPayload;
      if (payload.typ !== 'access' || !payload.sub || !payload.sid) throw new Error('bad token');
      const session = await Session.findById(payload.sid);
      if (session && !session.revokedAt && String(session.userId) === String(payload.sub) && session.refreshExpiresAt.getTime() > realNow().getTime()) {
        const user = await User.findById(payload.sub);
        if (user && user.status === 'ACTIVE') {
          (req as any).auth = { user, session } satisfies AuthContext;
        }
      }
    } catch {
      // Invalid or expired access token: treat as signed out. Client calls /auth/refresh.
    }
  }
  next();
});

export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  const auth = (req as any).auth as AuthContext | undefined;
  if (!auth?.user || !auth?.session) {
    next(err.unauthenticated());
    return;
  }
  next();
}

export interface WorkspaceInfo {
  membershipId: string;
  organisationId: string;
  organisationName: string;
  organisationType: string;
  role: string;
  permissions: string[];
  suspended?: boolean;
}

const ROLE_PERMISSIONS: Record<string, string[]> = {
  OFFICER: [
    'challenge:write', 'round:publish', 'round:invite', 'startup:search', 'round:select', 'pilot:manage',
    'agreement:acknowledge', 'evidence:manage', 'obligation:manage', 'clearance:manage', 'expansion:decide', 'report:read',
    'template:write', 'exports:read'
  ],
  STARTUP_MEMBER: ['profile:write', 'bid:write', 'invitation:respond', 'claim:upload', 'document:upload', 'pilot:read', 'payment:read'],
  EXPERT: ['assignment:read', 'review:write'],
  VALIDATOR: ['validation:read', 'validation:decide'],
  FINANCE: ['finance:read', 'finance:decide'],
  PLATFORM_ADMIN: ['admin:verifications', 'admin:organisations', 'admin:people', 'admin:invitations', 'admin:audit']
};

export async function listWorkspaces(userId: string): Promise<WorkspaceInfo[]> {
  const memberships = await Membership.find({ userId, status: { $ne: 'PENDING' } }).sort({ createdAt: 1 }).lean();
  const out: WorkspaceInfo[] = [];
  for (const m of memberships) {
    const org = await Organisation.findById(m.organisationId).lean();
    if (!org) continue;
    if (org.status === 'DRAFT') continue;
    out.push({
      membershipId: String(m._id),
      organisationId: String(org._id),
      organisationName: org.name,
      organisationType: org.type,
      role: m.role,
      permissions: ROLE_PERMISSIONS[m.role] ?? [],
      suspended: m.status === 'SUSPENDED' || org.status === 'SUSPENDED'
    });
  }
  return out;
}

export function requireWorkspace(roles: string[]) {
  return asyncHandler(async (req: Request, _res: Response, next: NextFunction) => {
    const auth = (req as any).auth as AuthContext | undefined;
    if (!auth?.user || !auth?.session) throw err.unauthenticated();
    if (!auth.session.activeMembershipId) throw new AppError(403, 'NO_WORKSPACE', 'Select an approved workspace first');
    const membership = await Membership.findById(auth.session.activeMembershipId);
    if (!membership || String(membership.userId) !== String(auth.user._id) || membership.status !== 'ACTIVE') {
      throw new AppError(403, 'MEMBERSHIP_INACTIVE', 'This workspace membership is not active');
    }
    if (!roles.includes(membership.role)) throw err.forbidden('Your role does not allow this action');
    const org = await Organisation.findById(membership.organisationId);
    if (!org || org.status !== 'ACTIVE') throw new AppError(403, 'ORGANISATION_INACTIVE', 'This organisation is not active');
    auth.membership = membership;
    auth.organisation = org;
    auth.role = membership.role;
    next();
  });
}

export function requirePlatformAdmin(req: Request, _res: Response, next: NextFunction): void {
  const auth = (req as any).auth as AuthContext | undefined;
  if (!auth?.user || !auth?.session) {
    next(err.unauthenticated());
    return;
  }
  if (!auth.user.platformAdmin || auth.user.status !== 'ACTIVE') {
    next(err.forbidden('Platform administrator access is required'));
    return;
  }
  next();
}

export function authOf(req: Request): AuthContext {
  const auth = (req as any).auth as AuthContext | undefined;
  if (!auth?.user) throw err.unauthenticated();
  return auth;
}

export function workspaceOf(req: Request): AuthContext & { membership: any; organisation: any; role: string } {
  const auth = authOf(req);
  if (!auth.membership || !auth.organisation || !auth.role) throw new AppError(403, 'NO_WORKSPACE', 'Select an approved workspace first');
  return auth as AuthContext & { membership: any; organisation: any; role: string };
}

export const EMAIL_LINK_TTL_MS = 24 * 3600 * 1000;
export const EMAIL_OTP_TTL_MS = 10 * 60 * 1000;
export const EMAIL_OTP_MAX_ATTEMPTS = 5;
export const EMAIL_RESEND_COOLDOWN_MS = 60 * 1000;

export function generateNumericOtp(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, '0');
}

export function hashOtp(userId: string, otp: string): string {
  return createHmac('sha256', config.jwtSecret).update(`EMAIL_VERIFY_OTP:${userId}:${otp}`).digest('hex');
}

export function verifyOtpHash(expectedHash: string, userId: string, otp: string): boolean {
  const actual = Buffer.from(hashOtp(userId, otp), 'hex');
  const expected = Buffer.from(expectedHash, 'hex');
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}

export async function createEmailVerificationChallenge(userId: string, path: 'startup' | 'department'): Promise<{
  rawToken: string;
  otp: string;
  otpExpiresAt: Date;
  otpExpiresInSeconds: number;
  resendCooldownSeconds: number;
}> {
  const now = realNow();
  const rawToken = randomToken(32);
  const otp = generateNumericOtp();
  const otpExpiresAt = new Date(now.getTime() + EMAIL_OTP_TTL_MS);
  // Invalidate any older pending link or OTP for this user before issuing a new challenge.
  await Token.updateMany(
    { userId, purpose: 'EMAIL_VERIFY', usedAt: null },
    { $set: { usedAt: now, otpHash: null, otpExpiresAt: null } }
  );
  await Token.create({
    userId,
    purpose: 'EMAIL_VERIFY',
    tokenHash: sha256(rawToken),
    expiresAt: new Date(now.getTime() + EMAIL_LINK_TTL_MS),
    otpHash: hashOtp(userId, otp),
    otpExpiresAt,
    otpAttempts: 0,
    otpMaxAttempts: EMAIL_OTP_MAX_ATTEMPTS,
    meta: { path }
  });
  return {
    rawToken,
    otp,
    otpExpiresAt,
    otpExpiresInSeconds: Math.floor(EMAIL_OTP_TTL_MS / 1000),
    resendCooldownSeconds: Math.floor(EMAIL_RESEND_COOLDOWN_MS / 1000)
  };
}

export async function getEmailResendCooldownSeconds(userId: string): Promise<number> {
  const latest = await Token.findOne({ userId, purpose: 'EMAIL_VERIFY' }).sort({ createdAt: -1 }).lean();
  if (!latest?.createdAt) return 0;
  const elapsedMs = realNow().getTime() - new Date(latest.createdAt).getTime();
  if (elapsedMs >= EMAIL_RESEND_COOLDOWN_MS) return 0;
  return Math.max(1, Math.ceil((EMAIL_RESEND_COOLDOWN_MS - elapsedMs) / 1000));
}

export async function consumeEmailVerifyOtp(userId: string, otp: string) {
  const now = realNow();
  const token = await Token.findOne({ userId, purpose: 'EMAIL_VERIFY', usedAt: null }).sort({ createdAt: -1 });
  if (!token) {
    throw new AppError(400, 'OTP_INVALID', 'No active verification code found. Request a new code.');
  }
  const maxAttempts = token.otpMaxAttempts ?? EMAIL_OTP_MAX_ATTEMPTS;
  if ((token.otpAttempts ?? 0) >= maxAttempts) {
    throw new AppError(429, 'OTP_LOCKED', 'Too many incorrect attempts. Request a new code.', undefined, { attemptsRemaining: 0 });
  }
  if (!token.otpHash) {
    throw new AppError(400, 'OTP_INVALID', 'No active verification code found. Request a new code.');
  }
  if (token.otpExpiresAt && token.otpExpiresAt.getTime() <= now.getTime()) {
    throw new AppError(410, 'OTP_EXPIRED', 'This verification code has expired. Request a new code.');
  }
  if (!verifyOtpHash(token.otpHash, userId, otp)) {
    const updated = await Token.findOneAndUpdate(
      { _id: token._id, usedAt: null, otpHash: { $ne: null } },
      { $inc: { otpAttempts: 1 } },
      { new: true }
    );
    if (!updated) {
      throw new AppError(400, 'OTP_INVALID', 'This verification code is no longer active. Request a new code.');
    }
    const attemptsRemaining = Math.max(0, maxAttempts - (updated.otpAttempts ?? 0));
    if (attemptsRemaining === 0) {
      await Token.updateOne({ _id: token._id, otpAttempts: { $gte: maxAttempts } }, { $set: { otpHash: null } });
      throw new AppError(429, 'OTP_LOCKED', 'Too many incorrect attempts. Request a new code.', undefined, { attemptsRemaining: 0 });
    }
    throw new AppError(
      400,
      'OTP_INVALID',
      `Incorrect code. ${attemptsRemaining} attempt${attemptsRemaining === 1 ? '' : 's'} remaining.`,
      undefined,
      { attemptsRemaining }
    );
  }
  const consumed = await Token.findOneAndUpdate(
    {
      _id: token._id,
      usedAt: null,
      otpHash: token.otpHash,
      otpAttempts: { $lt: maxAttempts },
      otpExpiresAt: { $gt: now }
    },
    { $set: { usedAt: now, otpHash: null } },
    { new: true }
  );
  if (!consumed) {
    throw new AppError(409, 'OTP_INVALID', 'This verification code was already used, expired, or replaced. Request a new code.');
  }
  await Token.updateMany(
    { userId, purpose: 'EMAIL_VERIFY', usedAt: null },
    { $set: { usedAt: now, otpHash: null } }
  );
  return consumed;
}

export async function createSingleUseToken(userId: string, purpose: 'EMAIL_VERIFY' | 'PASSWORD_RESET' | 'INVITE', ttlMs: number, meta: Record<string, any> = {}): Promise<string> {
  const raw = randomToken(32);
  await Token.create({ userId, purpose, tokenHash: sha256(raw), expiresAt: new Date(realNow().getTime() + ttlMs), meta });
  return raw;
}

export async function consumeSingleUseToken(raw: string, purpose: 'EMAIL_VERIFY' | 'PASSWORD_RESET' | 'INVITE') {
  if (typeof raw !== 'string' || raw.length < 16) throw new AppError(400, 'TOKEN_INVALID', 'This link is not valid');
  const hash = sha256(raw);
  const token = await Token.findOne({ tokenHash: hash, purpose });
  if (!token) throw new AppError(400, 'TOKEN_INVALID', 'This link is not valid');
  if (token.usedAt) throw new AppError(410, 'TOKEN_USED', 'This link was already used');
  if (token.expiresAt.getTime() <= realNow().getTime()) throw new AppError(410, 'TOKEN_EXPIRED', 'This link has expired');
  const updated = await Token.findOneAndUpdate(
    { _id: token._id, usedAt: null, expiresAt: { $gt: realNow() } },
    { $set: { usedAt: realNow() } },
    { new: true }
  );
  if (!updated) throw new AppError(410, 'TOKEN_USED', 'This link was already used or expired');
  return updated;
}

export function normaliseEmail(value: string): string {
  return String(value ?? '').trim().toLowerCase();
}

export function isSafeInternalPath(p: unknown): p is string {
  return typeof p === 'string' && p.startsWith('/') && !p.startsWith('//') && !/[\r\n]/.test(p) && p.length <= 300;
}
