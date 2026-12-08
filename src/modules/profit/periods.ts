/** Reporting periods, computed as calendar dates in the brand's time zone (Asia/Karachi by default). */

export const PRESETS = [
  ['today', 'Today'], ['yesterday', 'Yesterday'], ['last7', 'Last 7 days'], ['month', 'This month'], ['last_month', 'Last month'],
  ['quarter', 'This quarter'], ['fy', 'Financial year'], ['all', 'All time'], ['custom', 'Custom'],
] as const;
export type Preset = (typeof PRESETS)[number][0];

export function todayIn(timeZone: string, now = new Date()): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export interface Period { preset: Preset; from: string; to: string; label: string }

export function resolvePeriod(p: { preset?: string; from?: string; to?: string }, timeZone: string, fyStartMonth = 7, now = new Date()): Period {
  const today = todayIn(timeZone, now);
  const [y, m] = today.split('-').map(Number) as [number, number];
  const preset = (PRESETS.some(([k]) => k === p.preset) ? p.preset : 'month') as Preset;
  const valid = (s?: string) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);
  switch (preset) {
    case 'today': return { preset, from: today, to: today, label: 'Today' };
    case 'yesterday': { const d = addDays(today, -1); return { preset, from: d, to: d, label: 'Yesterday' }; }
    case 'last7': return { preset, from: addDays(today, -6), to: today, label: 'Last 7 days' };
    case 'last_month': { const ly = m === 1 ? y - 1 : y, lm = m === 1 ? 12 : m - 1; return { preset, from: ymd(ly, lm, 1), to: ymd(ly, lm, lastDay(ly, lm)), label: 'Last month' }; }
    case 'quarter': { const qm = Math.floor((m - 1) / 3) * 3 + 1; return { preset, from: ymd(y, qm, 1), to: today, label: 'This quarter' }; }
    case 'fy': { const sy = m >= fyStartMonth ? y : y - 1; return { preset, from: ymd(sy, fyStartMonth, 1), to: today, label: `Financial year ${sy}-${String(sy + 1).slice(2)}` }; }
    case 'all': return { preset, from: '2000-01-01', to: today, label: 'All time' };
    case 'custom': {
      if (valid(p.from) && valid(p.to) && p.from! <= p.to!) return { preset, from: p.from!, to: p.to!, label: `${p.from} to ${p.to}` };
      return { preset: 'month', from: ymd(y, m, 1), to: today, label: 'This month' };
    }
    default: return { preset: 'month', from: ymd(y, m, 1), to: today, label: 'This month' };
  }
}

/** The same-length period immediately before, for comparisons. */
export function previousPeriod(p: Period): { from: string; to: string } {
  const days = Math.round((Date.parse(p.to) - Date.parse(p.from)) / 86_400_000) + 1;
  return { from: addDays(p.from, -days), to: addDays(p.from, -1) };
}
