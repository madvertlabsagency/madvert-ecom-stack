import { z } from 'zod';
import type { Tx } from '@/core/db';
import { audit } from '@/core/audit';
import { newToken, sha256 } from '@/core/crypto';
import { containsPii } from '@/modules/growth/metrics';
import type { Ctx } from '@/modules/growth/access';
import { nice } from './rules';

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
  if (!/^\/lens(\/|\?|$)/.test(input.path) || input.path.length > 600) throw new Error('Only Lens pages can be saved.');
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
/** Hands the pattern (never their words, pictures or claims) to Growth as a brief for our own original ad. */
export async function briefFromAd(tx: Tx, c: Ctx, adId: string) {
  const [a] = await tx`select a.*, k.name as competitor from lens.competitor_ads a join lens.competitors k on k.id = a.competitor_id where a.id = ${adId} and a.brand_id = ${c.brandId}`;
  if (!a) throw new Error('Ad not found.');
  const { createBrief } = await import('@/modules/growth/operations');
  return createBrief(tx, c, { title: `Original ad: ${nice(a.angle)}, ${nice(a.hook)} hook`, angle: nice(a.angle), format: a.format === 'image' ? 'static' : 'video', source: 'manual',
    objective: `Pattern seen in a public ad by ${a.competitor}: ${nice(a.hook)} hook, ${nice(a.angle)} angle, offer: ${nice(a.offer)}. Make an ORIGINAL ad for our brand. Do not copy their words, visuals or claims. How long an ad ran does not prove that it was profitable.` });
}
