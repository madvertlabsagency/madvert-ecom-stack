'use server';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';
import type { Tx } from '@/core/db';
import { growthAction, type Cap, type Ctx } from '@/modules/growth/access';
import { friendly, requireGrowth } from '@/modules/growth/context';
import * as op from '@/modules/lens/operations';

const s = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const back = (path: string, kind: 'ok' | 'err', msg: string) => `${path}${path.includes('?') ? '&' : '?'}${kind}=${encodeURIComponent(msg)}`;
const safe = (p: string) => (/^\/lens(\/|\?|$)/.test(p) ? p : '/lens');
async function run<T>(cap: Cap, path: string, ok: string, fn: (tx: Tx, c: Ctx) => Promise<T>, to?: (r: T) => string) {
  const staff = await requireGrowth();
  let err: string | null = null, result: T | undefined;
  try { result = await growthAction(staff.userId, staff.brand.id, cap, (tx) => fn(tx, { brandId: staff.brand.id, userId: staff.userId, today: staff.today })); } catch (e) { err = friendly(e); }
  revalidatePath('/lens', 'layout');
  redirect(err ? back(path, 'err', err) : back(to ? to(result as T) : path, 'ok', ok));
}
export async function requestCompetitorAction(f: FormData) { await run('operate', '/lens/competitors', 'Brand added. Its ads appear after the next collection.', (tx, c) => op.requestCompetitor(tx, c, { name: s(f, 'name'), domain: s(f, 'domain') })); }
export async function pauseCompetitorAction(f: FormData) { const p = s(f, 'paused') === '1'; await run('operate', '/lens/competitors', p ? 'Collection paused. The ads stay.' : 'Collection resumed.', (tx, c) => op.pauseCompetitor(tx, c, s(f, 'id'), p)); }
export async function createBoardAction(f: FormData) { await run('operate', '/lens/boards', 'Board created.', (tx, c) => op.createBoard(tx, c, { name: s(f, 'name'), description: s(f, 'description') || null }), (id) => `/lens/boards/${id}`); }
export async function saveToBoardAction(f: FormData) { await run('operate', `/lens/ads/${s(f, 'adId')}`, 'Saved to the board.', (tx, c) => op.saveToBoard(tx, c, { adId: s(f, 'adId'), boardId: s(f, 'boardId') || null, newBoard: s(f, 'newBoard') || null, note: s(f, 'note') || null })); }
export async function removeFromBoardAction(f: FormData) { await run('operate', safe(`/lens/boards/${s(f, 'boardId')}`), 'Removed from the board.', (tx, c) => op.removeFromBoard(tx, c, s(f, 'id'))); }
export async function labelsAction(f: FormData) { await run('operate', `/lens/ads/${s(f, 'adId')}`, 'Labels saved.', (tx, c) => op.setLabels(tx, c, s(f, 'adId'), s(f, 'labels'))); }
export async function briefAction(f: FormData) { await run('operate', `/lens/ads/${s(f, 'adId')}`, 'Brief created in Madvert Growth, under Briefs.', (tx, c) => op.briefFromAd(tx, c, s(f, 'adId'))); }
export async function saveViewAction(f: FormData) { const p = safe(s(f, 'path')); await run('operate', p, 'Report saved. Find it under Saved reports.', (tx, c) => op.saveView(tx, c, { name: s(f, 'name'), path: p })); }
export async function deleteViewAction(f: FormData) { await run('operate', '/lens/reports', 'Report removed.', (tx, c) => op.deleteView(tx, c, s(f, 'id'))); }
export async function settingsAction(f: FormData) { await run('configure', '/lens/settings', 'Settings saved.', (tx, c) => op.updateSettings(tx, c, { winnerDays: s(f, 'winnerDays'), minImpressions: s(f, 'minImpressions') })); }
/** The new key is shown once through a short-lived, HTTP-only cookie, so it never appears in a link or a log. */
export async function createKeyAction(f: FormData) {
  await run('configure', '/lens/settings', 'Key created. Copy it now: it is shown only once.', async (tx, c) => { const key = await op.createKey(tx, c, s(f, 'label')); (await cookies()).set('lens_new_key', key, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', path: '/lens/settings', maxAge: 60 }); });
}
export async function revokeKeyAction(f: FormData) { await run('configure', '/lens/settings', 'Key revoked. It no longer works.', (tx, c) => op.revokeKey(tx, c, s(f, 'id'))); }
