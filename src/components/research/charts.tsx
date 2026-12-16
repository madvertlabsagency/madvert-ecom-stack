'use client';
import { CartesianGrid, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis, ZAxis, ReferenceLine, Bar, BarChart, Legend } from 'recharts';

// Same validated blues as Profit and Growth. Every chart's numbers are also in the table beside it and in exports.
const DARK = '#0077B6', LIGHT = '#00B4FF', GREY = '#64748B';

/** Opportunity radar: score against evidence coverage. The upper-right is strong AND well evidenced. */
export function OpportunityRadar({ data }: { data: { code: string; name: string; score: number; coverage: number; shortlisted: boolean }[] }) {
  const pts = data.map((d) => ({ x: Math.round(d.coverage * 100), y: d.score, name: `${d.code} ${d.name}` }));
  return (
    <ResponsiveContainer width="100%" height={280}>
      <ScatterChart margin={{ left: 0, right: 16, top: 12, bottom: 8 }}>
        <CartesianGrid stroke="var(--color-line)" />
        <XAxis type="number" dataKey="x" name="Criteria rated" unit="%" domain={[0, 100]} fontSize={11} tickLine={false} />
        <YAxis type="number" dataKey="y" name="Score" domain={[0, 100]} fontSize={11} tickLine={false} width={36} />
        <ZAxis range={[70, 70]} />
        <ReferenceLine y={75} stroke={GREY} strokeDasharray="4 3" label={{ value: 'Strong 75', fontSize: 10, position: 'insideTopLeft', fill: GREY }} />
        <ReferenceLine x={60} stroke={GREY} strokeDasharray="4 3" label={{ value: 'Min. coverage 60%', fontSize: 10, position: 'insideBottomRight', fill: GREY }} />
        <Tooltip cursor={{ strokeDasharray: '3 3' }} content={({ payload }) => {
          const p = payload?.[0]?.payload as { name: string; x: number; y: number } | undefined;
          return p ? <div className="rounded border border-line bg-surface px-2 py-1 text-xs shadow"><b>{p.name}</b><br />Score {p.y}/100 · {p.x}% rated</div> : null;
        }} />
        <Scatter data={pts.filter((_, i) => !data[i]!.shortlisted)} fill={LIGHT} name="Opportunity" />
        <Scatter data={pts.filter((_, i) => data[i]!.shortlisted)} fill={DARK} name="Shortlisted" />
        <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
      </ScatterChart>
    </ResponsiveContainer>
  );
}

/** Theme frequency, negative mentions shown separately so the share of complaints is visible. */
export function ThemeBars({ data }: { data: { label: string; count: number; negative: number }[] }) {
  const rows = data.map((d) => ({ label: d.label, Negative: d.negative, 'Other mentions': d.count - d.negative }));
  return (
    <ResponsiveContainer width="100%" height={Math.max(160, rows.length * 28 + 40)}>
      <BarChart data={rows} layout="vertical" margin={{ left: 8, right: 16 }}>
        <CartesianGrid horizontal={false} stroke="var(--color-line)" />
        <XAxis type="number" allowDecimals={false} fontSize={11} tickLine={false} />
        <YAxis type="category" dataKey="label" width={150} fontSize={11} tickLine={false} axisLine={false} />
        <Tooltip />
        <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
        <Bar dataKey="Negative" stackId="a" fill={DARK} maxBarSize={16} />
        <Bar dataKey="Other mentions" stackId="a" fill={LIGHT} maxBarSize={16} radius={[0, 3, 3, 0]} />
      </BarChart>
    </ResponsiveContainer>
  );
}
