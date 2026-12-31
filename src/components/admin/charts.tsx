'use client';
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

const AXIS = { fontSize: 11, fill: '#64748b' };

export function VolumeChart({ data }: { data: { day: string; created: number; delivered: number }[] }) {
  if (!data.length) return <p className="py-10 text-center text-xs text-muted">No shipments in this period.</p>;
  return (
    <div className="h-64" role="img" aria-label="Shipments created and delivered per day">
      <ResponsiveContainer>
        <LineChart data={data} margin={{ top: 8, right: 16, bottom: 0, left: -16 }}>
          <CartesianGrid stroke="var(--color-line)" vertical={false} />
          <XAxis dataKey="day" tick={AXIS} tickLine={false} axisLine={false} minTickGap={24} />
          <YAxis tick={AXIS} tickLine={false} axisLine={false} allowDecimals={false} />
          <Tooltip />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Line type="monotone" dataKey="created" name="Created" stroke="var(--app-accent)" strokeWidth={2} dot={false} />
          <Line type="monotone" dataKey="delivered" name="Delivered (now)" stroke="var(--color-ok)" strokeWidth={2} dot={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

export function CityChart({ data }: { data: { city: string; shipments: number; delivered: number; rto: number }[] }) {
  if (!data.length) return <p className="py-10 text-center text-xs text-muted">No shipments in this period.</p>;
  return (
    <div className="h-72" role="img" aria-label="Shipment volume by city">
      <ResponsiveContainer>
        <BarChart data={data} layout="vertical" margin={{ top: 4, right: 16, bottom: 0, left: 24 }}>
          <CartesianGrid stroke="var(--color-line)" horizontal={false} />
          <XAxis type="number" tick={AXIS} tickLine={false} axisLine={false} allowDecimals={false} />
          <YAxis type="category" dataKey="city" tick={AXIS} tickLine={false} axisLine={false} width={90} />
          <Tooltip />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Bar dataKey="delivered" name="Delivered" stackId="a" fill="var(--color-ok)" />
          <Bar dataKey="rto" name="Return to origin" stackId="a" fill="#f59e0b" />
          <Bar dataKey="shipments" name="All shipments" fill="var(--app-accent)" />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
