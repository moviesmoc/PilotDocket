import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    testTimeout: 60000,
    hookTimeout: 180000,
    fileParallelism: false,
    env: {
      NODE_ENV: 'test',
      DEMO_MODE: '1',
      DEMO_CLOCK_ENABLED: '1',
      JWT_SECRET: 'test-only-secret-that-is-long-enough-for-hs256-signing-32',
      COOKIE_SECURE: '0',
      STORAGE_DIR: '.data/test-files',
      MAIL_DIR: '.data/test-mail',
      RATE_LIMIT_MAX: '100000',
      AUTH_RATE_LIMIT_MAX: '100000',
      MONGODB_URI: 'mongodb://127.0.0.1:27999/pilotdocket_test_unused?replicaSet=rs0'
    }
  }
});
