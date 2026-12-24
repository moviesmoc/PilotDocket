import { createHash } from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { Idempotency } from './models.js';
import { asyncHandler, err } from './errors.js';

function stable(value: any): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${stable(value[k])}`).join(',')}}`;
}

export function idempotency(required = true) {
  return asyncHandler(async (req: Request, res: Response, next: NextFunction) => {
    const header = req.headers['idempotency-key'];
    const keyValue = Array.isArray(header) ? header[0] : header;
    if (!keyValue) {
      if (required) throw err.invalid('Idempotency-Key header is required', [{ field: 'Idempotency-Key', message: 'Provide a unique key for this command' }]);
      next();
      return;
    }
    if (String(keyValue).length > 160) throw err.invalid('Idempotency-Key is too long');
    const user = (req as any).auth?.user;
    const scope = `${user?._id ?? 'anon'}:${req.method}:${req.baseUrl}${req.path}`;
    const fullKey = `${scope}:${keyValue}`;
    const requestHash = createHash('sha256').update(stable({ body: req.body ?? {}, params: req.params, query: req.query ?? {} })).digest('hex');

    try {
      await Idempotency.create({ key: fullKey, scope, requestHash, userId: user?._id ?? null, state: 'PENDING' });
    } catch (e: any) {
      if (e?.code !== 11000) throw e;
      const existing = await Idempotency.findOne({ key: fullKey });
      if (!existing) throw e;
      if (existing.requestHash !== requestHash) throw err.conflict('IDEMPOTENCY_CONFLICT', 'This idempotency key was already used with a different request');
      if (existing.state === 'DONE') {
        res.setHeader('Idempotent-Replay', 'true');
        res.status(existing.statusCode).json(existing.response);
        return;
      }
      throw err.conflict('REQUEST_IN_PROGRESS', 'A request with this key is still being processed. Retry shortly.');
    }

    const originalJson = res.json.bind(res);
    let handled = false;
    res.json = ((body: any) => {
      if (handled) return res;
      handled = true;
      if (res.statusCode >= 400) {
        Idempotency.deleteOne({ key: fullKey })
          .catch(() => undefined)
          .finally(() => originalJson(body));
        return res;
      }
      Idempotency.updateOne({ key: fullKey }, { $set: { state: 'DONE', statusCode: res.statusCode, response: body } })
        .catch(() => undefined)
        .finally(() => originalJson(body));
      return res;
    }) as any;
    next();
  });
}
