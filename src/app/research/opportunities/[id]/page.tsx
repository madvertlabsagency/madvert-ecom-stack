import { notFound } from 'next/navigation';
import { requireResearch, read } from '@/modules/research/context';
import { STAGES, VALIDATION_QUESTIONS, EVIDENCE_CATEGORIES, EVIDENCE_KINDS, stageGaps, feasibilityDefaults, ORIGINS, type Stage } from '@/modules/research/operations';
import { COMPONENTS, MARKET_CRITERIA, explainScore, resolveWeights, type ScoreResult } from '@/modules/research/scoring';
import { SCENARIO_NOTE, type FeasibilityInputs, type FeasibilityResult } from '@/modules/research/feasibility';
import { formatMinor } from '@/modules/profit/money';
import { Badge, Button, Empty, Input, LinkButton, Notice, PageHeader, Select, Table, Td, Th, Textarea } from '@/components/ui';
import { Flash, Section, VerdictBadge, Score, human, F, T, S, Grid, Check, CanNot, Fictional, Reliability, Ext, KV, Money, Status , dt } from '@/components/research/ui';
import { assessMarketAction, addEvidenceAction, feasibilityAction, moveStageAction, rateAction, shortlistAction, signComplianceAction, updateOpportunityAction, validationAction } from '../../actions';

