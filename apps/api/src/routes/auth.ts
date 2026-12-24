import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { asyncHandler, err, parseBody } from '../errors.js';
import { models } from '../models.js';
import {
  authOf, clearAuthCookies, COOKIE, consumeSingleUseToken, createSession, createSingleUseToken, hashPassword,
  listWorkspaces, normaliseEmail, optionalAuth, passwordProblem, requireAuth, revokeAllUserSessions, revokeSession,
  rotateSession, verifyPassword
} from '../security.js';
import { getDemoClockInfo } from '../clock.js';
import { sendMail } from '../mail.js';
import { recordAudit } from '../audit.js';
import { runTransaction } from '../db.js';

const { User, Session, VerificationRequest, Membership, Invitation, StartupProfile, Organisation } = models;
export const authRouter = Router();

export async function mePayload(user: any, session: any) {
  const workspaces = await listWorkspaces(String(user._id));
  const active = workspaces.find((w) => w.membershipId === String(session.activeMembershipId ?? '')) ?? null;
  if (session.activeMembershipId && !active) {
    // Membership suspended or removed: clear the active workspace so permissions fail closed.
    session.activeMembershipId = null;
    await session.save();
  }
  const verification = await VerificationRequest.find({ userId: user._id }).sort({ updatedAt: -1 }).lean();
  let startupProfile = null;
  if (active?.organisationType === 'STARTUP') {
    startupProfile = await StartupProfile.findOne({ organisationId: active.organisationId }).lean();
  }
  return {
    user: {
      id: String(user._id),
      name: user.name,
      email: user.email,
      emailVerified: Boolean(user.emailVerifiedAt),
      platformAdmin: Boolean(user.platformAdmin),
      notificationPrefs: user.notificationPrefs ?? { inApp: true, email: false }
    },
    workspaces,
    activeWorkspace: active,
    verificationRequests: verification.map((v: any) => ({
      id: String(v._id), type: v.type, status: v.status, version: v.version, caseNumber: v.caseNumber,
      submittedAt: v.submittedAt, decidedAt: v.decidedAt, publicReason: v.publicReason,
      requestedCorrections: v.requestedCorrections ?? []
    })),
    startupProfile: startupProfile
      ? {
          id: String(startupProfile._id), name: startupProfile.name, status: startupProfile.status,
          identityReviewed: Boolean(startupProfile.identityReviewedAt), fieldReady: startupProfile.fieldReady,
          consentedDirectory: startupProfile.consentedDirectory, tags: startupProfile.tags
        }
      : null,
    demo: await getDemoClockInfo()
  };
}

const credentialsShape = {
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(200)
};

authRouter.post('/register', asyncHandler(async (req, res) => {
  const body = parseBody(z.object({
    path: z.enum(['startup', 'department']),
    name: z.string().trim().min(2).max(120),
    ...credentialsShape,
    passwordConfirm: z.string().optional()
  }), req.body);
  const pwProblem = passwordProblem(body.password);
  if (pwProblem) throw err.invalid(pwProblem, [{ field: 'password', message: pwProblem }]);
  if (body.passwordConfirm !== undefined && body.passwordConfirm !== body.password) {
    throw err.invalid('Passwords do not match', [{ field: 'passwordConfirm', message: 'Passwords do not match' }]);
  }
  const email = normaliseEmail(body.email);
  const existing = await User.findOne({ email });
  if (existing) throw err.conflict('EMAIL_IN_USE', 'An account with this email already exists. Sign in or reset the password.');
  const passwordHash = await hashPassword(body.password);
  const user = await User.create({ email, name: body.name.trim(), passwordHash });
  await VerificationRequest.create({
    userId: user._id,
    type: body.path === 'startup' ? 'STARTUP' : 'DEPARTMENT_OFFICER',
    status: 'DRAFT',
    data: { fullName: body.name.trim(), workEmail: email }
  });
  const raw = await createSingleUseToken(String(user._id), 'EMAIL_VERIFY', 24 * 3600 * 1000, { path: body.path });
  await sendMail({
    to: email,
    subject: 'Confirm your PilotDocket email address',
    text: `Confirm your email address for PilotDocket. The link works once and expires in 24 hours. If you did not sign up, ignore this message.`,
    link: `${config.appOrigin}/verify-email?token=${raw}`
  });
  await recordAudit({ actor: { userId: String(user._id), name: user.name, role: 'applicant' }, action: 'AUTH_REGISTER', entityType: 'User', entityId: String(user._id), afterStatus: 'EMAIL_UNVERIFIED', requestId: (req as any).requestId });
  res.status(201).json({ message: 'Account created. Check the local mail inbox for the verification link.', next: 'verify-email' });
}));

