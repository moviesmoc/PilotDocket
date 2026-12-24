import { randomBytes } from 'node:crypto';
import { config } from '../config.js';
import { connectWithFallback, disconnectDb } from '../db.js';
import { models } from '../models.js';
import { hashPassword, normaliseEmail, passwordProblem } from '../security.js';

const { User, Session, Token } = models;
const email = normaliseEmail(config.adminEmail || process.env.ADMIN_EMAIL || '');
const name = (config.adminName || process.env.ADMIN_NAME || 'Platform administrator').trim();
let password = config.adminPassword || process.env.ADMIN_PASSWORD || '';
const rotate = process.argv.includes('--rotate');

async function main() {
  if (!email) {
    console.error('Set ADMIN_EMAIL and ADMIN_NAME (and ADMIN_PASSWORD or let the script generate one).');
    console.error('Example (PowerShell): $env:ADMIN_EMAIL="you@example.org"; $env:ADMIN_NAME="Your Name"; npm run admin:bootstrap');
    process.exitCode = 1;
    return;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    console.error('ADMIN_EMAIL is not a valid email address.');
    process.exitCode = 1;
    return;
  }
  const generated = !password;
  if (generated) password = `Pd-${randomBytes(12).toString('base64url')}`;
  const problem = passwordProblem(password);
  if (problem) {
    console.error(`ADMIN_PASSWORD problem: ${problem}`);
    process.exitCode = 1;
    return;
  }
  await connectWithFallback();
  const existing = await User.findOne({ email });
  if (existing && !rotate) {
    if (!existing.platformAdmin) {
      console.error('An account with this email exists but is not a platform administrator. Use --rotate only with the account owner, or choose another email.');
      process.exitCode = 1;
      return;
    }
    existing.name = name || existing.name;
    existing.status = 'ACTIVE';
    existing.emailVerifiedAt = existing.emailVerifiedAt ?? new Date();
    await existing.save();
    console.log(`Platform administrator ${email} already exists. Profile ensured. Pass --rotate to set a new password.`);
    return;
  }
  if (existing) {
    existing.name = name;
    existing.platformAdmin = true;
    existing.status = 'ACTIVE';
    existing.emailVerifiedAt = existing.emailVerifiedAt ?? new Date();
    existing.passwordHash = await hashPassword(password);
    existing.failedLogins = 0;
    existing.lockedUntil = null;
    await existing.save();
    await Session.updateMany({ userId: existing._id, revokedAt: null }, { $set: { revokedAt: new Date(), revokeReason: 'ADMIN_ROTATED' } });
    await Token.deleteMany({ userId: existing._id, purpose: 'PASSWORD_RESET', usedAt: null });
    console.log(`Platform administrator ${email} password rotated. Old sessions revoked.`);
  } else {
    await User.create({ email, name, passwordHash: await hashPassword(password), emailVerifiedAt: new Date(), platformAdmin: true, status: 'ACTIVE' });
    console.log(`Platform administrator created: ${email}`);
  }
  if (generated) {
    console.log('\nGenerated password (shown once, not stored in plain text):');
    console.log(`  ${password}`);
    console.log('Save it in your password manager, then sign in and change it.');
  }
}

try {
  await main();
} catch (e: any) {
  console.error('Bootstrap failed:', e?.message ?? e);
  process.exitCode = 1;
} finally {
  await disconnectDb();
}