export const metadata = { title: 'Opportunity' };
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export default async function Opportunity({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const staff = await requireResearch();
  const B = staff.brand.id, cur = staff.settings.currency;
  const d = await read(staff, async (tx) => {
    const [o] = await tx`select * from research.opportunities where id = ${id} and brand_id = ${B}`;
    if (!o) return null;
    const [run] = await tx`select * from research.score_runs where opportunity_id = ${id} order by computed_at desc, id desc limit 1`;
    const runs = await tx`select score, verdict, coverage, computed_at from research.score_runs where opportunity_id = ${id} order by computed_at desc, id desc limit 8`;
    const feas = await tx`select scenario, inputs, results, assumptions, sources, computed_at from research.feasibility where opportunity_id = ${id}`;
    const ev = await tx`select * from research.evidence where opportunity_id = ${id} order by category, observed_on desc`;
    const sup = await tx`select id, name, kind, status, country from research.supplier_candidates where opportunity_id = ${id} order by name`;
    const mk = await tx`select id, country, name from research.markets where brand_id = ${B} order by name`;
    const ma = await tx`select ma.*, m.name from research.market_assessments ma join research.markets m on m.id = ma.market_id where ma.opportunity_id = ${id} order by ma.score desc nulls last`;
    const av = await tx`select id, name, market, status from research.avatars where opportunity_id = ${id}`;
    const hist = await tx`select from_stage, to_stage, note, created_at from research.stage_events where opportunity_id = ${id} order by created_at desc limit 30`;
    const gaps = o.stage === 'rejected' || o.stage === 'approved' ? [] : await stageGaps(tx, B, id, o.stage as Stage);
    const defaults = await feasibilityDefaults(tx, B, id);
    const [signer] = o.compliance_signed_by ? await tx`select coalesce(full_name, email) as n from core.profiles where id = ${o.compliance_signed_by}` : [];
    return { o, run, runs, feas, ev, sup, mk, ma, av, hist, gaps, defaults, signer: signer?.n as string | undefined };
  });
  if (!d) notFound();
  const { o } = d;
  const weights = resolveWeights(staff.settings.scoring_profile, staff.settings.scoring_weights);
  const result: ScoreResult | null = d.run ? { score: d.run.score, verdict: d.run.verdict, coverage: Number(d.run.coverage), gates: d.run.gates, components: d.run.components } : null;
  const idx = STAGES.indexOf(o.stage as never);
  const next = idx >= 0 && idx < STAGES.length - 1 ? STAGES[idx + 1] : null;
  const prev = idx > 0 ? STAGES[idx - 1] : null;
  const ratings = (o.ratings ?? {}) as Record<string, { value: number; note: string | null }>;
  const validation = (o.validation ?? {}) as Record<string, { status: string; answer: string }>;
  const base = d.feas.find((f) => f.scenario === 'base');
  const inp: Partial<FeasibilityInputs> = base ? (base.inputs as FeasibilityInputs) : d.defaults.inputs;
  const srcs: Record<string, string> = base ? (base.sources ?? {}) : d.defaults.sources;
  const mv = (k: keyof FeasibilityInputs) => (inp[k] === undefined || inp[k] === null ? '' : formatMinor(Number(inp[k]), cur, { symbol: false }));
  const pv = (k: keyof FeasibilityInputs) => (inp[k] === undefined || inp[k] === null ? '' : String(Number(inp[k]) / 100));
  const hint = (k: string) => srcs[k] ?? undefined;
  const fin = staff.caps.finance;
  const here = `/research/opportunities/${id}`;
  return (
    <>
      <PageHeader title={`${o.code} · ${o.name}`} description={<>{o.category ?? 'No category'} · {human(o.origin)} · researched {dt(o.researched_on ?? '')} · confidence {o.confidence} <Fictional on={o.is_fictional} /></>}
        actions={<>
          <LinkButton href={`${here}/report`} size="sm" variant="outline">Validation report</LinkButton>
          <LinkButton href={`/research/export?report=validation&id=${id}&format=pdf`} size="sm" variant="outline">PDF</LinkButton>
          {staff.caps.operate && <form action={shortlistAction}><input type="hidden" name="id" value={id} /><input type="hidden" name="on" value={o.shortlisted ? '0' : '1'} /><Button size="sm" variant={o.shortlisted ? 'outline' : 'accent'}>{o.shortlisted ? 'Remove from shortlist' : 'Shortlist'}</Button></form>}
        </>} />
      <Flash sp={sp} />
      <div className="mb-6 grid gap-3 md:grid-cols-4">
        <div className="rounded-xl border border-line bg-surface p-4"><p className="text-xs font-semibold text-muted">Score</p><Score score={o.score} coverage={o.coverage} size="lg" /></div>
        <div className="rounded-xl border border-line bg-surface p-4"><p className="text-xs font-semibold text-muted">Verdict</p><div className="mt-2"><VerdictBadge v={o.verdict} /></div></div>
        <div className="rounded-xl border border-line bg-surface p-4"><p className="text-xs font-semibold text-muted">Stage</p><p className="mt-1 text-lg font-extrabold">{human(o.stage)}</p></div>
        <div className="rounded-xl border border-line bg-surface p-4"><p className="text-xs font-semibold text-muted">Evidence</p><p className="mt-1 text-lg font-extrabold">{d.ev.length}</p><p className="text-[11px] text-muted">{d.ev.filter((e) => e.review_status === 'pending').length} waiting for review</p></div>
      </div>

      <Section id="stage" title="Validation stage" description="Each stage has a gate. Moving forward one stage checks it; going back is always allowed. Approval and rejection need the approve permission and are recorded with a reason.">
        <div className="p-5">
          <ol className="mb-4 flex flex-wrap gap-1 text-[11px]">{[...STAGES].map((s, i) => <li key={s} className={`rounded px-2 py-1 ${s === o.stage ? 'bg-electric font-bold text-navy' : i < idx ? 'bg-canvas text-ink' : 'bg-canvas text-muted'}`}>{human(s)}</li>)}{o.stage === 'rejected' && <li className="rounded bg-red-600 px-2 py-1 font-bold text-white">Rejected</li>}</ol>
          {o.decision_note && <p className="mb-3 text-sm"><b>Decision note:</b> {o.decision_note}</p>}
          {d.gaps.length > 0 && <Notice tone="warn">Before moving to {human(next)}: {d.gaps.join(' ')}</Notice>}
          {o.stage === 'compliance_review' && (o.compliance_signed_at
            ? <Notice tone="ok">Compliance signed off by {d.signer ?? 'a reviewer'} on {new Date(o.compliance_signed_at).toISOString().slice(0, 10)}: {o.compliance_note}</Notice>
            : staff.caps.compliance ? (
              <form action={signComplianceAction} className="mb-4 grid gap-2 rounded-lg border border-line p-3"><input type="hidden" name="id" value={id} />
                <p className="text-xs text-muted">Qualified human review only. Record what you checked: label requirements, claims, ingredient documents, market rules. AI cannot sign this.</p>
                <Textarea name="note" rows={2} required minLength={10} /><div><Button size="sm">Sign off compliance review</Button></div></form>)
              : <Notice tone="info">Waiting for a compliance reviewer to sign off.</Notice>)}
          {staff.caps.operate && o.stage !== 'rejected' && (
            <div className="flex flex-wrap items-end gap-2">
              {next && <form action={moveStageAction}><input type="hidden" name="id" value={id} /><input type="hidden" name="to" value={next} /><Button size="sm" disabled={d.gaps.length > 0 || (next === 'approved' && !staff.caps.approve)}>Move to {human(next)}</Button></form>}
              {prev && o.stage !== 'approved' && <form action={moveStageAction}><input type="hidden" name="id" value={id} /><input type="hidden" name="to" value={prev} /><Button size="sm" variant="ghost">Back to {human(prev)}</Button></form>}
              {staff.caps.approve && <form action={moveStageAction} className="flex gap-2"><input type="hidden" name="id" value={id} /><input type="hidden" name="to" value="rejected" /><Input name="note" placeholder="Reason for rejecting" required className="w-64" /><Button size="sm" variant="danger">Reject</Button></form>}
            </div>)}
          {staff.caps.operate && o.stage === 'rejected' && <form action={moveStageAction}><input type="hidden" name="id" value={id} /><input type="hidden" name="to" value="idea" /><Button size="sm" variant="outline">Reopen as an idea</Button></form>}
        </div>
      </Section>

      <Section id="score" title="Score breakdown" description={`Profile: ${human(staff.settings.scoring_profile)}. Each criterion is a 0–5 rating by a person, except the derived ones (evidence completeness, margin from the base feasibility scenario, supplier availability). Missing ratings lower the coverage, not the score.`}>
        {result ? <ul className="list-disc space-y-1 px-10 py-4 text-sm">{explainScore(result).map((l, i) => <li key={i}>{l}</li>)}</ul> : <Empty title="Not scored yet" />}
        <form action={rateAction}><input type="hidden" name="id" value={id} />
          <Table><thead><tr><Th>Criterion</Th><Th>Weight</Th><Th>Value (0–5)</Th><Th>Points</Th><Th>Note / evidence</Th></tr></thead><tbody>
            {COMPONENTS.map((c) => { const comp = result?.components.find((x) => x.key === c.key); return (
              <tr key={c.key}>
                <Td><span className="font-semibold">{c.label}</span>{c.risk && <Badge tone="warn" className="ml-1">risk: 5 = low risk</Badge>}<div className="text-[11px] text-muted">{c.help}</div></Td>
                <Td className="text-xs">{weights[c.key]}</Td>
                <Td>{c.derived ? <span className="text-xs">{comp?.value ?? '—'} <span className="text-muted">(derived)</span></span> : <Input name={`r_${c.key}`} type="number" step="0.5" min="0" max="5" defaultValue={ratings[c.key]?.value ?? ''} className="w-20" disabled={!staff.caps.operate} />}</Td>
                <Td className="text-xs">{comp?.points ?? '—'}</Td>
                <Td>{c.derived ? <span className="text-[11px] text-muted">Calculated</span> : <Input name={`n_${c.key}`} defaultValue={ratings[c.key]?.note ?? ''} placeholder="Why this rating" disabled={!staff.caps.operate} />}</Td>
              </tr>); })}
          </tbody></Table>
          {staff.caps.operate && <div className="border-t border-line px-5 py-4"><Button size="sm">Save ratings and rescore</Button></div>}
        </form>
        {d.runs.length > 1 && <p className="px-5 pb-4 text-xs text-muted">Score history: {d.runs.map((r) => `${r.score ?? '—'} (${new Date(r.computed_at).toISOString().slice(0, 10)})`).join(' ← ')}</p>}
      </Section>

      <Section id="validation" title="Validation questions" description="Answer with what the evidence shows. 'Unknown' is a valid answer and is better than a guess.">
        <form action={validationAction}><input type="hidden" name="id" value={id} />
          <div className="divide-y divide-line">{VALIDATION_QUESTIONS.map(([k, q]) => (
            <div key={k} className="grid gap-2 px-5 py-3 md:grid-cols-[1fr_140px_2fr]">
              <p className="text-sm font-semibold">{q}</p>
              <Select name={`vs_${k}`} defaultValue={validation[k]?.status ?? 'unknown'} disabled={!staff.caps.operate}>{['unknown', 'yes', 'partial', 'no'].map((x) => <option key={x} value={x}>{human(x)}</option>)}</Select>
              <Input name={`va_${k}`} defaultValue={validation[k]?.answer ?? ''} placeholder="Answer and where it comes from" disabled={!staff.caps.operate} />
            </div>))}</div>
          {staff.caps.operate && <div className="border-t border-line px-5 py-4"><Button size="sm">Save answers</Button></div>}
        </form>
      </Section>

      <Section id="feasibility" title="Financial feasibility (estimate)" description={`Per placed order, tax-inclusive price. Prefilled values say where they came from. ${SCENARIO_NOTE} These are planning estimates, never actual results.`}>
        {d.feas.length > 0 && (
          <Table><thead><tr><Th>Scenario</Th><Th>Landed cost</Th><Th>Revenue / order</Th><Th>Contribution / order</Th><Th>Contribution margin</Th><Th>Break-even CPA</Th><Th>Break-even orders</Th><Th>Inventory</Th><Th>Working capital</Th></tr></thead><tbody>
            {['conservative', 'base', 'optimistic'].map((sc) => { const f = d.feas.find((x) => x.scenario === sc); if (!f) return null; const r = f.results as FeasibilityResult; return (
              <tr key={sc}><Td className="font-semibold">{human(sc)}{r.warnings.length > 0 && <div className="text-[11px] font-normal text-amber-700">{r.warnings.join(' ')}</div>}</Td>
                <Td><Money v={r.landedMinor} cur={cur} hide={!fin} /></Td><Td><Money v={r.revenuePerOrderMinor} cur={cur} hide={!fin} /></Td><Td><Money v={r.contributionPerOrderMinor} cur={cur} hide={!fin} signed /></Td>
                <Td>{r.contributionMarginBp === null ? '—' : `${(r.contributionMarginBp / 100).toFixed(1)}%`}</Td><Td><Money v={r.breakEvenCpaMinor} cur={cur} hide={!fin} /></Td><Td>{r.breakEvenOrders ?? 'n/a'}</Td>
                <Td><Money v={r.inventoryInvestmentMinor} cur={cur} hide={!fin} /></Td><Td><Money v={r.workingCapitalMinor} cur={cur} hide={!fin} /></Td></tr>); })}
          </tbody></Table>)}
        {!fin ? <CanNot what="edit feasibility (needs the finance permission)" /> : (
          <form action={feasibilityAction}><input type="hidden" name="id" value={id} /><input type="hidden" name="sources" value={JSON.stringify(srcs)} />
            <Grid cols={4}>
              <F label={`Selling price (${cur})`} name="price" defaultValue={mv('priceMinor')} hint={hint('priceMinor')} required />
              <F label="Average discount %" name="discountPct" defaultValue={pv('discountBp')} inputMode="decimal" />
              <F label="Sales tax included in price %" name="taxPct" defaultValue={pv('taxBp')} inputMode="decimal" />
              <F label="CPA per placed order" name="cpa" defaultValue={mv('cpaMinor')} hint="Assumption: test before trusting" />
              <F label="Raw material / unit" name="rawMaterial" defaultValue={mv('rawMaterialMinor')} hint={hint('rawMaterialMinor')} />
              <F label="Manufacturing / unit" name="manufacturing" defaultValue={mv('manufacturingMinor')} hint={hint('manufacturingMinor')} />
              <F label="Packaging / unit" name="packaging" defaultValue={mv('packagingMinor')} hint={hint('packagingMinor')} />
              <F label="Inbound freight + duty / unit" name="inbound" defaultValue={mv('inboundMinor')} hint={hint('inboundMinor')} />
              <F label="Courier / order" name="courier" defaultValue={mv('courierMinor')} hint={hint('courierMinor')} />
              <F label="Return (RTO) cost / order" name="returnCost" defaultValue={mv('returnCostMinor')} hint={hint('returnCostMinor')} />
              <F label="RTO rate %" name="rtoPct" defaultValue={pv('rtoBp')} inputMode="decimal" />
              <F label="Payment / COD fee %" name="paymentFeePct" defaultValue={pv('paymentFeeBp')} hint={hint('paymentFeeBp')} inputMode="decimal" />
              <F label="Damage rate %" name="damagePct" defaultValue={pv('damageBp')} hint={hint('damageBp')} inputMode="decimal" />
              <F label="One-off launch costs" name="fixedLaunch" defaultValue={mv('fixedLaunchMinor')} hint="Samples, lab tests, design, registration" />
              <F label="MOQ (units)" name="moqUnits" defaultValue={inp.moqUnits ?? ''} inputMode="numeric" />
              <F label="Planned orders / month" name="monthlyOrders" defaultValue={inp.monthlyOrders ?? ''} inputMode="numeric" />
              <F label="Cash cycle (months)" name="cashCycleMonths" defaultValue={inp.cashCycleMonths ?? 1} inputMode="numeric" />
              <T label="Assumptions and their sources" name="assumptions" defaultValue={base?.assumptions ?? ''} rows={2} className="md:col-span-3" />
            </Grid>
            <div className="border-t border-line px-5 py-4"><Button size="sm">Calculate three scenarios</Button></div>
          </form>)}
      </Section>

      <Section id="evidence" title={`Evidence (${d.ev.length})`} description="Every statement used in this decision, with its source, date and reliability. Scientific, regulatory, quality and claim evidence waits for a compliance reviewer.">
        {d.ev.length === 0 ? <Empty title="No evidence yet" /> : (
          <Table><thead><tr><Th>Category</Th><Th>Evidence</Th><Th>Source</Th><Th>Observed</Th><Th>Reliability</Th><Th>Review</Th></tr></thead><tbody>
            {d.ev.map((e: Row) => <tr key={e.id}><Td className="text-xs">{human(e.category)}<div className="text-muted">{human(e.kind)}</div></Td><Td><span className="font-semibold">{e.title}</span> <Fictional on={e.is_fictional} />{e.excerpt && <p className="text-xs text-muted">{e.excerpt}</p>}{e.category === 'scientific' && <p className="text-[11px] text-muted">{e.study_type} · {e.ingredient} · {human(e.evidence_level)}-level · limits: {e.limitations}</p>}</Td>
              <Td className="max-w-xs text-xs"><Ext href={e.url} />{e.source_name && <div className="text-muted">{e.source_name}</div>}</Td><Td className="whitespace-nowrap text-xs">{dt(e.observed_on ?? '')}</Td><Td><Reliability r={e.reliability} /></Td><Td>{e.review_status === 'not_required' ? <span className="text-xs text-muted">—</span> : <Status s={e.review_status} />}</Td></tr>)}
          </tbody></Table>)}
        {staff.caps.operate && (
          <details className="border-t border-line"><summary className="cursor-pointer px-5 py-3 text-sm font-semibold text-electric">Add evidence</summary>
            <form action={addEvidenceAction}><input type="hidden" name="opportunityId" value={id} /><input type="hidden" name="back" value={`${here}#evidence`} />
              <Grid>
                <S label="Category" name="category" options={EVIDENCE_CATEGORIES} /><S label="Kind" name="kind" options={EVIDENCE_KINDS} /><F label="Title" name="title" required />
                <F label="Source link" name="url" /><F label="Source name" name="sourceName" /><F label="Observed on" name="observedOn" type="date" />
                <S label="Reliability" name="reliability" options={[['unverified', 'Unverified'], ['verified_fact', 'Verified fact (I checked the source)'], ['third_party_estimate', 'Third-party estimate'], ['hypothesis', 'Hypothesis']]} />
                <T label="Excerpt or summary" name="excerpt" rows={2} className="md:col-span-2" />
                <F label="Study type (scientific)" name="studyType" /><F label="Ingredient studied" name="ingredient" /><F label="Population" name="population" />
                <S label="Evidence level" name="evidenceLevel" options={[['', '—'], ['ingredient', 'Ingredient-level'], ['finished_product', 'Our finished product'], ['not_applicable', 'Not applicable']]} />
                <T label="Limitations" name="limitations" rows={2} className="md:col-span-2" />
              </Grid>
              <div className="border-t border-line px-5 py-4"><Button size="sm">Add evidence</Button></div>
            </form></details>)}
      </Section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Section id="markets" title="Market comparison" description="0–5 per criterion; the score is a weighted average of the rated criteria. No market size is shown unless sourced.">
          {d.ma.length === 0 ? <Empty title="No market assessed" /> : <Table><thead><tr><Th>Market</Th><Th>Score</Th><Th>Notes</Th></tr></thead><tbody>{d.ma.map((m: Row) => <tr key={m.id}><Td className="font-semibold">{m.name}</Td><Td>{m.score ?? '—'}</Td><Td className="text-xs">{m.notes}</Td></tr>)}</tbody></Table>}
          {staff.caps.operate && d.mk.length > 0 && (
            <details className="border-t border-line"><summary className="cursor-pointer px-5 py-3 text-sm font-semibold text-electric">Assess a market</summary>
              <form action={assessMarketAction}><input type="hidden" name="opportunityId" value={id} />
                <Grid cols={2}><S label="Market" name="marketId" options={d.mk.map((m) => [m.id, m.name] as [string, string])} />
                  {MARKET_CRITERIA.map((m) => <F key={m.key} label={`${m.label} (w${m.weight})`} name={`m_${m.key}`} type="number" min="0" max="5" step="0.5" />)}
                  <T label="Notes and sources" name="notes" rows={2} className="md:col-span-2" /></Grid>
                <div className="border-t border-line px-5 py-4"><Button size="sm">Save assessment</Button></div></form></details>)}
        </Section>
        <Section title="Suppliers and avatars">
          <div className="p-5 text-sm">
            <p className="mb-1 text-xs font-bold uppercase text-muted">Supplier candidates</p>
            {d.sup.length ? d.sup.map((s: Row) => <KV key={s.id} k={<a className="hover:underline" href="/research/suppliers">{s.name} <Fictional on={false} /></a>} v={<Status s={s.status} />} />) : <p className="text-xs text-muted">None linked. <a className="underline" href="/research/suppliers">Add a candidate</a>.</p>}
            <p className="mb-1 mt-4 text-xs font-bold uppercase text-muted">Customer avatars</p>
            {d.av.length ? d.av.map((a: Row) => <KV key={a.id} k={<a className="hover:underline" href="/research/avatars">{a.name} · {a.market}</a>} v={<Status s={a.status} />} />) : <p className="text-xs text-muted">None linked.</p>}
          </div>
        </Section>
      </div>

      <Section title="Details">
        {!staff.caps.operate ? (
          <div className="grid gap-x-8 p-5 md:grid-cols-2">{[['Customer problem', o.customer_problem], ['Target customer', o.target_customer], ['Markets', (o.target_markets as string[]).join(', ')], ['Format', o.product_format], ['Demand', o.demand_summary], ['Competition', o.competition_summary], ['Differentiation', o.differentiation], ['Quality risks', o.quality_risks]].map(([k, v]) => <KV key={k} k={k} v={v ?? '—'} />)}</div>
        ) : (
          <form action={updateOpportunityAction}><input type="hidden" name="id" value={id} />
            <Grid>
              <F label="Name" name="name" defaultValue={o.name} required /><F label="Category" name="category" defaultValue={o.category ?? ''} /><S label="Origin" name="origin" options={ORIGINS} defaultValue={o.origin} />
              <T label="Customer problem" name="customerProblem" defaultValue={o.customer_problem ?? ''} rows={2} /><F label="Target customer" name="targetCustomer" defaultValue={o.target_customer ?? ''} />
              <F label="Target markets" name="targetMarkets" defaultValue={(o.target_markets as string[]).join(' ')} /><F label="Product format" name="productFormat" defaultValue={o.product_format ?? ''} />
              <F label="Linked SKU" name="productSku" defaultValue={o.product_sku ?? ''} />
              <F label={`Expected price (${cur})`} name="expectedPrice" defaultValue={o.expected_price_minor ? formatMinor(Number(o.expected_price_minor), cur, { symbol: false }) : ''} />
              <F label={`Expected landed cost (${cur})`} name="expectedLandedCost" defaultValue={o.expected_landed_cost_minor ? formatMinor(Number(o.expected_landed_cost_minor), cur, { symbol: false }) : ''} />
              <F label="Indicative prices" name="indicativePrices" defaultValue={o.indicative_prices ?? ''} />
              <S label="Repeat potential" name="repeatPotential" options={[['', '—'], 'low', 'medium', 'high']} defaultValue={o.repeat_potential ?? ''} />
              <S label="Regulatory complexity" name="regulatoryComplexity" options={[['', '—'], 'low', 'medium', 'high']} defaultValue={o.regulatory_complexity ?? ''} />
              <S label="Shipping complexity" name="shippingComplexity" options={[['', '—'], 'low', 'medium', 'high']} defaultValue={o.shipping_complexity ?? ''} />
              <T label="Demand summary" name="demandSummary" defaultValue={o.demand_summary ?? ''} rows={2} /><T label="Competition summary" name="competitionSummary" defaultValue={o.competition_summary ?? ''} rows={2} />
              <T label="Differentiation" name="differentiation" defaultValue={o.differentiation ?? ''} rows={2} /><T label="Quality risks" name="qualityRisks" defaultValue={o.quality_risks ?? ''} rows={2} />
              <F label="Shelf-life notes" name="shelfLifeNotes" defaultValue={o.shelf_life_notes ?? ''} /><S label="Confidence" name="confidence" options={['low', 'medium', 'high']} defaultValue={o.confidence} />
              <F label="Researched on" name="researchedOn" type="date" defaultValue={dt(o.researched_on ?? '')} />
            </Grid>
            <div className="border-t border-line px-5 py-4"><Button size="sm">Save details</Button></div>
          </form>)}
      </Section>

      <Section title="History">
        <ul className="divide-y divide-line">{d.hist.map((h: Row, i: number) => <li key={i} className="px-5 py-2 text-xs"><span className="text-muted">{new Date(h.created_at).toISOString().slice(0, 16).replace('T', ' ')}</span> · {h.from_stage ? `${human(h.from_stage)} → ` : ''}<b>{human(h.to_stage)}</b>{h.note && ` · ${h.note}`}</li>)}</ul>
      </Section>
    </>
  );
}
