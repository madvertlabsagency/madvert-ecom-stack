import { requireGrowth } from '@/modules/growth/context';
import { read } from '@/modules/growth/page-data';
import { arrivalsFrom, readinessFor, simInputs, stockBySku } from '@/modules/growth/engine';
import { costModel } from '@/modules/growth/commerce';
import { simulate, SCENARIOS, type Scenario } from '@/modules/growth/metrics';
import { Button, Input, Label, Notice, PageHeader, Select, Table, Td, Th } from '@/components/ui';
import { Flash, Help, KV, Money, MoneyNotice, Num, Section, Status } from '@/components/growth/ui';
import { SimChart } from '@/components/growth/charts';

export const metadata = { title: 'Scaling simulator' };
const num = (v: string | undefined, d: number, lo: number, hi: number) => { const n = Number(v); return Number.isFinite(n) && v !== undefined && v !== '' ? Math.min(hi, Math.max(lo, n)) : d; };

export default async function Simulator({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireGrowth();
  const cur = staff.settings.currency, hide = !staff.caps.finance;
  const scale = num(sp.scale, 1.5, 0.25, 5);
  const horizon = num(sp.days, 30, 7, 90);
  const adj = { cpaChangePct: num(sp.cpa, 0, -50, 200), aovChangePct: num(sp.aov, 0, -50, 100), cvrChangePct: num(sp.cvr, 0, -50, 100) };
  const rtoOverride = sp.rto ? num(sp.rto, 0, 0, 90) / 100 : null;
  const data = await read(staff, async (tx) => {
    const skus = [...(await stockBySku(tx, staff.brand.id, staff.today)).keys()];
    const sku = sp.sku && skus.includes(sp.sku.toUpperCase()) ? sp.sku.toUpperCase() : skus[0] ?? null;
    const r = await readinessFor(tx, staff.brand.id, staff.today, { sku, scale });
    const cm = await costModel(tx, staff.brand.id);
    const [s] = await tx`select * from growth.settings where brand_id = ${staff.brand.id}`;
    let sims: ReturnType<typeof simulate>[] = [];
    if (r.unit && r.cpa) {
      const u = rtoOverride === null ? r.unit : { ...r.unit, rtoRate: rtoOverride };
      const base = simInputs(u, cm, s!, { currentDailySpend: r.spend30 / 30, newDailySpend: (r.spend30 / 30) * scale, currentCpa: r.cpa, available: r.stock?.item.available ?? 0, arrivals: arrivalsFrom(r.stock, staff.today), workingCapital: r.workingCapital ?? 0, horizonDays: horizon });
      sims = (Object.keys(SCENARIOS) as Scenario[]).map((k) => simulate({ ...base, ...adj }, k));
    }
    return { skus, sku, r, sims };
  });
  const { r, sims } = data;
  return (
    <>
      <PageHeader title="Scaling simulator & readiness" description="What happens to orders, contribution, stock and cash if you change spend. Deterministic projections from your last 30 days; three scenarios differ only in how fast CPA rises as spend grows." />
      <Flash sp={sp} />
      <MoneyNotice show={hide} />
      <Section title="Inputs">
        <form className="grid gap-3 p-5 sm:grid-cols-4 lg:grid-cols-8">
          <Label>Product<Select name="sku" defaultValue={data.sku ?? ''}>{data.skus.map((k) => <option key={k}>{k}</option>)}</Select></Label>
          <Label>Spend multiple<Input name="scale" defaultValue={scale} inputMode="decimal" /></Label>
          <Label>Days<Input name="days" defaultValue={horizon} inputMode="numeric" /></Label>
          <Label>CPA change %<Input name="cpa" defaultValue={adj.cpaChangePct} /></Label>
          <Label>Conversion change %<Input name="cvr" defaultValue={adj.cvrChangePct} /></Label>
          <Label>AOV change %<Input name="aov" defaultValue={adj.aovChangePct} /></Label>
          <Label>RTO % (override)<Input name="rto" defaultValue={sp.rto ?? ''} placeholder={r.rtoRate === null ? '' : String(Math.round(r.rtoRate * 100))} /></Label>
          <div className="flex items-end"><Button>Simulate</Button></div>
        </form>
        <p className="px-5 pb-4 text-xs text-muted">Current: <Money v={r.spend30 / 30} cur={cur} hide={hide} />/day spend · CPA <Money v={r.cpa} cur={cur} hide={hide} /> · break-even CPA <Money v={r.beCpa} cur={cur} hide={hide} /> · {r.paidOrders} paid orders in 30 days. Proposed: <Money v={(r.spend30 / 30) * scale} cur={cur} hide={hide} />/day.</p>
      </Section>

      <div className="grid gap-6 lg:grid-cols-5">
        <div className="lg:col-span-2">
          <Section title={`Readiness: ${String(r.status).replace(/_/g, ' ')}`} description="Rules are applied in order: not enough data, then losing money, then stock, then cash.">
            <div className="px-5 pt-3"><Status s={r.status} /></div>
            <Table><tbody>{r.checks.map((c) => <tr key={c.key}><Td><Status s={c.state} /></Td><Td className="text-sm">{c.label}<div className="text-[11px] text-muted">{c.detail}</div></Td></tr>)}</tbody></Table>
          </Section>
        </div>
        <div className="lg:col-span-3">
          <Section title={`Projection for ${horizon} days`}>
            {sims.length === 0 ? <Notice tone="warn">Not enough paid orders for this product to project. The simulator needs a current CPA and unit economics.</Notice> : <>
              <div className="p-4">{!hide && <SimChart data={sims.map((x) => ({ scenario: x.scenario, contribution: x.contribution, operatingProfit: x.operatingProfit }))} cur={cur} />}</div>
              <Table><thead><tr><Th>Scenario</Th><Th className="text-right">CPA</Th><Th className="text-right">Orders</Th><Th className="text-right">Delivered</Th><Th className="text-right">Revenue (delivered)</Th><Th className="text-right">Ad cash incl. tax</Th><Th className="text-right">Contribution after ads</Th><Th className="text-right">Units needed</Th><Th>Stockout</Th><Th className="text-right">Peak cash need</Th></tr></thead>
                <tbody>{sims.map((x) => <tr key={x.scenario}><Td className="capitalize">{x.scenario}</Td><Td className="text-right"><Money v={x.cpa} cur={cur} hide={hide} /></Td><Td className="text-right"><Num v={x.placed} /></Td><Td className="text-right"><Num v={x.delivered} /></Td>
                  <Td className="text-right"><Money v={x.revenue} cur={cur} hide={hide} /></Td><Td className="text-right"><Money v={x.adCash} cur={cur} hide={hide} /></Td><Td className="text-right font-semibold"><Money v={x.contribution} cur={cur} hide={hide} signed /></Td>
                  <Td className="text-right"><Num v={x.unitsRequired} /></Td><Td>{x.stockoutDay ? <Status s="critical" /> : '—'} {x.stockoutDay ? `day ${x.stockoutDay}` : ''}</Td><Td className="text-right"><Money v={x.cashNeed} cur={cur} hide={hide} />{x.additionalWorkingCapital > 0 && <div className="text-[11px] text-red-600">+<Money v={x.additionalWorkingCapital} cur={cur} hide={hide} /> beyond cash on hand</div>}</Td></tr>)}</tbody></Table>
            </>}
            <Help>
              <p>CPA at the new budget = current CPA × (new ÷ current spend)^k with k = 0.35 conservative, 0.20 base, 0.10 optimistic, then your % adjustments.</p>
              <p>Contribution per order uses your real AOV, product cost (Profit), packaging, courier, RTO cost, cancellations, fees and ad tax. Stock uses Supply&apos;s available units and scheduled arrivals; returned parcels come back after about 10 days. Cash assumes COD settles about 10 days after dispatch.</p>
            </Help>
          </Section>
          {r.stock && <Section title="Stock (Madvert Supply)"><div className="px-5 py-3"><KV k="Available units" v={<Num v={r.stock.item.available} />} /><KV k="Daily units now" v={r.stock.daily.toFixed(1)} /><KV k="Next arrival" v={r.stock.nextArrival ? `${r.stock.nextArrival.date} (${r.stock.nextArrival.qty} units)` : 'None scheduled'} /><KV k="Lead time" v={r.stock.leadDays === null ? '—' : `${r.stock.leadDays} days`} /></div></Section>}
          <p className="text-xs text-muted">To act on a projection, <a className="text-electric" href="/marketing/approvals#new">propose a budget change</a>. Nothing is changed in an ad account automatically.</p>
        </div>
      </div>
    </>
  );
}
