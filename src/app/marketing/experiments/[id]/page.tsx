import { notFound } from 'next/navigation';
import { requireGrowth } from '@/modules/growth/context';
import { read } from '@/modules/growth/page-data';
import { evaluateExperiment } from '@/modules/growth/metrics';
import { Button, Input, Label, Notice, PageHeader, Table, Td, Textarea, Th } from '@/components/ui';
import { Flash, KV, Money, MoneyNotice, Pct, Ratio, Section, Status } from '@/components/growth/ui';
import { concludeExperimentAction, variantResultsAction } from '../../actions';

export const metadata = { title: 'Experiment' };
export default async function ExperimentPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const staff = await requireGrowth();
  const cur = staff.settings.currency, hide = !staff.caps.finance;
  const d = await read(staff, async (tx) => {
    const [e] = await tx`select *, start_on::text as start_on, end_on::text as end_on from growth.experiments where id = ${id} and brand_id = ${staff.brand.id}`;
    if (!e) return null;
    const vs = await tx`select v.*, v.spend_minor::bigint as spend, v.revenue_minor::bigint as revenue, c.code from growth.experiment_variants v left join growth.creatives c on c.id = v.creative_id where v.experiment_id = ${id} order by v.is_control desc, v.name`;
    return { e, vs };
  });
  if (!d) notFound();
  const { e, vs } = d;
  const ev = vs.length >= 2 ? evaluateExperiment(vs.map((v) => ({ id: v.id, name: v.name, isControl: v.is_control, impressions: Number(v.impressions), clicks: Number(v.clicks), sessions: Number(v.sessions), conversions: Number(v.conversions), spend: Number(v.spend), revenue: Number(v.revenue) })),
    { metric: e.primary_metric, minConversions: e.min_conversions_per_variant, confidence: Number(e.confidence_required), design: e.design }) : null;
  const done = ['completed', 'stopped'].includes(e.status);
  return (
    <>
      <PageHeader title={`${e.code} · ${e.title}`} description={`${String(e.kind).replace(/_/g, ' ')} · ${e.design} · primary metric ${String(e.primary_metric).toUpperCase()} · ${e.start_on ?? '?'} → ${e.end_on ?? '?'}`} />
      <Flash sp={sp} />
      <MoneyNotice show={hide} />
      {e.design === 'observational' && <Notice tone="warn">Observational design: the result shows a correlation, not proven causation. Seasonality, budget and stock can explain differences.</Notice>}
      <div className="grid gap-6 lg:grid-cols-3">
        <Section title="Plan"><div className="px-5 py-3 text-sm">
          <KV k="Status" v={<Status s={e.status} />} /><KV k="Result" v={<Status s={e.result} />} /><KV k="Variable" v={e.test_variable ?? '—'} />
          <KV k="Min conversions / variant" v={e.min_conversions_per_variant} /><KV k="Confidence required" v={`${Math.round(Number(e.confidence_required) * 100)}%`} /><KV k="Budget" v={<Money v={e.budget_minor === null ? null : Number(e.budget_minor)} cur={cur} hide={hide} />} />
          <p className="mt-3 text-xs font-semibold text-muted">Hypothesis</p><p>{e.hypothesis}</p>
          {e.guardrails && <><p className="mt-2 text-xs font-semibold text-muted">Guardrails</p><p>{e.guardrails}</p></>}
        </div></Section>
        <div className="lg:col-span-2">
          <Section title="Variants" description={ev ? ev.summary : 'Add results to evaluate.'}>
            <Table><thead><tr><Th>Variant</Th><Th className="text-right">Spend</Th><Th className="text-right">Impr.</Th><Th className="text-right">Clicks</Th><Th className="text-right">Sessions</Th><Th className="text-right">Conv.</Th><Th className="text-right">Rate</Th><Th className="text-right">Lift</Th><Th className="text-right">p</Th><Th className="text-right">ROAS</Th></tr></thead>
              <tbody>{vs.map((v) => { const r = ev?.rows.find((x) => x.id === v.id); return (
                <tr key={v.id}><Td>{v.name}{v.is_control && <span className="ml-1 text-[10px] text-muted">control</span>}{v.code && <div className="text-[11px]"><a className="text-electric" href={`/marketing/creatives/${v.creative_id}`}>{v.code}</a></div>}{e.winner_variant_id === v.id && <Status s="winner" />}</Td>
                  <Td className="text-right"><Money v={Number(v.spend)} cur={cur} hide={hide} /></Td><Td className="text-right">{Number(v.impressions).toLocaleString()}</Td><Td className="text-right">{Number(v.clicks).toLocaleString()}</Td><Td className="text-right">{Number(v.sessions).toLocaleString()}</Td><Td className="text-right">{v.conversions}</Td>
                  <Td className="text-right"><Pct v={r?.rate ?? null} d={2} /></Td><Td className="text-right"><Pct v={r?.lift ?? null} /></Td><Td className="text-right">{r?.p === null || r?.p === undefined ? '—' : r.p.toFixed(3)}</Td><Td className="text-right"><Ratio v={r?.roas ?? null} /></Td></tr>); })}</tbody></Table>
          </Section>
        </div>
      </div>
      {!done && <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Record results" description={`From the ad platform or analytics. Spend and revenue in ${cur}.`}>
          <form action={variantResultsAction} className="grid gap-2 p-5 sm:grid-cols-4"><input type="hidden" name="experimentId" value={id} />
            <Label className="sm:col-span-4">Variant<select name="variantId" className="h-9 rounded-lg border border-line bg-surface px-3 text-sm">{vs.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select></Label>
            {['spend', 'impressions', 'clicks', 'sessions', 'conversions', 'revenue'].map((k) => <Label key={k}>{k}<Input name={k} inputMode="decimal" /></Label>)}
            <div className="flex items-end"><Button variant="outline" disabled={!staff.caps.operate}>Save</Button></div></form>
        </Section>
        <Section title="Conclude" description="The result (winner / no difference / inconclusive) is set from the statistics above, not by hand.">
          <form action={concludeExperimentAction} className="grid gap-2 p-5"><input type="hidden" name="experimentId" value={id} />
            <Label>What we learned<Textarea name="learning" required /></Label><Label>Decision<Input name="decision" required placeholder="Roll out B to all Shilajit campaigns" /></Label><Label>Next action<Input name="nextAction" /></Label>
            <div className="flex gap-2"><Button disabled={!staff.caps.approve}>Conclude</Button><Button variant="outline" name="stop" value="1" disabled={!staff.caps.approve}>Stop early</Button></div></form>
        </Section>
      </div>}
      {done && <Section title="Learning"><div className="space-y-2 p-5 text-sm"><p className="whitespace-pre-line">{e.learning}</p><p><b>Decision:</b> {e.decision}</p>{e.next_action && <p><b>Next:</b> {e.next_action}</p>}</div></Section>}
    </>
  );
}
