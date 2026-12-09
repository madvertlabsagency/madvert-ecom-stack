'use client';
import { Bar, BarChart, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

// Same validated pair as Profit (dark blue / light blue) plus a neutral for the third series. Every chart has a legend
// or a single series, and the numbers are also available in tables and exports.
const DARK = '#0077B6', LIGHT = '#00B4FF', GREY = '#64748B';
const k = (minor: number) => Math.round(minor / 100);
const fmt = (cur: string) => (v: unknown) => `${cur} ${Number(v).toLocaleString("en-US")}`;

export function SpendRevenueChart({ data, cur }: { data: { day: string; spend: number; revenue: number; delivered: number }[]; cur: string }) {
  const rows = data.map((d) => ({ day: d.day.slice(5), 'Ad spend': k(d.spend), 'Net revenue': k(d.revenue), 'Delivered revenue': k(d.delivered) }));
  return (
    <ResponsiveContainer width="100%" height={260}>
      <ComposedChart data={rows} margin={{ left: 8, right: 8, top: 8 }}>
        <CartesianGrid vertical={false} stroke="var(--color-line)" />
        <XAxis dataKey="day" tickLine={false} axisLine={false} fontSize={11} interval="preserveStartEnd" />
        <YAxis tickLine={false} axisLine={false} fontSize={11} width={72} tickFormatter={(v) => Number(v).toLocaleString('en-US')} />
        <Tooltip formatter={fmt(cur)} cursor={{ fill: 'rgba(0,180,255,0.08)' }} />
        <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
        <Bar dataKey="Net revenue" fill={LIGHT} radius={[3, 3, 0, 0]} maxBarSize={14} />
        <Line type="monotone" dataKey="Delivered revenue" stroke={DARK} strokeWidth={2} dot={false} />
        <Line type="monotone" dataKey="Ad spend" stroke={GREY} strokeWidth={2} strokeDasharray="4 3" dot={false} />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

export function HBars({ data, unit = '', money, cur = 'PKR' }: { data: { label: string; value: number }[]; unit?: string; money?: boolean; cur?: string }) {
  const rows = data.map((d) => ({ label: d.label, value: money ? k(d.value) : Math.round(d.value * 100) / 100 }));
  return (
    <ResponsiveContainer width="100%" height={Math.max(120, rows.length * 32)}>
      <BarChart data={rows} layout="vertical" margin={{ left: 8, right: 56 }}>
        <XAxis type="number" hide />
        <YAxis type="category" dataKey="label" width={170} tickLine={false} axisLine={false} fontSize={11} />
        <Tooltip formatter={(v) => (money ? fmt(cur)(Number(v)) : `${v}${unit}`)} cursor={{ fill: 'rgba(0,180,255,0.08)' }} />
        <Bar dataKey="value" fill={DARK} radius={[0, 4, 4, 0]} maxBarSize={16} label={{ position: 'right', fontSize: 11, formatter: (v: unknown) => `${Number(v).toLocaleString('en-US')}${unit}` }} />
      </BarChart>
    </ResponsiveContainer>
  );
}

export function SimChart({ data, cur }: { data: { scenario: string; contribution: number; operatingProfit: number }[]; cur: string }) {
  const rows = data.map((d) => ({ scenario: d.scenario, 'Contribution after ads': k(d.contribution), 'Operating profit': k(d.operatingProfit) }));
  return (
    <ResponsiveContainer width="100%" height={220}>
      <BarChart data={rows} margin={{ left: 8, right: 8, top: 8 }}>
        <CartesianGrid vertical={false} stroke="var(--color-line)" />
        <XAxis dataKey="scenario" tickLine={false} axisLine={false} fontSize={11} />
        <YAxis tickLine={false} axisLine={false} fontSize={11} width={80} tickFormatter={(v) => Number(v).toLocaleString('en-US')} />
        <Tooltip formatter={fmt(cur)} />
        <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
        <Bar dataKey="Contribution after ads" fill={DARK} radius={[4, 4, 0, 0]} maxBarSize={30} />
        <Bar dataKey="Operating profit" fill={LIGHT} radius={[4, 4, 0, 0]} maxBarSize={30} />
      </BarChart>
    </ResponsiveContainer>
  );
}

export function FunnelBars({ steps }: { steps: { label: string; value: number }[] }) {
  return (
    <ResponsiveContainer width="100%" height={220}>
      <BarChart data={steps} margin={{ left: 8, right: 8, top: 16 }}>
        <XAxis dataKey="label" tickLine={false} axisLine={false} fontSize={11} />
        <YAxis hide />
        <Tooltip formatter={(v) => Number(v).toLocaleString('en-US')} />
        <Bar dataKey="value" fill={DARK} radius={[4, 4, 0, 0]} maxBarSize={60} label={{ position: 'top', fontSize: 11, formatter: (v: unknown) => Number(v).toLocaleString('en-US') }} />
      </BarChart>
    </ResponsiveContainer>
  );
}
