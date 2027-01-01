import { requireLens, read } from '@/modules/lens/context';
import { flat } from '@/modules/lens/metrics';
import { Flash } from '@/components/growth/ui';
import { Panel, Title } from '@/components/lens/ui';
import { deleteViewAction } from '../actions';

export const metadata = { title: 'Saved reports' };
const READY: [string, string, string][] = [
  ['Weekly leaderboard', 'Your best ads of the last 7 days and how they moved.', '/lens/leaderboard?p=7'], ['Best hooks', 'Which opening stops people.', '/lens/compare?g=hook&s=hook'], ['Landing pages', 'Where clicks turn into sales.', '/lens/compare?g=landing&s=cvr'],
  ['New launches', 'What you launched in the last 30 days.', '/lens/launches?p=30'], ['Competitor winners', 'Ads that kept running.', '/lens/discover?tier=winner&sort=longest'], ['New competitor tests', 'The newest launches first.', '/lens/discover?status=active&sort=newest'], ['Competitor videos that lasted', 'Videos that ran for 30 days or more.', '/lens/discover?format=video&days=30'],
];
export default async function Reports({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = flat(await searchParams), st = await requireLens();
  const views = await read(st, (tx) => tx<{ id: string; name: string; path: string }[]>`select id, name, path from lens.saved_views where brand_id = ${st.brand.id} order by name`);
  return (
    <>
      <Title eyebrow="Start" title="Saved reports">Set up any page with the dates, groups and filters you want, then choose Save report.</Title>
      <Flash sp={sp} />
      {views.length > 0 && <Panel title="Yours"><ul className="grid gap-2 sm:grid-cols-2">{views.map((v) => <li key={v.id} className="lens-row"><a href={v.path} className="min-w-0 flex-1 truncate font-bold">{v.name}</a><form action={deleteViewAction}><input type="hidden" name="id" value={v.id} /><button className="text-xs font-semibold text-muted hover:underline" aria-label={`Remove ${v.name}`}>Remove</button></form></li>)}</ul></Panel>}
      <Panel title="Ready to use"><div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{READY.map(([n, t, h]) => <a key={h} href={h} className="lens-row lift !block"><b className="block">{n}</b><span className="text-xs text-muted">{t}</span></a>)}</div></Panel>
    </>
  );
}