authRouter.post('/verify-email', asyncHandler(async (req, res) => {
  const body = parseBody(z.object({ token: z.string().min(10) }), req.body);
  const token = await consumeSingleUseToken(body.token, 'EMAIL_VERIFY');
  const user = await User.findById(token.userId);
  if (!user) throw err.notFound('Account not found');
  await runTransaction(async (session) => {
    if (!user.emailVerifiedAt) {
      user.emailVerifiedAt = new Date();
      await user.save({ session });
    }
    const reqDoc = await VerificationRequest.findOne({ userId: user._id, status: { $in: ['DRAFT', 'EMAIL_CONFIRMED'] } }).sort({ updatedAt: -1 }).session(session);
    if (reqDoc && reqDoc.status === 'DRAFT') {
      reqDoc.status = 'EMAIL_CONFIRMED';
      await reqDoc.save({ session });
    }
    await recordAudit({
      actor: { userId: String(user._id), name: user.name, role: 'applicant' },
      action: 'EMAIL_VERIFIED', entityType: 'User', entityId: String(user._id), afterStatus: 'EMAIL_CONFIRMED', requestId: (req as any).requestId
    }, session);
  });
  const type = token.meta?.path === 'startup' ? 'startup' : 'department';
  res.json({ verified: true, next: `/onboarding/${type}` });
}));

authRouter.post('/resend', asyncHandler(async (req, res) => {
  const body = parseBody(z.object({ email: z.string().trim().email().max(254), purpose: z.enum(['verify', 'reset']).default('verify') }), req.body);
  const email = normaliseEmail(body.email);
  const user = await User.findOne({ email });
  if (user && user.status === 'ACTIVE') {
    if (body.purpose === 'verify' && !user.emailVerifiedAt) {
      const reqDoc = await VerificationRequest.findOne({ userId: user._id }).sort({ createdAt: -1 }).lean();
      const path = reqDoc?.type === 'STARTUP' ? 'startup' : 'department';
      const raw = await createSingleUseToken(String(user._id), 'EMAIL_VERIFY', 24 * 3600 * 1000, { path });
      await sendMail({ to: email, subject: 'Confirm your PilotDocket email address', text: 'Use this single-use link within 24 hours to confirm your email.', link: `${config.appOrigin}/verify-email?token=${raw}` });
    } else if (body.purpose === 'reset') {
      const raw = await createSingleUseToken(String(user._id), 'PASSWORD_RESET', 3600 * 1000, {});
      await sendMail({ to: email, subject: 'Reset your PilotDocket password', text: 'Use this single-use link within one hour to reset your password.', link: `${config.appOrigin}/reset-password?token=${raw}` });
    }
  }
  res.json({ message: 'If that address has an account, a new link is on its way. Check the local mail inbox.' });
}));

