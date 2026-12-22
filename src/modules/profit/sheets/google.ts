/**
 * Google Sheets mirror (official Sheets API v4 over HTTPS, service-account auth).
 *
 * Direction: Madvert Profit -> Google Sheets only. Rows are keyed by the stable transaction id in column A and updated
 * in place, so re-syncing never duplicates and a voided record shows as void. Deleting a row in the sheet changes
 * nothing in the ledger (it is rewritten on the next change of that record). Edits made in the sheet are never read
 * back into posted records; controlled sheet data entry (staging + approval) is a later phase.
 */
import { createSign } from 'node:crypto';
import type { Tx } from '@/core/db';
import { SHEET_TABS, TXN_HEADER } from './outbox';

export interface ServiceAccount { client_email: string; private_key: string; token_uri?: string }
export interface SheetsDeps { fetch: typeof fetch; base: string; tokenUrl: string; account: ServiceAccount }

export function depsFromEnv(): SheetsDeps | null {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  if (!raw) return null;
  const account = JSON.parse(raw) as ServiceAccount;
  if (!account.client_email || !account.private_key) throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON is missing client_email or private_key');
  return { fetch, base: process.env.GOOGLE_SHEETS_API_BASE || 'https://sheets.googleapis.com', tokenUrl: account.token_uri || 'https://oauth2.googleapis.com/token', account };
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');

/** OAuth 2.0 JWT bearer grant for a service account (RFC 7523), scope limited to spreadsheets. */
export async function accessToken(d: SheetsDeps): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(JSON.stringify({ iss: d.account.client_email, scope: 'https://www.googleapis.com/auth/spreadsheets', aud: d.tokenUrl, iat: now, exp: now + 3600 }));
  const sig = createSign('RSA-SHA256').update(`${header}.${claims}`).sign(d.account.private_key);
  const res = await d.fetch(d.tokenUrl, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${header}.${claims}.${b64url(sig)}` }) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) throw new Error(`Google sign-in failed (${res.status}): ${body.error_description ?? body.error ?? 'unknown error'}`);
  return body.access_token as string;
}

async function api(d: SheetsDeps, token: string, path: string, init: RequestInit = {}) {
  const res = await d.fetch(`${d.base}/v4/spreadsheets/${path}`, { ...init, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(init.headers ?? {}) } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Google Sheets ${res.status}: ${body?.error?.message ?? 'request failed'}`);
  return body;
}
const q = (tab: string) => `'${tab.replace(/'/g, "''")}'`;

/** A real authenticated read of the workbook. Only this marks the connection verified. */
export async function verifySpreadsheet(tx: Tx, brandId: string, spreadsheetId: string, d: SheetsDeps) {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(spreadsheetId)) throw new Error('That does not look like a Google Sheets ID');
  try {
    const token = await accessToken(d);
    const meta = await api(d, token, `${spreadsheetId}?fields=properties.title`);
    await tx`insert into profit.sheet_connections (brand_id, spreadsheet_id, spreadsheet_title, status, last_error) values (${brandId}, ${spreadsheetId}, ${meta.properties?.title ?? null}, 'verified', null)
             on conflict (brand_id) do update set spreadsheet_id = excluded.spreadsheet_id, spreadsheet_title = excluded.spreadsheet_title, status = 'verified', last_error = null, updated_at = now()`;
    return { ok: true as const, title: meta.properties?.title as string };
  } catch (e) {
    await tx`insert into profit.sheet_connections (brand_id, spreadsheet_id, status, last_error) values (${brandId}, ${spreadsheetId}, 'error', ${(e as Error).message.slice(0, 300)})
             on conflict (brand_id) do update set spreadsheet_id = excluded.spreadsheet_id, status = 'error', last_error = excluded.last_error, updated_at = now()`;
    return { ok: false as const, error: (e as Error).message };
  }
}

