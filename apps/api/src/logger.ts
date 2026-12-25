import pino from 'pino';
import { config } from './config.js';

export const logger = pino({
  level: config.isTest ? 'silent' : process.env.LOG_LEVEL ?? 'info',
  redact: {
    paths: [
      'req.headers.cookie',
      'req.headers.authorization',
      'req.headers["x-csrf-token"]',
      'req.headers["idempotency-key"]',
      'password',
      '*.password',
      'token',
      '*.token',
      'refreshToken',
      '*.refreshToken',
      'link',
      '*.link',
      'otp',
      '*.otp',
      'otpHash',
      '*.otpHash',
      'geminiApiKey',
      '*.geminiApiKey'
    ],
    censor: '[redacted]'
  }
});
