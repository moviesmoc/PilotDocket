import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import multer from 'multer';
import { config, LIMITS } from './config.js';
import { FileBlob, PrivateFile } from './models.js';
import { AppError, err } from './errors.js';

export type FileKind = 'csv' | 'json' | 'pdf' | 'png' | 'jpeg';

const EXT_KIND: Record<string, FileKind> = {
  '.csv': 'csv',
  '.json': 'json',
  '.pdf': 'pdf',
  '.png': 'png',
  '.jpg': 'jpeg',
  '.jpeg': 'jpeg'
};
const KIND_MIME: Record<FileKind, string> = {
  csv: 'text/csv',
  json: 'application/json',
  pdf: 'application/pdf',
  png: 'image/png',
  jpeg: 'image/jpeg'
};
const KIND_LIMIT: Record<FileKind, number> = {
  csv: LIMITS.CSV_BYTES,
  json: LIMITS.JSON_BYTES,
  pdf: LIMITS.EVIDENCE_BYTES,
  png: LIMITS.EVIDENCE_BYTES,
  jpeg: LIMITS.EVIDENCE_BYTES
};

export function safeOriginalName(name: string): string {
  // eslint-disable-next-line no-control-regex
  const base = path.basename(name || 'file').replace(/[\u0000-\u001f\u007f]/g, '').replace(/[\\/]/g, '_').slice(0, 120);
  return base || 'file';
}

export function detectKind(originalName: string): FileKind | null {
  const ext = path.extname(originalName || '').toLowerCase();
  return EXT_KIND[ext] ?? null;
}

export function validateContent(kind: FileKind, buffer: Buffer): void {
  if (!buffer || buffer.length === 0) throw err.invalid('The uploaded file is empty');
  if (kind === 'csv') {
    if (buffer.includes(0)) throw err.invalid('The CSV file contains binary data');
    const text = buffer.toString('utf8');
    if (text.includes('\uFFFD')) throw err.invalid('The CSV file is not valid UTF-8 text');
    if (/^<|<\?xml|<!doctype/i.test(text.trim())) throw err.invalid('HTML or XML is not accepted as CSV');
  } else if (kind === 'json') {
    try {
      JSON.parse(buffer.toString('utf8'));
    } catch {
      throw err.invalid('The file is not valid JSON');
    }
  } else if (kind === 'pdf') {
    if (!buffer.subarray(0, 5).toString('latin1').startsWith('%PDF-')) throw err.invalid('The file content is not a PDF');
  } else if (kind === 'png') {
    if (!buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) throw err.invalid('The file content is not a PNG');
  } else if (kind === 'jpeg') {
    if (!(buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff)) throw err.invalid('The file content is not a JPEG');
  }
}

export interface SaveFileInput {
  buffer: Buffer;
  originalName: string;
  kind: FileKind;
  ownerUserId: string;
  organisationId: string | null;
  purpose: string;
}

export async function savePrivateFile(input: SaveFileInput) {
  const originalName = safeOriginalName(input.originalName);
  validateContent(input.kind, input.buffer);
  if (input.buffer.length > KIND_LIMIT[input.kind]) throw err.tooLarge(`Maximum size for this file type is ${Math.round(KIND_LIMIT[input.kind] / 1024)} KB`);
  const sha256 = createHash('sha256').update(input.buffer).digest('hex');
  const key = randomBytes(24).toString('hex');
  if (config.storageBackend === 'mongo') {
    await FileBlob.updateOne({ key }, { $set: { key, data: input.buffer } }, { upsert: true });
  } else {
    const dir = path.join(config.storageDir, 'files');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, key), input.buffer, { mode: 0o600 });
  }
  const doc = await PrivateFile.create({
    key,
    originalName,
    mime: KIND_MIME[input.kind],
    size: input.buffer.length,
    sha256,
    ownerUserId: input.ownerUserId,
    organisationId: input.organisationId,
    purpose: input.purpose,
    scanStatus: config.demoMode ? 'DEMO_UNSCANNED_SYNTHETIC' : 'QUARANTINED'
  });
  return doc;
}

export async function readPrivateFileBuffer(file: { key: string; scanStatus: string }): Promise<Buffer> {
  if (file.scanStatus === 'QUARANTINED') {
    throw new AppError(403, 'FILE_QUARANTINED', 'This file is quarantined because virus scanning is not configured');
  }
  if (config.storageBackend === 'mongo') {
    const blob = await FileBlob.findOne({ key: file.key }).lean();
    if (blob?.data) return blobToBuffer(blob.data);
  }
  const p = path.join(config.storageDir, 'files', file.key);
  if (fs.existsSync(p)) return fs.readFileSync(p);
  if (config.storageBackend !== 'mongo') {
    const blob = await FileBlob.findOne({ key: file.key }).lean();
    if (blob?.data) return blobToBuffer(blob.data);
  }
  throw err.notFound('File content is not available');
}

function blobToBuffer(data: any): Buffer {
  if (Buffer.isBuffer(data)) return data;
  if (typeof data?.length === 'function' && data.buffer) return Buffer.from(data.buffer.subarray(0, data.length()));
  return Buffer.from(data?.buffer ?? data);
}

export function uploadMemory() {
  return multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: config.uploadMaxMb * 1024 * 1024, files: 1 },
    fileFilter: (_req, file, cb) => {
      const kind = detectKind(file.originalname);
      if (!kind) {
        cb(new AppError(422, 'FILE_TYPE', 'Only CSV, JSON, PDF, PNG and JPEG files are accepted'));
        return;
      }
      cb(null, true);
    }
  });
}

export function sendPrivateFile(res: any, file: any, buffer: Buffer): void {
  const ascii = file.originalName.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '');
  res.setHeader('Content-Type', file.mime);
  res.setHeader('Content-Length', String(buffer.length));
  res.setHeader('Content-Disposition', `attachment; filename="${ascii}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(buffer);
}