authRouter.post('/login', asyncHandler(async (req, res) => {
  const body = parseBody(z.object(credentialsShape), req.body);
  const email = normaliseEmail(body.email);
  const user = await User.findOne({ email });
  const generic = new (await import('../errors.js')).AppError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
  if (!user) throw generic;
  if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
    throw new (await import('../errors.js')).AppError(423, 'ACCOUNT_LOCKED', 'Too many attempts. Try again later.');
  }
  const ok = await verifyPassword(user.passwordHash, body.password);
  if (!ok) {
    user.failedLogins = (user.failedLogins ?? 0) + 1;
    if (user.failedLogins >= 5) {
      user.lockedUntil = new Date(Date.now() + 15 * 60 * 1000);
      user.failedLogins = 0;
    }
    await user.save();
    throw generic;
  }
  if (user.status !== 'ACTIVE') throw new (await import('../errors.js')).AppError(403, 'ACCOUNT_UNAVAILABLE', 'This account is not active. Contact support.');
  if (!user.emailVerifiedAt) throw new (await import('../errors.js')).AppError(403, 'EMAIL_NOT_VERIFIED', 'Confirm your email address first. Check the local mail inbox or request a new link.');
  user.failedLogins = 0;
  user.lockedUntil = null;
  await user.save();
  const session = await createSession(req, res, user);
  // Open the user's first approved workspace on sign-in. Choosing a workspace never grants extra rights;
  // memberships are still approved and enforced on every request.
  const workspaces = await listWorkspaces(String(user._id));
  const first = workspaces.find((w) => !w.suspended) ?? workspaces[0];
  if (!session.activeMembershipId && first) {
    session.activeMembershipId = first.membershipId;
    await session.save();
  }
  await recordAudit({ actor: { userId: String(user._id), name: user.name, role: 'user' }, action: 'AUTH_LOGIN', entityType: 'Session', entityId: String(session._id), requestId: (req as any).requestId });
  res.json(await mePayload(user, session));
}));

authRouter.post('/refresh', asyncHandler(async (req, res) => {
  const { user, session } = await rotateSession(req, res);
  res.json(await mePayload(user, session));
}));

authRouter.post('/logout', optionalAuth, asyncHandler(async (req, res) => {
  const auth = (req as any).auth;
  if (auth?.session) {
    await revokeSession(String(auth.session._id), 'LOGOUT');
    await recordAudit({ actor: { userId: String(auth.user._id), name: auth.user.name, role: 'user' }, action: 'AUTH_LOGOUT', entityType: 'Session', entityId: String(auth.session._id), requestId: (req as any).requestId });
  }
  clearAuthCookies(res);
  res.json({ message: 'Signed out' });
}));

authRouter.post('/logout-all', requireAuth, asyncHandler(async (req, res) => {
  const auth = authOf(req);
  await revokeAllUserSessions(String(auth.user._id), 'LOGOUT_ALL');
  await recordAudit({ actor: { userId: String(auth.user._id), name: auth.user.name, role: 'user' }, action: 'AUTH_LOGOUT_ALL', entityType: 'User', entityId: String(auth.user._id), requestId: (req as any).requestId });
  clearAuthCookies(res);
  res.json({ message: 'Signed out on every device' });
}));

authRouter.post('/forgot-password', asyncHandler(async (req, res) => {
  const body = parseBody(z.object({ email: z.string().trim().email().max(254) }), req.body);
  const user = await User.findOne({ email: normaliseEmail(body.email) });
  if (user && user.status === 'ACTIVE') {
    const raw = await createSingleUseToken(String(user._id), 'PASSWORD_RESET', 3600 * 1000, {});
    await sendMail({ to: user.email, subject: 'Reset your PilotDocket password', text: 'Use this single-use link within one hour to reset your password. If you did not ask, ignore this message.', link: `${config.appOrigin}/reset-password?token=${raw}` });
  }
  res.json({ message: 'If that address has an account, a reset link is on its way. Check the local mail inbox.' });
}));

authRouter.post('/reset-password', asyncHandler(async (req, res) => {
  const body = parseBody(z.object({ token: z.string().min(10), password: z.string().min(1).max(200), passwordConfirm: z.string().optional() }), req.body);
  const problem = passwordProblem(body.password);
  if (problem) throw err.invalid(problem, [{ field: 'password', message: problem }]);
  if (body.passwordConfirm !== undefined && body.passwordConfirm !== body.password) throw err.invalid('Passwords do not match', [{ field: 'passwordConfirm', message: 'Passwords do not match' }]);
  const token = await consumeSingleUseToken(body.token, 'PASSWORD_RESET');
  const user = await User.findById(token.userId);
  if (!user) throw err.notFound('Account not found');
  user.passwordHash = await hashPassword(body.password);
  user.failedLogins = 0;
  user.lockedUntil = null;
  await user.save();
  await revokeAllUserSessions(String(user._id), 'PASSWORD_RESET');
  await recordAudit({ actor: { userId: String(user._id), name: user.name, role: 'user' }, action: 'PASSWORD_RESET', entityType: 'User', entityId: String(user._id), requestId: (req as any).requestId });
  res.json({ message: 'Password changed. Sign in with the new password.' });
}));

