/**
 * Keeps our own copy of ad pictures and videos, because the links of every source expire. The copying is done by a small Worker
 * (workers/media/worker.js) straight into our storage. Without MEDIA_URL and MEDIA_SECRET the original links stay as they are.
 */
import { randomUUID } from 'node:crypto';
import { asSystem } from '@/core/db';

export async function keepMedia(brandId: string, until: number, beat: () => Promise<unknown> = async () => undefined, f: typeof fetch = fetch): Promise<'more' | 'done'> {
  const base = process.env.MEDIA_URL?.replace(/\/$/, ''), secret = process.env.MEDIA_SECRET;
  if (!base || !secret) return 'done';
  const keep = async (url: string | null) => {
    if (!url || url.startsWith(`${base}/`)) return url;
    const key = randomUUID(), r = await f(`${base}/keep`, { method: 'POST', signal: AbortSignal.timeout(60_000), headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' }, body: JSON.stringify({ url, key }) });
    if (!r.ok) throw new Error(`media ${r.status}`);
    return `${base}/m/${key}`;
  };
  for (;;) {
    const rows = await asSystem((tx) => tx`select id, media_url, thumb_url from lens.competitor_ads where brand_id = ${brandId} and not media_kept and media_tries < 2 and media_url is not null order by (status = 'active') desc, launched_on desc limit 24`);
    if (!rows.length) return 'done';
    if (Date.now() > until) return 'more';
    await Promise.all(rows.map(async (a) => {
      try { const [m, t] = [await keep(a.media_url), await keep(a.thumb_url)]; await asSystem((tx) => tx`update lens.competitor_ads set media_url = ${m}, thumb_url = ${t}, media_kept = true where id = ${a.id}`); }
      catch { await asSystem((tx) => tx`update lens.competitor_ads set media_tries = media_tries + 1 where id = ${a.id}`); }
    }));
    await beat();
  }
}
