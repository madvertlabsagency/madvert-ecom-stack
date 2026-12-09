'use client';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

// Validated pair (scripts/validate_palette.js): CVD ΔE 18.3. Light blue is below 3:1 contrast, so the chart always
// has a legend, tooltips and a table view (Reports) beside it.
const SALES = '#0077B6', PROFIT = '#00B4FF';
const rupees = (minor: number) => Math.round(minor / 100);
const fmt = (v: number) => `Rs ${v.toLocaleString('en-PK')}`;

export function TrendChart({ data }: { data: { day: string; netSales: number; profit: number }[] }) {
  const rows = data.map((d) => ({ day: d.day.slice(5), 'Net sales': rupees(d.netSales), Profit: rupees(d.profit) }));
  return (
    <ResponsiveContainer width="100%" height={240}>
      <BarChart data={rows} barGap={2} margin={{ left: 8, right: 8, top: 8 }}>
        <CartesianGrid vertical={false} stroke="var(--color-line)" />
        <XAxis dataKey="day" tickLine={false} axisLine={false} fontSize={11} />
        <YAxis tickLine={false} axisLine={false} fontSize={11} width={70} tickFormatter={(v) => v.toLocaleString('en-PK')} />
        <Tooltip formatter={(v) => fmt(Number(v))} cursor={{ fill: 'rgba(0,180,255,0.08)' }} />
        <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
        <Bar dataKey="Net sales" fill={SALES} radius={[4, 4, 0, 0]} maxBarSize={22} />
        <Bar dataKey="Profit" fill={PROFIT} radius={[4, 4, 0, 0]} maxBarSize={22} />
      </BarChart>
    </ResponsiveContainer>
  );
}

/** One series, so no legend; each bar carries its value as a label in the list beside it. */
export function ExpenseBars({ data }: { data: { label: string; amount: number }[] }) {
  const rows = data.slice(0, 8).map((d) => ({ label: d.label, amount: rupees(d.amount) }));
  return (
    <ResponsiveContainer width="100%" height={Math.max(120, rows.length * 30)}>
      <BarChart data={rows} layout="vertical" margin={{ left: 8, right: 24 }}>
        <XAxis type="number" hide />
        <YAxis type="category" dataKey="label" width={150} tickLine={false} axisLine={false} fontSize={11} />
        <Tooltip formatter={(v) => fmt(Number(v))} cursor={{ fill: 'rgba(0,180,255,0.08)' }} />
        <Bar dataKey="amount" fill={SALES} radius={[0, 4, 4, 0]} maxBarSize={16} label={{ position: 'right', fontSize: 11, formatter: (v: unknown) => Number(v).toLocaleString('en-PK') }} />
      </BarChart>
    </ResponsiveContainer>
  );
}
