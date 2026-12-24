export interface ApiErrorShape {
  status: number;
  code: string;
  message: string;
  fieldErrors?: { field: string; message: string }[];
  requestId?: string;
  details?: unknown;
}

export class ApiError extends Error {
  status: number;
  code: string;
  fieldErrors: { field: string; message: string }[];
  requestId?: string;
  details?: unknown;
  constructor(shape: ApiErrorShape) {
    super(shape.message);
    this.status = shape.status;
    this.code = shape.code;
    this.fieldErrors = shape.fieldErrors ?? [];
    this.requestId = shape.requestId;
    this.details = shape.details;
  }
}

function readCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const found = document.cookie.split('; ').find((r) => r.startsWith(`${name}=`));
  return found ? decodeURIComponent(found.slice(name.length + 1)) : null;
}

export function newKey(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `k-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export interface RequestOptions {
  method?: string;
  body?: unknown;
  form?: FormData;
  idempotency?: boolean | string;
  signal?: AbortSignal;
}

export async function api<T = any>(path: string, opts: RequestOptions = {}): Promise<T> {
  const method = opts.method ?? (opts.body !== undefined || opts.form ? 'POST' : 'GET');
  const headers: Record<string, string> = { Accept: 'application/json' };
  let body: BodyInit | undefined;
  if (opts.form) {
    body = opts.form;
  } else if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.body);
  }
  if (method !== 'GET' && method !== 'HEAD') {
    const csrf = readCookie('pd_csrf');
    if (csrf) headers['x-csrf-token'] = csrf;
    if (opts.idempotency) headers['Idempotency-Key'] = typeof opts.idempotency === 'string' ? opts.idempotency : newKey();
  }
  let res: Response;
  try {
    res = await fetch(path, { method, headers, body, credentials: 'include', signal: opts.signal });
  } catch (e) {
    if ((e as any)?.name === 'AbortError') throw e;
    throw new ApiError({ status: 0, code: 'NETWORK', message: 'You appear to be offline. Check your connection and try again.' });
  }
  const ct = res.headers.get('content-type') ?? '';
  let data: any = null;
  if (ct.includes('application/json')) {
    data = await res.json().catch(() => null);
  } else {
    data = await res.text().catch(() => '');
  }
  if (!res.ok) {
    const payload = data && typeof data === 'object' ? data.error ?? data : null;
    if (res.status === 401 && !path.startsWith('/api/v1/auth/')) {
      window.dispatchEvent(new CustomEvent('pd:unauthorized'));
    }
    throw new ApiError({
      status: res.status,
      code: payload?.code ?? `HTTP_${res.status}`,
      message: payload?.message ?? `Request failed (${res.status})`,
      fieldErrors: payload?.fieldErrors,
      requestId: payload?.requestId,
      details: payload?.details ?? payload
    });
  }
  return data as T;
}

export async function downloadFile(path: string, fallbackName: string): Promise<void> {
  const res = await fetch(path, { credentials: 'include' });
  if (!res.ok) {
    let payload: any = null;
    try { payload = await res.json(); } catch { /* ignore */ }
    throw new ApiError({ status: res.status, code: payload?.error?.code ?? `HTTP_${res.status}`, message: payload?.error?.message ?? 'Download failed' });
  }
  const blob = await res.blob();
  const cd = res.headers.get('content-disposition') ?? '';
  const match = /filename="?([^";]+)"?/i.exec(cd);
  const name = match?.[1] ?? fallbackName;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function fieldError(err: unknown, field: string): string | undefined {
  if (err instanceof ApiError) return err.fieldErrors.find((f) => f.field === field)?.message;
  return undefined;
}

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return 'Something went wrong. Try again.';
}
