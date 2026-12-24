// Shared bootstrap for local demo scripts. Refuses production and non-local databases unless explicitly approved.
process.env.DEMO_MODE ??= '1';
process.env.DEMO_CLOCK_ENABLED ??= '1';

export async function bootForDemo() {
  const { config } = await import('../config.js');
  const { connectWithFallback, disconnectDb } = await import('../db.js');
  if (config.isProduction) {
    console.error('Refused: demo scripts never run in production.');
    process.exit(1);
  }
  if (!config.demoMode) {
    console.error('Refused: set DEMO_MODE=1 to use demo seeding or the demo clock.');
    process.exit(1);
  }
  const local = /(^|\/\/)(localhost|127\.0\.0\.1)(:|\/|$)/.test(config.mongoUri);
  if (!local && !config.allowDemoSeed) {
    console.error('Refused: this database is not local. Set ALLOW_DEMO_SEED=1 only for an approved demo database.');
    process.exit(1);
  }
  await connectWithFallback();
  return { config, disconnectDb };
}
