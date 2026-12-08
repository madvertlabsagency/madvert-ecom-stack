import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export const cn = (...inputs: ClassValue[]) => twMerge(clsx(inputs));

export function fmtDate(d: Date | string | null | undefined, tz = 'Asia/Karachi', withTime = true): string {
  if (!d) return '—';
  return new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', ...(withTime ? { timeStyle: 'short' } : {}), timeZone: tz }).format(new Date(d));
}
export function fmtMoney(v: number | string | null | undefined, currency = 'PKR'): string {
  if (v === null || v === undefined || v === '') return '—';
  return new Intl.NumberFormat('en-PK', { style: 'currency', currency, maximumFractionDigits: 0 }).format(Number(v));
}
export const pct = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${(v * 100).toFixed(1)}%`);

/** Parse ?from=&to= (YYYY-MM-DD) with a 30-day default. `to` is exclusive (end of the chosen day). */
export function dateRange(sp: Record<string, string | string[] | undefined>) {
  const s = (k: string) => (typeof sp[k] === 'string' ? (sp[k] as string) : undefined);
  const to = s('to') ? new Date(`${s('to')}T23:59:59.999+05:00`) : new Date();
  const from = s('from') ? new Date(`${s('from')}T00:00:00+05:00`) : new Date(to.getTime() - 30 * 86400000);
  return { from, to, fromStr: from.toISOString().slice(0, 10), toStr: to.toISOString().slice(0, 10) };
}
export const param = (sp: Record<string, string | string[] | undefined>, k: string) => (typeof sp[k] === 'string' ? (sp[k] as string) : '');
