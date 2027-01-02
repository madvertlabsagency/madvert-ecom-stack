/**
 * "Get new ads": a person starts one collection. It works through the followed brands in steps, so a long list survives the
 * time limit of a single request (/api/lens/refresh starts itself again). One run at a time for a company, within its credit limit.
 */
import type { Tx } from '@/core/db';
import { asSystem } from '@/core/db';
import { audit } from '@/core/audit';
import { decrypt, encrypt } from '@/core/crypto';
import type { Ctx } from './access';
import { scrapeCreators, SourceError, type AdSource } from './adlib';
import { CompetitorSchema, ingestCompetitor, ingestTranscripts } from './ingest';
import { keepMedia } from './media';
import { conceptKey } from './rules';
import { videoSeconds } from './video-length';

const PROVIDER = 'scrapecreators', SILENT = '10 minutes';
export interface Refresh { id: string; status: 'running' | 'done' | 'failed' | 'stopped'; total: number; left: number; ads: number; transcripts: number; credits: number; notes: string[]; created_at: Date }

/** One key serves every project of the organization, because the agency pays for it. */
async function connection(tx: Tx, brandId: string) {
  const [c] = await tx<{ id: string; brand_id: string; status: string }[]>`select i.id, i.brand_id, i.status from core.integration_connections i join core.brands b on b.id = i.brand_id
    where i.provider = ${PROVIDER} and i.status <> 'disabled' and b.organization_id = (select organization_id from core.brands where id = ${brandId}) order by i.created_at desc limit 1`;
  return c ?? null;
}
export async function sourceStatus(tx: Tx, brandId: string): Promise<'none' | 'works' | 'error'> { const c = await connection(tx, brandId); return !c ? 'none' : c.status === 'verified' ? 'works' : 'error'; }
/** The key is saved only after the service answered a real request with it. */
export async function saveSource(tx: Tx, c: Ctx, key: string, credits: number) {
  await removeSource(tx, c);
  const [n] = await tx`insert into core.integration_connections (brand_id, kind, provider, label, status, config, last_checked_at) values (${c.brandId}, 'analytics', ${PROVIDER}, 'Ad Library data', 'verified', ${tx.json({ credits_when_saved: credits })}, now()) returning id`;
  await tx`insert into core.integration_secrets (brand_id, owner_kind, owner_id, name, ciphertext) values (${c.brandId}, 'connection', ${n!.id}, 'api_key', ${encrypt(key)})`;
  await audit(tx, { brandId: c.brandId, actorUserId: c.userId, action: 'lens.source.connected', entityType: 'integration', entityId: n!.id });
}
export async function removeSource(tx: Tx, c: Ctx) {
  for (let old = await connection(tx, c.brandId); old; old = await connection(tx, c.brandId)) {
    await tx`delete from core.integration_secrets where owner_kind = 'connection' and owner_id = ${old.id}`;
    await tx`update core.integration_connections set status = 'disabled' where id = ${old.id}`;
    await audit(tx, { brandId: old.brand_id, actorUserId: c.userId, action: 'lens.source.removed', entityType: 'integration', entityId: old.id });
  }
}
export async function savedKey(tx: Tx, brandId: string) {
  const c = await connection(tx, brandId), [s] = c ? await tx`select ciphertext from core.integration_secrets where owner_kind = 'connection' and owner_id = ${c.id} and name = 'api_key'` : [];
  return c && s ? { id: c.id, key: decrypt(s.ciphertext as string) } : null;
}

/** Credits of the ad service this company used in the current month, and what is left of the limit the agency set. */
export async function creditsOf(tx: Tx, brandId: string) {
  const [r] = await tx`select coalesce((select sum(credits) from lens.refreshes x where x.brand_id = b.id and x.created_at >= date_trunc('month', now() at time zone b.timezone) at time zone b.timezone), 0)::int as used, s.monthly_credits as most, coalesce(s.credits_per_brand, 10) as per_brand
    from core.brands b left join lens.settings s on s.brand_id = b.id where b.id = ${brandId}`;
  const used = (r?.used as number) ?? 0, most = (r?.most as number | null) ?? null;
  return { used, most, perBrand: (r?.per_brand as number) ?? 10, left: most === null ? Infinity : Math.max(0, most - used) };
}

