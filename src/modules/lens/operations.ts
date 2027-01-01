import { z } from 'zod';
import type { Tx } from '@/core/db';
import { audit } from '@/core/audit';
import { newToken, sha256 } from '@/core/crypto';
import { containsPii } from '@/modules/growth/metrics';
import type { Ctx } from './access';

const log = (tx: Tx, c: Ctx, action: string, id: string | null, details: object = {}) => audit(tx, { brandId: c.brandId, actorUserId: c.userId, action: `lens.${action}`, entityType: 'lens', entityId: id ?? undefined, details: details as never });
const name = z.string().trim().min(1, 'Give it a name.').max(120);

export async function requestCompetitor(tx: Tx, c: Ctx, input: { name: string; domain: string }) {
  const n = name.parse(input.name), raw = input.domain.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[/?#].*$/, '');
  if (raw && !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(raw)) throw new Error('The website should look like brand.com');
  const [dup] = await tx`select 1 from lens.competitors where brand_id = ${c.brandId} and (lower(name) = lower(${n}) or (${raw} <> '' and domain = ${raw}))`;
  if (dup) throw new Error('That brand is already on your list.');
  const [r] = await tx`insert into lens.competitors (brand_id, name, domain, created_by) values (${c.brandId}, ${n}, ${raw || null}, ${c.userId}) returning id`;
  await log(tx, c, 'competitor.requested', r!.id, { name: n });
}
export async function pauseCompetitor(tx: Tx, c: Ctx, id: string, paused: boolean) {
  const r = await tx`update lens.competitors set status = case when ${paused} then 'paused' when page_id is null then 'requested' else 'tracking' end where id = ${id} and brand_id = ${c.brandId} returning id`;
  if (!r.length) throw new Error('Brand not found.');
  await log(tx, c, paused ? 'competitor.paused' : 'competitor.resumed', id);
}
export async function createBoard(tx: Tx, c: Ctx, input: { name: string; description?: string | null }) {
  const [b] = await tx`insert into lens.boards (brand_id, name, description, created_by) values (${c.brandId}, ${name.parse(input.name)}, ${input.description?.slice(0, 300) ?? null}, ${c.userId}) on conflict (brand_id, name) do update set name = excluded.name returning id`;
  return b!.id as string;
}
/** Saves an ad to a board; `newBoard` creates one on the way. */
export async function saveToBoard(tx: Tx, c: Ctx, i: { adId: string; boardId?: string | null; newBoard?: string | null; note?: string | null }) {
  const boardId = i.newBoard ? await createBoard(tx, c, { name: i.newBoard }) : i.boardId;
  if (!boardId) throw new Error('Choose a board or type a new name.');
  if (i.note && containsPii(i.note)) throw new Error('Remove emails and phone numbers from the note.');
  const r = await tx`insert into lens.board_items (brand_id, board_id, ad_id, note, created_by) select ${c.brandId}, b.id, a.id, ${i.note?.slice(0, 500) ?? null}, ${c.userId} from lens.boards b, lens.competitor_ads a
    where b.id = ${boardId} and b.brand_id = ${c.brandId} and a.id = ${i.adId} and a.brand_id = ${c.brandId} on conflict (board_id, ad_id) do update set note = coalesce(excluded.note, lens.board_items.note) returning id`;
  if (!r.length) throw new Error('Ad or board not found.');
  return boardId;
}
export async function removeFromBoard(tx: Tx, c: Ctx, itemId: string) { await tx`delete from lens.board_items where id = ${itemId} and brand_id = ${c.brandId}`; }
export async function setLabels(tx: Tx, c: Ctx, adId: string, text: string) {
  const labels = [...new Set(text.split(',').map((x) => x.trim().toLowerCase().slice(0, 40)).filter(Boolean))].slice(0, 12);
  if (labels.some(containsPii)) throw new Error('Labels cannot hold emails or phone numbers.');
  await tx`update lens.competitor_ads set labels = ${labels} where id = ${adId} and brand_id = ${c.brandId}`;
}
export async function saveView(tx: Tx, c: Ctx, input: { name: string; path: string }) {
  if (!/^\/lens(\/|\?|$)/.test(input.path) || input.path.length > 600) throw new Error('Only pages of this app can be saved.');
  await tx`insert into lens.saved_views (brand_id, name, path, created_by) values (${c.brandId}, ${name.parse(input.name)}, ${input.path}, ${c.userId}) on conflict (brand_id, name) do update set path = excluded.path`;
}
export async function deleteView(tx: Tx, c: Ctx, id: string) { await tx`delete from lens.saved_views where id = ${id} and brand_id = ${c.brandId}`; }
export async function updateSettings(tx: Tx, c: Ctx, input: { winnerDays: unknown; minImpressions: unknown }) {
  const d = z.object({ winnerDays: z.coerce.number().int().min(7).max(365), minImpressions: z.coerce.number().int().min(0).max(1_000_000) }).parse(input);
  await tx`insert into lens.settings (brand_id, winner_days, min_impressions) values (${c.brandId}, ${d.winnerDays}, ${d.minImpressions}) on conflict (brand_id) do update set winner_days = excluded.winner_days, min_impressions = excluded.min_impressions, updated_at = now()`;
  await log(tx, c, 'settings.updated', null, d);
}
/** Returns the key once. Only its hash is stored. */
export async function createKey(tx: Tx, c: Ctx, label: string) {
  const key = `lens_${newToken()}`;
  const [k] = await tx`insert into lens.ingest_keys (brand_id, label, key_hash, created_by) values (${c.brandId}, ${name.parse(label)}, ${sha256(key)}, ${c.userId}) returning id`;
  await log(tx, c, 'key.created', k!.id, { label });
  return key;
}
export async function revokeKey(tx: Tx, c: Ctx, id: string) {
  await tx`update lens.ingest_keys set revoked_at = now() where id = ${id} and brand_id = ${c.brandId} and revoked_at is null`;
  await log(tx, c, 'key.revoked', id);
}

// --- Following brands ------------------------------------------------------------------------------------------------
/** Follows brands from the directory. Ads another project already collected for the same public page are copied at once. */
export async function followBrands(tx: Tx, c: Ctx, ids: string[], kind: 'competitor' | 'inspiration') {
  const list = z.array(z.string().uuid()).min(1, 'Choose at least one brand.').max(50).parse(ids);
  let ready = 0;
  for (const d of await tx`select * from lens.directory where id = any(${list})`) {
    const [have] = await tx`select id from lens.competitors where brand_id = ${c.brandId} and ((page_id is not null and page_id = ${d.page_id}) or motion_id = ${d.motion_id} or lower(name) = lower(${d.name})) limit 1`;
    if (have) { await tx`update lens.competitors set kind = ${kind}, status = case when page_id is null then 'requested' else 'tracking' end where id = ${have.id}`; continue; }
    const [n] = await tx`insert into lens.competitors (brand_id, page_id, motion_id, name, domain, logo_url, industry, followers, kind, status, source, created_by) values (${c.brandId}, ${d.page_id}, ${d.motion_id}, ${d.name}, ${d.domain}, ${d.logo_url}, ${d.industry}, ${d.followers}, ${kind}, 'requested', ${d.source}, ${c.userId}) returning id`;
    if (await copyPublicAds(tx, c.brandId, n!.id, d.page_id)) ready++;
  }
  await log(tx, c, 'brands.followed', null, { n: list.length, kind });
  return ready;
}
/** Public ads of one Facebook page are the same for everybody. Labels, boards and notes of the other project are not copied. */
export async function copyPublicAds(tx: Tx, brandId: string, competitorId: string, pageId: string | null) {
  if (!pageId) return 0;
  const [from] = await tx`select id, data_through, source from lens.competitors where page_id = ${pageId} and id <> ${competitorId} and exists (select 1 from lens.competitor_ads a where a.competitor_id = lens.competitors.id) order by data_through desc nulls last limit 1`;
  if (!from) return 0;
  const r = await tx`insert into lens.competitor_ads (brand_id, competitor_id, external_id, format, status, launched_on, paused_on, last_seen_on, rank, headline, excerpt, cta, landing_url, media_url, thumb_url, concept, hook, angle, offer, language, product, body, source_ref, duration_s, transcript, transcript_state, creator)
    select ${brandId}, ${competitorId}, external_id, format, status, launched_on, paused_on, last_seen_on, rank, headline, excerpt, cta, landing_url, media_url, thumb_url, concept, hook, angle, offer, language, product, body, source_ref, duration_s, transcript, case when transcript_state = 'requested' then 'none' else transcript_state end, creator
      from lens.competitor_ads where competitor_id = ${from.id} on conflict do nothing returning id`;
  await tx`update lens.competitors set status = 'tracking', last_synced_at = now(), data_through = ${from.data_through} where id = ${competitorId}`;
  return r.length;
}
export async function setKind(tx: Tx, c: Ctx, id: string, kind: 'competitor' | 'inspiration') { await tx`update lens.competitors set kind = ${kind} where id = ${id} and brand_id = ${c.brandId}`; }
export async function unfollow(tx: Tx, c: Ctx, id: string) {
  const [r] = await tx`delete from lens.competitors where id = ${id} and brand_id = ${c.brandId} returning name`;
  if (!r) throw new Error('Brand not found.');
  await log(tx, c, 'brand.unfollowed', id, { name: r.name });
}
export async function requestTranscript(tx: Tx, c: Ctx, adId: string) {
  const r = await tx`update lens.competitor_ads set transcript_state = 'requested', transcript_requested_at = now() where id = ${adId} and brand_id = ${c.brandId} and format = 'video' and transcript_state = 'none' and source_ref is not null returning id`;
  if (!r.length) throw new Error('This video cannot be transcribed, or it was already asked for.');
}
export async function tagOwn(tx: Tx, c: Ctx, adId: string, t: { persona: string; visual: string; theme: string }) {
  const v = Object.fromEntries(Object.entries(t).map(([k, x]) => [k, x.trim().slice(0, 60) || null])) as Record<string, string | null>;
  if (Object.values(v).some((x) => x && containsPii(x))) throw new Error('Tags cannot hold emails or phone numbers.');
  const r = await tx`update lens.own_ads set persona = ${v.persona!}, visual = ${v.visual!}, theme = ${v.theme!} where brand_id = ${c.brandId} and (ad_id = ${adId} or creative_external_id = (select creative_external_id from lens.own_ads where ad_id = ${adId} and brand_id = ${c.brandId})) returning ad_id`;
  if (!r.length) throw new Error('The details of this ad have not arrived yet, so it cannot be tagged.');
}

// --- Boards from a template --------------------------------------------------------------------------------------------
export async function boardFromTemplate(tx: Tx, c: Ctx, input: { key: string; name: string; description: string; picks: { id: string; why: string }[] }) {
  const [same] = await tx`select id from lens.boards where brand_id = ${c.brandId} and template = ${input.key}`;
  const id = (same?.id as string) ?? (await createBoard(tx, c, { name: input.name, description: input.description }));
  if (!same) await tx`update lens.boards set template = ${input.key} where id = ${id}`;
  for (const p of input.picks) await tx`insert into lens.board_items (brand_id, board_id, ad_id, note, created_by) select ${c.brandId}, ${id}, a.id, ${p.why.slice(0, 500)}, ${c.userId} from lens.competitor_ads a where a.id = ${p.id} and a.brand_id = ${c.brandId} on conflict (board_id, ad_id) do nothing`;
  return id;
}
export async function deleteBoard(tx: Tx, c: Ctx, id: string) {
  const [b] = await tx`delete from lens.boards where id = ${id} and brand_id = ${c.brandId} returning name`;
  if (b) await log(tx, c, 'board.deleted', id, { name: b.name });
}

// --- Creators ----------------------------------------------------------------------------------------------------------
export const OUTREACH = { shortlist: 'Shortlisted', contacted: 'Contacted', talking: 'Talking', agreed: 'Agreed', live: 'Content live', done: 'Finished', declined: 'Declined' } as const;
export async function saveOutreach(tx: Tx, c: Ctx, i: { key: string; name: string; status: string; quotedMinor: number | null; keepPrice?: boolean; deliverables: string; note: string }) {
  if (!(i.status in OUTREACH)) throw new Error('Choose a status.');
  if (containsPii(`${i.note} ${i.deliverables}`)) throw new Error('Keep emails and phone numbers out of the notes.');
  await tx`insert into lens.outreach (brand_id, creator_key, name, status, quoted_minor, deliverables, note, updated_by) values (${c.brandId}, ${i.key.slice(0, 80)}, ${i.name.slice(0, 120)}, ${i.status}, ${i.quotedMinor}, ${i.deliverables.slice(0, 300) || null}, ${i.note.slice(0, 600) || null}, ${c.userId})
    on conflict (brand_id, creator_key) do update set status = excluded.status, quoted_minor = case when ${i.keepPrice ?? false} then lens.outreach.quoted_minor else excluded.quoted_minor end, deliverables = excluded.deliverables, note = excluded.note, updated_by = excluded.updated_by, updated_at = now()`;
}
export async function removeOutreach(tx: Tx, c: Ctx, key: string) { await tx`delete from lens.outreach where brand_id = ${c.brandId} and creator_key = ${key}`; }
export async function addCreator(tx: Tx, c: Ctx, i: { handle: string; name: string; city: string; niche: string; followers: string }) {
  const d = z.object({ handle: z.string().trim().toLowerCase().transform((v) => v.replace(/^https?:\/\/(www\.)?instagram\.com\//, '').replace(/^@/, '').replace(/[/?].*$/, '')).pipe(z.string().regex(/^[a-z0-9._]{1,40}$/, 'Type the Instagram handle, such as @name.')),
    name: z.string().trim().max(120), city: z.string().trim().max(60), niche: z.string().trim().toLowerCase().max(30), followers: z.string().trim().regex(/^\d{0,9}$/, 'Followers must be a number.') }).parse(i);
  await tx`insert into lens.creators (brand_id, handle, name, city, niches, followers, source, source_url, checked_on) values (${c.brandId}, ${d.handle}, ${d.name || null}, ${d.city || null}, ${d.niche ? [d.niche] : []}, ${d.followers ? Number(d.followers) : null}, 'Your team', ${`https://www.instagram.com/${d.handle}/`}, ${c.today})
    on conflict (brand_id, handle) do update set name = coalesce(excluded.name, lens.creators.name), city = coalesce(excluded.city, lens.creators.city), followers = coalesce(excluded.followers, lens.creators.followers), checked_on = excluded.checked_on`;
  return d.handle;
}
