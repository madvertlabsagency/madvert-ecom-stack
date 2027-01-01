import { ArrowUpRight } from 'lucide-react';
import { requireLens, read } from '@/modules/lens/context';
import { competitorAds } from '@/modules/lens/queries';
import { compact, creators, size, SIZES, unusual } from '@/modules/lens/creators';
import { OUTREACH } from '@/modules/lens/operations';
import { flat, link } from '@/modules/lens/metrics';
import { nice } from '@/modules/lens/rules';
import { formatMinor } from '@/modules/profit/money';
import { Flash, Help } from '@/components/growth/ui';
import { Button, Input, Label } from '@/components/ui';
import { Dialog, Media } from '@/components/lens/client';
import { ChoiceMenu, FilterMenu, mediaOf, Nothing, short, Tabs, Title, Toolbar } from '@/components/lens/ui';
import { addCreatorAction } from '../actions';

export const metadata = { title: 'Creators' };
const SORT = { followers: 'Most followers', engagement: 'Highest engagement', views: 'Most views on Reels', ads: 'Most ads' }, PAGE = 48;
export default async function Creators({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = flat(await searchParams), st = await requireLens(), path = '/lens/creators';
  const all = await read(st, async (tx) => creators(tx, st.brand.id, await competitorAds(tx, st.brand.id, st.lens.winner_days))), tab = ['ads', 'outreach'].includes(sp.tab ?? '') ? sp.tab! : 'all', q = sp.q?.toLowerCase().trim();
  const inTab = all.filter((c) => (tab === 'ads' ? c.ads.length : tab === 'outreach' ? c.status : true)), sort = sp.sort && sp.sort in SORT ? sp.sort : tab === 'ads' ? 'ads' : 'followers';
  const num: Record<string, (c: (typeof all)[number]) => number> = { followers: (c) => c.followers ?? -1, engagement: (c) => (unusual(c.engagement) ? 0 : c.engagement ?? -1), views: (c) => c.reel_plays ?? -1, ads: (c) => c.ads.length };
  const rows = inTab.filter((c) => (!sp.niche || c.niches.includes(sp.niche)) && (!sp.size || size(c.followers) === sp.size) && (!sp.er || (c.engagement ?? 0) >= Number(sp.er)) && (!sp.city || (c.city ?? '').includes(sp.city)) && (!sp.status || c.status === sp.status) && (!sp.live || c.running > 0) && (!q || `${c.handle} ${c.name} ${c.niches.join(' ')} ${c.brands.join(' ')}`.toLowerCase().includes(q))).sort((a, b) => num[sort]!(b) - num[sort]!(a)), page = Math.max(1, Math.min(Number(sp.page) || 1, Math.ceil(rows.length / PAGE) || 1));
  const opt = (v: string[]) => [...new Set(v)].sort().map((value) => ({ value, label: nice(value) })), go = (k?: string) => link(path, {}, { tab: k });
  return (
    <>
      <Title eyebrow="Discover" title="Creators" actions={st.caps.operate && <Dialog label="Add a creator" title="Add a creator"><form action={addCreatorAction} className="grid gap-4 sm:grid-cols-2"><Label>Instagram handle<Input name="handle" required placeholder="@name" /></Label><Label>Name<Input name="name" /></Label><Label>City<Input name="city" /></Label><Label>Industry<Input name="niche" placeholder="fitness" /></Label><Label>Followers<Input name="followers" inputMode="numeric" /></Label><div className="self-end"><Button>Add creator</Button></div></form></Dialog>}>Find people for your next ad: who they are, how many people watch them, which brands already ran ads with them, and where your talks stand.</Title>
      <Flash sp={sp} />
      <Tabs current={tab} items={[{ key: 'all', label: `All ${all.length}`, href: go() }, { key: 'ads', label: `Seen in ads ${all.filter((c) => c.ads.length).length}`, href: go('ads') }, { key: 'outreach', label: `Your outreach ${all.filter((c) => c.status).length}`, href: go('outreach') }]} />
      <Toolbar><FilterMenu path={path} sp={sp} search="Handle, name or brand" filters={[{ key: 'niche', label: 'Industry', options: opt(all.flatMap((c) => c.niches)) }, { key: 'size', label: 'Followers', options: Object.entries(SIZES).map(([value, label]) => ({ value, label })) }, { key: 'er', label: 'Engagement at least', options: [1, 2, 3, 5].map((n) => ({ value: String(n), label: `${n}%` })) }, { key: 'city', label: 'City', options: opt(all.flatMap((c) => (c.city ?? '').split('/').map((x) => x.trim()).filter(Boolean))) }, { key: 'live', label: 'Ads', options: [{ value: '1', label: 'An ad is running' }] }, { key: 'status', label: 'Outreach', options: Object.entries(OUTREACH).map(([value, label]) => ({ value, label })) }]} />
        <ChoiceMenu path={path} sp={sp} param="sort" label="Sort by" icon="sort" options={SORT} current={sort} /><span className="ml-auto self-center text-xs font-semibold text-muted">{rows.length} creators</span></Toolbar>
      {!rows.length ? <Nothing title={tab === 'outreach' ? 'Nobody on your list yet' : 'No creator matches'}>{tab === 'outreach' ? 'Open a creator and set a status. They appear here with price, deliverables and notes.' : 'Remove a filter to see more.'}</Nothing> : <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{rows.slice((page - 1) * PAGE, page * PAGE).map((c) => (
        <article key={c.key} className="lens-card lift flex flex-col p-4"><a href={`/lens/creators/${encodeURIComponent(c.key)}`} className="flex items-center gap-3"><span aria-hidden className="lens-face">{c.name.replace(/^@/, '').slice(0, 1).toUpperCase()}</span><span className="min-w-0 flex-1"><b className="block truncate">{c.name}</b><span className="block truncate text-xs text-muted">{c.handle ? `@${c.handle}` : 'Partner page in an ad'}{c.city ? `, ${c.city}` : ''}</span></span>{c.status && <span className="lens-tier lens-tier-pro">{OUTREACH[c.status]}</span>}</a>
          <dl className="my-3.5 grid grid-cols-4 gap-2 text-center">{[['Followers', compact(c.followers)], ['Engagement', c.engagement === null ? '—' : `${c.engagement}%`], ['Reel views', compact(c.reel_plays)], ['Ads found', c.ads.length]].map(([l, v]) => <div key={l}><dd className="text-base font-extrabold tabular-nums">{v}</dd><dt className="text-[10px] font-semibold text-muted">{l}</dt></div>)}</dl>
          {c.ads.length > 0 && <div className="mb-3 flex gap-1.5">{c.ads.slice(0, 4).map((a) => <a key={a.id} href={`/lens/ads/${a.id}`} className="w-1/4"><Media {...mediaOf(a)} alt={`Ad with ${a.competitor}`} className="aspect-[4/5] rounded-lg" /></a>)}</div>}
          <p className="text-xs">{c.ads.length ? <>{c.running ? <b>{c.running} ad{c.running === 1 ? '' : 's'} running</b> : 'No ad running'} with {c.brands.join(', ')}.</> : <span className="text-muted">No ad found with the brands you collect.</span>}{c.status && c.quoted !== null && !st.hide ? ` Quoted ${formatMinor(c.quoted, st.cur)}.` : ''}</p>
          {unusual(c.engagement) && <p className="mt-1.5 text-xs font-semibold text-amber-700 dark:text-amber-300">This engagement is unusually high. Check their recent posts first.</p>}
          <div className="mt-auto flex items-center justify-between gap-2 pt-3"><span className="flex min-w-0 flex-wrap gap-1">{c.niches.slice(0, 3).map((n) => <span key={n} className="lens-tag">{nice(n)}</span>)}</span>{c.handle && <a className="lens-pill shrink-0" href={`https://www.instagram.com/${c.handle}/`} target="_blank" rel="noreferrer noopener">Instagram<ArrowUpRight aria-hidden className="size-3.5" /></a>}</div></article>))}</div>}
      {rows.length > PAGE && <div className="mt-6 flex items-center justify-center gap-3 text-sm">{page > 1 && <a className="lens-pill" href={link(path, sp, { page: String(page - 1) })}>Previous</a>}<span>Page {page} of {Math.ceil(rows.length / PAGE)}</span>{page * PAGE < rows.length && <a className="lens-pill" href={link(path, sp, { page: String(page + 1) })}>Next</a>}</div>}
      <div className="mt-6"><Help><p>Followers, engagement and Reel views come from the source named on each creator’s page, with the date it was checked{all.find((c) => c.checked_on) ? ` (latest ${short(all.map((c) => c.checked_on ?? '').sort().at(-1)!)})` : ''}. Ask the creator for a fresh screenshot before you pay.</p><p>Ads found counts only the brands you collect. What a brand paid, and what the creator earned, is never public, so it is not shown. Write your own quoted price on the creator’s page.</p></Help></div>
    </>
  );
}
