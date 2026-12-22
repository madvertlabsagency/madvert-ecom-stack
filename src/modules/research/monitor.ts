/**
 * Conventional competitor watchlist collector (docs/research/COMPETITOR_MONITORING.md). No AI: it fetches each
 * watchlisted competitor's public homepage at most once per run, only when robots.txt allows it, never logs in, and keeps
 * permitted metadata only (content hash, title, meta description, visible prices). When the title or description changes
 * it appends a 'homepage' observation, which the alert rules and digests pick up.
 */
import { createHash } from 'node:crypto';
import type { Tx } from '@/core/db';

export const USER_AGENT = 'MadvertResearchBot/1.0 (+public page change monitor; respects robots.txt)';
export interface FetchDeps { fetch: typeof fetch }

/** Minimal robots.txt check for our user agent and '*': longest matching Allow/Disallow prefix wins. */
export function robotsAllows(robots: string, path: string): boolean {
  const groups: { agents: string[]; rules: [boolean, string][] }[] = [];
  let cur: { agents: string[]; rules: [boolean, string][] } | null = null;
  for (const raw of robots.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim(); if (!line) continue;
    const [k, ...rest] = line.split(':'); const key = k!.trim().toLowerCase(); const val = rest.join(':').trim();
    if (key === 'user-agent') { if (!cur || cur.rules.length) { cur = { agents: [], rules: [] }; groups.push(cur); } cur.agents.push(val.toLowerCase()); }
    else if (cur && (key === 'allow' || key === 'disallow')) cur.rules.push([key === 'allow', val]);
  }
  const mine = groups.find((g) => g.agents.some((a) => a !== '*' && 'madvertresearchbot'.startsWith(a))) ?? groups.find((g) => g.agents.includes('*'));
  if (!mine) return true;
  let best: [boolean, string] | null = null;
  for (const r of mine.rules) if (r[1] && path.startsWith(r[1]) && (!best || r[1].length > best[1].length)) best = r;
  return best ? best[0] : true;
}

export function extractMeta(html: string) {
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]?.replace(/\s+/g, ' ').trim().slice(0, 300) ?? null;
  const desc = /<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i.exec(html)?.[1]?.trim().slice(0, 500) ?? null;
  const text = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ');
  const prices = [...new Set([...text.matchAll(/(?:Rs\.?|PKR|AED|SAR|\$|£)\s?[\d,]+(?:\.\d{1,2})?/g)].map((m) => m[0].replace(/\s+/g, ' ')))].slice(0, 30);
  return { title, desc, prices, hash: createHash('sha256').update(text.replace(/\s+/g, ' ').trim()).digest('hex') };
}

export async function snapshotWatchlist(tx: Tx, brandId: string, deps: FetchDeps) {
  const rows = await tx`select id, website from research.competitors where brand_id = ${brandId} and watchlist and website is not null and not is_fictional`;
  let ok = 0, changed = 0, skipped = 0;
  for (const c of rows) {
    const url = new URL(c.website as string);
    let status = 'ok', http: number | null = null, meta: ReturnType<typeof extractMeta> | null = null;
    try {
      const rb = await deps.fetch(new URL('/robots.txt', url), { headers: { 'user-agent': USER_AGENT }, redirect: 'follow', signal: AbortSignal.timeout(10_000) });
      if (rb.ok && !robotsAllows(await rb.text(), url.pathname || '/')) status = 'blocked_by_robots';
      if (status === 'ok') {
        const r = await deps.fetch(url, { headers: { 'user-agent': USER_AGENT, accept: 'text/html' }, redirect: 'follow', signal: AbortSignal.timeout(15_000) });
        http = r.status;
        if (!r.ok) status = 'http_error';
        else if (!(r.headers.get('content-type') ?? '').includes('text/html')) status = 'not_html';
        else meta = extractMeta((await r.text()).slice(0, 2_000_000));
      }
    } catch { status = 'http_error'; }
    const [prev] = await tx`select title, meta_description, content_hash from research.page_snapshots where competitor_id = ${c.id} and url = ${url.toString()} and status = 'ok' order by fetched_at desc limit 1`;
    await tx`insert into research.page_snapshots (brand_id, competitor_id, url, status, http_status, content_hash, title, meta_description, prices)
      values (${brandId}, ${c.id}, ${url.toString()}, ${status}, ${http}, ${meta?.hash ?? null}, ${meta?.title ?? null}, ${meta?.desc ?? null}, ${meta?.prices ?? null})`;
    if (status !== 'ok') { skipped++; continue; }
    ok++;
    if (prev && (prev.title !== meta!.title || prev.meta_description !== meta!.desc)) {
      changed++;
      await tx`insert into research.observations (brand_id, competitor_id, kind, field, old_value, new_value, source_url, source, summary)
        values (${brandId}, ${c.id}, 'homepage', 'title/description', ${[prev.title, prev.meta_description].filter(Boolean).join(' — ')}, ${[meta!.title, meta!.desc].filter(Boolean).join(' — ')}, ${url.toString()}, 'collector', 'Homepage title or description changed')`;
    }
  }
  await tx`update research.schedules set last_run_at = now(), last_result = ${`${ok} fetched, ${changed} changed, ${skipped} skipped`} where brand_id = ${brandId} and job = 'watchlist_snapshots'`;
  return { ok, changed, skipped };
}
