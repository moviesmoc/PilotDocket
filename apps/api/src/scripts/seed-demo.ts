import { bootForDemo } from './_demo-env.js';

const { disconnectDb } = await bootForDemo();
try {
  const { seedDemo } = await import('../seed.js');
  const arg = process.argv.find((a) => a.startsWith('--checkpoint='))?.split('=')[1] ?? process.argv[2];
  const checkpoint = (arg && ['draft', 'ready_for_scoring', 'active_trial', 'signed_certificate_missing'].includes(arg) ? arg : 'signed_certificate_missing') as any;
  await seedDemo({ checkpoint, showcase: true });
  console.log(`\nDemo workspace ready at checkpoint: ${checkpoint}`);
  console.log('Logins and random local passwords: docs/demo-credentials.txt');
  console.log('Start the API with "npm run dev" and open http://127.0.0.1:5173');
} catch (e: any) {
  console.error('Seed failed:', e?.message ?? e);
  if (e?.stack) console.error(e.stack);
  process.exitCode = 1;
} finally {
  await disconnectDb();
}
