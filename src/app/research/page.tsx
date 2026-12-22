import { requireResearch, read } from '@/modules/research/context';
import { VERDICT_LABEL, type Verdict } from '@/modules/research/scoring';
import { Card, Empty, PageHeader, Table, Td, Th, LinkButton, Notice } from '@/components/ui';
import { Flash, Section, Stat, VerdictBadge, Score, human, Status } from '@/components/research/ui';
import { OpportunityRadar } from '@/components/research/charts';

export const metadata = { title: 'Command Center' };
export default async function Overview({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireResearch();
  const B = staff.brand.id;
  const d = await read(staff, async (tx) => {
    const opps = await tx`select id, code, name, stage, verdict, score, coverage, shortlisted, category from research.opportunities where brand_id = ${B} order by score desc nulls last`;
    const [c] = await tx`select
      (select count(*)::int from research.competitors where brand_id = ${B}) competitors,
      (select count(*)::int from research.competitors where brand_id = ${B} and watchlist) watched,
      (select count(*)::int from research.alerts where brand_id = ${B} and status = 'open') alerts,
      (select count(*)::int from research.evidence where brand_id = ${B} and review_status = 'pending') pending_reviews,
      (select count(*)::int from research.handoffs where brand_id = ${B} and status = 'sent') handoffs,
      (select count(*)::int from research.tasks where brand_id = ${B} and status in ('queued', 'running')) tasks,
      (select count(*)::int from research.review_observations where brand_id = ${B}) reviews,
      (select count(*)::int from research.dev_projects where brand_id = ${B} and stage not in ('launched', 'cancelled')) dev`;
    const changes = await tx`select o.kind, o.summary, o.observed_at::date::text as on, c.name, c.id as cid from research.observations o join research.competitors c on c.id = o.competitor_id where o.brand_id = ${B} order by o.observed_at desc limit 8`;
    const alerts = await tx`select title, href, severity from research.alerts where brand_id = ${B} and status = 'open' order by case severity when 'critical' then 0 when 'warning' then 1 else 2 end, last_seen desc limit 6`;
    return { opps, c: c!, changes, alerts };
  });
  const by = (v: Verdict) => d.opps.filter((o) => o.verdict === v).length;
  const inValidation = d.opps.filter((o) => !['idea', 'approved', 'rejected'].includes(o.stage)).length;
  return (
    <>
      <PageHeader title="Research command center" description="Product opportunities, competitors, customers and markets for this brand. Scores are deterministic and configurable; they rank research, they do not predict sales."
        actions={<><LinkButton href="/research/opportunities#new" size="sm">New opportunity</LinkButton><LinkButton href="/research/reports" size="sm" variant="outline">Reports</LinkButton></>} />
      <Flash sp={sp} />
      {d.opps.length === 0 && <Notice tone="info">No opportunities yet. Start with <a className="font-semibold underline" href="/research/opportunities#new">a product idea</a>, <a className="font-semibold underline" href="/research/competitors#new">a competitor</a> or <a className="font-semibold underline" href="/research/voc#import">your own reviews</a>.</Notice>}
      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Opportunities" value={d.opps.length} hint={`${d.opps.filter((o) => o.shortlisted).length} shortlisted`} href="/research/opportunities" />
        <Stat label={VERDICT_LABEL.strong} value={by('strong')} hint={`${by('worth_validating')} worth validating · ${by('insufficient_evidence')} insufficient evidence`} href="/research/opportunities?verdict=strong" tone={by('strong') ? 'ok' : undefined} />
        <Stat label="In validation" value={inValidation} hint={`${d.opps.filter((o) => o.stage === 'approved').length} approved · ${d.opps.filter((o) => o.stage === 'rejected').length} rejected`} href="/research/validation" />
        <Stat label="Open alerts" value={d.c.alerts} href="/research/alerts" tone={d.c.alerts ? 'warn' : undefined} />
        <Stat label="Competitors" value={d.c.competitors} hint={`${d.c.watched} on the watchlist`} href="/research/competitors" />
        <Stat label="Customer observations" value={d.c.reviews} href="/research/voc" />
        <Stat label="Evidence waiting for review" value={d.c.pending_reviews} href="/research/evidence?review=pending" tone={d.c.pending_reviews ? 'warn' : undefined} />
        <Stat label="Development projects" value={d.c.dev} hint={`${d.c.handoffs} handoffs awaiting another department · ${d.c.tasks} agent tasks running`} href="/research/development" />
      </div>
      <div className="grid gap-6 lg:grid-cols-5">
        <div className="lg:col-span-3"><Section title="Opportunity radar" description="Score (0–100) against the share of weighted criteria that has been rated. Points on the left are guesses until more is researched.">
          <div className="p-3">{d.opps.filter((o) => o.score !== null).length ? <OpportunityRadar data={d.opps.filter((o) => o.score !== null).map((o) => ({ code: o.code, name: o.name, score: o.score, coverage: Number(o.coverage ?? 0), shortlisted: o.shortlisted }))} /> : <Empty title="Nothing scored yet" />}</div>
        </Section></div>
        <div className="lg:col-span-2"><Section title="Top opportunities">
          <Table><thead><tr><Th>Opportunity</Th><Th>Score</Th><Th>Verdict</Th><Th>Stage</Th></tr></thead><tbody>
            {d.opps.slice(0, 8).map((o) => <tr key={o.id}><Td><a className="font-semibold text-electric hover:underline" href={`/research/opportunities/${o.id}`}>{o.code} {o.name}</a></Td><Td><Score score={o.score} coverage={o.coverage} /></Td><Td><VerdictBadge v={o.verdict} /></Td><Td className="text-xs">{human(o.stage)}</Td></tr>)}
          </tbody></Table>
        </Section></div>
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Needs attention">
          {d.alerts.length ? <ul className="divide-y divide-line">{d.alerts.map((a, i) => <li key={i} className="flex items-center justify-between gap-3 px-5 py-2.5 text-sm"><a href={a.href ?? '/research/alerts'} className="hover:underline">{a.title}</a><Status s={a.severity} /></li>)}</ul> : <Empty title="No open alerts" />}
        </Section>
        <Section title="Latest competitor changes" description="Recorded by people or by the public-page monitor; dates are when observed.">
          {d.changes.length ? <ul className="divide-y divide-line">{d.changes.map((c, i) => <li key={i} className="px-5 py-2.5 text-sm"><a href={`/research/competitors/${c.cid}`} className="font-semibold hover:underline">{c.name}</a> <span className="text-muted">· {human(c.kind)} · {c.on}</span><br /><span className="text-xs">{c.summary}</span></li>)}</ul> : <Empty title="No observations yet" />}
        </Section>
      </div>
      <Card className="p-4 text-xs text-muted">A high score means the recorded evidence looks favourable against the configured criteria. It is not a guarantee of commercial success, and AI is never used to calculate it.</Card>
    </>
  );
}
