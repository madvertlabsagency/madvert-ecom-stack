'use client';
import { Bar, BarChart, CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

const BLUE = '#0077B6';
const rupees = (minor: number) => Math.round(minor / 100);
const fmt = (v: number) => `Rs ${v.toLocaleString('en-PK')}`;

export function ValueBars({ data }: { data: { label: string; value: number }[] }) {
  const rows = data.map((d) => ({ label: d.label, value: rupees(d.value) }));
  return (
    <ResponsiveContainer width="100%" height={Math.max(120, rows.length * 36)}>
      <BarChart data={rows} layout="vertical" margin={{ left: 8, right: 48 }}>
        <XAxis type="number" hide />
        <YAxis type="category" dataKey="label" width={120} tickLine={false} axisLine={false} fontSize={11} />
        <Tooltip formatter={(v) => fmt(Number(v))} cursor={{ fill: 'rgba(0,180,255,0.08)' }} />
        <Bar dataKey="value" name="Value" fill={BLUE} radius={[0, 4, 4, 0]} maxBarSize={18} label={{ position: 'right', fontSize: 11, formatter: (v: unknown) => Number(v).toLocaleString('en-PK') }} />
      </BarChart>
    </ResponsiveContainer>
  );
}
export function SpendBars({ data }: { data: { month: string; total: number }[] }) {
  if (!data.length) return <p className="py-8 text-center text-xs text-muted">No approved purchase orders yet.</p>;
  return (
    <ResponsiveContainer width="100%" height={200}>
      <BarChart data={data.map((d) => ({ month: d.month, total: rupees(d.total) }))} margin={{ left: 8, right: 8, top: 8 }}>
        <CartesianGrid vertical={false} stroke="var(--color-line)" />
        <XAxis dataKey="month" tickLine={false} axisLine={false} fontSize={11} />
        <YAxis tickLine={false} axisLine={false} fontSize={11} width={70} tickFormatter={(v) => v.toLocaleString('en-PK')} />
        <Tooltip formatter={(v) => fmt(Number(v))} cursor={{ fill: 'rgba(0,180,255,0.08)' }} />
        <Bar dataKey="total" name="Purchases" fill={BLUE} radius={[4, 4, 0, 0]} maxBarSize={28} />
      </BarChart>
    </ResponsiveContainer>
  );
}
/** Projected usable stock per day; arrivals show as steps up. The zero line marks a stockout. */
export function ProjectionChart({ data, unit, reorderPoint }: { data: { day: string; stock: number }[]; unit: string; reorderPoint?: number }) {
  return (
    <ResponsiveContainer width="100%" height={220}>
      <LineChart data={data.slice(0, 91).map((d) => ({ day: d.day.slice(5), Stock: d.stock }))} margin={{ left: 8, right: 16, top: 8 }}>
        <CartesianGrid vertical={false} stroke="var(--color-line)" />
        <XAxis dataKey="day" tickLine={false} axisLine={false} fontSize={11} interval={13} />
        <YAxis tickLine={false} axisLine={false} fontSize={11} width={60} />
        <Tooltip formatter={(v) => `${Number(v).toLocaleString('en-PK')} ${unit}`} />
        {reorderPoint !== undefined && <ReferenceLine y={Math.round(reorderPoint)} stroke="#B45309" strokeDasharray="4 4" label={{ value: 'Reorder point', fontSize: 10, fill: '#B45309', position: 'insideTopRight' }} />}
        <Line type="stepAfter" dataKey="Stock" stroke={BLUE} strokeWidth={2} dot={false} />
      </LineChart>
    </ResponsiveContainer>
  );
}