export async function lastRefresh(tx: Tx, brandId: string): Promise<Refresh | null> {
  const [r] = await tx<Refresh[]>`select id, case when status = 'running' and beat_at < now() - ${SILENT}::interval then 'stopped' else status end as status, total, cardinality(todo) as left, ads, transcripts, credits, notes, created_at
    from lens.refreshes where brand_id = ${brandId} order by created_at desc limit 1`;
  return r ?? null;
}
export async function openRefresh(tx: Tx, c: Ctx, competitorId: string | null): Promise<string> {
  if ((await sourceStatus(tx, c.brandId)) === 'none') throw new Error('Connect the ad source in Settings first.');
  await tx`select pg_advisory_xact_lock(hashtext(${`lens.refresh.${c.brandId}`}))`;
  const busy = await tx`select 1 from lens.refreshes where brand_id = ${c.brandId} and status = 'running' and beat_at > now() - ${SILENT}::interval`;
  if (busy.length) throw new Error('A collection is already running. Wait until it has finished.');
  if ((await creditsOf(tx, c.brandId)).left <= 0) throw new Error('The ad credits of this month are used up. Ask your agency for more.');
  const ids = (await tx`select id from lens.competitors where brand_id = ${c.brandId} and status <> 'paused' and (${competitorId}::uuid is null or id = ${competitorId}) order by last_synced_at nulls first`).map((x) => x.id as string);
  if (!ids.length) throw new Error(competitorId ? 'Brand not found, or its collection is paused.' : 'Add a brand first.');
  const [r] = await tx`insert into lens.refreshes (brand_id, todo, total, requested_by) values (${c.brandId}, ${ids}, ${ids.length}, ${c.userId}) returning id`;
  await audit(tx, { brandId: c.brandId, actorUserId: c.userId, action: 'lens.refresh.started', entityType: 'refresh', entityId: r!.id, details: { brands: ids.length } });
  return r!.id as string;
}
export const endRefresh = (tx: Tx, id: string, status: 'done' | 'failed', note?: string) => tx`update lens.refreshes set status = ${status}, finished_at = now(), notes = notes || ${note ? [note] : []} where id = ${id} and status = 'running'`;

/** A started collection that went silent. Claiming it refreshes its sign of life, so two callers never resume the same one. */
export async function lostRefresh(tx: Tx): Promise<string | null> {
  const [r] = await tx`update lens.refreshes set beat_at = now() where id = (select id from lens.refreshes where status = 'running' and beat_at < now() - ${SILENT}::interval and created_at > now() - interval '25 hours' order by created_at limit 1 for update skip locked) returning id`;
  return (r?.id as string) ?? null;
}

const add = (id: string, n: { ads?: number; transcripts?: number; credits?: number; note?: string; done?: string }) => asSystem((tx) => tx`update lens.refreshes set ads = ads + ${n.ads ?? 0}, transcripts = transcripts + ${n.transcripts ?? 0}, credits = credits + ${n.credits ?? 0},
  notes = notes || ${n.note ? [n.note] : []}, todo = case when ${n.done ?? null}::uuid is null then todo else array_remove(todo, ${n.done ?? null}::uuid) end, beat_at = now() where id = ${id}`);

interface Purse { left: number; perBrand: number }
const SPENT = 'The ad credits of this month are used up, so the rest was left out.';
async function collectBrand(run: string, brandId: string, id: string, src: AdSource, today: string, purse: Purse) {
  const [c] = await asSystem((tx) => tx`select id, name, page_id, domain from lens.competitors where id = ${id} and brand_id = ${brandId}`);
  if (!c) return add(run, { done: id });
  let pageId = c.page_id as string | null, credits = 0;
  const may = Math.min(purse.left, purse.perBrand + (pageId ? 0 : 1));
  try {
    if (!pageId) {
      const hit = await src.findPage(c.name); credits = hit.credits; pageId = hit.page?.id ?? null;
      if (!pageId) return add(run, { done: id, credits, note: `${c.name}: no single Facebook page has exactly this name.` });
      const linked = await asSystem((tx) => tx`update lens.competitors set page_id = ${pageId} where id = ${id} and not exists (select 1 from lens.competitors x where x.brand_id = ${brandId} and x.page_id = ${pageId}) returning id`);
      if (!linked.length) return add(run, { done: id, credits, note: `${c.name}: its page is already on your list under another name.` });
    }
    const most = may - credits;
    if (most < 1) return add(run, { done: id, credits, note: `${c.name}: no credit was left for its ads.` });
    const b = await src.brandAds(pageId, today, most); credits += b.credits;
    await asSystem(async (tx) => {
      // The library shows one of several equal ads, so a missing ad counts as stopped only when no running ad has the same message.
      const running = new Set(b.ads.filter((a) => a.status === 'active').map((a) => conceptKey(a.text ?? null, a.headline ?? null)));
      const held = b.complete && b.ads.length ? (await tx`select external_id, concept from lens.competitor_ads where competitor_id = ${id} and status = 'active'`).filter((a) => running.has(a.concept)).map((a) => a.external_id as string) : [];
      for (let i = 0; i < Math.max(1, b.ads.length); i += 200) {
        const last = i + 200 >= b.ads.length, activeIds = last && b.complete && b.ads.length ? [...b.ads.filter((a) => a.status === 'active').map((a) => a.id), ...held] : undefined;
        await ingestCompetitor(tx, brandId, CompetitorSchema.parse({ kind: 'competitor', source: src.name, asOf: today, competitor: { pageId, name: b.name ?? c.name, logoUrl: b.logoUrl, domain: c.domain }, ads: b.ads.slice(i, i + 200), ...(activeIds ? { activeIds } : {}) }));
      }
    });
    await add(run, { done: id, ads: b.ads.length, credits, ...(b.ads.length ? b.complete ? {} : { note: `${c.name}: the ${b.ads.length} most shown ads were read, because of the credit limit.` } : { note: `${c.name}: no running ads in the library now.` }) });
  } finally { purse.left -= credits; }
}

