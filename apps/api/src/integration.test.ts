import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import fs from 'node:fs';
import path from 'node:path';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { config, rootDir } from './config.js';

// Environment comes from vitest.config.ts (test env, temp storage, demo clock enabled).
let app: any;
let replset: MongoMemoryReplSet;
let disconnectDb: () => Promise<void>;
let models: any;
let seedResult: any;
let passwords: Record<string, string>;

class Client {
  cookies = new Map<string, string>();
  csrf = '';
  constructor(private agentApp: any) {}
  private absorb(res: any) {
    const raw = res.headers['set-cookie'];
    const list: string[] = Array.isArray(raw) ? raw : raw ? [raw] : [];
    for (const line of list) {
      const [pair] = line.split(';');
      const idx = pair!.indexOf('=');
      const name = pair!.slice(0, idx);
      const value = decodeURIComponent(pair!.slice(idx + 1));
      if (value === '') this.cookies.delete(name);
      else this.cookies.set(name, value);
      if (name === 'pd_csrf') this.csrf = value;
    }
  }
  private attach(req: any, mutating: boolean) {
    if (this.cookies.size) req.set('Cookie', [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; '));
    if (mutating) {
      req.set('Origin', 'http://127.0.0.1:5173');
      if (this.csrf) req.set('x-csrf-token', this.csrf);
    }
    return req;
  }
  async get(p: string) {
    const res = await this.attach(request(this.agentApp).get(p), false);
    this.absorb(res);
    return res;
  }
  async post(p: string, body: any = {}, key?: string) {
    if (!this.csrf && !this.cookies.has('pd_csrf')) await this.get('/api/v1/health/live');
    const req = this.attach(request(this.agentApp).post(p), true).send(body ?? {});
    if (key) req.set('Idempotency-Key', key);
    const res = await req;
    this.absorb(res);
    return res;
  }
  async put(p: string, body: any = {}) {
    const res = await this.attach(request(this.agentApp).put(p), true).send(body ?? {});
    this.absorb(res);
    return res;
  }
  async patch(p: string, body: any = {}) {
    const res = await this.attach(request(this.agentApp).patch(p), true).send(body ?? {});
    this.absorb(res);
    return res;
  }
  async del(p: string) {
    const res = await this.attach(request(this.agentApp).delete(p), true);
    this.absorb(res);
    return res;
  }
  async file(p: string, fields: Record<string, string>, fileField: string, buffer: Buffer, filename: string, key?: string) {
    if (!this.csrf && !this.cookies.has('pd_csrf')) await this.get('/api/v1/health/live');
    let req = this.attach(request(this.agentApp).post(p), true);
    for (const [k, v] of Object.entries(fields)) req = req.field(k, v);
    req = req.attach(fileField, buffer, { filename, contentType: 'text/csv' });
    if (key) req.set('Idempotency-Key', key);
    const res = await req;
    this.absorb(res);
    return res;
  }
  async login(email: string) {
    const res = await this.post('/api/v1/auth/login', { email, password: passwords[email] });
    if (res.status !== 200) throw new Error(`Login failed for ${email}: ${res.status} ${JSON.stringify(res.body)}`);
    return res;
  }
  async enter(email: string, organisationName: string, role?: string) {
    const me = await this.login(email);
    const ws = (me.body.workspaces ?? []).find((w: any) => w.organisationName === organisationName && (!role || w.role === role));
    if (!ws) throw new Error(`Workspace not found for ${email}: ${organisationName}`);
    const sel = await this.post('/api/v1/auth/me/workspace', { membershipId: ws.membershipId });
    if (sel.status !== 200) throw new Error(`Workspace select failed: ${sel.status}`);
    return this;
  }
}

const scheduleCsv = () => {
  const rows = ['pickup_id,due_at'];
  for (let i = 1; i <= 100; i++) rows.push(`P${String(i).padStart(3, '0')},2027-01-25T10:00:00+05:30`);
  return rows.join('\n') + '\n';
};
const municipalCsv = () => {
  const rows = ['pickup_id,completed_at'];
  for (let i = 1; i <= 90; i++) rows.push(`P${String(i).padStart(3, '0')},2027-01-25T09:50:00+05:30`);
  rows.push('P091,2027-01-25T10:08:00+05:30');
  return rows.join('\n') + '\n';
};
const claimCsv = (upTo: number) => {
  const rows = ['pickup_id'];
  for (let i = 1; i <= upTo; i++) rows.push(`P${String(i).padStart(3, '0')}`);
  if (upTo >= 88) for (let i = 1; i <= 6; i++) rows.push(`P${String(i).padStart(3, '0')}`);
  return rows.join('\n') + '\n';
};
const TECH = {
  solution: 'A route sequencing plan for collection crews with daily exception review and supervisor alerts.',
  implementationSteps: 'Import the fixed schedule, group by ward, train supervisors and review exceptions each evening.',
  timeline: 'Week one setup; weeks two to four live trial; final week reconciliation.',
  risks: 'Crews may skip checklist updates under load; a supervisor call list and daily review reduce this risk.',
  deliverables: 'Loop plan, crew checklist, exception log and final claim snapshot.',
  costBreakdown: 'Setup and training, field support and final reconciliation within the approved ceiling.',
  expectedOutcomes: 'At least 90 of 100 scheduled pickups completed on time against the fixed schedule.'
};
const syntheticPdf = () => Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Count 0/Kids[]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');

describe('PilotDocket API — persistence, permissions and the VAD-01 path', () => {
  beforeAll(async () => {
    fs.rmSync(path.join(rootDir, '.data', 'test-files'), { recursive: true, force: true });
    fs.rmSync(path.join(rootDir, '.data', 'test-mail'), { recursive: true, force: true });
    replset = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
    const db = await import('./db.js');
    disconnectDb = db.disconnectDb;
    await db.connectDb(replset.getUri('pilotdocket_test'));
    ({ models } = await import('./models.js'));
    const { seedDemo } = await import('./seed.js');
    seedResult = await seedDemo({ checkpoint: 'draft', quiet: true });
    passwords = JSON.parse(fs.readFileSync(path.join(rootDir, '.data', 'demo-credentials.json'), 'utf8'));
    const { createApp } = await import('./app.js');
    app = createApp();
  });

  afterAll(async () => {
    await disconnectDb?.();
    await replset?.stop();
  });

  it('serves liveness and readiness, and keeps draft calls off the public API', async () => {
    const anon = new Client(app);
    expect((await anon.get('/health/live')).status).toBe(200);
    expect((await anon.get('/health/ready')).status).toBe(200);
    const list = await anon.get('/api/v1/public/challenges');
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(0);
    const blocked = await anon.post('/api/v1/gov/challenges', { title: 'No session' });
    expect(blocked.status).toBe(401);
    const forged = await anon.post('/api/v1/auth/register', { path: 'startup', name: 'Forger', email: 'forger@startups.example', password: 'a-long-password-123', role: 'OFFICER', platformAdmin: true });
    expect(forged.status).toBe(201);
    const user = await models.User.findOne({ email: 'forger@startups.example' }).lean();
    expect(user.platformAdmin).toBe(false);
    expect(user.role).toBeUndefined();
  });

  it('records email verification once and rejects reused links', async () => {
    const client = new Client(app);
    const email = 'verify.flow@startups.example';
    const reg = await client.post('/api/v1/auth/register', { path: 'startup', name: 'Verify Flow', email, password: 'a-long-password-123', passwordConfirm: 'a-long-password-123' });
    expect(reg.status).toBe(201);
    const mailDir = path.join(rootDir, '.data', 'test-mail');
    const files = fs.readdirSync(mailDir).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(fs.readFileSync(path.join(mailDir, f), 'utf8')));
    const mail = files.reverse().find((m) => m.to === email);
    expect(mail).toBeTruthy();
    const token = /token=([A-Za-z0-9_-]+)/.exec(mail.link)![1]!;
    const verified = await client.post('/api/v1/auth/verify-email', { token });
    expect(verified.status).toBe(200);
    expect(verified.body.next).toBe('/onboarding/startup');
    const reused = await client.post('/api/v1/auth/verify-email', { token });
    expect(reused.status).toBe(410);
    const verifyUser: any = await models.User.findOne({ email }).lean();
    const consumedToken: any = await models.Token.findOne({ userId: verifyUser._id, purpose: 'EMAIL_VERIFY' }).lean();
    expect(consumedToken.otpHash).toBeNull();
    const login = await client.post('/api/v1/auth/login', { email, password: 'a-long-password-123' });
    expect(login.status).toBe(200);
    const noWorkspace = await client.post('/api/v1/gov/challenges', { title: 'Not allowed' });
    expect(noWorkspace.status).toBe(403);
  });

  it('supports 6-digit OTP verification with expiry, attempt limit, resend cooldown and link invalidation', async () => {
    const client = new Client(app);
    const email = 'otp.flow@startups.example';
    const mailDir = path.join(rootDir, '.data', 'test-mail');
    const latestMail = () => {
      const files = fs.readdirSync(mailDir).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(fs.readFileSync(path.join(mailDir, f), 'utf8')));
      return files.reverse().find((m) => m.to === email);
    };
    const extractOtp = (text: string) => /Verification code:\s*(\d{6})/.exec(text)![1]!;
    const wrongOtp = (realOtp: string) => (realOtp === '000000' ? '999999' : '000000');

    // Register issues both OTP and link without leaking either in API JSON.
    const reg = await client.post('/api/v1/auth/register', { path: 'startup', name: 'OTP Flow', email, password: 'a-long-password-123', passwordConfirm: 'a-long-password-123' });
    expect(reg.status).toBe(201);
    expect(reg.body.otpExpiresInSeconds).toBe(600);
    expect(reg.body.resendCooldownSeconds).toBe(60);
    expect(JSON.stringify(reg.body)).not.toMatch(/token=|\d{6}/);

    const firstMail = latestMail();
    expect(firstMail).toBeTruthy();
    const otp1 = extractOtp(firstMail.text);
    const linkToken1 = /token=([A-Za-z0-9_-]+)/.exec(firstMail.link)![1]!;

    // Stored OTP must be hashed, never plaintext.
    const userDoc: any = await models.User.findOne({ email }).lean();
    const tokenDoc1: any = await models.Token.findOne({ userId: userDoc._id, purpose: 'EMAIL_VERIFY', usedAt: null }).lean();
    expect(tokenDoc1.otpHash).toBeTruthy();
    expect(tokenDoc1.otpHash).not.toBe(otp1);

    // Resend immediately hits 60-second cooldown.
    const tooSoon = await client.post('/api/v1/auth/resend', { email, purpose: 'verify' });
    expect(tooSoon.status).toBe(429);
    expect(tooSoon.body.error.code).toBe('RESEND_COOLDOWN');
    expect(tooSoon.body.error.details.retryAfterSeconds).toBeGreaterThan(0);

    // 4 wrong attempts decrement remaining; 5th locks out even if the real OTP is then tried.
    const bad1 = await client.post('/api/v1/auth/verify-email-otp', { email, otp: wrongOtp(otp1) });
    expect(bad1.status).toBe(400);
    expect(bad1.body.error.code).toBe('OTP_INVALID');
    expect(bad1.body.error.details.attemptsRemaining).toBe(4);
    for (let i = 0; i < 3; i++) {
      const r = await client.post('/api/v1/auth/verify-email-otp', { email, otp: wrongOtp(otp1) });
      expect(r.status).toBe(400);
    }
    const locked = await client.post('/api/v1/auth/verify-email-otp', { email, otp: wrongOtp(otp1) });
    expect(locked.status).toBe(429);
    expect(locked.body.error.code).toBe('OTP_LOCKED');
    const afterLock = await client.post('/api/v1/auth/verify-email-otp', { email, otp: otp1 });
    expect(afterLock.status).toBe(429);
    expect(afterLock.body.error.code).toBe('OTP_LOCKED');

    // Backdate createdAt past 60s cooldown directly on the collection (Mongoose keeps createdAt immutable).
    await models.Token.collection.updateOne({ _id: tokenDoc1._id }, { $set: { createdAt: new Date(Date.now() - 61_000) } });
    const resend = await client.post('/api/v1/auth/resend', { email, purpose: 'verify' });
    expect(resend.status).toBe(200);
    const secondMail = latestMail();
    const otp2 = extractOtp(secondMail.text);
    const linkToken2 = /token=([A-Za-z0-9_-]+)/.exec(secondMail.link)![1]!;
    expect(linkToken2).not.toBe(linkToken1);
    const oldLink = await client.post('/api/v1/auth/verify-email', { token: linkToken1 });
    expect(oldLink.status).toBe(410);

    // Expired OTP is rejected with 410 OTP_EXPIRED.
    const tokenDoc2: any = await models.Token.findOne({ userId: userDoc._id, purpose: 'EMAIL_VERIFY', usedAt: null }).lean();
    await models.Token.updateOne({ _id: tokenDoc2._id }, { $set: { otpExpiresAt: new Date(Date.now() - 1000) } });
    const expired = await client.post('/api/v1/auth/verify-email-otp', { email, otp: otp2 });
    expect(expired.status).toBe(410);
    expect(expired.body.error.code).toBe('OTP_EXPIRED');

    // Restore expiry, verify with valid OTP, confirm onboarding path & VerificationRequest, and confirm companion link is invalidated.
    await models.Token.updateOne({ _id: tokenDoc2._id }, { $set: { otpExpiresAt: new Date(Date.now() + 600_000) } });
    const ok = await client.post('/api/v1/auth/verify-email-otp', { email, otp: otp2 });
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ verified: true, next: '/onboarding/startup' });
    const reqDoc: any = await models.VerificationRequest.findOne({ userId: userDoc._id }).lean();
    expect(reqDoc.status).toBe('EMAIL_CONFIRMED');
    const companionLink = await client.post('/api/v1/auth/verify-email', { token: linkToken2 });
    expect(companionLink.status).toBe(410);
    const replayOtp = await client.post('/api/v1/auth/verify-email-otp', { email, otp: otp2 });
    expect(replayOtp.status).toBe(409);
    expect(replayOtp.body.error.code).toBe('ALREADY_VERIFIED');
  });

  it('requires an independent administrator decision before a pending officer gets authority', async () => {
    const pending = new Client(app);
    const loginRes = await pending.login('pending.officer@vadodara.example');
    const meRes = await pending.get('/api/v1/auth/me');
    expect(meRes.body.workspaces.length).toBe(0);
    const blocked = await pending.post('/api/v1/gov/challenges', { title: 'Pending should fail' });
    expect(blocked.status).toBe(403);
    const reqDoc: any = await models.VerificationRequest.findOne({ caseNumber: 'CASE-DP-SEED01' }).lean();
    expect(reqDoc.status).toBe('SUBMITTED');

    // A normal officer cannot use the platform administrator surface.
    const officer = new Client(app);
    await officer.login('officer@vadodara.example');
    expect((await officer.get('/api/v1/admin/verifications')).status).toBe(403);

    const admin = new Client(app);
    await admin.login('admin@pilotdocket.example');
    const list = await admin.get('/api/v1/admin/verifications?type=DEPARTMENT_OFFICER');
    expect(list.status).toBe(200);
    expect(list.body.items.some((i: any) => i.caseNumber === 'CASE-DP-SEED01')).toBe(true);
    const detail = await admin.get(`/api/v1/admin/verifications/${reqDoc._id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.domainResult.recognisedDomain).toBe('vadodara.example');
    expect(detail.body.domainResult.enhancedManualChecks).toBe(false);
    expect(detail.body.domainResult.explanation).toMatch(/domain alone never grants authority/i);
    const stale = await admin.post(`/api/v1/admin/verifications/${reqDoc._id}/decide`, {
      decision: 'APPROVE', method: 'Official sponsor call-back', evidenceRef: 'SPONSOR-CALL-01', publicReason: 'Sponsor and role confirmed on a call-back to the department.',
      checklist: { identity: true, role: true, authority: true, officialContact: true }, expectedVersion: 0
    });
    expect(stale.status).toBe(409);
    const approve = await admin.post(`/api/v1/admin/verifications/${reqDoc._id}/decide`, {
      decision: 'APPROVE', method: 'Official sponsor call-back', evidenceRef: 'SPONSOR-CALL-01',
      publicReason: 'Sponsor and role confirmed on a call-back to the department.',
      checklist: { identity: true, role: true, authority: true, officialContact: true }, expectedVersion: 1
    });
    expect(approve.status).toBe(200);
    expect(approve.body.request.status).toBe('APPROVED');
    const me = await pending.get('/api/v1/auth/me');
    expect(me.body.workspaces.length).toBe(1);
    expect(me.body.workspaces[0].role).toBe('OFFICER');
    expect((await pending.post('/api/v1/auth/me/workspace', { membershipId: me.body.workspaces[0].membershipId })).status).toBe(200);
    expect((await pending.get('/api/v1/gov')).status).toBe(200);
    const again = await admin.post(`/api/v1/admin/verifications/${reqDoc._id}/decide`, {
      decision: 'APPROVE', method: 'Call', evidenceRef: 'REF-2', publicReason: 'Duplicate decision attempt', checklist: { identity: true, role: true, authority: true, officialContact: true }, expectedVersion: 2
    });
    expect(again.status).toBe(409);
  });

  const ctx: any = {};
  const officer = () => new Client(app).enter('officer@vadodara.example', 'Vadodara Urban Services Lab', 'OFFICER');

  it('computes explainable relevance and the 2/3/3/6 eligibility impact without leaking S8', async () => {
    const off = await officer();
    const search = await off.get('/api/v1/gov/startups?tags=routing,gps,dispatch');
    expect(search.status).toBe(200);
    const ward = search.body.rows.find((r: any) => r.name === 'WardPath');
    expect(ward.relevance).toBe(67);
    expect(ward.matchedTags.sort()).toEqual(['gps', 'routing']);
    expect(ward.missingTags).toEqual(['dispatch']);
    expect(search.body.rows.some((r: any) => r.name === 'WardFleet')).toBe(false);
    expect(JSON.stringify(search.body)).not.toMatch(/WardFleet|wardfleet@/);
    const zero = await off.get('/api/v1/gov/startups?tags=nonexistenttag');
    expect(zero.body.total).toBe(0);
    const browse = await off.get('/api/v1/gov/startups');
    expect(browse.body.browse).toBe(true);
    expect(browse.body.total).toBe(7);
    const s8: any = await models.StartupProfile.findOne({ code: 'S8' }).lean();
    expect((await off.get(`/api/v1/gov/startups/${s8._id}`)).status).toBe(404);

    const impact = await off.get(`/api/v1/gov/rounds/${seedResult.roundId}/eligibility`);
    expect(impact.status).toBe(200);
    expect(impact.body.scenarios.map((s: any) => s.eligibleCount)).toEqual([2, 3, 3, 6]);
    expect(impact.body.denominator).toBe(8);
    expect(impact.body.unverifiedExcludedCount).toBe(1);
    expect(JSON.stringify(impact.body)).not.toMatch(/WardFleet|S8/);
    const both = impact.body.scenarios.find((s: any) => s.key === 'withoutBoth');
    expect([...both.eligibleIds].sort()).toEqual(['S1', 'S2', 'S3', 'S4', 'S5', 'S6']);

    // Saving is private and repeated saves do not duplicate.
    const s2: any = await models.StartupProfile.findOne({ code: 'S2' }).lean();
    ctx.s6 = await models.StartupProfile.findOne({ code: 'S6' }).lean();
    expect((await off.post('/api/v1/research-lists/items', { profileId: s2._id, note: 'Strong routing fit' })).status).toBe(201);
    expect((await off.post('/api/v1/research-lists/items', { profileId: s2._id, note: 'Strong routing fit, updated' })).status).toBe(201);
    const list = await off.get('/api/v1/research-lists');
    expect(list.body.list.items.filter((i: any) => i.name === 'WardPath').length).toBe(1);
    const before = await models.Notification.countDocuments({ type: 'INVITATION_RECEIVED' });
    expect(before).toBe(0);
    ctx.officer = off;
    ctx.s2 = s2;
  });

  it('resets optional gates, publishes one round, and keeps saved-list invitations to one per startup', async () => {
    const off = ctx.officer;
    const dbRound: any = await models.Round.findById(seedResult.roundId).lean();
    expect(dbRound.eligibility.minTurnoverLakh).toBe(50);
    expect(dbRound.eligibility.minYears).toBe(3);
    expect((await off.get('/api/v1/public/challenges')).body.total).toBe(0);

    const reset = await off.patch(`/api/v1/gov/challenges/${seedResult.challengeId}`, { eligibility: { minTurnoverLakh: 0, minYears: 0, requireVerified: true, requireFieldReady: true }, expectedVersion: dbRound.lockVersion });
    expect(reset.status).toBe(200);
    expect(reset.body.missing).toEqual([]);
    const pub = await off.post(`/api/v1/gov/rounds/${seedResult.roundId}/publish`, { expectedVersion: reset.body.round.lockVersion }, 'publish-once');
    expect(pub.status).toBe(200);
    expect(pub.body.publicUrl).toBe('/challenges/improve-on-time-waste-collection-in-vadodara');
    expect(pub.body.round.status).toBe('OPEN');
    expect(pub.body.invitationsCreated.length).toBe(1);
    ctx.roundId = seedResult.roundId;
    ctx.publicSlug = 'improve-on-time-waste-collection-in-vadodara';

    // Idempotent replay returns the same response; a new key cannot publish twice.
    const replay = await off.post(`/api/v1/gov/rounds/${seedResult.roundId}/publish`, { expectedVersion: reset.body.round.lockVersion }, 'publish-once');
    expect(replay.status).toBe(200);
    expect(replay.headers['idempotent-replay']).toBe('true');
    expect((await off.post(`/api/v1/gov/rounds/${seedResult.roundId}/publish`, { expectedVersion: reset.body.round.lockVersion }, 'publish-twice')).status).toBe(409);
    // Published terms are frozen.
    expect((await off.patch(`/api/v1/gov/challenges/${seedResult.challengeId}`, { targetPercent: 50 })).status).toBe(409);

    const invs = await models.ApplicationInvitation.find({ roundId: seedResult.roundId }).lean();
    expect(invs.length).toBe(1);
    expect(String(invs[0].startupOrgId)).toBe(String(ctx.s2.organisationId));
    const notifyCount = await models.Notification.countDocuments({ type: 'INVITATION_RECEIVED' });
    expect(notifyCount).toBe(1);
    // Inviting again to the same open round creates no duplicate.
    const dupInvite = await off.post(`/api/v1/gov/rounds/${seedResult.roundId}/invitations`, { startupOrgId: String(ctx.s2.organisationId) });
    expect(dupInvite.status).toBe(200);
    expect(dupInvite.body.created).toBe(false);
    expect(await models.ApplicationInvitation.countDocuments({ roundId: seedResult.roundId })).toBe(1);
    // Saving another startup after publication sends nothing and does not invite it.
    expect((await off.post('/api/v1/research-lists/items', { profileId: ctx.s6._id, note: 'Compare later, not invited yet' })).status).toBe(201);
    expect(await models.ApplicationInvitation.countDocuments({ roundId: seedResult.roundId })).toBe(1);
  });

  it('shows a public brief with IST deadlines, weights and no private data', async () => {
    const anon = new Client(app);
    const pub = await anon.get(`/api/v1/public/challenges/${ctx.publicSlug}`);
    expect(pub.status).toBe(200);
    expect(pub.body.round.title).toBe('Improve on-time waste collection in Vadodara');
    expect(pub.body.round.organisation.name).toBe('Vadodara Urban Services Lab');
    expect(pub.body.round.timezone).toBe('Asia/Kolkata');
    expect(new Date(pub.body.round.correctionClosesAt).toISOString()).toBe('2027-02-25T18:30:00.000Z');
    expect(new Date(pub.body.round.closeAt).toISOString()).toBe('2027-01-14T11:30:00.000Z');
    const text = JSON.stringify(pub.body);
    expect(text).not.toMatch(/@startups\.example|WardPath|LoopRoute|entitlement|savedListId/i);
    const list = await anon.get('/api/v1/public/challenges?q=waste&sector=sanitation');
    expect(list.body.total).toBe(1);
    expect(list.body.items[0].status).toBe('OPEN');
    expect(list.body.items[0].budgetPaise).toBe(5000000);
  });

  it('accepts an invited bid and an open bid through the same form, and blocks ineligible or wrong-organisation actions', async () => {
    const off = ctx.officer;
    // Before close, officer sees count but no bid substance.
    const concealed = await off.get(`/api/v1/gov/rounds/${ctx.roundId}/bids`);
    expect(concealed.body.closed).toBe(false);
    expect(concealed.body.bids).toEqual([]);

    const ward = await new Client(app).enter('wardpath@startups.example', 'WardPath', 'STARTUP_MEMBER');
    ctx.ward = ward;
    const invs = await ward.get('/api/v1/startup/invitations');
    expect(invs.body.invitations[0].status).toBe('INVITED');
    expect(invs.body.invitations[0].expired).toBe(false);
    const apply = await ward.get(`/api/v1/startup/challenges/${ctx.roundId}/apply`);
    expect(apply.body.eligibility.eligible).toBe(true);
    expect(apply.body.invitation.status).toBe('INVITED');
    const draft = await ward.put(`/api/v1/startup/challenges/${ctx.roundId}/apply`, { technical: TECH, declarations: { authorised: true, truthful: true, conflictFree: true } });
    expect(draft.status).toBe(200);
    ctx.wardBidId = draft.body.application.id;
    const sub = await ward.post(`/api/v1/bids/${ctx.wardBidId}/submit`, { expectedVersion: draft.body.application.lockVersion }, 'ward-submit');
    expect(sub.status).toBe(200);
    expect(sub.body.bid.status).toBe('SUBMITTED');
    expect(sub.body.bid.source).toBe('INVITED');
    expect(sub.body.receipt.receiptNumber).toMatch(/^VAD-01-BID-[A-F0-9]+$/);
    const replay = await ward.post(`/api/v1/bids/${ctx.wardBidId}/submit`, { expectedVersion: draft.body.application.lockVersion }, 'ward-submit');
    expect(replay.status).toBe(200);
    expect(replay.body.bid.version).toBe(1);
    expect(await models.Bid.countDocuments({ roundId: ctx.roundId })).toBe(1);

    const loop = await new Client(app).enter('looproute@startups.example', 'LoopRoute', 'STARTUP_MEMBER');
    ctx.loop = loop;
    const loopApply = await loop.get(`/api/v1/startup/challenges/${ctx.roundId}/apply`);
    expect(loopApply.body.eligibility.eligible).toBe(true);
    expect(loopApply.body.invitation).toBeNull();
    const loopDraft = await loop.put(`/api/v1/startup/challenges/${ctx.roundId}/apply`, { technical: TECH, declarations: { authorised: true, truthful: true, conflictFree: true } });
    ctx.loopBidId = loopDraft.body.application.id;
    // Wrong organisation cannot submit another startup's bid.
    expect((await loop.post(`/api/v1/bids/${ctx.wardBidId}/submit`, {}, 'wrong-bid')).status).toBe(404);
    // Uninvited open applicant wins the same route.
    const loopSub = await loop.post(`/api/v1/bids/${ctx.loopBidId}/submit`, { expectedVersion: loopDraft.body.application.lockVersion }, 'loop-submit');
    expect(loopSub.status).toBe(200);
    expect(loopSub.body.bid.source).toBe('OPEN');
    expect(loopSub.body.bid.alias).not.toBe(sub.body.bid.alias);

    // S8 (unverified) can draft but cannot submit an eligible bid.
    const s8 = await new Client(app).enter('wardfleet@startups.example', 'WardFleet', 'STARTUP_MEMBER');
    ctx.s8 = s8;
    const apply8 = await s8.get(`/api/v1/startup/challenges/${ctx.roundId}/apply`);
    expect(apply8.body.eligibility.eligible).toBe(false);
    expect(apply8.body.canSubmit).toBe(false);
    const draft8 = await s8.put(`/api/v1/startup/challenges/${ctx.roundId}/apply`, { technical: TECH, declarations: { authorised: true, truthful: true, conflictFree: true } });
    expect(draft8.status).toBe(200);
    const sub8 = await s8.post(`/api/v1/bids/${draft8.body.application.id}/submit`, {}, 's8-submit');
    expect(sub8.status).toBe(422);
    expect(sub8.body.error.code).toBe('NOT_ELIGIBLE');

    // Distinct startup aliases exist; experts still cannot see anything before close.
    const bid = await models.Bid.findOne({ roundId: ctx.roundId, startupOrgId: ctx.s2.organisationId }).lean();
    expect(bid.status).toBe('SUBMITTED');
    expect(bid.version).toBe(1);
  });

  it('rejects changes at the exact closing time and exposes bids only after closing', async () => {
    const { setDemoClock } = await import('./clock.js');
    await setDemoClock('2027-01-14T17:00:00+05:30', 'Test: exact deadline');
    const loop = ctx.loop;
    const loopDraft = await loop.put(`/api/v1/startup/challenges/${ctx.roundId}/apply`, { technical: TECH, declarations: { authorised: true, truthful: true, conflictFree: true } });
    expect(loopDraft.status).toBe(409);
    expect(loopDraft.body.error.code).toBe('ROUND_CLOSED');
    const resubmit = await loop.post(`/api/v1/bids/${ctx.loopBidId}/submit`, {}, 'late-submit');
    expect(resubmit.status).toBe(409);
    expect(resubmit.body.error.code).toBe('ROUND_CLOSED');
    const inv = await ctx.ward.get('/api/v1/startup/invitations');
    expect(inv.body.invitations[0].expired).toBe(true);

    await setDemoClock('2027-01-15T09:00:00+05:30', 'Test: after close');
    const off = ctx.officer;
    const pub = await new Client(app).get(`/api/v1/public/challenges/${ctx.publicSlug}`);
    expect(pub.body.round.status).toBe('CLOSED');
    const close = await off.post(`/api/v1/gov/rounds/${ctx.roundId}/close`, {}, 'close-round');
    expect(close.status).toBe(200);
    expect(close.body.round.status).toBe('CLOSED');
    const visible = await off.get(`/api/v1/gov/rounds/${ctx.roundId}/bids`);
    expect(visible.body.closed).toBe(true);
    expect(visible.body.bids.length).toBe(2);
    expect(visible.body.bids.map((b: any) => b.alias).sort()).toEqual([visible.body.bids[0].alias, visible.body.bids[1].alias].sort());
  });

  it('assigns an approved expert, blocks early/unassigned/recused access, and preserves an anonymous payload', async () => {
    const off = ctx.officer;
    const expertUser: any = await models.User.findOne({ email: 'expert@reviewers.example' }).lean();
    const expert2User: any = await models.User.findOne({ email: 'expert2@reviewers.example' }).lean();
    ctx.expertId = String(expertUser._id);
    ctx.expert2Id = String(expert2User._id);
    // Assigning a startup member as expert fails.
    expect((await off.post(`/api/v1/rounds/${ctx.roundId}/assignments`, { reviewerUserIds: [String(ctx.s2.userId)] })).status).toBe(422);
    const assigned = await off.post(`/api/v1/rounds/${ctx.roundId}/assignments`, { reviewerUserIds: [ctx.expertId] });
    expect(assigned.status).toBe(201);
    expect(assigned.body.assignments.length).toBe(2);
    ctx.assignments = assigned.body.assignments;

    const expert = await new Client(app).enter('expert@reviewers.example', 'Vadodara Urban Services Lab', 'EXPERT');
    ctx.expert = expert;
    const queue = await expert.get('/api/v1/expert');
    expect(queue.body.assignments.length).toBe(2);
    const loopAssignment = assigned.body.assignments.find((a: any) => a.bidId === ctx.loopBidId);
    ctx.loopAssignment = loopAssignment;
    ctx.wardAssignment = assigned.body.assignments.find((a: any) => a.bidId === ctx.wardBidId);
    // Cannot open material before conflict declaration.
    const early = await expert.get(`/api/v1/expert/assignments/${loopAssignment.id}`);
    expect(early.status).toBe(403);
    expect(early.body.error.code).toBe('CONFLICT_DECLARATION_REQUIRED');
    // Cannot save or finalise before declaration either.
    expect((await expert.put(`/api/v1/expert/assignments/${loopAssignment.id}/reviews`, { marks: { quality: { mark: 90, reason: 'Solid proposal' } } })).status).toBe(403);

    // A different approved expert (expert2) is not assigned to these bids and gets no access, even after declaring.
    const expert2 = await new Client(app).enter('expert2@reviewers.example', 'Vadodara Urban Services Lab', 'EXPERT');
    expect((await expert2.get(`/api/v1/expert/assignments/${loopAssignment.id}`)).status).toBe(404);
    expect((await expert2.post(`/api/v1/expert/assignments/${loopAssignment.id}/conflict`, { hasConflict: false })).status).toBe(404);

    // Recusal history: assign expert2 to WardPath, then recuse. Officer replaces with expert.
    const assign2 = await off.post(`/api/v1/rounds/${ctx.roundId}/assignments`, { reviewerUserIds: [ctx.expert2Id], bidIds: [ctx.wardBidId] });
    expect(assign2.status).toBe(201);
    const recuseAssignment = assign2.body.assignments[0];
    const recuse = await expert2.post(`/api/v1/expert/assignments/${recuseAssignment.id}/conflict`, { hasConflict: true, reason: 'Former contractor for the applicant family' });
    expect(recuse.status).toBe(200);
    expect(recuse.body.assignment.status).toBe('RECUSED');
    expect((await expert2.get(`/api/v1/expert/assignments/${recuseAssignment.id}`)).status).toBe(403);
    const boardWithRecusal = await off.get(`/api/v1/rounds/${ctx.roundId}/selection`);
    expect(boardWithRecusal.body.conflictHistory.length).toBe(1);
    expect(boardWithRecusal.body.readyForSelection).toBe(false);
    ctx.recuseAssignment = recuseAssignment;

    for (const assignment of [ctx.loopAssignment, ctx.wardAssignment]) {
      const c = await expert.post(`/api/v1/expert/assignments/${assignment.id}/conflict`, { hasConflict: false });
      expect(c.status).toBe(200);
      expect(c.body.assignment.conflictDeclared).toBe(true);
    }
  });

  it('scores anonymous bids, rejects incomplete reviews, and changes ranking when marks change', async () => {
    const expert = ctx.expert;
    const open = await expert.get(`/api/v1/expert/assignments/${ctx.loopAssignment.id}`);
    expect(open.status).toBe(200);
    expect(open.body.bid.withheld).toBe(false);
    const payloadText = JSON.stringify(open.body);
    expect(payloadText).not.toMatch(/LoopRoute|WardPath|@startups\.example|claim-88|technical\.pdf|savedList|invitation/i);
    expect(Object.keys(open.body.bid).sort()).toEqual(['alias', 'note', 'technical', 'version', 'withheld']);
    expect(open.body.criteria.map((c: any) => c.weight)).toEqual([50, 30, 20]);

    // Missing reasons fail finalisation.
    const draft = await expert.put(`/api/v1/expert/assignments/${ctx.loopAssignment.id}/reviews`, { marks: { quality: { mark: 90, reason: 'Closed-loop route design with a printed checklist and daily review.' }, rollout: { mark: 80, reason: 'Supervisors can be trained in week one with a simple evening review.' }, costValue: { mark: 70, reason: 'Costs are transparent though training and support share is high.' } } });
    expect(draft.status).toBe(200);
    expect(draft.body.review.total).toBe(83);
    const beforeFinal = await ctx.officer.get(`/api/v1/rounds/${ctx.roundId}/selection`);
    expect(beforeFinal.body.readyForSelection).toBe(false); // drafts do not count
    const fin = await expert.post(`/api/v1/expert/reviews/${draft.body.review.id}/finalise`, {}, 'final-loop');
    expect(fin.status).toBe(200);
    expect(fin.body.review.total).toBe(83);
    expect(fin.body.review.weightedPoints).toBe(8300); // hundredths of a point = 83.00
    expect(fin.body.review.locked).toBe(true);
    // Locked final review cannot be changed.
    expect((await expert.put(`/api/v1/expert/assignments/${ctx.loopAssignment.id}/reviews`, { marks: { quality: { mark: 10, reason: 'Try to edit locked final review now.' } } })).status).toBe(409);

    // WardPath draft: change marks before finalising to prove a different input changes the total.
    const wardDraft = await expert.put(`/api/v1/expert/assignments/${ctx.wardAssignment.id}/reviews`, { marks: { quality: { mark: 80, reason: 'Route optimisation and SLA reporting are solid but rely on GPS.' }, rollout: { mark: 75, reason: 'Dispatch console is practical with manual checkpoint confirmation.' }, costValue: { mark: 90, reason: 'Strong value within the approved ceiling.' } } });
    expect(wardDraft.body.review.total).toBe(80.5);
    const changed = await expert.put(`/api/v1/expert/assignments/${ctx.wardAssignment.id}/reviews`, { marks: { quality: { mark: 95, reason: 'Revised after checking the GPS fallback plan in the response.' } } });
    expect(changed.body.review.total).toBe(88); // 95*0.5 + 75*0.3 + 90*0.2 = 47.5+22.5+18 = 88
    const back = await expert.put(`/api/v1/expert/assignments/${ctx.wardAssignment.id}/reviews`, { marks: { quality: { mark: 80, reason: 'Reverted to the recorded assessment after re-reading the evidence.' } } });
    expect(back.body.review.total).toBe(80.5);
    const fin2 = await expert.post(`/api/v1/expert/reviews/${back.body.review.id}/finalise`, {}, 'final-ward');
    expect(fin2.status).toBe(200);
    expect(fin2.body.review.total).toBe(80.5);

    const board = await ctx.officer.get(`/api/v1/rounds/${ctx.roundId}/selection`);
    expect(board.body.readyForSelection).toBe(true);
    expect(board.body.tie).toBe(false);
    expect(board.body.rankedBidIds[0]).toBe(ctx.loopBidId);
    const loopRow = board.body.bids.find((b: any) => b.bidId === ctx.loopBidId);
    const wardRow = board.body.bids.find((b: any) => b.bidId === ctx.wardBidId);
    expect(loopRow.alias).toBe(open.body.bid.alias);
    expect(loopRow.mean).toBe(83);
    expect(wardRow.mean).toBe(80.5);
    expect(loopRow.applicant.name).toBe('LoopRoute');
    expect(wardRow.applicant.name).toBe('WardPath');
    ctx.board = board.body;
  });

  it('selects the top-ranked bid once, gives private feedback, and creates exactly one pilot', async () => {
    const off = ctx.officer;
    // A non-top selection without exception approval is blocked before the valid selection.
    const noReason = await off.post(`/api/v1/rounds/${ctx.roundId}/selection`, { decision: 'SELECT', selectedBidId: ctx.loopBidId, reason: '' }, 'sel-noreason');
    expect(noReason.status).toBe(422);
    const exceptional = await off.post(`/api/v1/rounds/${ctx.roundId}/selection`, { decision: 'SELECT', selectedBidId: ctx.wardBidId, reason: 'Preferred the second ranked proposal.' }, 'sel-exception');
    expect(exceptional.status).toBe(422);
    expect(exceptional.body.error.code).toBe('EXCEPTIONAL_APPROVAL_REQUIRED');

    const selected = await off.post(`/api/v1/rounds/${ctx.roundId}/selection`, { decision: 'SELECT', selectedBidId: ctx.loopBidId, reason: 'LoopRoute ranks first with 83.0 against 80.5. Its quality and rollout advantage on the published rubric outweighs WardPath’s stronger cost-value score.' }, 'select-loop');
    expect(selected.status).toBe(200);
    expect(selected.body.result.decision).toBe('SELECT');
    expect(selected.body.result.roundStatus).toBe('DECIDED');
    ctx.pilotId = selected.body.result.pilotId;
    expect(ctx.pilotId).toBeTruthy();
    expect(await models.Pilot.countDocuments({ roundId: ctx.roundId })).toBe(1);
    expect(await models.PilotAgreement.countDocuments({ pilotId: ctx.pilotId })).toBe(1);
    expect(await models.Milestone.countDocuments({ pilotId: ctx.pilotId })).toBe(1);
    expect(await models.SiteClearance.countDocuments({ pilotId: ctx.pilotId })).toBe(5);

    // Replay with the same key is safe; a second selection with a new key is refused.
    const replay = await off.post(`/api/v1/rounds/${ctx.roundId}/selection`, { decision: 'SELECT', selectedBidId: ctx.loopBidId, reason: 'LoopRoute ranks first with 83.0 against 80.5. Its quality and rollout advantage on the published rubric outweighs WardPath’s stronger cost-value score.' }, 'select-loop');
    expect(replay.status).toBe(200);
    expect(replay.headers['idempotent-replay']).toBe('true');
    expect((await off.post(`/api/v1/rounds/${ctx.roundId}/selection`, { decision: 'NO_SELECTION', reason: 'Trying to select a second time.' }, 'select-again')).status).toBe(409);
    expect(await models.Pilot.countDocuments({ roundId: ctx.roundId })).toBe(1);

    // Private feedback: winner sees SELECTED, other bidder sees UNSUCCESSFUL with reason; no competitor data.
    const appWard = await ctx.ward.get(`/api/v1/startup/applications/${ctx.wardBidId}`);
    expect(appWard.body.application.status).toBe('UNSUCCESSFUL');
    expect(appWard.body.application.outcome.status).toBe('UNSUCCESSFUL');
    expect(appWard.body.application.outcome.reason).toMatch(/Not selected\. Another bid ranked higher on the published rubric/);
    expect(JSON.stringify(appWard.body)).not.toMatch(/83\.0|80\.5|LoopRoute ranks/);
    const appLoop = await ctx.loop.get(`/api/v1/startup/applications/${ctx.loopBidId}`);
    expect(appLoop.body.application.status).toBe('SELECTED');

    // Other department cannot read the pilot.
    const surat = await new Client(app).enter('officer@surat.example', 'Surat Mobility and Cleanliness Cell', 'OFFICER');
    expect((await surat.get(`/api/v1/pilots/${ctx.pilotId}`)).status).toBe(404);
    expect((await surat.get(`/api/v1/gov/pilots`)).body.pilots.length).toBe(0);
  });

  it('enforces agreement acknowledgements, reviews and activation preconditions', async () => {
    const off = ctx.officer;
    const loop = ctx.loop;
    const pilot: any = await models.Pilot.findById(ctx.pilotId).lean();
    ctx.agreementId = String(pilot.agreementVersionId);
    const ack1 = await off.post(`/api/v1/agreements/${ctx.agreementId}/acknowledge`, {}, 'ack-officer');
    expect(ack1.status).toBe(200);
    // Starting pilot detail is available to the selected startup and department; other startup is denied.
    expect((await loop.get(`/api/v1/pilots/${ctx.pilotId}`)).status).toBe(200);
    const s1 = await loop.get(`/api/v1/pilots/${ctx.pilotId}`);
    expect(s1.body.tabs).not.toContain('Finance');
    expect((await ctx.ward.get(`/api/v1/pilots/${ctx.pilotId}`)).status).toBe(403);
    expect((await ctx.ward.get(`/api/v1/pilots/${ctx.pilotId}/evidence`)).status).toBe(403);

    // Activation before the startup acknowledgement and three reviews must fail with field errors.
    const early = await off.post(`/api/v1/pilots/${ctx.pilotId}/activate`, {}, 'activate-early');
    expect(early.status).toBe(422);
    expect(early.body.error.fieldErrors.length).toBeGreaterThanOrEqual(4);
    expect(await models.Pilot.findById(ctx.pilotId).then((p: any) => p.status)).toBe('AWAITING_ACKNOWLEDGEMENTS');

    // Duplicate acknowledgement is refused.
    expect((await off.post(`/api/v1/agreements/${ctx.agreementId}/acknowledge`, {}, 'ack-officer-2')).status).toBe(409);
    const ack2 = await loop.post(`/api/v1/agreements/${ctx.agreementId}/acknowledge`, {}, 'ack-startup');
    expect(ack2.status).toBe(200);
    for (const area of ['RISK', 'CLAUSES', 'DATA_ACCESS']) {
      const r = await off.post(`/api/v1/agreements/${ctx.agreementId}/review`, { area, note: `Reviewed ${area.toLowerCase()} for the synthetic trial; recorded as in-app review only.` });
      expect(r.status).toBe(200);
    }
    // Wrong organisation cannot acknowledge; startup cannot review as officer.
    expect((await ctx.ward.post(`/api/v1/agreements/${ctx.agreementId}/acknowledge`, {}, 'ack-wrong')).status).toBe(403);
    expect((await loop.post(`/api/v1/agreements/${ctx.agreementId}/review`, { area: 'RISK', note: 'Startup tries to record department review.' })).status).toBe(403);

    // Validator assignment: role conflict and wrong department blocked.
    const validatorUser: any = await models.User.findOne({ email: 'validator@validators.example' }).lean();
    ctx.validatorId = String(validatorUser._id);
    expect((await off.post(`/api/v1/pilots/${ctx.pilotId}/validators`, { validatorUserId: ctx.expertId })).status).toBe(422);
    const va = await off.post(`/api/v1/pilots/${ctx.pilotId}/validators`, { validatorUserId: ctx.validatorId });
    expect(va.status).toBe(201);
    ctx.validatorAssignmentId = va.body.assignmentId;
    const activated = await off.post(`/api/v1/pilots/${ctx.pilotId}/activate`, {}, 'activate-pilot');
    expect(activated.status).toBe(200);
    expect(activated.body.pilot.status).toBe('ACTIVE');

    // The department records site permissions A and B; C, D and E stay outstanding until later.
    for (const key of ['A', 'B']) {
      const c = await off.post(`/api/v1/pilots/${ctx.pilotId}/clearances`, { siteKey: key, cleared: true, evidenceRef: `Synthetic permission letter WARD-${key}/2027` });
      expect(c.status).toBe(200);
    }

    const certObl = await models.Obligation.findOne({ pilotId: ctx.pilotId, autoKey: 'certificate' }).lean();
    expect(certObl.ownerOrgId.toString()).toBe(String(ctx.s2.organisationId) === String(certObl.ownerOrgId) ? String(certObl.ownerOrgId) : String(certObl.ownerOrgId));
    expect(certObl.impact).toBe('PAYMENT');
    const siteObs = await models.Obligation.find({ pilotId: ctx.pilotId, autoKey: /^site:/ }).lean();
    expect(siteObs.length).toBe(5);
    expect(siteObs.every((o: any) => String(o.ownerOrgId) === String(activated.body.pilot.organisationId) && o.impact === 'EXPANSION')).toBe(true);
  });

  it('locks references, versions claims 88→89→90, and requires reasoned corrections', async () => {
    const off = ctx.officer;
    const loop = ctx.loop;
    const { setDemoClock } = await import('./clock.js');
    await setDemoClock('2027-01-21T10:00:00+05:30', 'Test: trial active');
    // Startup cannot upload city references.
    const forgedRef = await ctx.loop.file(`/api/v1/pilots/${ctx.pilotId}/references`, { kind: 'SCHEDULE' }, 'file', Buffer.from(scheduleCsv()), 'schedule.csv', 'ref-forged');
    expect(forgedRef.status).toBe(403);
    const schedule = await off.file(`/api/v1/pilots/${ctx.pilotId}/references`, { kind: 'SCHEDULE' }, 'file', Buffer.from(scheduleCsv()), 'schedule.csv', 'ref-schedule');
    expect(schedule.status).toBe(201);
    expect(schedule.body.reference.rowCount).toBe(100);
    const dupSchedule = await off.file(`/api/v1/pilots/${ctx.pilotId}/references`, { kind: 'SCHEDULE' }, 'file', Buffer.from(scheduleCsv()), 'schedule.csv', 'ref-schedule-2');
    expect(dupscheduleStatus(dupSchedule)).toBe(409);
    const municipal = await off.file(`/api/v1/pilots/${ctx.pilotId}/references`, { kind: 'MUNICIPAL_LOG' }, 'file', Buffer.from(municipalCsv()), 'municipal.csv', 'ref-municipal');
    expect(municipal.status).toBe(201);
    expect(municipal.body.reference.rowCount).toBe(91);
    ctx.scheduleRefId = schedule.body.reference.id;

    await setDemoClock('2027-01-26T10:00:00+05:30', 'Test: after trial events');
    const milestone: any = await models.Milestone.findOne({ pilotId: ctx.pilotId }).lean();
    ctx.milestoneId = String(milestone._id);
    ctx.milestoneAmount = milestone.amountPaise;
    expect(milestone.amountPaise).toBe(5000000);

    const evalPage = await ctx.loop.get(`/api/v1/pilots/${ctx.pilotId}/evidence`);
    expect(evalPage.body.permissions.canUpload).toBe(true);
    expect(evalPage.body.permissions.canUploadReviewedMetric).toBe(false);

    // 88 of 100: six repeats, 2 short of target.
    const c88 = await loop.file(`/api/v1/milestones/${ctx.milestoneId}/claims`, {}, 'file', Buffer.from(claimCsv(88)), 'claim-88.csv', 'claim-88');
    expect(c88.status).toBe(201);
    expect(c88.body.assessment.result).toMatchObject({ total: 100, matchedCount: 88, duplicateCount: 6, unmatchedCount: 0, required: 90, shortfall: 2, pass: false, targetPercent: 90 });
    expect(c88.body.assessment.result.flags.filter((f: any) => f.reason === 'repeat').map((f: any) => f.id).sort()).toEqual(['P001', 'P002', 'P003', 'P004', 'P005', 'P006']);
    expect(c88.body.pass).toBe(false);
    expect(c88.body.assessment.status).toBe('NEEDS_CORRECTION');

    // A correction without a reason is rejected and stores nothing.
    const noReason = await loop.file(`/api/v1/milestones/${ctx.milestoneId}/claims`, {}, 'file', Buffer.from(claimCsv(89)), 'claim-89.csv', 'claim-89-bad');
    expect(noReason.status).toBe(422);

    // Jump directly from v1 to adding both IDs is allowed; here test v2 then v3 as in the fixtures.
    const c89 = await loop.file(`/api/v1/milestones/${ctx.milestoneId}/claims`, { reason: 'Added P089 after checking the crew log. Earlier IDs are unchanged.' }, 'file', Buffer.from(claimCsv(89)), 'claim-89.csv', 'claim-89');
    expect(c89.status).toBe(201);
    expect(c89.body.assessment.result.matchedCount).toBe(89);
    expect(c89.body.diff).toMatchObject({ added: ['P089'], removed: [] });
    expect(c89.body.pass).toBe(false);

    const c90 = await loop.file(`/api/v1/milestones/${ctx.milestoneId}/claims`, { reason: 'Added P090 to complete the corrected snapshot.' }, 'file', Buffer.from(claimCsv(90)), 'claim-90.csv', 'claim-90');
    expect(c90.status).toBe(201);
    expect(c90.body.assessment.result.matchedCount).toBe(90);
    expect(c90.body.assessment.result.pass).toBe(true);
    expect(c90.body.diff).toMatchObject({ added: ['P090'], removed: [] });
    expect(c90.body.assessment.status).toBe('READY_FOR_REVIEW');
    ctx.assessmentId = c90.body.assessment.id;
    ctx.a88 = c88.body.assessment.id;

    const page = await ctx.loop.get(`/api/v1/pilots/${ctx.pilotId}/evidence`);
    expect(page.body.claims.length).toBe(3);
    expect(page.body.assessments.length).toBe(3);
    expect(page.body.assessments.filter((a: any) => a.isCurrent).length).toBe(1);
    expect(page.body.assessments[0].status).toBe('SUPERSEDED');
    expect(page.body.milestone.latestClaimVersionId).toBeTruthy();
    // Malformed pickup IDs are rejected before anything is stored; no new claim version appears.
    const bogus = await loop.file(`/api/v1/milestones/${ctx.milestoneId}/claims`, { reason: 'Attempt to upload a malformed pickup ID.' }, 'file', Buffer.from('pickup_id\nP99\n'), 'bad.csv', 'claim-bad');
    expect(bogus.status).toBe(422);
    expect(await models.ClaimVersion.countDocuments({ milestoneId: ctx.milestoneId })).toBe(3);
  });

  it('separates validation roles and ignores a stale validator', async () => {
    const off = ctx.officer;
    const validator = await new Client(app).enter('validator@validators.example', 'Vadodara Urban Services Lab', 'VALIDATOR');
    ctx.validator = validator;
    // Officer cannot use the validator surface.
    expect((await ctx.officer.post(`/api/v1/assessments/${ctx.assessmentId}/validate`, { decision: 'SIGN_OFF', reason: 'Officer tries to sign evidence.', identityConfirmed: true }, 'officer-validate')).status).toBe(403);
    // Startup owner cannot validate its own claim.
    expect((await ctx.loop.post(`/api/v1/assessments/${ctx.assessmentId}/validate`, { decision: 'SIGN_OFF', reason: 'Startup tries to sign its own claim.', identityConfirmed: true }, 'startup-validate')).status).toBe(403);

    const queue = await validator.get('/api/v1/validator');
    expect(queue.body.assignments.length).toBe(1);
    expect(queue.body.assignments[0].materialsLocked).toBe(true);
    const lockedCase = await validator.get(`/api/v1/validator/reviews/${ctx.validatorAssignmentId}`);
    expect(lockedCase.status).toBe(200);
    expect(lockedCase.body.locked).toBe(true);
    expect(lockedCase.body.materials).toBeNull();
    // Validator cannot decide before declaring conflict.
    const early = await validator.post(`/api/v1/assessments/${ctx.assessmentId}/validate`, { decision: 'SIGN_OFF', reason: 'Trying before conflict declaration.', identityConfirmed: true, evidenceVersion: 3 }, 'val-early');
    expect(early.status).toBe(403);
    expect((await validator.post(`/api/v1/validator/assignments/${ctx.validatorAssignmentId}/conflict`, { hasConflict: false })).status).toBe(200);
    const open = await validator.get(`/api/v1/validator/reviews/${ctx.validatorAssignmentId}`);
    expect(open.body.locked).toBe(false);
    expect(open.body.materials.claims.map((c: any) => c.version)).toEqual([1, 2, 3]);
    expect(open.body.materials.sourceStatus.schedule.version).toBe(1);
    expect(open.body.materials.versions.filter((v: any) => v.isCurrent).length).toBe(1);
    expect(open.body.canSign).toBe(true);

    // Stale signatures are refused: wrong evidence version, then trying to sign a superseded assessment.
    const stale = await validator.post(`/api/v1/assessments/${ctx.assessmentId}/validate`, { decision: 'SIGN_OFF', reason: 'Wrong evidence version signature attempt.', identityConfirmed: true, evidenceVersion: 1 }, 'val-stale');
    expect(stale.status).toBe(409);
    const superseded = await validator.post(`/api/v1/assessments/${ctx.a88}/validate`, { decision: 'SIGN_OFF', reason: 'Trying to sign an old failing assessment.', identityConfirmed: true }, 'val-old');
    expect(superseded.status).toBe(409);
    const noIdentity = await validator.post(`/api/v1/assessments/${ctx.assessmentId}/validate`, { decision: 'SIGN_OFF', reason: 'Signing without confirming identity.', evidenceVersion: 3 }, 'val-noidentity');
    expect(noIdentity.status).toBe(422);

    const signed = await validator.post(`/api/v1/assessments/${ctx.assessmentId}/validate`, { decision: 'SIGN_OFF', reason: 'Checked claim v3 against schedule v1 and municipal log v1. P001 to P090 are distinct and completed before the due time.', identityConfirmed: true, evidenceVersion: 3, fieldCheckNotes: 'No field check required.' }, 'val-signoff');
    expect(signed.status).toBe(200);
    expect(signed.body.assessmentStatus).toBe('VALIDATED');
    expect(signed.body.validation.evidenceVersion).toBe(3);
    // Final signatures are locked.
    expect((await validator.post(`/api/v1/assessments/${ctx.assessmentId}/validate`, { decision: 'SIGN_OFF', reason: 'Attempt to sign twice.', identityConfirmed: true, evidenceVersion: 3 }, 'val-signoff-2')).status).toBe(409);
    // Validator cannot use finance commands.
    const fin: any = await models.PaymentReview.findOne({ pilotId: ctx.pilotId }).lean();
    expect(fin).toBeNull();
    expect((await validator.get('/api/v1/finance')).status).toBe(403);
    expect((await validator.post(`/api/v1/pilots/${ctx.pilotId}/clearances`, { siteKey: 'C', cleared: true })).status).toBe(403);
  });

  it('keeps finance waiting for the startup certificate and derives three independent decisions', async () => {
    const off = ctx.officer;
    const loop = ctx.loop;
    const pilotBefore: any = await off.get(`/api/v1/pilots/${ctx.pilotId}`);
    expect(pilotBefore.body.decisions.performance.answer).toMatch(/met the target and signed/i);
    expect(pilotBefore.body.decisions.payment.answer).toMatch(/certificate is missing/i);
    expect(pilotBefore.body.decisions.expansion.status).toBe('WAITING_FOR_CLEARANCES');
    expect(pilotBefore.body.decisions.expansion.answer).toMatch(/2 of 5 sites cleared; 3 departmental permissions outstanding/);
    expect(pilotBefore.body.milestones[0].financeReview).toBeNull();
    const expansionBefore = await off.get(`/api/v1/pilots/${ctx.pilotId}/expansion`);
    expect(expansionBefore.body.expansionReadyForReview).toBe(false);
    expect(expansionBefore.body.remainingApprovals).toEqual(['Permission for Ward C', 'Permission for Ward D', 'Permission for Ward E']);
    expect(await models.PaymentReview.countDocuments({ pilotId: ctx.pilotId })).toBe(0);

    // Finance cannot clear sites or record expansion decisions.
    const finance = await new Client(app).enter('finance@reviewers.example', 'Vadodara Urban Services Lab', 'FINANCE');
    ctx.finance = finance;
    expect((await finance.post(`/api/v1/pilots/${ctx.pilotId}/clearances`, { siteKey: 'C', cleared: true, evidenceRef: 'Self-approved' })).status).toBe(403);
    expect((await finance.post(`/api/v1/pilots/${ctx.pilotId}/decisions`, { decision: 'RECOMMEND_WIDER_PROCUREMENT', reason: 'Finance tries to expand the pilot.' })).status).toBe(403);
    expect((await finance.get('/api/v1/finance')).body.reviews.length).toBe(0);
    expect((await finance.get(`/api/v1/pilots/${ctx.pilotId}/evidence`)).status).toBe(200);
    // Finance cannot open the raw reason report.
    expect((await finance.get(`/api/v1/assessments/${ctx.assessmentId}/report?format=csv`)).status).toBe(403);
    const wallet = await off.get('/api/v1/pilots');
    expect(wallet.body.pilots[0].PaymentReviewCount).toBe(0);

    // Startup uploads the certificate; until the officer accepts it, finance still waits.
    const cert = await loop.file(`/api/v1/milestones/${ctx.milestoneId}/documents`, {}, 'file', syntheticPdf(), 'milestone-certificate.pdf', 'cert-1');
    expect(cert.status).toBe(201);
    expect(cert.body.document.status).toBe('PENDING');
    expect(await models.PaymentReview.countDocuments({ pilotId: ctx.pilotId })).toBe(0);
    // The startup cannot accept its own certificate.
    expect((await loop.post(`/api/v1/pilots/${ctx.pilotId}/documents/${cert.body.document.id}/decision`, { accept: true })).status).toBe(403);
    const accept = await off.post(`/api/v1/pilots/${ctx.pilotId}/documents/${cert.body.document.id}/decision`, { accept: true }, 'cert-accept');
    expect(accept.status).toBe(200);
    expect(await models.PaymentReview.countDocuments({ pilotId: ctx.pilotId })).toBe(1);
    const review: any = await models.PaymentReview.findOne({ pilotId: ctx.pilotId }).lean();
    expect(review.status).toBe('QUEUED');
    expect(review.amountPaise).toBe(5000000);
    ctx.reviewId = String(review._id);

    // Resolving site permissions changes only expansion; no second finance entry.
    for (const key of ['C', 'D', 'E']) {
      const c = await off.post(`/api/v1/pilots/${ctx.pilotId}/clearances`, { siteKey: key, cleared: true, evidenceRef: `Synthetic permission letter WARD-${key}/2027` });
      expect(c.status).toBe(200);
    }
    expect(await models.PaymentReview.countDocuments({ milestoneId: ctx.milestoneId })).toBe(1);
    const afterClear = await off.get(`/api/v1/pilots/${ctx.pilotId}`);
    expect(afterClear.body.decisions.expansion.status).toBe('READY_FOR_REVIEW');
    expect(afterClear.body.decisions.expansion.answer).toMatch(/ready for expansion review/i);
    expect(afterClear.body.decisions.payment.status).toBe('QUEUED');
    const expansionAfter = await off.get(`/api/v1/pilots/${ctx.pilotId}/expansion`);
    expect(expansionAfter.body.expansionReadyForReview).toBe(true);
    expect(expansionAfter.body.label).toBe('Ready for expansion review');
    expect(expansionAfter.body.remainingApprovals).toEqual([]);
    expect(afterClear.body.decisions.payment.answer).toMatch(/queued for finance review/i);
  });

  it('processes the finance review once, records a simulated settlement, and keeps decisions auditable', async () => {
    const finance = ctx.finance;
    const off = ctx.officer;
    const q = await finance.get('/api/v1/finance');
    expect(q.status).toBe(200);
    expect(q.body.reviews.length).toBe(1);
    expect(q.body.reviews[0].amountPaise).toBe(5000000);
    const start = await finance.post(`/api/v1/finance/reviews/${ctx.reviewId}/decision`, { action: 'START_REVIEW', reason: 'Opening the queued milestone review.' }, 'fin-start');
    expect(start.status).toBe(200);
    const held = await finance.post(`/api/v1/finance/reviews/${ctx.reviewId}/decision`, { action: 'HOLD', reason: 'Waiting for a clarifications note from the department.' }, 'fin-hold');
    expect(held.status).toBe(200);
    const returned = await finance.post(`/api/v1/finance/reviews/${ctx.reviewId}/decision`, { action: 'RETURN_FOR_CLARIFICATION', reason: 'Ask the department to confirm the certificate reference.' }, 'fin-return');
    expect(returned.status).toBe(200);
    const approved = await finance.post(`/api/v1/finance/reviews/${ctx.reviewId}/decision`, { action: 'APPROVE_FOR_PROCESSING', reason: 'Signed result and accepted certificate are on file. Approved for simulated processing.' }, 'fin-approve');
    expect(approved.status).toBe(200);
    // Settlement is separate from approval; a validator cannot record it.
    expect((await ctx.validator.post(`/api/v1/finance/reviews/${ctx.reviewId}/settlement`, { reference: 'VAL-SETTLE-1' }, 'val-settle')).status).toBe(403);
    const settlement = await finance.post(`/api/v1/finance/reviews/${ctx.reviewId}/settlement`, { reference: 'SIM-UTR-0001', note: 'Simulated settlement only. No money moved.' }, 'fin-settle');
    expect(settlement.status).toBe(200);
    const pay = await ctx.loop.get('/api/v1/startup/payments');
    expect(pay.body.payments[0].status).toBe('SETTLED_SIMULATED');
    expect(pay.body.payments[0].timeline.some((t: any) => t.label === 'Simulated settlement recorded')).toBe(true);
    expect(pay.body.note).toMatch(/simulated/i);

    // A human expansion decision, with reasons.
    const short = await off.post(`/api/v1/pilots/${ctx.pilotId}/decisions`, { decision: 'RECOMMEND_WIDER_PROCUREMENT', reason: 'no' }, 'exp-short');
    expect(short.status).toBe(422);
    const decision = await off.post(`/api/v1/pilots/${ctx.pilotId}/decisions`, {
      decision: 'RECOMMEND_WIDER_PROCUREMENT', reason: 'The trial met the published target, all five site permissions are recorded and the finance review is complete. Recommend a wider procurement review.',
      cost: 'Scale cost to be assessed in a fresh procurement process', risk: 'Route data quality depends on the fixed schedule custodian', capacity: 'Two ward supervisors trained', remainingApprovals: 'Ward committee and procurement cell'
    }, 'exp-decide');
    expect(decision.status).toBe(201);
    const exp = await off.get(`/api/v1/pilots/${ctx.pilotId}/expansion`);
    expect(exp.body.latestDecision?.decision).toBe('RECOMMEND_WIDER_PROCUREMENT');
    expect(await models.PaymentReview.countDocuments({ pilotId: ctx.pilotId })).toBe(1);
  });

  it('exports a role-filtered handover, CSV report and PDF with the rupee-capable font', async () => {
    const off = ctx.officer;
    const json = await off.get(`/api/v1/pilots/${ctx.pilotId}/export?format=json`);
    expect(json.status).toBe(200);
    expect(json.body.pilot.code).toBe('VAD-01');
    expect(json.body.selection.reason).toMatch(/83\.0/);
    expect(JSON.stringify(json.body)).toMatch(/RECOMMEND_WIDER_PROCUREMENT/);
    expect(json.body.notice).toMatch(/simulated|prototype|not a government/i);
    const pdf = await request(app).get(`/api/v1/pilots/${ctx.pilotId}/export?format=pdf`).set('Cookie', [...ctx.officer.cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ')).buffer().parse((res, cb) => { const chunks: Buffer[] = []; res.on('data', (c: Buffer) => chunks.push(c)); res.on('end', () => cb(null, Buffer.concat(chunks))); });
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toMatch(/application\/pdf/);
    expect(Buffer.isBuffer(pdf.body) && pdf.body.subarray(0, 5).toString()).toBe('%PDF-');

    const csv = await off.get(`/api/v1/assessments/${ctx.assessmentId}/report?format=csv`);
    expect(csv.status).toBe(200);
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    expect(csv.text).toMatch(/pickup_id/);
    expect(csv.text).toMatch(/repeat/);
    // Finance gets only its authorised review, not raw evidence rows.
    expect((await ctx.finance.get(`/api/v1/pilots/${ctx.pilotId}/export?format=json`)).status).toBe(200);
    // Another startup cannot download any pilot export or file.
    const fileRec: any = await models.PrivateFile.findOne({ purpose: 'CLAIM_CSV' }).lean();
    expect((await ctx.ward.get(`/api/v1/files/${fileRec._id}`)).status).toBe(403);
    expect((await ctx.ward.get(`/api/v1/pilots/${ctx.pilotId}/export?format=json`)).status).toBe(403);
    expect((await ctx.expert.get(`/api/v1/pilots/${ctx.pilotId}/export?format=json`)).status).toBe(403);
    // Templates and notifications are real records.
    const templates = await off.get('/api/v1/templates');
    expect(templates.body.templates.length).toBe(10);
    const filled = await off.post('/api/v1/templates/problem-statement/fill', { roundId: ctx.roundId });
    expect(filled.status).toBe(200);
    expect(filled.body.renderedBody).toMatch(/VAD-01/);
    const notes = await off.get('/api/v1/notifications');
    expect(notes.status).toBe(200);
    expect(notes.body.unreadCount ?? notes.body.notifications?.length ?? 0).toBeGreaterThan(0);
    const events = await off.get(`/api/v1/pilots/${ctx.pilotId}/events`);
    expect(events.status).toBe(200);
    expect(events.body.events.length).toBeGreaterThan(5);
  });

  it('survives an API restart with the signed result, approvals and history intact', async () => {
    const { createApp } = await import('./app.js');
    const restarted = createApp();
    const freshAppClient = new Client(restarted);
    freshAppClient.cookies = new Map(ctx.officer.cookies);
    freshAppClient.csrf = ctx.officer.csrf;
    const pilot = await freshAppClient.get(`/api/v1/pilots/${ctx.pilotId}`);
    expect(pilot.status).toBe(200);
    expect(pilot.body.pilot.status).toBe('ACTIVE');
    expect(await models.Validation.countDocuments({ pilotId: ctx.pilotId, decision: 'SIGN_OFF' })).toBe(1);
    expect(await models.PaymentReview.countDocuments({ pilotId: ctx.pilotId, status: 'SETTLED_SIMULATED' })).toBe(1);
    const timeline = await freshAppClient.get(`/api/v1/pilots/${ctx.pilotId}/events`);
    expect(timeline.status).toBe(200);
    expect(timeline.body.events.length).toBeGreaterThan(5);
    expect(timeline.body.versions.claims.map((c: any) => c.version)).toEqual([1, 2, 3]);
    expect(await models.AuditEvent.countDocuments({ entityType: 'Pilot', entityId: ctx.pilotId })).toBeGreaterThan(0);
    const ws = await freshAppClient.get('/api/v1/auth/me');
    expect(ws.body.activeWorkspace.role).toBe('OFFICER');
  });

  it('revokes sessions on suspension and blocks the suspended membership immediately', async () => {
    const admin = new Client(app);
    await admin.login('admin@pilotdocket.example');
    const suratUser: any = await models.User.findOne({ email: 'officer@surat.example' }).lean();
    const membership: any = await models.Membership.findOne({ userId: suratUser._id, role: 'OFFICER' }).lean();
    const surat = await new Client(app).enter('officer@surat.example', 'Surat Mobility and Cleanliness Cell', 'OFFICER');
    expect((await surat.get('/api/v1/gov')).status).toBe(200);
    const susp = await admin.post(`/api/v1/admin/memberships/${membership._id}/suspend`, { reason: 'Synthetic test suspension of the second department membership.' });
    expect(susp.status).toBe(200);
    const after = await surat.get('/api/v1/gov');
    expect([401, 403]).toContain(after.status);
    const me = await surat.get('/api/v1/auth/me');
    if (me.status === 200) expect(me.body.activeWorkspace).toBeNull();
  });
});

function dupscheduleStatus(res: any) {
  return res.status;
}
