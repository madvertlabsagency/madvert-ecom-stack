/** Google Sheets one-way sync against an in-memory fake of the Sheets v4 REST API (no network). */
import { generateKeyPairSync } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { asSystem, makeTenant } from './helpers';
import { initializeBrandFinance } from '@/modules/profit/coa';
import * as svc from '@/modules/profit/service';
import { syncBrand, verifySpreadsheet, type SheetsDeps } from '@/modules/profit/sheets/google';
import { registerDocument, sha256 } from '@/modules/profit/receipts';

const SHEET = 'abcdefghijklmnopqrstuvwxyz012345';
function fakeGoogle() {
  const tabs = new Map<string, string[][]>();
  const state = { fail: false, calls: 0 };
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
  const f = (async (input: string | URL, init?: RequestInit) => {
    state.calls++;
    const url = new URL(String(input));
    if (url.pathname === '/token') return json({ access_token: 'test-token', expires_in: 3600 });
    if ((init?.headers as Record<string, string>)?.authorization !== 'Bearer test-token') return json({ error: { message: 'unauthorized' } }, 401);
    if (state.fail) return json({ error: { message: 'Quota exceeded' } }, 429);
    const path = decodeURIComponent(url.pathname.replace(`/v4/spreadsheets/${SHEET}`, ''));
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (path === '' && url.searchParams.get('fields') === 'properties.title') return json({ properties: { title: 'Earthly Elementals — Financial Master' } });
    if (path === '') return json({ sheets: [...tabs.keys()].map((title, i) => ({ properties: { title, sheetId: i } })) });
    if (path === ':batchUpdate') return json({ replies: body.requests.map((r: { addSheet?: { properties: { title: string } } }) => {
      if (r.addSheet) { tabs.set(r.addSheet.properties.title, []); return { addSheet: { properties: { sheetId: tabs.size } } }; } return {}; }) });
    const tabOf = (range: string) => range.split('!')[0]!.replace(/^'|'$/g, '').replace(/''/g, "'");
    if (path.startsWith('/values/')) return json({ values: (tabs.get(tabOf(path.slice(8))) ?? []).map((r) => [r[0]]) });
    if (path === '/values:batchUpdate') {
      for (const d of body.data as { range: string; values: string[][] }[]) {
        const rows = tabs.get(tabOf(d.range))!; const n = Number(d.range.split('!A')[1]);
        rows[n - 1] = d.values[0]!.map(String);
      }
      return json({});
    }
    return json({ error: { message: `unexpected ${path}` } }, 404);
  }) as typeof fetch;
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const deps: SheetsDeps = { fetch: f, base: 'https://sheets.test', tokenUrl: 'https://oauth.test/token',
    account: { client_email: 'profit@test.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() } };
  return { tabs, state, deps };
}

let brandId: string; let userId: string; let cash: string; let cat: string;
beforeAll(async () => {
  const T = await makeTenant('Sheets Brand'); brandId = T.brandId; userId = T.userId;
  await asSystem(async (tx) => {
    await initializeBrandFinance(tx, brandId, 'PKR');
    cash = (await tx`select id from profit.accounts where brand_id = ${brandId} and system_key = 'cash'`)[0]!.id;
    cat = (await tx`select id from profit.categories where brand_id = ${brandId} and key = 'meta_ads'`)[0]!.id;
  });
});

describe('Google Sheets sync', () => {
  it('verifies, writes rows, updates in place without duplicates, and retries after a failure', async () => {
    const g = fakeGoogle();
    const ctx = { brandId, userId };
    let billId = '';
    await asSystem(async (tx) => {
      expect(await syncBrand(tx, brandId, g.deps)).toEqual({ written: 0 }); // not connected: nothing sent
      expect((await verifySpreadsheet(tx, brandId, SHEET, g.deps)).ok).toBe(true);
      billId = await svc.recordBill(tx, ctx, { date: '2026-12-04', lines: [{ categoryId: cat, amountMinor: 15_000_00 }], paymentStatus: 'paid', moneyAccountId: cash });
      expect((await syncBrand(tx, brandId, g.deps)).written).toBe(1);
    });
    const tab = [...g.tabs.entries()].find(([, rows]) => rows.some((r) => r[0] === billId))!;
    expect(tab).toBeDefined();
    expect(tab[1].filter((r) => r[0] === billId)).toHaveLength(1);

    await asSystem(async (tx) => {
      await svc.voidTransaction(tx, ctx, billId, 'Entered twice', '2026-12-08');
      g.state.fail = true;
      const r = await syncBrand(tx, brandId, g.deps);
      expect(r.error).toMatch(/Quota exceeded/);
      expect((await tx`select count(*)::int as n from profit.sheet_outbox where brand_id = ${brandId} and status = 'failed'`)[0]!.n).toBeGreaterThan(0);
      g.state.fail = false;
      expect((await syncBrand(tx, brandId, g.deps)).written).toBeGreaterThan(0);
    });
    const rows = g.tabs.get(tab[0])!.filter((r) => r[0] === billId);
    expect(rows).toHaveLength(1); // updated in place
    expect(rows[0]!.join('|')).toMatch(/void/i);
  });

  it('flags a bad workbook ID or failed auth as an error, never as connected', async () => {
    const g = fakeGoogle();
    g.deps.tokenUrl = 'https://oauth.test/token';
    await asSystem(async (tx) => {
      await expect(verifySpreadsheet(tx, brandId, 'bad id', g.deps)).rejects.toThrow(/does not look like/);
      g.state.fail = true;
      const r = await verifySpreadsheet(tx, brandId, SHEET, g.deps);
      expect(r.ok).toBe(false);
      expect((await tx`select status from profit.sheet_connections where brand_id = ${brandId}`)[0]!.status).toBe('error');
    });
  });
});

describe('Receipt registration', () => {
  it('detects an exact duplicate file by its hash', async () => {
    const bytes = Buffer.from('%PDF-1.4 receipt 1');
    await asSystem(async (tx) => {
      const a = await registerDocument(tx, brandId, userId, { name: 'r.pdf', mime: 'application/pdf', size: bytes.length, hash: sha256(bytes), storagePath: null });
      const b = await registerDocument(tx, brandId, userId, { name: 'copy.pdf', mime: 'application/pdf', size: bytes.length, hash: sha256(bytes), storagePath: null });
      expect(a.status).not.toBe('duplicate');
      expect(b.status).toBe('duplicate');
      expect(b.duplicateOf).toBe(a.id);
    });
  });
});