/** One step. Returns 'more' when it ran out of time and has to be called again. */
export async function stepRefresh(run: string, o: { budgetMs: number; source?: AdSource; media?: typeof keepMedia; seconds?: (url: string) => Promise<number | null> }): Promise<'more' | 'done' | 'failed' | 'gone'> {
  const until = Date.now() + o.budgetMs, [r] = await asSystem((tx) => tx`update lens.refreshes r set beat_at = now() from core.brands b where b.id = r.brand_id and r.id = ${run} and r.status = 'running' returning r.brand_id, r.todo, b.timezone`);
  if (!r) return 'gone';
  const brandId = r.brand_id as string, today = new Intl.DateTimeFormat('en-CA', { timeZone: r.timezone }).format(new Date()), con = await asSystem((tx) => savedKey(tx, brandId));
  const src = o.source ?? (con ? scrapeCreators(con.key) : null);
  if (!src) { await asSystem((tx) => endRefresh(tx, run, 'failed', 'The ad source was disconnected.')); return 'failed'; }
  const todo = [...(r.todo as string[])];
  const wallet = await asSystem((tx) => creditsOf(tx, brandId)), purse: Purse = { left: wallet.left, perBrand: wallet.perBrand };
  let stop: SourceError | null = null, spent = false;
  const work = async () => { for (let id = todo.shift(); id && !stop && Date.now() < until; id = todo.shift()) {
    if (purse.left < 1) { spent = true; return; }
    try { await collectBrand(run, brandId, id, src, today, purse); }
    catch (e) {
      if (e instanceof SourceError && e.kind !== 'other') { stop = e; return; }
      const [n] = await asSystem((tx) => tx`select name from lens.competitors where id = ${id!}`);
      if (!(e instanceof SourceError)) console.error('lens refresh', (e as Error).message);
      await add(run, { done: id, note: `${n?.name ?? 'A brand'}: ${e instanceof SourceError ? e.message : 'its ads could not be saved.'}` });
    } } };
  // With a limit the brands run one after another, so together they can never pass it.
  await Promise.all(wallet.most === null ? [work(), work(), work()] : [work()]);
  const fail = async (e: SourceError) => { await asSystem(async (tx) => { await endRefresh(tx, run, 'failed', e.message); if (e.kind === 'key' && con) await tx`update core.integration_connections set status = 'error' where id = ${con.id}`; }); return 'failed' as const; };
  if (stop) return fail(stop);
  if (spent) { await asSystem((tx) => tx`update lens.refreshes set todo = '{}', notes = notes || ${[SPENT]} where id = ${run}`); }
  else if ((await asSystem((tx) => tx`select 1 from lens.refreshes where id = ${run} and cardinality(todo) > 0`)).length) return 'more';
  for (const a of await asSystem((tx) => tx`select id, external_id, duration_s from lens.competitor_ads where brand_id = ${brandId} and transcript_state = 'requested' order by transcript_requested_at limit 40`)) {
    if (Date.now() > until) return 'more';
    if (purse.left < 1) break;
    try {
      const t = await src.transcript(a.external_id); purse.left -= t.credits;
      if (t.text) await asSystem((tx) => ingestTranscripts(tx, brandId, { kind: 'transcripts', source: src.name, items: [{ id: a.external_id, segments: sentences(t.text!) }] }));
      else await asSystem((tx) => tx`update lens.competitor_ads set transcript_state = 'unavailable' where id = ${a.id}`);
      await add(run, { credits: t.credits, transcripts: t.text ? 1 : 0 });
    } catch (e) { if (e instanceof SourceError && e.kind !== 'other') return fail(e); await asSystem((tx) => tx`update lens.competitor_ads set transcript_state = 'unavailable' where id = ${a.id}`); }
  }
  // Lengths of the new videos, for the ad length filter. One try each run; a video without a readable header stays without a length.
  const unmeasured = [...await asSystem((tx) => tx`select id, media_url from lens.competitor_ads where brand_id = ${brandId} and format = 'video' and duration_s is null and media_url is not null and updated_at >= (select created_at from lens.refreshes where id = ${run}) order by launched_on desc limit 300`)];
  await Promise.all(Array.from({ length: 10 }, async () => { for (let a = unmeasured.pop(); a && Date.now() < until; a = unmeasured.pop()) { const n = await (o.seconds ?? videoSeconds)(a.media_url), row = a.id as string; if (n) await asSystem((tx) => tx`update lens.competitor_ads set duration_s = ${n} where id = ${row}`); } }));
  if (await (o.media ?? keepMedia)(brandId, until, () => add(run, {})) === 'more') return 'more';
  await asSystem((tx) => endRefresh(tx, run, 'done'));
  return 'done';
}
/** The service gives the words without times, so they are kept without times (s and e stay 0), split only to be readable. */
export const sentences = (text: string) => (text.replace(/\s+/g, ' ').match(/.{1,400}?(?:[.!?۔।]+(?=\s|$)|$)|.{1,400}/gu) ?? []).map((t) => ({ s: 0, e: 0, t: t.trim() })).filter((x) => x.t).slice(0, 600);