authRouter.post('/accept-invite', asyncHandler(async (req, res) => {
  const body = parseBody(z.object({ token: z.string().min(10), name: z.string().trim().min(2).max(120).optional(), password: z.string().max(200).optional() }), req.body);
  const token = await consumeSingleUseToken(body.token, 'INVITE');
  const invitation = await Invitation.findById(token.meta?.invitationId);
  if (!invitation) throw err.notFound('Invitation not found');
  if (invitation.status !== 'PENDING') throw err.conflict('INVITATION_USED', 'This invitation is no longer pending');
  if (invitation.expiresAt.getTime() <= Date.now()) {
    invitation.status = 'EXPIRED';
    await invitation.save();
    throw new (await import('../errors.js')).AppError(410, 'INVITATION_EXPIRED', 'This invitation has expired. Ask for a new one.');
  }
  const org = await Organisation.findById(invitation.organisationId);
  if (!org || org.status !== 'ACTIVE') throw err.conflict('ORGANISATION_INACTIVE', 'The inviting organisation is not active');
  let user = await User.findOne({ email: invitation.email });
  if (!user) {
    if (!body.name || !body.password) throw err.invalid('Create your account to accept this invitation', [{ field: 'name', message: 'Full name and password are required for a new account' }]);
    const problem = passwordProblem(body.password);
    if (problem) throw err.invalid(problem, [{ field: 'password', message: problem }]);
    user = await User.create({ email: invitation.email, name: body.name, passwordHash: await hashPassword(body.password), emailVerifiedAt: new Date() });
  } else if (!user.emailVerifiedAt) {
    user.emailVerifiedAt = new Date();
    await user.save();
  }
  await runTransaction(async (session) => {
    const inv = await Invitation.findOneAndUpdate({ _id: invitation._id, status: 'PENDING' }, { $set: { status: 'ACCEPTED', acceptedAt: new Date(), acceptedBy: user!._id } }, { new: true, session });
    if (!inv) throw err.conflict('INVITATION_USED', 'This invitation is no longer pending');
    const role = invitation.role;
    await Membership.updateOne(
      { userId: user!._id, organisationId: invitation.organisationId, role },
      { $set: { status: 'ACTIVE', approvedBy: invitation.invitedBy, approvedAt: new Date(), invitedBy: invitation.invitedBy } },
      { upsert: true, session }
    );
    await recordAudit({
      organisationId: String(invitation.organisationId),
      actor: { userId: String(user!._id), name: user!.name, role },
      action: 'INVITATION_ACCEPTED', entityType: 'Invitation', entityId: String(invitation._id),
      afterStatus: 'ACCEPTED', reason: `Scoped membership ${role} activated`, requestId: (req as any).requestId
    }, session);
  });
  res.json({ accepted: true, next: '/sign-in', message: 'Invitation accepted. Sign in to open your workspace.' });
}));

authRouter.get('/me', requireAuth, asyncHandler(async (req, res) => {
  const auth = authOf(req);
  res.json(await mePayload(auth.user, auth.session));
}));

