'use server';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';
import type { Tx } from '@/core/db';
import { asSystem } from '@/core/db';
import { currentUser } from '@/core/auth';
import { supabaseServer } from '@/core/supabase';
import { friendly } from '@/modules/growth/context';
import { setTargets } from '@/modules/growth/operations';
import { createManualAccount, importAdCsv } from '@/modules/growth/providers/csv';
import { metaDepsFromEnv, saveMetaAccount, syncMetaAccount, verifyMetaAccount } from '@/modules/growth/providers/meta';
import { parseMoney } from '@/modules/profit/money';
import { lensAction, type Cap, type Ctx } from '@/modules/lens/access';
import { lensPeople, requireLens } from '@/modules/lens/context';
import * as brief from '@/modules/lens/briefs';
import { syncOwnCreatives } from '@/modules/lens/meta-creatives';
import * as op from '@/modules/lens/operations';
import { competitorAds } from '@/modules/lens/queries';
import { scrapeCreators, SourceError } from '@/modules/lens/adlib';
import { startStep } from '@/modules/lens/refresh-start';
import * as refresh from '@/modules/lens/refresh';
import * as team from '@/modules/lens/team';
import { templatePicks, TEMPLATES } from '@/modules/lens/templates';
import { audit } from '@/core/audit';

const s = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const back = (path: string, kind: 'ok' | 'err', msg: string) => `${path}${path.includes('?') ? '&' : '?'}${kind}=${encodeURIComponent(msg)}`;
const safe = (p: string) => (/^\/lens(\/|\?|$)/.test(p) ? p : '/lens');
async function run<T>(cap: Cap, path: string, ok: string, fn: (tx: Tx, c: Ctx) => Promise<T>, to?: (r: T) => string) {
  const staff = await requireLens();
  let err: string | null = null, result: T | undefined;
  try { result = await lensAction(staff.userId, staff.brand.id, cap, (tx) => fn(tx, { brandId: staff.brand.id, userId: staff.userId, today: staff.today })); } catch (e) { err = friendly(e); }
  revalidatePath('/lens', 'layout');
  redirect(err ? back(path, 'err', err) : back(to ? to(result as T) : path, 'ok', ok));
}
export async function requestCompetitorAction(f: FormData) { await run('operate', safe(s(f, 'path') || '/lens/competitors'), 'Brand added. Its ads appear after the next "Get new ads".', (tx, c) => op.requestCompetitor(tx, c, { name: s(f, 'name'), domain: s(f, 'domain') })); }
export async function pauseCompetitorAction(f: FormData) { const p = s(f, 'paused') === '1'; await run('operate', '/lens/competitors', p ? 'Collection paused. The ads stay.' : 'Collection resumed.', (tx, c) => op.pauseCompetitor(tx, c, s(f, 'id'), p)); }
export async function createBoardAction(f: FormData) { await run('operate', '/lens/boards', 'Board created.', (tx, c) => op.createBoard(tx, c, { name: s(f, 'name'), description: s(f, 'description') || null }), (id) => `/lens/boards/${id}`); }
export async function saveToBoardAction(f: FormData) { await run('operate', `/lens/ads/${s(f, 'adId')}`, 'Saved to the board.', (tx, c) => op.saveToBoard(tx, c, { adId: s(f, 'adId'), boardId: s(f, 'boardId') || null, newBoard: s(f, 'newBoard') || null, note: s(f, 'note') || null })); }
export async function removeFromBoardAction(f: FormData) { await run('operate', safe(`/lens/boards/${s(f, 'boardId')}`), 'Removed from the board.', (tx, c) => op.removeFromBoard(tx, c, s(f, 'id'))); }
export async function labelsAction(f: FormData) { await run('operate', `/lens/ads/${s(f, 'adId')}`, 'Labels saved.', (tx, c) => op.setLabels(tx, c, s(f, 'adId'), s(f, 'labels'))); }
/** Starts our own brief from the pattern of a competitor ad. Its words stay a reference and are not copied. */
export async function briefAction(f: FormData) { const adId = s(f, 'adId') || null; await run('operate', adId ? `/lens/ads/${adId}` : '/lens/briefs/new', 'First draft ready. Edit it, then send it for approval.', (tx, c) => brief.draftBrief(tx, c, { adId, product: s(f, 'product'), angle: s(f, 'angle') || undefined, awareness: s(f, 'awareness') || undefined, format: s(f, 'format'), lang: s(f, 'language'), seconds: Number(s(f, 'seconds')) || 30, offer: s(f, 'offer'), cta: s(f, 'cta'), count: Math.min(20, Math.max(1, Number(s(f, 'count')) || 3)) }), (id) => `/lens/briefs/${id}`); }
export async function saveBriefAction(f: FormData) { await run('operate', `/lens/briefs/${s(f, 'id')}`, 'Brief saved.', (tx, c) => brief.editBrief(tx, c, s(f, 'id'), Object.fromEntries([...f.entries()].filter(([, v]) => typeof v === 'string')) as never)); }
export async function decideBriefAction(f: FormData) { const d = s(f, 'decision') as 'approve' | 'reject' | 'submit'; await run(d === 'submit' ? 'operate' : 'approve', `/lens/briefs/${s(f, 'id')}`, d === 'approve' ? 'Approved. You can start production.' : d === 'reject' ? 'Sent back.' : 'Sent for approval.', (tx, c) => brief.decideBrief(tx, c, s(f, 'id'), d, f.getAll('check').map(String))); }
export async function startProductionAction(f: FormData) { await run('operate', `/lens/briefs/${s(f, 'id')}`, 'Production started. Each ad has its own card.', (tx, c) => brief.startProduction(tx, c, s(f, 'id')), () => `/lens/production?brief=${s(f, 'id')}`); }
export async function taskAction(f: FormData) { const stage = s(f, 'stage'); await run(stage === 'approved' ? 'approve' : 'operate', safe(s(f, 'path')), 'Updated.', (tx, c) => brief.updateTask(tx, c, { id: s(f, 'id'), stage, assignee: s(f, 'assignee'), due: s(f, 'due') })); }
export async function saveViewAction(f: FormData) { const raw = safe(s(f, 'path')), days = s(f, 'p'), p = /^\d+$/.test(days) ? `${raw}${raw.includes('?') ? '&' : '?'}p=${days}` : raw; await run('operate', p, 'Report saved. Find it under Reports.', (tx, c) => op.saveView(tx, c, { name: s(f, 'name'), path: p })); }
export async function deleteViewAction(f: FormData) { await run('operate', '/lens/reports', 'Report removed.', (tx, c) => op.deleteView(tx, c, s(f, 'id'))); }
export async function settingsAction(f: FormData) { await run('configure', '/lens/settings', 'Settings saved.', (tx, c) => op.updateSettings(tx, c, { winnerDays: s(f, 'winnerDays'), minImpressions: s(f, 'minImpressions') })); }
/** The new key is shown once through a short-lived, HTTP-only cookie, so it never appears in a link or a log. */
export async function createKeyAction(f: FormData) {
  await run('admin', '/lens/settings', 'Key created. Copy it now: it is shown only once.', async (tx, c) => { const key = await op.createKey(tx, c, s(f, 'label')); (await cookies()).set('lens_new_key', key, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', path: '/lens/settings', maxAge: 60 }); });
}
export async function revokeKeyAction(f: FormData) { await run('admin', '/lens/settings', 'Key revoked. It no longer works.', (tx, c) => op.revokeKey(tx, c, s(f, 'id'))); }

// --- Get new ads
export async function refreshAction(f: FormData) {
  const st = await requireLens(), path = safe(s(f, 'path') || '/lens/competitors'), c = { brandId: st.brand.id, userId: st.userId, today: st.today };
  let err: string | null = null, id: string | null = null;
  try { id = await lensAction(st.userId, st.brand.id, 'operate', async (tx) => { if (s(f, 'setup') && st.caps.people) await team.finishSetup(tx, c); return refresh.openRefresh(tx, c, s(f, 'id') || null); }); await startStep(id); }
  catch (e) { if (id) { const run = id; await asSystem((tx) => refresh.endRefresh(tx, run, 'failed', 'It could not start.')); } err = id ? 'The collection could not start. Try again in a minute.' : friendly(e); }
  revalidatePath('/lens', 'layout');
  redirect(back(path, err ? 'err' : 'ok', err ?? 'Collecting new ads. You can keep working.'));
}
export async function saveSourceAction(f: FormData) {
  const key = s(f, 'key'), st = await requireLens();
  if (!st.caps.admin) redirect(back('/lens', 'err', 'You do not have permission for this action.'));
  if (!/^[\w.-]{16,200}$/.test(key)) redirect(back('/lens/agency/credits', 'err', 'Paste the full key.'));
  let credits = 0, err: string | null = null;
  try { credits = await scrapeCreators(key).balance(); } catch (e) { err = e instanceof SourceError ? e.message : 'The ad service did not answer.'; }
  if (err) redirect(back('/lens/agency/credits', 'err', err));
  await run('admin', '/lens/agency/credits', `Connected, with ${credits.toLocaleString('en-US')} credits. Get new ads is on the Brands page now.`, (tx, c) => refresh.saveSource(tx, c, key, credits));
}
export async function removeSourceAction() { await run('admin', '/lens/agency/credits', 'Disconnected, and its key deleted.', (tx, c) => refresh.removeSource(tx, c)); }

// --- Brands, boards and ad details
export async function followAction(f: FormData) { const k = s(f, 'kind') === 'inspiration' ? 'inspiration' : 'competitor'; await run('operate', safe(s(f, 'path') || '/lens/competitors'), 'Brands added. Ads we already hold are here now; the others come with the next "Get new ads".', (tx, c) => op.followBrands(tx, c, f.getAll('id').map(String), k), () => safe(s(f, 'to') || '/lens/competitors')); }
export async function setKindAction(f: FormData) { await run('operate', '/lens/competitors', 'Saved.', (tx, c) => op.setKind(tx, c, s(f, 'id'), s(f, 'kind') === 'inspiration' ? 'inspiration' : 'competitor')); }
export async function unfollowAction(f: FormData) { await run('operate', safe(s(f, 'path') || '/lens/competitors'), 'Brand and its collected ads removed.', (tx, c) => op.unfollow(tx, c, s(f, 'id'))); }
export async function transcriptAction(f: FormData) { await run('operate', `/lens/ads/${s(f, 'adId')}?tab=transcript`, 'Transcript requested. It arrives with the next "Get new ads".', (tx, c) => op.requestTranscript(tx, c, s(f, 'adId'))); }
export async function templateAction(f: FormData) {
  const st = await requireLens(), t = TEMPLATES.find((x) => x.key === s(f, 'key'));
  await run('operate', '/lens/boards', 'Board ready. Each example says why it is there.', async (tx, c) => { if (!t) throw new Error('Template not found.'); return op.boardFromTemplate(tx, c, { key: t.key, name: t.name, description: t.teach, picks: templatePicks(await competitorAds(tx, c.brandId, st.lens.winner_days), t).map((p) => ({ id: p.ad.id, why: p.why })) }); }, (id) => `/lens/boards/${id}`);
}
export async function deleteBoardAction(f: FormData) { await run('operate', '/lens/boards', 'Board removed.', (tx, c) => op.deleteBoard(tx, c, s(f, 'id'))); }
export async function tagAction(f: FormData) { await run('operate', `/lens/creatives/${s(f, 'adId')}`, 'Tags saved. The reports use them now.', (tx, c) => op.tagOwn(tx, c, s(f, 'adId'), { persona: s(f, 'persona'), visual: s(f, 'visual'), theme: s(f, 'theme') })); }

// --- Creators
export async function outreachAction(f: FormData) { const st = await requireLens(), key = s(f, 'key'); await run('operate', `/lens/creators/${encodeURIComponent(key)}`, 'Saved.', (tx, c) => op.saveOutreach(tx, c, { key, name: s(f, 'name'), status: s(f, 'status'), keepPrice: st.hide, quotedMinor: !st.hide && s(f, 'quoted') ? parseMoney(s(f, 'quoted'), st.cur) : null, deliverables: s(f, 'deliverables'), note: s(f, 'note') })); }
export async function removeOutreachAction(f: FormData) { await run('operate', '/lens/creators?tab=outreach', 'Removed from your list.', (tx, c) => op.removeOutreach(tx, c, s(f, 'key'))); }
export async function addCreatorAction(f: FormData) { await run('operate', '/lens/creators', 'Creator added.', (tx, c) => op.addCreator(tx, c, { handle: s(f, 'handle'), name: s(f, 'name'), city: s(f, 'city'), niche: s(f, 'niche'), followers: s(f, 'followers') }), (h) => `/lens/creators/${encodeURIComponent(h)}`); }

// --- Ad accounts
const CONNECT = '/lens/connect';
const account = async (tx: Tx, c: Ctx, id: string) => { const [a] = await tx`select id, connection_id from growth.ad_accounts where id = ${id} and brand_id = ${c.brandId}`; if (!a) throw new Error('Account not found.'); return a as { id: string; connection_id: string | null }; };
export async function saveMetaAction(f: FormData) { await run('configure', safe(s(f, 'path') || CONNECT), 'Saved. Press Verify to test it with Meta.', (tx, c) => saveMetaAccount(tx, c, { actId: s(f, 'actId'), token: s(f, 'token'), fxToBrand: s(f, 'fx') || null, maxDailyBudgetMinor: null, market: null })); }
/** A refused check is stored as the account's status, so it must not roll back. */
export async function verifyMetaAction(f: FormData) {
  const st = await requireLens();
  let err: string | null = null, msg = '';
  try { const r = await lensAction(st.userId, st.brand.id, 'configure', async (tx) => verifyMetaAccount(tx, (await account(tx, { brandId: st.brand.id, userId: st.userId, today: st.today }, s(f, 'id'))).id, metaDepsFromEnv())); if (r.ok) msg = `Connected: ${r.name} (${r.currency}). Press Refresh to bring in its results.`; else err = `Meta refused the request: ${r.error}`; } catch (e) { err = friendly(e); }
  revalidatePath('/lens', 'layout');
  redirect(back(safe(s(f, 'path') || CONNECT), err ? 'err' : 'ok', err ?? msg));
}
export async function syncMetaAction(f: FormData) { await run('configure', CONNECT, 'Results refreshed.', async (tx, c) => { const a = await account(tx, c, s(f, 'id')), r = await syncMetaAccount(tx, a.id, metaDepsFromEnv(), { today: c.today, days: Math.min(90, Math.max(1, Number(s(f, 'days')) || 30)) }); if ('error' in r && r.error) throw new Error(r.error); if ('skipped' in r && r.skipped) throw new Error(r.skipped); await syncOwnCreatives(tx, a.id, metaDepsFromEnv()); }); }
export async function disconnectAction(f: FormData) { await run('configure', CONNECT, 'Disconnected and its token deleted. The collected results stay.', async (tx, c) => { const a = await account(tx, c, s(f, 'id')); await tx`update growth.ad_accounts set status = 'disabled', writes_disabled = true where id = ${a.id}`; if (a.connection_id) { await tx`delete from core.integration_secrets where owner_kind = 'connection' and owner_id = ${a.connection_id}`; await tx`update core.integration_connections set status = 'disabled' where id = ${a.connection_id}`; } await audit(tx, { brandId: c.brandId, actorUserId: c.userId, action: 'growth.account.disconnected', entityType: 'ad_account', entityId: a.id }); }); }
export async function csvAction(f: FormData) {
  const file = f.get('file');
  if (!file || typeof file === 'string' || !file.size) redirect(back(CONNECT, 'err', 'Choose a CSV file.'));
  if (file.size > 10_000_000) redirect(back(CONNECT, 'err', 'Files up to 10 MB.'));
  const text = await file.text(), st = await requireLens(), provider = s(f, 'provider');
  await run('configure', CONNECT, 'File imported. The results are in your reports.', async (tx, c) => {
    const [have] = await tx`select id from growth.ad_accounts where brand_id = ${c.brandId} and provider = ${provider} and name = ${s(f, 'name')} and status = 'csv'`;
    const id = (have?.id as string) ?? (await createManualAccount(tx, c, { provider: provider as never, name: s(f, 'name'), currency: (s(f, 'currency') || st.cur).toUpperCase(), fxToBrand: s(f, 'fx') || null, externalId: null }));
    const r = await importAdCsv(tx, c, id, text);
    if (!r.rows) throw new Error(r.errors[0] ? `Nothing imported. Line ${r.errors[0].line}: ${r.errors[0].message}` : 'The file has no rows.');
  });
}
export async function targetsAction(f: FormData) { const st = await requireLens(), m = (k: string) => (s(f, k) ? parseMoney(s(f, k), st.cur) : null), roas = s(f, 'roas'); await run('configure', safe(s(f, 'path') || '/lens/settings'), 'Targets saved.', (tx, c) => { if (roas && !/^\d{1,3}(\.\d{1,2})?$/.test(roas)) throw new Error('ROAS must be a number such as 2.5'); return setTargets(tx, c, { targetCpaMinor: m('cpa'), targetRoasBp: roas ? Math.round(Number(roas) * 10000) : null, minSpendMinor: m('minSpend') ?? 0 }); }); }

// --- People and projects
export async function switchProjectAction(f: FormData) {
  const p = await lensPeople(), id = s(f, 'brand');
  if (p.projects.some((b) => b.id === id)) (await cookies()).set('mt_brand', id, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/' });
  revalidatePath('/', 'layout');
  redirect('/lens');
}
/** Companies where the signed-in person has this right. */
async function managed(tx: Tx, userId: string, cap: 'admin' | 'people' = 'admin') { await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: userId, role: 'authenticated' })}, true)`; return (await tx`select id from core.brands where lens.can(id, ${cap}) union select id from lens.my_projects() where lens.can(id, ${cap})`).map((r) => r.id as string); }
export async function inviteAction(f: FormData) {
  const agency = (await requireLens()).caps.admin;
  await run('people', '/lens/team', 'Invite ready. Copy the link and send it yourself: it is shown only once.', async (tx, c) => {
    const token = await team.createInvite(tx, c, await managed(tx, c.userId!, 'people'), { email: s(f, 'email'), name: s(f, 'name'), level: s(f, 'level') as team.Level, seeMoney: s(f, 'money') === '1', brandIds: f.getAll('project').map(String) }, agency);
    (await cookies()).set('lens_new_invite', token, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', path: '/lens/team', maxAge: 300 });
  });
}
export async function revokeInviteAction(f: FormData) { await run('people', '/lens/team', 'Invite cancelled.', (tx, c) => team.revokeInvite(tx, c, s(f, 'id'))); }
export async function memberAction(f: FormData) { const agency = (await requireLens()).caps.admin; await run('people', '/lens/team', 'Permissions saved.', (tx, c) => team.setMember(tx, c, s(f, 'userId'), s(f, 'level'), s(f, 'money') === '1', agency)); }
export async function removeMemberAction(f: FormData) { const agency = (await requireLens()).caps.admin; await run('people', '/lens/team', 'Access removed.', (tx, c) => team.removeMember(tx, c, s(f, 'userId'), agency)); }

// --- Agency view. Every action names its company and asks for 'admin' on exactly that one.
async function onCompany<T>(f: FormData, fn: (tx: Tx, c: Ctx) => Promise<T>) {
  const st = await requireLens(), id = s(f, 'brand');
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error('Company not found.');
  return lensAction(st.userId, id, 'admin', (tx) => fn(tx, { brandId: id, userId: st.userId, today: st.today }));
}
async function company(f: FormData, ok: string, fn: (tx: Tx, c: Ctx) => Promise<unknown>) {
  const path = `/lens/agency/${s(f, 'brand')}`;
  let err: string | null = null;
  try { await onCompany(f, fn); } catch (e) { err = friendly(e); }
  revalidatePath('/lens', 'layout');
  redirect(back(safe(path), err ? 'err' : 'ok', err ?? ok));
}
export type LoginResult = { error: string } | { company: string; email: string; existing: boolean };
/** The form keeps the typed password on the agency's own screen; it is never sent back, logged or put in a link. */
export async function addClientAction(f: FormData): Promise<LoginResult> {
  const st = await requireLens(), d = { name: s(f, 'name'), website: s(f, 'website'), person: s(f, 'person'), email: s(f, 'email'), password: String(f.get('password') ?? ''), currency: s(f, 'currency') as never, timezone: s(f, 'timezone'), monthlyCredits: s(f, 'credits') };
  try { const r = await lensAction(st.userId, st.brand.id, 'admin', (tx) => team.createClient(tx, { brandId: st.brand.id, userId: st.userId, today: st.today }, d)); revalidatePath('/lens', 'layout'); return { company: d.name, email: d.email.toLowerCase(), existing: r.existing }; }
  catch (e) { return { error: friendly(e) }; }
}
export async function addLoginAction(f: FormData): Promise<LoginResult> {
  const mail = s(f, 'email');
  try { const r = await onCompany(f, (tx, c) => team.addLogin(tx, c, { email: mail, name: s(f, 'person'), password: String(f.get('password') ?? ''), level: s(f, 'level'), seeMoney: s(f, 'money') === '1' })); revalidatePath('/lens', 'layout'); return { company: s(f, 'company'), email: mail.toLowerCase(), existing: r.existing }; }
  catch (e) { return { error: friendly(e) }; }
}
export async function resetPasswordAction(f: FormData): Promise<LoginResult> {
  try { await onCompany(f, async (tx, c) => team.resetPassword(tx, c, s(f, 'userId'), String(f.get('password') ?? ''), await managed(tx, c.userId!))); return { company: s(f, 'company'), email: s(f, 'email'), existing: false }; }
  catch (e) { return { error: friendly(e) }; }
}
export async function companyAction(f: FormData) { await company(f, 'Company saved.', (tx, c) => team.saveCompany(tx, c, { name: s(f, 'name'), website: s(f, 'website') })); }
export async function creditsAction(f: FormData) { await company(f, 'Credit limit saved.', (tx, c) => team.saveCredits(tx, c, { monthly: s(f, 'monthly'), perBrand: s(f, 'perBrand') })); }
export async function removeLoginAction(f: FormData) { await company(f, 'Access removed.', (tx, c) => team.removeMember(tx, c, s(f, 'userId'))); }

// --- First-time setup of one company, by its owner or the agency
const SETUP = '/lens/setup';
export async function setupCompanyAction(f: FormData) { await run('people', SETUP, 'Saved. Now choose your competitors.', (tx, c) => team.saveCompany(tx, c, { name: s(f, 'name'), website: s(f, 'website') }, s(f, 'industry')), () => `${SETUP}?step=2`); }
export async function finishSetupAction() { await run('people', `${SETUP}?step=4`, 'Your account is ready.', (tx, c) => team.finishSetup(tx, c), () => '/lens'); }

// --- Own password
export async function passwordAction(f: FormData) {
  const st = await requireLens(), now = String(f.get('current') ?? ''), next = String(f.get('password') ?? ''), sb = await supabaseServer(), path = '/lens/account';
  if (next.length < 10 || next.length > 72) redirect(back(path, 'err', 'Use 10 to 72 characters for the new password.'));
  const { error: wrong } = await sb.auth.signInWithPassword({ email: st.email, password: now });
  if (wrong) redirect(back(path, 'err', 'The present password is not correct.'));
  const { error } = await sb.auth.updateUser({ password: next });
  redirect(error ? back(path, 'err', 'The password could not be changed. Try another one.') : back(path, 'ok', 'Password changed.'));
}

// --- Accepting an invite (no session yet). The token is a 256-bit secret from the link's fragment.
export async function lookupInvite(token: string) {
  const i = await asSystem((tx) => team.inviteByToken(tx, String(token)));
  if (!i) return null;
  const me = await currentUser().catch(() => null);
  return { email: i.email as string, projects: i.projects as string[], level: team.LEVELS[i.level as team.Level][0], about: team.LEVELS[i.level as team.Level][1], hasAccount: i.has_account as boolean, signedInAs: me?.email ?? null };
}
export async function acceptInviteAction(token: string, password: string): Promise<{ error: string }> {
  let to = '/lens';
  try {
    const me = await currentUser().catch(() => null), r = await asSystem((tx) => team.acceptInvite(tx, String(token), { password, signedInEmail: me?.email ?? null }));
    (await cookies()).set('mt_brand', r.brandId, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/' });
    if (me?.email !== r.email) { const { error } = await (await supabaseServer()).auth.signInWithPassword({ email: r.email, password }); if (error) to = '/login?next=/lens'; }
  } catch (e) { return { error: (e as Error).message === 'SIGN_IN' ? 'This email already has an account. Sign in first, then open the link again.' : friendly(e) }; }
  redirect(to);
}
