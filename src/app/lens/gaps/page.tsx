import { requireLens, read } from '@/modules/lens/context';
import { angleMap, competitorAds, ownAds } from '@/modules/lens/queries';
import { nice } from '@/modules/lens/rules';
import { addDaysIso } from '@/modules/growth/metrics';
import { Table, Td, Th } from '@/components/ui';
import { Nothing, Title } from '@/components/lens/ui';

export const metadata = { title: 'Message gaps' };
export default async function Gaps() {
  const st = await requireLens();
  const map = await read(st, async (tx) => angleMap(await competitorAds(tx, st.brand.id, st.lens.winner_days, undefined, { scope: 'competitor' }), await ownAds(tx, st.brand.id, addDaysIso(st.today, -89), st.today), st.today));
  return (
    <>
      <Title eyebrow="Competitors" title="Message gaps">What each brand talks about, next to your own ads. It covers ads that run now or started in the last 90 days.</Title>
      {!map.rows.length ? <Nothing title="Nothing to compare yet">Collect at least one competitor first.</Nothing> : <section className="lens-panel !p-0"><Table><thead><tr><Th>Angle</Th><Th className="text-center">{st.brand.name}</Th>{map.brands.map((b) => <Th key={b.id} className="text-center">{b.name}</Th>)}</tr></thead>
        <tbody>{map.rows.map((r) => <tr key={r.angle}><Td className="whitespace-nowrap font-bold">{nice(r.angle)}</Td><Td className="text-center">{r.ours ? <b>{r.ours} ads</b> : <span className="lens-tier lens-tier-test">Not used</span>}</Td>{r.cells.map((c) => <Td key={c.id} className="text-center">{c.ads ? <a href={`/lens/discover?brand=${c.id}&angle=${r.angle}`} className="lens-cell" style={{ '--a': `${Math.round(8 + c.share * 90)}%` } as React.CSSProperties}><b>{Math.round(c.share * 100)}%</b><span>{c.ads} ads, median {c.medianDays}d</span></a> : <span className="text-muted">—</span>}</Td>)}</tr>)}</tbody></Table></section>}
      <p className="mt-4 max-w-3xl text-xs text-muted">Angles come from the words in each ad, so a video that says little in its text may be counted under Other. A gap is an idea to test, not a promise. Health topics need a compliance check before you write about them.</p>
    </>
  );
}
