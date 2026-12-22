import { requireResearch, read } from '@/modules/research/context';
import { COMPONENTS, PROFILES, resolveWeights, THRESHOLDS, type ScoreResult } from '@/modules/research/scoring';
import { Button, Empty, PageHeader, Table, Td, Th } from '@/components/ui';
import { Flash, Section, VerdictBadge, Score, Help } from '@/components/research/ui';

export const metadata = { title: 'Scorecards' };
export default async function Scorecards({ searchParams }: { searchParams: Promise<Record<string, string | string[]>> }) {
  const sp = await searchParams;
  const staff = await requireResearch();
  const all = await read(staff, (tx) => tx`select o.id, o.code, o.name, o.score, o.verdict, o.coverage, o.shortlisted, r.components, r.gates
    from research.opportunities o left join lateral (select components, gates from research.score_runs s where s.opportunity_id = o.id order by computed_at desc, id desc limit 1) r on true
    where o.brand_id = ${staff.brand.id} order by o.score desc nulls last`);
  const pick = ([] as string[]).concat(sp.id ?? []);
  const chosen = pick.length ? all.filter((o) => pick.includes(o.id)) : all.filter((o) => o.shortlisted).slice(0, 6);
  const shown = chosen.length ? chosen : all.slice(0, 5);
  const w = resolveWeights(staff.settings.scoring_profile, staff.settings.scoring_weights);
  const flash = Object.fromEntries(Object.entries(sp).filter(([k]) => k === 'ok' || k === 'err').map(([k, v]) => [k, String(v)]));
  return (
    <>
      <PageHeader title="Scorecards" description={`Side-by-side comparison. Profile: ${PROFILES[staff.settings.scoring_profile]?.label ?? staff.settings.scoring_profile}. Weights are edited in settings.`} />
      <Flash sp={flash} />
      <Help>
        <p>Score = weighted average of the rated criteria × 20 (0–100). Criteria without a rating are left out and lower the coverage instead of the score.</p>
        <p>Verdicts: strong ≥ {THRESHOLDS.strong}, worth validating ≥ {THRESHOLDS.worth}, requires more research ≥ {THRESHOLDS.more}, otherwise high risk. Fewer than {Math.round(THRESHOLDS.minCoverage * 100)}% of weights rated or fewer than {THRESHOLDS.minEvidence} evidence records gives “insufficient evidence”. Any risk criterion at {THRESHOLDS.riskGate} or below gives “high risk” whatever the total.</p>
        <p>A high score is not a sales forecast.</p>
      </Help>
      <Section title="Compare" action={
        <form className="flex flex-wrap items-center gap-2">
          <select name="id" multiple size={4} className="rounded-lg border border-line bg-surface p-1 text-xs" defaultValue={shown.map((o) => o.id)}>{all.map((o) => <option key={o.id} value={o.id}>{o.code} {o.name}</option>)}</select>
          <Button size="sm" variant="outline">Compare selected</Button>
        </form>}>
        {shown.length === 0 ? <Empty title="No opportunities yet" /> : (
          <Table><thead><tr><Th>Criterion</Th><Th>Weight</Th>{shown.map((o) => <Th key={o.id}><a href={`/research/opportunities/${o.id}#score`} className="hover:underline">{o.code}</a><div className="max-w-32 truncate font-normal normal-case">{o.name}</div></Th>)}</tr></thead>
            <tbody>
              <tr className="bg-canvas"><Td className="font-bold">Score</Td><Td />{shown.map((o) => <Td key={o.id}><Score score={o.score} coverage={o.coverage} /></Td>)}</tr>
              <tr><Td className="font-bold">Verdict</Td><Td />{shown.map((o) => <Td key={o.id}><VerdictBadge v={o.verdict} /></Td>)}</tr>
              {COMPONENTS.map((c) => <tr key={c.key}><Td className="text-xs">{c.label}{c.derived ? ' (derived)' : ''}{c.risk ? ' (risk)' : ''}</Td><Td className="text-xs">{w[c.key]}</Td>
                {shown.map((o) => { const v = (o.components as ScoreResult['components'] | null)?.find((x) => x.key === c.key)?.value; return <Td key={o.id} className={`text-xs tabular-nums ${v === null || v === undefined ? 'text-muted' : c.risk && v <= 1 ? 'font-bold text-red-600' : ''}`}>{v ?? '—'}</Td>; })}</tr>)}
              <tr><Td className="text-xs font-bold">Gates</Td><Td />{shown.map((o) => <Td key={o.id} className="max-w-48 text-[11px] text-muted">{(o.gates as string[] | null)?.join(' ') || '—'}</Td>)}</tr>
            </tbody></Table>)}
      </Section>
    </>
  );
}
