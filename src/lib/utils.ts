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

/** Parse ?from=&to= (YYYY-MM-DD, brand time zone) with a 30-day default. `to` is the end of the chosen day. */
export function dateRange(sp: Record<string, string | string[] | undefined>, tz = 'Asia/Karachi') {
  const s = (k: string) => (typeof sp[k] === 'string' ? (sp[k] as string) : undefined);
  const r = zonedDayRange(s('from'), s('to'), tz);
  const to = r.to ?? new Date();
  const from = r.from ?? new Date(to.getTime() - 30 * 86400000);
  const day = (d: Date) => new Intl.DateTimeFormat('sv-SE', { timeZone: tz }).format(d);
  return { from, to, fromStr: day(from), toStr: day(to), tz };
}
export const param = (sp: Record<string, string | string[] | undefined>, k: string) => (typeof sp[k] === 'string' ? (sp[k] as string) : '');

/**
 * Wall-clock "YYYY-MM-DDTHH:mm" in a time zone -> UTC instant (handles any zone, including DST).
 * With `snapToNow`, a time in the current minute means "now" and keeps seconds, so a staff entry isn't treated
 * as older than an event recorded moments earlier.
 */
export function zonedLocalToUtc(local: string, tz: string, snapToNow?: Date): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local);
  if (!m) return new Date(NaN);
  const [y, mo, d, h, mi] = m.slice(1).map(Number) as [number, number, number, number, number];
  const asUtc = Date.UTC(y, mo - 1, d, h, mi);
  const offsetAt = (t: number) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
      .formatToParts(new Date(t)).filter((x) => x.type !== 'literal').map((x) => [x.type, Number(x.value)]));
    return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!) - t;
  };
  let t = asUtc - offsetAt(asUtc);
  t = asUtc - offsetAt(t);
  if (snapToNow && t === Math.floor(snapToNow.getTime() / 60_000) * 60_000) return snapToNow;
  return new Date(t);
}

/** Inclusive day range for date filters, in the brand's time zone. */
export function zonedDayRange(from: string | null | undefined, to: string | null | undefined, tz: string) {
  const ok = (d: string | null | undefined) => (d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null);
  const f = ok(from), t = ok(to);
  return {
    from: f ? zonedLocalToUtc(`${f}T00:00`, tz) : null,
    to: t ? new Date(zonedLocalToUtc(`${t}T23:59`, tz).getTime() + 59_999) : null,
  };
}
