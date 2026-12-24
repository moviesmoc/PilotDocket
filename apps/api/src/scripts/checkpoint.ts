import { bootForDemo } from './_demo-env.js';

const { disconnectDb } = await bootForDemo();
try {
  const { seedDemo, CHECKPOINTS } = await import('../seed.js');
  const raw = process.argv[2] ?? 'signed_certificate_missing';
  const checkpoint = (CHECKPOINTS as readonly string[]).includes(raw) ? (raw as any) : null;
  if (!checkpoint) {
    console.error(`Choose a checkpoint: ${CHECKPOINTS.join(', ')}`);
    console.error('Example: npm run demo:checkpoint -- active_trial');
    process.exitCode = 1;
  } else {
    console.log('Safe demo checkpoint: rebuilds ONLY the fictional VAD-01 demo workspace records.');
    console.log('Other organisations, users and user data are not changed.');
    await seedDemo({ checkpoint });
    const { getDemoClockInfo } = await import('../clock.js');
    const clock = await getDemoClockInfo();
    console.log(`\nCheckpoint "${checkpoint}" is ready. Demo business clock: ${clock.businessNow} (${clock.label}).`);
    console.log('Logins and random local passwords: docs/demo-credentials.txt');
  }
} catch (e: any) {
  console.error('Checkpoint failed:', e?.message ?? e);
  if (e?.stack) console.error(e.stack);
  process.exitCode = 1;
} finally {
  await disconnectDb();
}
