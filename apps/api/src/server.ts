import { createApp } from './app.js';
import { config } from './config.js';
import { connectWithFallback, disconnectDb } from './db.js';
import { logger } from './logger.js';
import { startWorker, stopWorker } from './worker.js';
import { Setting } from './models.js';

async function main() {
  if (config.isProduction && (!config.jwtSecret || config.jwtSecret.length < 32)) {
    throw new Error('JWT_SECRET must be set to a strong value in production');
  }
  await connectWithFallback();
  if (!config.isTest) {
    const clock = await Setting.findOne({ key: 'demoClockAt' }).lean();
    if (config.demoClockEnabled && clock?.value) {
      logger.info({ event: 'demo_clock_active', label: clock.label, isoTimestamp: clock.value }, 'Demo business clock is active. Authentication and token expiry use real system time.');
    }
  }
  const app = createApp();
  const server = app.listen(config.port, config.host, () => {
    logger.info({ event: 'server_started', host: config.host, port: config.port, url: `http://${config.host}:${config.port}`, demoMode: config.demoMode }, 'PilotDocket API listening');
  });
  if (!config.isTest) startWorker(20000);
  const shutdown = async () => {
    stopWorker();
    server.close(async () => {
      await disconnectDb();
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((e) => {
  logger.error({ err: e }, 'API failed to start');
  console.error(`\nPilotDocket API could not start:\n${e?.message ?? e}\n`);
  process.exit(1);
});
