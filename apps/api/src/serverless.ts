import mongoose from 'mongoose';
import type { Request, Response } from 'express';
import { createApp } from './app.js';
import { config } from './config.js';
import { connectDb } from './db.js';

let appPromise: Promise<ReturnType<typeof createApp>> | null = null;
let dbPromise: Promise<void> | null = null;

async function ensureReady() {
  if (mongoose.connection.readyState !== 1) {
    if (!dbPromise) {
      if (config.isProduction && (!config.jwtSecret || config.jwtSecret.length < 32)) {
        throw new Error('JWT_SECRET must be set to a strong value (32+ chars) in production');
      }
      dbPromise = connectDb(config.mongoUri).catch((e) => {
        dbPromise = null;
        throw e;
      });
    }
    await dbPromise;
  }
  if (!appPromise) {
    appPromise = Promise.resolve(createApp());
  }
  return appPromise;
}

export default async function handler(req: Request, res: Response) {
  try {
    const app = await ensureReady();
    return app(req, res);
  } catch (e: any) {
    console.error('Serverless API init error:', e?.message ?? e);
    if (!res.headersSent) {
      res.status(503).json({
        error: {
          code: 'SERVICE_UNAVAILABLE',
          message: 'API could not connect to MongoDB. Check MONGODB_URI and Atlas Network Access.'
        }
      });
    }
  }
}
