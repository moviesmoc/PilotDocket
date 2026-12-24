declare module 'cookie-parser' {
  import type { RequestHandler } from 'express';
  const cookieParser: (secret?: string) => RequestHandler;
  export default cookieParser;
}

declare module 'multer' {
  import type { RequestHandler } from 'express';
  interface Multer {
    single(field: string): RequestHandler;
    array(field: string, max?: number): RequestHandler;
    none(): RequestHandler;
  }
  interface MulterStatic {
    (opts?: { storage?: unknown; limits?: { fileSize?: number; files?: number }; fileFilter?: (req: any, file: any, cb: (err: Error | null, accept?: boolean) => void) => void }): Multer;
    memoryStorage(): unknown;
    diskStorage(opts: unknown): unknown;
  }
  const multer: MulterStatic;
  export default multer;
}

declare namespace Express {
  interface Request {
    file?: any;
    files?: any;
  }
}
