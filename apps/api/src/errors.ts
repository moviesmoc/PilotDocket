import type { Request, Response, NextFunction, RequestHandler } from 'express';
import { randomUUID } from 'node:crypto';
import { ZodError, type ZodSchema } from 'zod';
import { DomainError, CsvError } from '@pilotdocket/domain';

export class AppError extends Error {
  status: number;
  code: string;
  fieldErrors?: { field: string; message: string }[];
  details?: unknown;
  constructor(status: number, code: string, message: string, fieldErrors?: { field: string; message: string }[], details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.fieldErrors = fieldErrors;
    this.details = details;
  }
}

export const err = {
  badRequest: (code: string, message: string, details?: unknown) => new AppError(400, code, message, undefined, details),
  unauthenticated: (message = 'Sign in to continue') => new AppError(401, 'UNAUTHENTICATED', message),
  forbidden: (message = 'You do not have permission for this action', code = 'FORBIDDEN') => new AppError(403, code, message),
  notFound: (message = 'The requested record was not found') => new AppError(404, 'NOT_FOUND', message),
  conflict: (code: string, message: string, details?: unknown) => new AppError(409, code, message, undefined, details),
  stale: (message = 'This record changed since you loaded it. Reload and try again.') => new AppError(409, 'STALE_VERSION', message),
  invalid: (message: string, fieldErrors?: { field: string; message: string }[]) => new AppError(422, 'VALIDATION_FAILED', message, fieldErrors),
  tooLarge: (message = 'The uploaded file is too large') => new AppError(413, 'TOO_LARGE', message),
  locked: (code: string, message: string) => new AppError(423, code, message),
  rateLimited: () => new AppError(429, 'RATE_LIMITED', 'Too many requests. Wait and try again.')
};

export function requestId(req: Request, res: Response, next: NextFunction): void {
  const id = (req.headers['x-request-id'] as string)?.slice(0, 80) || randomUUID();
  (req as any).requestId = id;
  res.setHeader('x-request-id', id);
  next();
}

export function asyncHandler(fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

export function parseBody<T>(schema: ZodSchema<T>, body: unknown): T {
  try {
    return schema.parse(body);
  } catch (e) {
    if (e instanceof ZodError) {
      const fieldErrors = e.issues.map((i) => ({ field: i.path.join('.') || '_', message: i.message }));
      throw err.invalid('Check the highlighted fields', fieldErrors);
    }
    throw e;
  }
}

export function errorHandler(logger: { error: (o: unknown, m?: string) => void }) {
  return (e: unknown, req: Request, res: Response, _next: NextFunction): void => {
    const requestIdValue = (req as any).requestId;
    if (res.headersSent) return;
    if (e instanceof AppError) {
      res.status(e.status).json({ error: { code: e.code, message: e.message, fieldErrors: e.fieldErrors, details: e.details, requestId: requestIdValue } });
      return;
    }
    if (e instanceof CsvError) {
      res.status(422).json({ error: { code: 'CSV_INVALID', message: e.message, details: e.errors, requestId: requestIdValue } });
      return;
    }
    if (e instanceof DomainError) {
      const status = e.code === 'INVALID_TRANSITION' ? 409 : 422;
      res.status(status).json({ error: { code: e.code, message: e.message, details: e.details, requestId: requestIdValue } });
      return;
    }
    if ((e as any)?.code === 11000) {
      res.status(409).json({ error: { code: 'DUPLICATE', message: 'This record already exists', requestId: requestIdValue } });
      return;
    }
    if ((e as any)?.name === 'CastError' || (e as any)?.name === 'ValidationError') {
      res.status(422).json({ error: { code: 'INVALID_INPUT', message: 'The submitted value is not valid', requestId: requestIdValue } });
      return;
    }
    if ((e as any)?.name === 'MulterError') {
      const code = (e as any).code;
      const status = code === 'LIMIT_FILE_SIZE' ? 413 : 422;
      res.status(status).json({ error: { code: status === 413 ? 'TOO_LARGE' : 'UPLOAD_INVALID', message: status === 413 ? 'The uploaded file is too large' : 'The upload was rejected', requestId: requestIdValue } });
      return;
    }
    if ((e as any)?.code === 'LIMIT_FILE_SIZE') {
      res.status(413).json({ error: { code: 'TOO_LARGE', message: 'The uploaded file is too large', requestId: requestIdValue } });
      return;
    }
    logger.error({ err: e, requestId: requestIdValue }, 'Unhandled error');
    res.status(500).json({ error: { code: 'INTERNAL', message: 'Something went wrong. Try again.', requestId: requestIdValue } });
  };
}
