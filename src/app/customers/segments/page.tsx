import { requireEngage, read } from '@/modules/engage/context';
import { dashboard, loadFacts, segmentsWithCounts } from '@/modules/engage/queries';
import { PageHeader, Table, Td, Th } from '@/components/ui';
import { Flash, Money, MoneyNotice, Num, Section, Status } from '@/components/engage/ui';
import { SegmentBuilder } from './builder';

export const metadata = { title: 'Customer segments' };
export default async function Segments({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireEngage();
  const cur = staff.settings.currency, hide = !staff.caps.finance;
  const segs = await read(staff, async (tx) => {
    const facts = await loadFacts(tx, staff.brand.id, staff.today, staff.settings.rules);
    const d = await dashboard(tx, staff.brand.id, staff.today, staff.today, staff.today);
    return segmentsWithCounts(tx, staff.brand.id, facts, staff.settings.rules, d.ov.aovMinor);
  });
  return (
    <>
      <PageHeader title="Customer segments" description="Dynamic: membership is recalculated every time from orders, tickets and consent. Built-in segments follow the thresholds in Settings." />
      <Flash sp={sp} />
      <MoneyNotice show={hide} />
      <Section title="Segments" description={`Estimated opportunity = size × average order value × ${staff.settings.rules.opportunityConversionPct}% assumed response. For comparing segments only; not a forecast or a promise.`}>
        <Table><thead><tr><Th>Segment</Th><Th>Consent filter</Th><Th className="text-right">Customers</Th><Th className="text-right">Excluded (no consent / opted out)</Th><Th className="text-right">Lifetime revenue</Th><Th className="text-right">Est. opportunity</Th></tr></thead>
          <tbody>{segs.map((s) => (
            <tr key={s.id}><Td><a className="font-semibold hover:text-electric" href={`/customers/segments/${s.id}`}>{s.name}</a>{s.is_system && <span className="ml-1 text-[10px] text-muted">built in</span>}<div className="text-[11px] text-muted">{s.description}</div></Td>
              <Td>{s.marketing_channel ? <Status s={s.marketing_channel} /> : <span className="text-xs text-muted">none</span>}</Td>
              <Td className="text-right"><Num v={s.size} /></Td><Td className="text-right">{s.marketing_channel ? <Num v={s.excludedNoConsent} /> : '—'}</Td>
              <Td className="text-right"><Money v={s.revenueMinor} cur={cur} hide={hide} /></Td><Td className="text-right"><Money v={s.opportunityMinor} cur={cur} hide={hide} /></Td></tr>
          ))}</tbody></Table>
      </Section>
      <Section id="new" title="Build a segment" description="Combine conditions with AND/OR. Segments use purchase, delivery, support and consent facts only; never health conditions inferred from products.">
        <SegmentBuilder disabled={!staff.caps.operate} />
      </Section>
    </>
  );
}
