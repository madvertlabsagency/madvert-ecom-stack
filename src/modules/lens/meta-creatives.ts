/**
 * Pictures and text of our own ads, read from Meta after each insights sync (read-only).
 *   GET /{version}/act_{id}/ads   https://developers.facebook.com/docs/marketing-api/reference/ad-account/ads
 *   creative fields: body, title, thumbnail_url, object_type, object_story_spec
 *   https://developers.facebook.com/documentation/ads-commerce/marketing-api/reference/ad-creative
 */
import type { Tx } from '@/core/db';
import { call, tokenFor, type MetaDeps } from '@/modules/growth/providers/meta';
import { OwnSchema, saveOwnCreatives } from './ingest';

interface MetaAd { id: string; created_time?: string; effective_status?: string; creative?: { id?: string; body?: string; title?: string; thumbnail_url?: string; object_type?: string;
  object_story_spec?: { link_data?: { link?: string; message?: string; name?: string; child_attachments?: unknown[] }; video_data?: { message?: string; title?: string; call_to_action?: { value?: { link?: string } } } } } }

export function toCreative(a: MetaAd) {
  const c = a.creative ?? {}, l = c.object_story_spec?.link_data, v = c.object_story_spec?.video_data;
  return { adId: a.id, creativeId: c.id, format: l?.child_attachments?.length ? 'carousel' : v || c.object_type === 'VIDEO' ? 'video' : c.object_type || l ? 'image' : 'other', headline: c.title ?? v?.title ?? l?.name, body: c.body ?? v?.message ?? l?.message,
    landingUrl: l?.link ?? v?.call_to_action?.value?.link, thumbUrl: c.thumbnail_url, launchedOn: a.created_time?.slice(0, 10), delivery: a.effective_status };
}

export async function syncOwnCreatives(tx: Tx, accountId: string, d: MetaDeps) {
  const [a] = await tx`select brand_id, external_id, status from growth.ad_accounts where id = ${accountId}`;
  if (a?.status !== 'connected') return { ads: 0 };
  const token = await tokenFor(tx, accountId), list: unknown[] = [];
  let after: string | undefined;
  for (let page = 0; page < 20; page++) {
    const b: { data?: MetaAd[]; paging?: { next?: string; cursors?: { after?: string } } } = await call(d, token, `${a.external_id}/ads`, { limit: '100', thumbnail_width: '480', thumbnail_height: '480',
      fields: 'id,created_time,effective_status,creative{id,body,title,thumbnail_url,object_type,object_story_spec}', ...(after ? { after } : {}) });
    list.push(...(b.data ?? []).map(toCreative));
    after = b.paging?.next ? b.paging.cursors?.after : undefined;
    if (!after) break;
  }
  const creatives = OwnSchema.shape.creatives.unwrap().max(2000).parse(list);
  await saveOwnCreatives(tx, a.brand_id as string, a.external_id as string, creatives);
  return { ads: creatives.length };
}
