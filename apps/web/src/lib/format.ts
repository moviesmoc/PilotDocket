import { formatInTimeZone } from 'date-fns-tz';

export const IST = 'Asia/Kolkata';

export function formatINR(paise: number | null | undefined): string {
  const rupees = Math.round(Number(paise ?? 0) / 100);
  return `₹${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(rupees)}`;
}

export function formatNumber(n: number | null | undefined): string {
  return new Intl.NumberFormat('en-IN').format(Number(n ?? 0));
}

export function fmtIST(value: string | Date | null | undefined, pattern = 'd MMM yyyy, HH:mm'): string {
  if (!value) return '—';
  const d = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(d.getTime())) return '—';
  return `${formatInTimeZone(d, IST, pattern)} IST`;
}

export function fmtDays(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  return `${formatNumber(value)} day${value === 1 ? '' : 's'}`;
}

export function humanise(value: string | null | undefined): string {
  if (!value) return '—';
  return value.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
}

export function relativeAge(value: string | Date | null | undefined, now = new Date()): string {
  if (!value) return '—';
  const diff = now.getTime() - new Date(value).getTime();
  const days = Math.floor(diff / 86400000);
  if (days <= 0) return 'today';
  if (days === 1) return '1 day ago';
  return `${days} days ago`;
}

export function pct(n: number | null | undefined, digits = 0): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  return `${Number(n).toFixed(digits)}%`;
}

export function statusTone(status: string | null | undefined): string {
  const s = (status ?? '').toUpperCase();
  if (/(APPROVED|ACTIVE|SELECTED|VALIDATED|MET|SIGN_OFF|READY_FOR_REVIEW|READY_FOR_REVIEW|SETTLED|CLOSED|ACCEPTED|PUBLISHED|OPEN|FINAL|COMPLETE)/.test(s) && !/(NOT_|UNSUCCESSFUL|CHANGES_REQUESTED)/.test(s)) return 'status-good';
  if (/(REJECTED|FAILED|SUSPENDED|RECUSED|STOPPED|BELOW_TARGET|HOLD|HELD|DISPUTED|RETURNED|OVERDUE|UNSUCCESSFUL|ERROR|REVOKED)/.test(s)) return 'status-bad';
  if (/(PENDING|DRAFT|WAITING|SUBMITTED|IN_REVIEW|QUEUED|REVIEW|AWAITING|INVITED|SCREENING)/.test(s)) return 'status-pending';
  return 'status-neutral';
}
