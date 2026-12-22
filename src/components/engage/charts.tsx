'use client';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

// Same validated pair as Profit and Growth (dark blue / light blue). Every chart has a legend or one series, and the
// same numbers are in a table next to it or in the export.
const DARK = '#0077B6', LIGHT = '#00B4FF';
const k = (minor: number) => Math.round(minor / 100);

export function CustomerGrowthChart({ data }: { data: { month: string; newCustomers: number; returningCustomers: number }[] }) {
  const rows = data.map((d) => ({ month: d.month, 'New customers': d.newCustomers, 'Returning customers': d.returningCustomers }));
  return (
    <ResponsiveContainer width="100%" height={240}>
      <BarChart data={rows} margin={{ left: 0, right: 8, top: 8 }}>
        <CartesianGrid vertical={false} stroke="var(--color-line)" />
        <XAxis dataKey="month" tickLine={false} axisLine={false} fontSize={11} />
        <YAxis tickLine={false} axisLine={false} fontSize={11} width={40} allowDecimals={false} />
        <Tooltip cursor={{ fill: 'rgba(0,180,255,0.08)' }} />
        <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
        <Bar dataKey="New customers" stackId="a" fill={LIGHT} maxBarSize={28} />
        <Bar dataKey="Returning customers" stackId="a" fill={DARK} radius={[3, 3, 0, 0]} maxBarSize={28} />
      </BarChart>
    </ResponsiveContainer>
  );
}

export function RevenueSplitChart({ data, cur }: { data: { month: string; revenueNewMinor: number; revenueReturningMinor: number }[]; cur: string }) {
  const rows = data.map((d) => ({ month: d.month, 'From new customers': k(d.revenueNewMinor), 'From returning customers': k(d.revenueReturningMinor) }));
  return (
    <ResponsiveContainer width="100%" height={240}>
      <BarChart data={rows} margin={{ left: 8, right: 8, top: 8 }}>
        <CartesianGrid vertical={false} stroke="var(--color-line)" />
        <XAxis dataKey="month" tickLine={false} axisLine={false} fontSize={11} />
        <YAxis tickLine={false} axisLine={false} fontSize={11} width={72} tickFormatter={(v) => Number(v).toLocaleString('en-US')} />
        <Tooltip formatter={(v) => `${cur} ${Number(v).toLocaleString('en-US')}`} cursor={{ fill: 'rgba(0,180,255,0.08)' }} />
        <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
        <Bar dataKey="From new customers" stackId="a" fill={LIGHT} maxBarSize={28} />
        <Bar dataKey="From returning customers" stackId="a" fill={DARK} radius={[3, 3, 0, 0]} maxBarSize={28} />
      </BarChart>
    </ResponsiveContainer>
  );
}