/** Pushes pending outbox rows (latest version per record) into their tabs. Returns how many rows were written. */
export async function syncBrand(tx: Tx, brandId: string, d: SheetsDeps): Promise<{ written: number; error?: string }> {
  const [c] = await tx`select spreadsheet_id, status from profit.sheet_connections where brand_id = ${brandId} for update`;
  if (!c?.spreadsheet_id || c.status !== 'verified') return { written: 0 };
  const pending = await tx`select distinct on (record_id) id, tab, record_id, version, row_data from profit.sheet_outbox
                           where brand_id = ${brandId} and status in ('pending', 'failed') order by record_id, version desc`;
  if (!pending.length) return { written: 0 };
  const log = await tx`insert into core.synchronization_logs (brand_id, integration, operation, status) values (${brandId}, 'google_sheets', 'sync', 'started') returning id`;
  try {
    const token = await accessToken(d);
    const id = c.spreadsheet_id as string;
    const meta = await api(d, token, `${id}?fields=sheets.properties(title,sheetId)`);
    const existing = new Set<string>((meta.sheets ?? []).map((s: { properties: { title: string } }) => s.properties.title));
    const tabs = [...new Set(pending.map((p) => p.tab as string))];
    const missing = SHEET_TABS.filter((t) => tabs.includes(t) && !existing.has(t));
    if (missing.length) {
      const added = await api(d, token, `${id}:batchUpdate`, { method: 'POST', body: JSON.stringify({ requests: missing.map((title) => ({ addSheet: { properties: { title } } })) }) });
      // Ledger tabs are written by the app: protect them with a warning so manual edits are deliberate.
      const sheetIds = (added.replies ?? []).map((r: { addSheet?: { properties: { sheetId: number } } }) => r.addSheet?.properties.sheetId).filter((x: unknown) => x !== undefined);
      if (sheetIds.length) await api(d, token, `${id}:batchUpdate`, { method: 'POST', body: JSON.stringify({ requests: sheetIds.map((sheetId: number) => ({ addProtectedRange: { protectedRange: { range: { sheetId }, description: 'Written by Madvert Profit. Edit in the app.', warningOnly: true } } })) }) });
      await api(d, token, `${id}/values:batchUpdate`, { method: 'POST', body: JSON.stringify({ valueInputOption: 'RAW', data: missing.map((t) => ({ range: `${q(t)}!A1`, values: [TXN_HEADER] })) }) });
    }
    const data: { range: string; values: unknown[][] }[] = [];
    for (const tab of tabs) {
      const col = await api(d, token, `${id}/values/${encodeURIComponent(`${q(tab)}!A:A`)}`);
      const ids: string[] = (col.values ?? []).map((r: string[]) => r[0] ?? '');
      let next = Math.max(ids.length, 1) + 1;
      for (const p of pending.filter((x) => x.tab === tab)) {
        const at = ids.indexOf(p.record_id as string);
        const rowNo = at >= 0 ? at + 1 : next++;
        data.push({ range: `${q(tab)}!A${rowNo}`, values: [p.row_data as unknown[]] });
      }
    }
    await api(d, token, `${id}/values:batchUpdate`, { method: 'POST', body: JSON.stringify({ valueInputOption: 'RAW', data }) });
    await tx`update profit.sheet_outbox set status = 'synced', synced_at = now(), last_error = null where brand_id = ${brandId} and status in ('pending', 'failed')
             and record_id in ${tx(pending.map((p) => p.record_id as string))}`;
    await tx`update profit.sheet_connections set last_synced_at = now(), last_error = null where brand_id = ${brandId}`;
    await tx`update core.synchronization_logs set status = 'succeeded', items_processed = ${data.length}, finished_at = now() where id = ${log[0]!.id}`;
    return { written: data.length };
  } catch (e) {
    const msg = (e as Error).message.slice(0, 300);
    await tx`update profit.sheet_outbox set status = 'failed', attempts = attempts + 1, last_error = ${msg} where brand_id = ${brandId} and status in ('pending', 'failed')`;
    await tx`update profit.sheet_connections set last_error = ${msg} where brand_id = ${brandId}`;
    await tx`update core.synchronization_logs set status = 'failed', items_failed = ${pending.length}, message = ${msg}, finished_at = now() where id = ${log[0]!.id}`;
    return { written: 0, error: msg }; // not thrown: the failure state above must be committed
  }
}
