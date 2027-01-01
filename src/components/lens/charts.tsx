'use client';
import { useState } from 'react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

export interface Series { name: string; points: { at: string; v: number | null }[] }
/** Five fixed colours in a fixed order, checked for colour blindness on light and dark. Names are always written next to them. */
const C = ['#3b6cf6', '#d9480f', '#0a8f6c', '#b5309b', '#8a6d00'];
const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const show = (v: number, kind: string, cur: string) => (kind === 'pct' ? `${(v * 100).toFixed(2)}%` : kind === 'ratio' ? v.toFixed(2) : kind === 'money' ? `${cur} ${Math.round(v / 100).toLocaleString('en-US')}` : Math.round(v).toLocaleString('en-US'));
const tick = (v: number, kind: string) => (kind === 'pct' ? `${+(v * 100).toFixed(1)}%` : kind === 'ratio' ? String(+v.toFixed(1)) : Intl.NumberFormat('en-US', { notation: 'compact' }).format(kind === 'money' ? v / 100 : v));
export function Lines({ series, kind, cur, height = 300 }: { series: Series[]; kind: 'money' | 'pct' | 'num' | 'ratio'; cur: string; height?: number }) {
  const [off, setOff] = useState<string[]>([]);
  const days = [...new Set(series.flatMap((s) => s.points.map((p) => p.at)))].sort(), by = series.map((s) => new Map(s.points.map((p) => [p.at, p.v])));
  const data = days.map((at) => Object.fromEntries([['at', at], ...series.map((_, i) => [`s${i}`, by[i]!.get(at) ?? null])]));
  return <div>
    {series.length > 1 && <div className="mb-3 flex flex-wrap gap-2">{series.map((s, i) => <button key={s.name} type="button" aria-pressed={!off.includes(s.name)} onClick={() => setOff((o) => (o.includes(s.name) ? o.filter((x) => x !== s.name) : [...o, s.name]))} className="lens-tag max-w-64 !inline-flex items-center gap-1.5 aria-[pressed=false]:opacity-45"><span className="size-2.5 shrink-0 rounded-full" style={{ background: C[i % 5] }} /><span className="truncate">{s.name}</span></button>)}</div>}
    <ResponsiveContainer width="100%" height={height}><LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
      <CartesianGrid vertical={false} stroke="var(--color-line)" /><XAxis dataKey="at" tickFormatter={day} tick={{ fontSize: 11, fill: 'var(--color-muted)' }} axisLine={false} tickLine={false} minTickGap={28} /><YAxis width={52} tickFormatter={(v) => tick(v, kind)} tick={{ fontSize: 11, fill: 'var(--color-muted)' }} axisLine={false} tickLine={false} />
      <Tooltip labelFormatter={(d) => day(String(d))} formatter={(v, n) => [show(Number(v), kind, cur), series[Number(String(n).slice(1))]?.name ?? '']} contentStyle={{ borderRadius: 14, border: '1px solid var(--color-line)', background: 'var(--color-surface)', color: 'var(--color-ink)', fontSize: 12 }} />
      {series.map((s, i) => off.includes(s.name) ? null : <Line key={s.name} dataKey={`s${i}`} type="monotone" stroke={C[i % 5]} strokeWidth={2.25} dot={days.length < 16 ? { r: 2.5 } : false} activeDot={{ r: 5 }} connectNulls isAnimationActive={false} />)}
    </LineChart></ResponsiveContainer></div>;
}
