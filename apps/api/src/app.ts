import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import pinoHttp from 'pino-http';
import rateLimit from 'express-rate-limit';
import { config, rootDir, PRODUCT } from './config.js';
import { isGeminiConfigured } from './gemini.js';
import { logger } from './logger.js';
import { AppError, err, errorHandler, requestId } from './errors.js';
import { csrfMiddleware, optionalAuth } from './security.js';
import { pingDb } from './db.js';
import { authRouter } from './routes/auth.js';
import { adminRouter, verificationRouter } from './routes/verification.js';
import { govRouter, publicRouter, researchRouter } from './routes/challenges.js';
import { agreementRouter, bidRouter, expertRouter, financeRouter, officerScreeningRouter, startupRouter, validatorRouter } from './routes/screening.js';
import { pilotsRouter } from './routes/pilots.js';
import { filesRouter, notificationsRouter, templatesRouter } from './routes/misc.js';
import { requireAuth, requirePlatformAdmin, requireWorkspace } from './security.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy ? 1 : false);

  app.use(requestId);
  app.use(pinoHttp({
    logger,
    genReqId: (req: any) => req.requestId,
    autoLogging: { ignore: (req: any) => req.url?.startsWith('/api/v1/health') || req.url?.startsWith('/health') },
    customLogLevel: (_req, res, e) => (e || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info'),
    serializers: { req: (req: any) => ({ method: req.method, url: req.url?.split('?')[0] }) }
  }));
  app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false }));
  const allowedOrigins = new Set([config.webOrigin, config.appOrigin, config.apiOrigin, ...config.extraOrigins].filter(Boolean));
  app.use(cors({ origin: (origin, cb) => (!origin || allowedOrigins.has(origin) ? cb(null, true) : cb(new AppError(403, 'CORS_ORIGIN', 'Origin not allowed'))), credentials: true }));
  app.use(express.json({ limit: '300kb' }));
  app.use(cookieParser());

  const api = express.Router();
  api.use(csrfMiddleware);
  api.use(optionalAuth);

  api.get('/health/live', (_req, res) => res.json({ status: 'ok', service: 'pilotdocket-api', time: new Date().toISOString() }));
  api.get('/health/ready', async (_req, res) => {
    const ready = await pingDb();
    res.status(ready ? 200 : 503).json({ status: ready ? 'ready' : 'not_ready', database: ready ? 'connected' : 'unavailable', time: new Date().toISOString() });
  });
  api.get('/meta', (_req, res) => res.json({
    product: PRODUCT,
    demoMode: config.demoMode,
    recognisedDepartmentDomains: config.recognisedDepartmentDomains,
    connectors: { gem: config.gemConnectorUrl ? 'configured' : 'manual', startupRegistry: config.startupRegistryConnectorUrl ? 'configured' : 'manual' },
    smtp: config.smtpHost ? 'configured' : 'local_mail_catcher',
    ai: { configured: isGeminiConfigured(), model: config.geminiModel, embeddingModel: config.geminiEmbeddingModel }
  }));

  const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: config.authRateLimitMax, standardHeaders: true, legacyHeaders: false, message: { error: { code: 'RATE_LIMITED', message: 'Too many requests. Wait and try again.' } } });
  const apiLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: config.rateLimitMax, standardHeaders: true, legacyHeaders: false, message: { error: { code: 'RATE_LIMITED', message: 'Too many requests. Wait and try again.' } } });
  // Sensitive credential endpoints are rate-limited. Session reads (/auth/me) are not, so normal
  // navigation and reloads never consume the credential attempt budget.
  api.use(['/auth/register', '/auth/verify-email', '/auth/verify-email-otp', '/auth/resend', '/auth/login', '/auth/forgot-password', '/auth/reset-password', '/auth/accept-invite', '/auth/me/password'], authLimiter);

  api.use('/auth', authRouter);
  api.use('/public', publicRouter);
  api.use('/admin', requireAuth, requirePlatformAdmin, adminRouter);
  // Role-specific routers must be mounted before the catch-all officer routers at '/'.
  // An Express Router mounted at '/' runs its router-level guards for every later path.
  api.use('/research-lists', researchRouter);
  api.use('/startup', startupRouter);
  api.use('/bids', bidRouter);
  api.use('/agreements', agreementRouter);
  api.use('/expert', expertRouter);
  api.use('/validator', validatorRouter);
  api.use('/finance', financeRouter);
  api.use('/notifications', notificationsRouter);
  api.use('/templates', templatesRouter);
  api.use('/files', filesRouter);
  api.use('/', verificationRouter);
  api.use('/', pilotsRouter);
  api.use('/gov', govRouter);
  api.use('/', officerScreeningRouter);
  api.use('/', govRouter);

  api.use((_req, _res, next) => next(err.notFound('API route not found')));
  app.use('/api/v1', apiLimiter, api);

  // Static SPA in production (same origin).
  const webDist = path.join(rootDir, 'apps/web/dist');
  if (fs.existsSync(webDist)) {
    app.use(express.static(webDist, { index: false, maxAge: '1h' }));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/health')) return next();
      res.sendFile(path.join(webDist, 'index.html'));
    });
  }
  app.get('/health/live', (_req, res) => res.json({ status: 'ok', service: 'pilotdocket-api' }));
  app.get('/health/ready', async (_req, res) => { const ready = await pingDb(); res.status(ready ? 200 : 503).json({ status: ready ? 'ready' : 'not_ready' }); });

  // Root fallback for API-only development.
  app.use((req, res, next) => {
    if (req.path.startsWith('/api/')) return next(err.notFound('API route not found'));
    if (!fs.existsSync(webDist) && req.method === 'GET') {
      res.status(200).type('text/plain').send(`${PRODUCT.name} API is running. The web client runs on ${config.webOrigin} in development.`);
      return;
    }
    next();
  });

  app.use((e: unknown, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (req.path.startsWith('/api/') || req.path.startsWith('/health')) return errorHandler(logger)(e, req, res, next);
    if (e instanceof AppError) {
      res.status(e.status).json({ error: { code: e.code, message: e.message, requestId: (req as any).requestId } });
      return;
    }
    errorHandler(logger)(e, req, res, next);
  });

  return app;
}

export { requireAuth, requireWorkspace };
