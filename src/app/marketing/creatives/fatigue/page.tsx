import { requireGrowth } from '@/modules/growth/context';
import { read } from '@/modules/growth/page-data';
import { creativeFatigue } from '@/modules/growth/engine';
import { PageHeader, Table, Td, Th } from '@/components/ui';
import { Flash, Help, Money, MoneyNotice, Pct, Section, Status } from '@/components/growth/ui';

export const metadata = { title: 'Fatigue monitor' };
const ORDER = ['confirmed', 'potential', 'insufficient_evidence', 'healthy'];
export default async function Fatigue({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireGrowth();
  const cur = staff.settings.currency, hide = !staff.caps.finance;
  const list = (await read(staff, (tx) => creativeFatigue(tx, staff.brand.id, staff.today))).sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status));
  const r = (w: { linkClicks: number; impressions: number }) => (w.impressions ? w.linkClicks / w.impressions : null);
  return (
    <>
      <PageHeader title="Creative fatigue monitor" description="Last 7 complete days vs the 14 days before (scaled to a week). Confirmed fatigue needs at least two signals, a statistically significant CTR drop and a CPA rise, with no big budget shift that would explain it." />
      <Flash sp={sp} />
      <MoneyNotice show={hide} />
      <Help><p>Signals: CTR down ≥20%, CPA up ≥25%, frequency up ≥20%, conversion rate down ≥20%. Minimum data: 5,000 impressions, spend 3,000 and 10 conversions in the window (thresholds in Settings). Below that the status is “insufficient evidence”, never “healthy”.</p></Help>
      <Section title={`${list.length} creatives with recent delivery`}>
        <Table><thead><tr><Th>Creative</Th><Th>Status</Th><Th className="text-right">CTR before → now</Th><Th className="text-right">Spend/week before → now</Th><Th className="text-right">Purchases/week</Th><Th>Evidence</Th><Th className="text-right">Age</Th></tr></thead>
          <tbody>{list.map((f) => (
            <tr key={f.creative.id}><Td><a className="font-semibold text-electric" href={`/marketing/creatives/${f.creative.id}`}>{f.creative.code}</a> {f.creative.name}</Td><Td><Status s={f.status} /></Td>
              <Td className="text-right whitespace-nowrap"><Pct v={r(f.base)} d={2} /> → <Pct v={r(f.recent)} d={2} /></Td><Td className="text-right whitespace-nowrap"><Money v={f.base.spend} cur={cur} hide={hide} /> → <Money v={f.recent.spend} cur={cur} hide={hide} /></Td>
              <Td className="text-right whitespace-nowrap">{f.base.purchases.toFixed(1)} → {f.recent.purchases.toFixed(1)}</Td><Td className="max-w-96 text-xs">{f.evidence.join('; ') || '—'}{f.caveats.length > 0 && <div className="text-muted">{f.caveats.join(' ')}</div>}</Td><Td className="text-right text-xs">{f.ageDays ?? '—'} d</Td></tr>
          ))}</tbody></Table>
      </Section>
    </>
  );
}