authRouter.post('/me/workspace', requireAuth, asyncHandler(async (req, res) => {
  const body = parseBody(z.object({ membershipId: z.string().nullable() }), req.body);
  const auth = authOf(req);
  if (body.membershipId === null) {
    auth.session.activeMembershipId = null;
    await auth.session.save();
    res.json(await mePayload(auth.user, auth.session));
    return;
  }
  const membership = await Membership.findById(body.membershipId);
  if (!membership || String(membership.userId) !== String(auth.user._id)) throw err.forbidden('Workspace not found', 'WORKSPACE_NOT_FOUND');
  if (membership.status !== 'ACTIVE') throw err.forbidden('This membership is not active', 'MEMBERSHIP_INACTIVE');
  const org = await Organisation.findById(membership.organisationId);
  if (!org || org.status !== 'ACTIVE') throw err.forbidden('This organisation is not active', 'ORGANISATION_INACTIVE');
  auth.session.activeMembershipId = membership._id;
  await auth.session.save();
  await recordAudit({ organisationId: String(org._id), actor: { userId: String(auth.user._id), name: auth.user.name, role: membership.role }, action: 'WORKSPACE_SELECTED', entityType: 'Membership', entityId: String(membership._id), requestId: (req as any).requestId });
  res.json(await mePayload(auth.user, auth.session));
}));

authRouter.patch('/me', requireAuth, asyncHandler(async (req, res) => {
  const body = parseBody(z.object({
    name: z.string().trim().min(2).max(120).optional(),
    notificationPrefs: z.object({ inApp: z.boolean(), email: z.boolean() }).optional()
  }), req.body);
  const auth = authOf(req);
  if (body.name) auth.user.name = body.name;
  if (body.notificationPrefs) auth.user.notificationPrefs = body.notificationPrefs;
  await auth.user.save();
  res.json(await mePayload(auth.user, auth.session));
}));

authRouter.post('/me/password', requireAuth, asyncHandler(async (req, res) => {
  const body = parseBody(z.object({ currentPassword: z.string().min(1), newPassword: z.string().min(1).max(200), passwordConfirm: z.string().optional() }), req.body);
  const auth = authOf(req);
  const ok = await verifyPassword(auth.user.passwordHash, body.currentPassword);
  if (!ok) throw err.invalid('Current password is incorrect', [{ field: 'currentPassword', message: 'Current password is incorrect' }]);
  const problem = passwordProblem(body.newPassword);
  if (problem) throw err.invalid(problem, [{ field: 'newPassword', message: problem }]);
  if (body.passwordConfirm !== undefined && body.passwordConfirm !== body.newPassword) throw err.invalid('Passwords do not match', [{ field: 'passwordConfirm', message: 'Passwords do not match' }]);
  auth.user.passwordHash = await hashPassword(body.newPassword);
  await auth.user.save();
  await Session.updateMany({ userId: auth.user._id, _id: { $ne: auth.session._id }, revokedAt: null }, { $set: { revokedAt: new Date(), revokeReason: 'PASSWORD_CHANGED' } });
  await recordAudit({ actor: { userId: String(auth.user._id), name: auth.user.name, role: 'user' }, action: 'PASSWORD_CHANGED', entityType: 'User', entityId: String(auth.user._id), requestId: (req as any).requestId });
  res.json({ message: 'Password changed. Other sessions were signed out.' });
}));

authRouter.get('/me/sessions', requireAuth, asyncHandler(async (req, res) => {
  const auth = authOf(req);
  const sessions = await Session.find({ userId: auth.user._id, revokedAt: null, refreshExpiresAt: { $gt: new Date() } }).sort({ lastUsedAt: -1 }).lean();
  res.json({
    sessions: sessions.map((s: any) => ({
      id: String(s._id), current: String(s._id) === String(auth.session._id), userAgent: s.userAgent, ip: s.ip,
      createdAt: s.createdAt, lastUsedAt: s.lastUsedAt, expiresAt: s.refreshExpiresAt
    }))
  });
}));

authRouter.delete('/me/sessions/:id', requireAuth, asyncHandler(async (req, res) => {
  const auth = authOf(req);
  const session = await Session.findOne({ _id: req.params.id, userId: auth.user._id });
  if (!session) throw err.notFound('Session not found');
  await revokeSession(String(session._id), 'USER_REVOKED');
  if (String(session._id) === String(auth.session._id)) clearAuthCookies(res);
  res.json({ message: 'Session signed out' });
}));
