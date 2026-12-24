import mongoose, { type ClientSession } from 'mongoose';
import path from 'node:path';
import fs from 'node:fs';
import { config, rootDir } from './config.js';
import { logger } from './logger.js';

let fallbackServer: any = null;
let transactionsSupported = true;
let standaloneLogged = false;

export function supportsTransactions(): boolean {
  return transactionsSupported;
}

async function detectTransactions(): Promise<boolean> {
  if (!mongoose.connection.db) return false;
  try {
    const hello = await mongoose.connection.db.admin().command({ hello: 1 });
    return Boolean(hello?.setName || hello?.msg === 'isdbgrid');
  } catch {
    return false;
  }
}

export async function connectDb(uri = config.mongoUri): Promise<void> {
  mongoose.set('strictQuery', true);
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 12000, dbName: config.mongoDbName });
  transactionsSupported = await detectTransactions();
  if (!config.isTest) {
    logger.info({ event: 'db_connected', db: config.mongoDbName, transactionsSupported }, 'Connected to MongoDB');
    if (!transactionsSupported && !standaloneLogged) {
      standaloneLogged = true;
      logger.warn(
        { event: 'db_standalone_mode', db: config.mongoDbName },
        'Connected to standalone MongoDB (no replica set). Multi-document transactions are disabled for local development only; use Docker Compose rs0 or Atlas in production.'
      );
    }
  }
}

export async function disconnectDb(): Promise<void> {
  await mongoose.disconnect();
  if (fallbackServer) {
    await fallbackServer.stop().catch(() => undefined);
    fallbackServer = null;
  }
}

function parsePort(uri: string): number {
  try {
    const u = new URL(uri.replace('mongodb://', 'http://'));
    return Number(u.port || 27017);
  } catch {
    return 27017;
  }
}

/**
 * Development fallback when Docker or a local mongod is not available.
 * Starts a persistent single-node replica set on the configured port with a dbPath under .data/.
 * Never used in production.
 */
export async function startLocalMongoFallback(): Promise<string> {
  if (config.isProduction) throw new Error('Local MongoDB fallback is disabled in production');
  const { MongoMemoryServer } = await import('mongodb-memory-server');
  const port = parsePort(config.mongoUri);
  const dbPath = path.join(rootDir, '.data', 'mongo-dev');
  fs.mkdirSync(dbPath, { recursive: true });
  logger.info({ event: 'mongo_fallback_start', port }, 'Starting local persistent MongoDB replica set fallback');
  fallbackServer = await MongoMemoryServer.create({
    instance: { port, dbPath, storageEngine: 'wiredTiger', replSet: 'rs0', ip: '127.0.0.1' }
  });
  const directUri = `mongodb://127.0.0.1:${port}/admin`;
  const direct = await mongoose.createConnection(directUri, { serverSelectionTimeoutMS: 15000, directConnection: true }).asPromise();
  try {
    const db = direct.db!;
    const status = await db.admin().command({ replSetGetStatus: 1 }).catch(() => null);
    if (!status) {
      await db.admin().command({ replSetInitiate: { _id: 'rs0', members: [{ _id: 0, host: `127.0.0.1:${port}` }] } });
      const deadline = Date.now() + 20000;
      while (Date.now() < deadline) {
        const hello = await db.admin().command({ hello: 1 }).catch(() => null);
        if (hello?.isWritablePrimary) break;
        await new Promise((r) => setTimeout(r, 250));
      }
    }
  } finally {
    await direct.close();
  }
  return `mongodb://127.0.0.1:${port}/${config.mongoDbName}?replicaSet=rs0`;
}

export async function connectWithFallback(): Promise<void> {
  try {
    await connectDb(config.mongoUri);
  } catch (firstError) {
    if (!config.localMongoFallback) {
      throw new Error(
        `MongoDB is not reachable at ${config.mongoUri.replace(/\/\/[^@]*@/, '//***@')}. ` +
          'Start the local replica set with "npm run db:up" (Docker Compose), set MONGODB_URI for MongoDB Atlas, or set LOCAL_MONGO_FALLBACK=1 for the development fallback. ' +
          `Original error: ${(firstError as Error).message}`
      );
    }
    const uri = await startLocalMongoFallback();
    await connectDb(uri);
  }
}

export async function runTransaction<T>(fn: (session: ClientSession) => Promise<T>): Promise<T> {
  if (!transactionsSupported) {
    if (config.isProduction) {
      throw new Error('MongoDB replica set is required for transactions in production.');
    }
    return fn(undefined as unknown as ClientSession);
  }
  const session = await mongoose.startSession();
  try {
    let result!: T;
    await session.withTransaction(async () => {
      result = await fn(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}

export async function pingDb(): Promise<boolean> {
  if (mongoose.connection.readyState !== 1 || !mongoose.connection.db) return false;
  try {
    await mongoose.connection.db.admin().command({ ping: 1 });
    return true;
  } catch {
    return false;
  }
}
