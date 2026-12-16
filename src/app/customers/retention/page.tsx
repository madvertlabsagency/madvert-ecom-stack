import { requireEngage, read } from '@/modules/engage/context';
import { dashboard, loadFacts } from '@/modules/engage/queries';
import { PageHeader, Table, Td, Th } from '@/components/ui';
import { Flash, Help, Money, MoneyNotice, Num, Pct, Section } from '@/components/engage/ui';

export const metadata = { title: 'Retention performance' };
const RFM = ['Champions', 'Loyal', 'Potential loyalists', 'New', 'Promising', 'Needs attention', 'At risk', 'Cannot lose', 'Hibernating', 'Lost'];
export default async function Retention({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireEngage();
  const cur = staff.settings.currency, hide = !staff.caps.finance;
  const { d, facts } = await read(staff, async (tx) => ({ d: await dashboard(tx, staff.brand.id, staff.today, staff.today, staff.today), facts: await loadFacts(tx, staff.brand.id, staff.today, staff.settings.rules) }));
  const buyers = facts.filter((f) => f.validOrders > 0);
  const grid: number[][] = [5, 4, 3, 2, 1].map((r) => [1, 2, 3, 4, 5].map((f) => buyers.filter((b) => b.r === r && b.f === f).length));
  const max = Math.max(1, ...grid.flat());
  const windows = d.cohorts[0]?.windows.map((w) => w.days) ?? [30, 60, 90, 180];
  return (
    <>
      <PageHeader title="Retention performance" description="Cohorts, repeat purchases and RFM, calculated from orders with documented formulas. No AI is used for any figure here." />
      <Flash sp={sp} />
      <MoneyNotice show={hide} />
      <Section title="Repeat-purchase cohorts" description="Customers grouped by the month of their first order. Each cell: share who placed a second order within N days of their first. Grey italic cells are immature: some members have not been observed for N days yet, so the figure can still rise. Do not compare them with mature cells.">
        <Table><thead><tr><Th>First order month</Th><Th className="text-right">Customers</Th>{windows.map((w) => <Th key={w} className="text-right">{w} days</Th>)}<Th className="text-right">Revenue per customer to date</Th></tr></thead>
          <tbody>{[...d.cohorts].reverse().map((c) => (
            <tr key={c.month}><Td className="font-semibold">{c.month}</Td><Td className="text-right"><Num v={c.size} /></Td>
              {c.windows.map((w) => <Td key={w.days} className={`text-right ${w.mature ? '' : 'italic text-muted'}`} title={w.mature ? 'Fully observed' : 'Immature: still being observed'}>{w.rate === null ? '—' : <Pct v={w.rate} />}</Td>)}
              <Td className="text-right"><Money v={c.revenuePerCustomerMinor} cur={cur} hide={hide} /></Td></tr>
          ))}{d.cohorts.length === 0 && <tr><Td colSpan={windows.length + 3} className="py-8 text-center text-xs text-muted">No orders yet.</Td></tr>}</tbody></Table>
      </Section>
      <div className="grid gap-6 xl:grid-cols-2">
        <Section title="RFM grid" description="Rows: recency score (5 = most recent). Columns: frequency score (5 = most orders). Each cell counts customers.">
          <div className="overflow-x-auto p-5"><table className="mx-auto text-xs"><thead><tr><th className="px-2 py-1 text-left text-muted">R \ F</th>{[1, 2, 3, 4, 5].map((f) => <th key={f} className="px-3 py-1 text-muted">F{f}</th>)}</tr></thead>
            <tbody>{grid.map((row, i) => <tr key={i}><td className="px-2 py-1 font-semibold text-muted">R{5 - i}</td>{row.map((n, j) => (
              <td key={j} className="px-1 py-1"><div className="flex h-10 w-14 items-center justify-center rounded-md font-semibold tabular-nums" style={{ background: n ? `rgba(0,119,182,${0.12 + 0.75 * (n / max)})` : 'transparent', color: n / max > 0.5 ? 'white' : undefined }}>{n || ''}</div></td>))}</tr>)}</tbody></table></div>
        </Section>
        <Section title="RFM segments" description="Names follow the rules in CUSTOMER_SEGMENTATION.md.">
          <Table><thead><tr><Th>Segment</Th><Th className="text-right">Customers</Th><Th className="text-right">Share</Th><Th className="text-right">Lifetime revenue</Th></tr></thead>
            <tbody>{RFM.map((name) => { const xs = buyers.filter((b) => b.rfmSegment === name); return (
              <tr key={name}><Td>{name}</Td><Td className="text-right"><Num v={xs.length} /></Td><Td className="text-right"><Pct v={buyers.length ? xs.length / buyers.length : null} /></Td><Td className="text-right"><Money v={xs.reduce((a, x) => a + x.revenueMinor, 0)} cur={cur} hide={hide} /></Td></tr>); })}</tbody></Table>
        </Section>
      </div>
      <Section title="Product repurchase" description="Of the customers who bought a product, how many bought it again. Purchase facts only: this does not say anything about why or about anyone’s health.">
        <Table><thead><tr><Th>Product</Th><Th className="text-right">Buyers</Th><Th className="text-right">Bought again</Th><Th className="text-right">Repurchase rate</Th></tr></thead>
          <tbody>{d.products.map((p) => <tr key={p.sku}><Td>{p.title}<div className="text-[11px] text-muted">{p.sku}</div></Td><Td className="text-right"><Num v={p.buyers} /></Td><Td className="text-right"><Num v={p.repeatBuyers} /></Td><Td className="text-right"><Pct v={p.rate} /></Td></tr>)}
            {d.products.length === 0 && <tr><Td colSpan={4} className="py-8 text-center text-xs text-muted">No product lines yet.</Td></tr>}</tbody></Table>
      </Section>
      <Help>
        <p><b>Cohort rate</b> = customers in the cohort with a second non-cancelled order within N days of their first ÷ cohort size.</p>
        <p><b>Mature</b> when the last day of the cohort month + N days is on or before today.</p>
        <p><b>Recency</b> scores use days since last order with thresholds {staff.settings.rules.rfm.recencyDays.join(' / ')}; <b>frequency</b> uses order counts {staff.settings.rules.rfm.frequency.join(' / ')}; <b>monetary</b> uses lifetime revenue. Change them in Settings.</p>
      </Help>
    </>
  );
}
