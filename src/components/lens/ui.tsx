import * as React from 'react';
import { ArrowUpRight, BarChart3, Bookmark, LineChart, Calendar, Download, Filter, Layers, LayoutGrid, SlidersHorizontal, Table2, ArrowDownWideNarrow } from 'lucide-react';
import { formatMinor } from '@/modules/profit/money';
import { PERIODS } from '@/modules/growth/page-data';
import { clock, nice, TIER_LABEL, type Tier } from '@/modules/lens/rules';
import type { CompAd, OwnGroup } from '@/modules/lens/queries';
import { link, metric, METRICS, type MetricKey, type Sp } from '@/modules/lens/metrics';
import { cn } from '@/lib/utils';
import { Button, Input } from '@/components/ui';
import { Media, Menu, PrintButton, ShareButton } from './client';
import { AnalyticsLogo } from './logo';
import { saveViewAction } from '@/app/lens/actions';

export const short = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: '2-digit', timeZone: 'UTC' });

/** Only on paper and in the PDF: our mark, the project and the dates, so a client report carries the brand. */
export const PrintHead = ({ project, period }: { project: string; period?: string }) => <div className="mb-6 hidden items-center justify-between border-b border-line pb-4 print:flex"><AnalyticsLogo /><p className="text-right text-xs"><b className="block text-sm">{project}</b>{period}</p></div>;
export function Title({ eyebrow, title, children, actions }: { eyebrow?: string; title: string; children?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">{eyebrow && <p className="lens-eyebrow">{eyebrow}</p>}<h1 className="text-gradient text-3xl font-extrabold tracking-tight sm:text-4xl">{title}</h1>{children && <p className="mt-1.5 max-w-2xl text-sm text-muted">{children}</p>}</div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}
export function ReportActions({ path, sp, exportKind }: { path: string; sp: Sp; exportKind?: 'own' | 'competitors' }) {
  return (
    <>
      <Menu label="Save report" icon={<Bookmark className="size-3.5" />} align="right">
        <form action={saveViewAction} className="grid gap-2"><input type="hidden" name="path" value={link(path, sp)} /><label className="text-xs font-semibold text-muted" htmlFor="view-name">Report name</label><Input id="view-name" name="name" required maxLength={120} placeholder="Weekly video winners" /><Button size="sm">Save</Button></form>
      </Menu>
      <ShareButton /><PrintButton />
      {exportKind && <a className="lens-pill" href={link('/lens/export', { ...sp, kind: exportKind })}><Download className="size-3.5" />Export CSV</a>}
    </>
  );
}
const Opt = ({ href, on, children }: { href: string; on: boolean; children: React.ReactNode }) => <a href={href} aria-current={on ? 'true' : undefined} className="lens-opt">{children}</a>;
export const Toolbar = ({ children }: { children: React.ReactNode }) => <div className="lens-bar">{children}</div>;
export function PeriodMenu({ path, sp, current }: { path: string; sp: Sp; current: string }) {
  return <Menu label={PERIODS.find(([k]) => k === current)?.[1] ?? 'Custom dates'} icon={<Calendar className="size-3.5" />}>
    {PERIODS.map(([k, l]) => <Opt key={k} href={link(path, sp, { p: k, from: undefined, to: undefined })} on={k === current}>{l}</Opt>)}
    <form className="mt-2 grid grid-cols-2 gap-2 border-t border-line pt-3"><Keep sp={sp} drop={['p', 'from', 'to']} /><Input type="date" name="from" aria-label="From" required defaultValue={sp.from} className="px-2 text-xs" /><Input type="date" name="to" aria-label="To" required defaultValue={sp.to} className="px-2 text-xs" /><Button size="sm" variant="outline" className="col-span-2">Use these dates</Button></form>
  </Menu>;
}
export function ChoiceMenu({ path, sp, param, label, options, current, icon }: { path: string; sp: Sp; param: string; label: string; options: Record<string, string>; current: string; icon?: 'group' | 'sort' }) {
  return <Menu label={<><span className="opacity-60">{label}</span> {options[current]}</>} icon={icon === 'sort' ? <ArrowDownWideNarrow className="size-3.5" /> : <Layers className="size-3.5" />}>
    <div className="max-h-80 overflow-y-auto">{Object.entries(options).map(([k, l]) => <Opt key={k} href={link(path, sp, { [param]: k })} on={k === current}>{l}</Opt>)}</div>
  </Menu>;
}
/** Hidden fields for the parameters a filter form does not change. */
export const Keep = ({ sp, drop }: { sp: Sp; drop: string[] }) => <>{Object.entries(sp).filter(([k, v]) => v && !drop.includes(k) && k !== 'ok' && k !== 'err').map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}</>;
export interface FilterDef { key: string; label: string; options: { value: string; label: string }[] }
export function FilterMenu({ path, sp, filters, search }: { path: string; sp: Sp; filters: FilterDef[]; search?: string }) {
  const on = filters.filter((f) => sp[f.key]);
  return <>
    <Menu label={on.length ? `Filters (${on.length})` : 'Add filter'} icon={<Filter className="size-3.5" />} active={on.length > 0} wide>
      <form className="grid grid-cols-2 gap-2.5"><Keep sp={sp} drop={[...filters.map((f) => f.key), 'q', 'page']} />
        {search && <label className="col-span-2 grid gap-1 text-[11px] font-semibold text-muted">Search<Input name="q" defaultValue={sp.q} placeholder={search} /></label>}
        {filters.map((f) => <label key={f.key} className="grid gap-1 text-[11px] font-semibold text-muted">{f.label}<select name={f.key} defaultValue={sp[f.key] ?? ''} className="lens-select"><option value="">Any</option>{f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></label>)}
        <div className="col-span-2 mt-1 flex gap-2"><Button size="sm" className="flex-1">Apply</Button><a className="lens-pill" href={link(path, sp, Object.fromEntries([...filters.map((f) => [f.key, undefined]), ['q', undefined]]))}>Clear</a></div>
      </form>
    </Menu>
    {on.map((f) => <a key={f.key} className="lens-chip" href={link(path, sp, { [f.key]: undefined, page: undefined })} aria-label={`Remove filter ${f.label}`}>{f.label}: <b>{f.options.find((o) => o.value === sp[f.key])?.label ?? sp[f.key]}</b> ×</a>)}
    {sp.q && <a className="lens-chip" href={link(path, sp, { q: undefined, page: undefined })}>Search: <b>{sp.q}</b> ×</a>}
  </>;
}
export function MetricMenu({ sp, picked }: { sp: Sp; picked: MetricKey[] }) {
  return <Menu label={`Metrics (${picked.length})`} icon={<SlidersHorizontal className="size-3.5" />} wide>
    <form><Keep sp={sp} drop={['m']} /><div className="grid grid-cols-2 gap-1">{(Object.keys(METRICS) as MetricKey[]).map((k) => <label key={k} className="lens-opt !flex cursor-pointer items-center gap-2" title={METRICS[k].help}><input type="checkbox" name="m" value={k} defaultChecked={picked.includes(k)} className="!shadow-none" />{METRICS[k].label}</label>)}</div><Button size="sm" className="mt-3 w-full">Show these metrics</Button></form>
  </Menu>;
}
export function ViewSwitch({ path, sp, current }: { path: string; sp: Sp; current: string }) {
  const V = [['cards', 'Cards', LayoutGrid], ['chart', 'Chart', BarChart3], ['line', 'Line', LineChart], ['table', 'Table', Table2]] as const;
  return <div role="group" aria-label="View" className="lens-seg sm:ml-auto">{V.map(([k, l, I]) => <a key={k} href={link(path, sp, { v: k })} aria-current={k === current ? 'true' : undefined}><I className="size-3.5" />{l}</a>)}</div>;
}
export const Tabs = ({ items, current }: { items: { key: string; label: string; href: string }[]; current: string }) => <div role="group" aria-label="Sections" className="lens-seg mb-5 w-fit max-w-full overflow-x-auto">{items.map((i) => <a key={i.key} href={i.href} aria-current={i.key === current ? 'true' : undefined}>{i.label}</a>)}</div>;

export function Val({ k, v, cur, hide }: { k: MetricKey; v: number | null; cur: string; hide: boolean }) {
  const kind = metric(k).kind;
  if (hide && (kind === 'money' || k === 'roas')) return <span title="Needs the finance permission">•••</span>;
  if (v === null) return <span className="text-muted">—</span>;
  return <span className="whitespace-nowrap tabular-nums">{kind === 'money' ? (Math.abs(v) >= 100000 ? formatMinor(Math.round(v / 100) * 100, cur).replace(/\.00$/, '') : formatMinor(Math.round(v), cur)) : kind === 'pct' ? `${(v * 100).toFixed(k === 'ctr' ? 2 : 1)}%` : kind === 'ratio' ? v.toFixed(2) : Math.round(v).toLocaleString('en-US')}</span>;
}
/** How a value compares with the other rows on screen: best quarter, worst quarter, or plain. Needs four rows. */
export function heat(k: MetricKey, v: number | null, all: (number | null)[]): 'hot' | 'cold' | '' {
  const good = metric(k).good, xs = all.filter((x): x is number => x !== null).sort((a, b) => a - b);
  if (good === 'none' || v === null || xs.length < 4 || xs[0] === xs.at(-1)) return '';
  const lo = xs[Math.floor((xs.length - 1) / 4)]!, hi = xs[Math.ceil(((xs.length - 1) * 3) / 4)]!;
  const top = v >= hi, low = v <= lo;
  return top && low ? '' : (good === 'up' ? top : low) ? 'hot' : (good === 'up' ? low : top) ? 'cold' : '';
}

const TIER_CLS: Record<Tier, string> = { winner: 'lens-tier-win', promising: 'lens-tier-pro', testing: 'lens-tier-test', stopped_early: 'lens-tier-out', ended: 'lens-tier-out' };
export const TierBadge = ({ tier }: { tier: Tier }) => <span className={cn('lens-tier', TIER_CLS[tier])}>{TIER_LABEL[tier]}</span>;
export const FbLink = ({ id, children = 'Open in Meta Ad Library' }: { id: string; children?: React.ReactNode }) => <a href={`https://www.facebook.com/ads/library/?id=${id}`} target="_blank" rel="noreferrer noopener" className="lens-pill">{children}<ArrowUpRight className="size-3.5" /></a>;
export const mediaOf = (a: CompAd) => (a.format === 'video' ? { img: a.thumb_url, video: a.media_url } : { img: a.media_url ?? a.thumb_url, video: null });

export function AdCard({ ad, showBrand = true, children }: { ad: CompAd; showBrand?: boolean; children?: React.ReactNode }) {
  return (
    <article className="lens-card lift group">
      <a href={`/lens/ads/${ad.id}`} className="block">
        <div className="relative"><Media {...mediaOf(ad)} alt={ad.headline ?? `${ad.competitor} ad`} className="aspect-[4/5]" />
          <div className="absolute inset-x-2.5 top-2.5 flex items-start justify-between gap-2"><TierBadge tier={ad.tier} /><span className="lens-score" title="Signal score from 0 to 100: how long it ran, whether it is still running, its impression rank and relaunches">{ad.score}</span></div>
          <div className="lens-veil"><span className="text-xl font-extrabold leading-none">{ad.days}</span><span className="text-[11px] font-semibold">day{ad.days === 1 ? '' : 's'} {ad.status === 'active' ? 'and running' : 'then stopped'}</span></div></div>
        <div className="lens-foot">{showBrand && <p className="lens-eyebrow truncate">{ad.competitor}{ad.creator ? ` with ${ad.creator}` : ''}</p>}<h3 className="line-clamp-2 text-sm font-bold leading-snug">{ad.headline ?? ad.excerpt ?? 'No text'}</h3>
          <p className="mt-1 text-[11px] text-muted">{short(ad.launched_on)} to {short(ad.paused_on ?? ad.last_seen_on)}{ad.status === 'active' ? ', last seen' : ''}</p>
          <p className="mt-2.5 flex flex-wrap gap-1">{ad.duration_s !== null && <span className="lens-tag">{clock(ad.duration_s)}</span>}<span className="lens-tag">{nice(ad.angle)}</span><span className="lens-tag">{nice(ad.hook)}</span>{ad.conceptAds > 1 && <span className="lens-tag">{ad.conceptAds} versions</span>}</p></div>
      </a>{children && <div className="lens-foot border-t border-line">{children}</div>}
    </article>
  );
}
export const Grid = ({ children }: { children: React.ReactNode }) => <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">{children}</div>;
export function Panel({ title, note, action, children, className }: { title?: React.ReactNode; note?: React.ReactNode; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return <section className={cn('lens-panel mb-5', className)}>{title && <div className="mb-4 flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-base font-extrabold tracking-tight">{title}</h2>{note && <p className="mt-0.5 max-w-3xl text-xs text-muted">{note}</p>}</div>{action}</div>}{children}</section>;
}
export const Kpi = ({ label, value, sub, href }: { label: string; value: React.ReactNode; sub?: React.ReactNode; href?: string }) => { const b = <div className="lens-kpi lift h-full"><p className="text-xs font-semibold text-muted">{label}</p><p className="mt-1.5 text-xl font-extrabold tracking-tight sm:text-2xl">{value}</p>{sub && <p className="mt-1 text-[11px] text-muted">{sub}</p>}</div>; return href ? <a href={href}>{b}</a> : b; };
export const Nothing = ({ title, children }: { title: string; children?: React.ReactNode }) => <div className="lens-panel mb-5 py-14 text-center"><p className="text-base font-bold">{title}</p>{children && <div className="mx-auto mt-2 max-w-lg text-sm text-muted">{children}</div>}</div>;
/** One measure as horizontal bars. The number is always written, so colour carries nothing alone. */
export function Bars({ rows, suffix = '' }: { rows: { label: string; value: number; text?: string; href?: string }[]; suffix?: string }) {
  const max = Math.max(...rows.map((r) => r.value), 1e-9);
  return <ul className="grid gap-2.5">{rows.map((r) => <li key={r.label} className="text-xs"><div className="mb-1 flex justify-between gap-3">{r.href ? <a className="truncate font-semibold hover:underline" href={r.href}>{r.label}</a> : <span className="truncate font-semibold">{r.label}</span>}<span className="shrink-0 tabular-nums text-muted">{r.text ?? `${r.value}${suffix}`}</span></div><div className="lens-track"><span style={{ width: `${Math.max((r.value / max) * 100, r.value ? 1.5 : 0)}%` }} /></div></li>)}</ul>;
}
export function ScoreRow({ s }: { s: OwnGroup['scores'] }) {
  return <dl className="grid grid-cols-4 gap-1.5">{([['Hook', s.hook], ['Watch', s.hold], ['Click', s.click], ['Convert', s.convert]] as const).map(([l, v]) => <div key={l} className="text-center"><dt className="text-[10px] font-semibold text-muted">{l}</dt><dd className={cn('lens-meter', v !== null && v >= 75 && 'is-hot', v !== null && v <= 25 && 'is-cold')}>{v ?? '—'}</dd></div>)}</dl>;
}
export const ownMedia = (g: OwnGroup) => ({ img: g.ads.find((a) => a.thumb_url)?.thumb_url ?? null, alt: g.label });
export function OwnCard({ g, metrics, all, cur, hide, href, badge }: { g: OwnGroup; metrics: MetricKey[]; all: OwnGroup[]; cur: string; hide: boolean; href: string; badge?: React.ReactNode }) {
  return <article className="lens-card lift"><a href={href} className="block"><div className="relative"><Media {...ownMedia(g)} className="aspect-square" />{badge && <div className="absolute left-2.5 top-2.5">{badge}</div>}</div>
    <div className="lens-foot"><h3 className="line-clamp-2 min-h-10 text-sm font-bold leading-snug">{g.label}</h3><p className="mt-0.5 truncate text-[11px] text-muted">{g.ads.length} ad{g.ads.length === 1 ? '' : 's'} · {g.lead.campaign}</p>
      <dl className="my-3 grid gap-1">{metrics.map((k) => { const v = metric(k).get(g.totals, g.r), h = heat(k, v, all.map((x) => metric(k).get(x.totals, x.r))); return <div key={k} className={cn('lens-metric', h && `is-${h}`)}><dt>{METRICS[k].label}</dt><dd><Val k={k} v={v} cur={cur} hide={hide} /></dd></div>; })}</dl>
      <ScoreRow s={g.scores} /></div></a></article>;
}
