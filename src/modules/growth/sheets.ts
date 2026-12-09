/**
 * Google Sheets mirror for marketing ("<Brand> — Marketing Master"). One direction only: Madvert Growth -> Sheet.
 * Each row has a stable record id in column A and is updated in place (never duplicated). Rows are queued with a hash,
 * so an unchanged record is never re-sent. Sheet edits are never read back. Reuses Profit's service-account sign-in.
 */
import { createHash } from 'node:crypto';
import type { Tx } from '@/core/db';
import { accessToken, type SheetsDeps } from '@/modules/profit/sheets/google';
import { minorToDecimal } from '@/modules/profit/money';
import { addDaysIso } from './metrics';
import { CLASS_LABEL, campaignIntelligence, commandCenter, creativePerformance } from './engine';
import { openAlerts } from './alerts';

export const GROWTH_TABS: Record<string, string[]> = {
  'Daily Dashboard': ['Date', 'Ad spend', 'Net revenue', 'Delivered revenue', 'Orders', 'MER', 'Contribution after marketing', 'Data status'],
  Campaigns: ['Campaign ID', 'Campaign', 'Channel', 'Product', 'Status', 'Spend (30d)', 'Orders', 'CPA', 'Break-even CPA', 'Platform ROAS', 'Delivered ROAS', 'RTO', 'Contribution after ads', 'Updated'],
  Creatives: ['Creative ID', 'Code', 'Name', 'Format', 'Product', 'Hook', 'Angle', 'Approval', 'Spend (30d)', 'CTR', 'Orders', 'Updated'],
  Experiments: ['Experiment ID', 'Code', 'Title', 'Type', 'Status', 'Result', 'Primary metric', 'Start', 'End', 'Decision'],
  Alerts: ['Alert ID', 'Severity', 'Alert', 'Owner', 'Recommendation', 'Status', 'First seen'],
  'Change Approvals': ['Proposal ID', 'Campaign', 'Change', 'Daily exposure change', 'Status', 'Reason', 'Decided at'],
  'Content Calendar': ['Item ID', 'Channel', 'Title', 'Pillar', 'Publish on', 'Status'],
};

const hash = (row: unknown[]) => createHash('sha256').update(JSON.stringify(row)).digest('hex').slice(0, 32);
async function queue(tx: Tx, brandId: string, tab: string, recordId: string, row: (string | number | null)[]) {
  const h = hash(row);
  const [same] = await tx`select 1 from growth.sheet_rows where brand_id = ${brandId} and tab = ${tab} and record_id = ${recordId} and row_hash = ${h}`;
  if (same) return 0;
  const r = await tx`insert into growth.sheet_outbox (brand_id, tab, record_id, row, row_hash) values (${brandId}, ${tab}, ${recordId}, ${tx.json(row as never)}, ${h}) on conflict do nothing`;
  return r.count;
}

/** Snapshot of the current marketing records into the outbox. Safe to call repeatedly. */
export async function enqueueGrowthSnapshot(tx: Tx, brandId: string, today: string) {
  const [s] = await tx`select currency from growth.settings where brand_id = ${brandId}`;
  if (!s) return 0;
  const cur = (s.currency as string).trim();
  const m = (v: number | null) => (v === null ? null : minorToDecimal(v, cur));
  let n = 0;
  for (let i = 1; i <= 7; i++) {
    const d = addDaysIso(today, -i);
    const c = (await commandCenter(tx, brandId, { from: d, to: d }, today)).cur;
    n += await queue(tx, brandId, 'Daily Dashboard', d, [d, m(c.adSpend), m(c.netRevenue), m(c.deliveredRevenue), c.orders, c.mer === null ? null : Number(c.mer.toFixed(2)), m(c.contributionAfterMarketing), c.expectedShare > 0.05 ? 'Provisional' : 'Final']);
  }
  for (const c of await campaignIntelligence(tx, brandId, { from: addDaysIso(today, -29), to: today }, today))
    n += await queue(tx, brandId, 'Campaigns', c.c.id, [c.c.id, c.c.name, c.c.channel, c.c.product_sku, CLASS_LABEL[c.cls], m(c.ad.spend), c.attributedOrders, m(c.cpa), m(c.beCpa),
      c.ratios.roas === null ? null : Number(c.ratios.roas.toFixed(2)), c.eff.deliveredRoas === null ? null : Number(c.eff.deliveredRoas.toFixed(2)), c.orders.rtoRate === null ? null : Number(c.orders.rtoRate.toFixed(3)), m(c.eff.contributionAfterAds), today]);
  for (const p of await creativePerformance(tx, brandId, { from: addDaysIso(today, -29), to: today }))
    n += await queue(tx, brandId, 'Creatives', p.creative.id, [p.creative.id, p.creative.code, p.creative.name, p.creative.format, p.creative.product_sku, p.creative.hook, p.creative.angle, p.creative.approval_status, m(p.ad.spend),
      p.ratios.ctr === null ? null : Number(p.ratios.ctr.toFixed(4)), p.orders, today]);
  for (const e of await tx`select id, code, title, kind, status, result, primary_metric, start_on::text, end_on::text, decision from growth.experiments where brand_id = ${brandId}`)
    n += await queue(tx, brandId, 'Experiments', e.id, [e.id, e.code, e.title, e.kind, e.status, e.result, e.primary_metric, e.start_on, e.end_on, e.decision]);
  for (const a of await openAlerts(tx, brandId))
    n += await queue(tx, brandId, 'Alerts', a.id, [a.id, a.severity, a.title, a.owner, a.recommendation, a.status, new Date(a.first_seen).toISOString().slice(0, 10)]);
  for (const p of await tx`select p.id, c.name, p.kind, p.daily_exposure_change_minor::bigint as x, p.status, p.reason, p.decided_at from growth.change_proposals p join growth.campaigns c on c.id = p.campaign_id where p.brand_id = ${brandId}`)
    n += await queue(tx, brandId, 'Change Approvals', p.id, [p.id, p.name, p.kind, m(Number(p.x)), p.status, p.reason, p.decided_at ? new Date(p.decided_at).toISOString().slice(0, 16) : null]);
  for (const c of await tx`select id, channel, title, pillar, publish_on::text, status from growth.content_items where brand_id = ${brandId}`)
    n += await queue(tx, brandId, 'Content Calendar', c.id, [c.id, c.channel, c.title, c.pillar, c.publish_on, c.status]);
  return n;
}

async function api(d: SheetsDeps, token: string, path: string, init: RequestInit = {}) {
  const res = await d.fetch(`${d.base}/v4/spreadsheets/${path}`, { ...init, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(init.headers ?? {}) } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Google Sheets ${res.status}: ${body?.error?.message ?? 'request failed'}`);
  return body;
}
const q = (tab: string) => `'${tab.replace(/'/g, "''")}'`;

export async function verifyGrowthSheet(tx: Tx, brandId: string, spreadsheetId: string, d: SheetsDeps) {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(spreadsheetId)) throw new Error('That does not look like a Google Sheets ID');
  try {
    const meta = await api(d, await accessToken(d), `${spreadsheetId}?fields=properties.title`);
    await tx`insert into growth.sheet_connections (brand_id, spreadsheet_id, title, status, verified_at, last_error) values (${brandId}, ${spreadsheetId}, ${meta.properties?.title ?? null}, 'verified', now(), null)
      on conflict (brand_id) do update set spreadsheet_id = excluded.spreadsheet_id, title = excluded.title, status = 'verified', verified_at = now(), last_error = null`;
    return { ok: true as const, title: meta.properties?.title as string };
  } catch (e) {
    await tx`insert into growth.sheet_connections (brand_id, spreadsheet_id, status, last_error) values (${brandId}, ${spreadsheetId}, 'error', ${(e as Error).message.slice(0, 300)})
      on conflict (brand_id) do update set spreadsheet_id = excluded.spreadsheet_id, status = 'error', last_error = excluded.last_error`;
    return { ok: false as const, error: (e as Error).message };
  }
}

/** Writes pending outbox rows (latest per record) to the sheet; rows keep their row number across runs. */
export async function syncGrowthSheet(tx: Tx, brandId: string, d: SheetsDeps) {
  const [c] = await tx`select spreadsheet_id, status from growth.sheet_connections where brand_id = ${brandId} for update`;
  if (!c || c.status !== 'verified') return { written: 0 };
  const pending = await tx`select distinct on (tab, record_id) id, tab, record_id, row, row_hash from growth.sheet_outbox where brand_id = ${brandId} and status in ('pending', 'error') and attempts < 10 order by tab, record_id, id desc`;
  if (!pending.length) return { written: 0 };
  const id = c.spreadsheet_id as string;
  try {
    const token = await accessToken(d);
    const meta = await api(d, token, `${id}?fields=sheets.properties(title)`);
    const have = new Set<string>((meta.sheets ?? []).map((s: { properties: { title: string } }) => s.properties.title));
    const tabs = [...new Set(pending.map((p) => p.tab as string))];
    const missing = tabs.filter((t) => !have.has(t));
    if (missing.length) {
      await api(d, token, `${id}:batchUpdate`, { method: 'POST', body: JSON.stringify({ requests: missing.map((title) => ({ addSheet: { properties: { title } } })) }) });
      await api(d, token, `${id}/values:batchUpdate`, { method: 'POST', body: JSON.stringify({ valueInputOption: 'RAW', data: missing.map((t) => ({ range: `${q(t)}!A1`, values: [GROWTH_TABS[t] ?? []] })) }) });
    }
    const data: { range: string; values: unknown[][] }[] = [];
    for (const tab of tabs) {
      const known = new Map((await tx`select record_id, row_number from growth.sheet_rows where brand_id = ${brandId} and tab = ${tab}`).map((r) => [r.record_id as string, r.row_number as number]));
      let next = Math.max(1, ...known.values()) + 1;
      for (const p of pending.filter((x) => x.tab === tab)) {
        const rowNo = known.get(p.record_id as string) ?? next++;
        data.push({ range: `${q(tab)}!A${rowNo}`, values: [p.row as unknown[]] });
        await tx`insert into growth.sheet_rows (brand_id, tab, record_id, row_number, row_hash) values (${brandId}, ${tab}, ${p.record_id}, ${rowNo}, ${p.row_hash})
          on conflict (brand_id, tab, record_id) do update set row_hash = excluded.row_hash`;
      }
    }
    await api(d, token, `${id}/values:batchUpdate`, { method: 'POST', body: JSON.stringify({ valueInputOption: 'RAW', data }) });
    await tx`update growth.sheet_outbox set status = 'sent', sent_at = now(), last_error = null where brand_id = ${brandId} and status in ('pending', 'error')`;
    await tx`update growth.sheet_connections set last_synced_at = now(), last_error = null where brand_id = ${brandId}`;
    return { written: data.length };
  } catch (e) {
    const msg = (e as Error).message.slice(0, 300);
    await tx`update growth.sheet_outbox set status = 'error', attempts = attempts + 1, last_error = ${msg} where brand_id = ${brandId} and status in ('pending', 'error')`;
    await tx`update growth.sheet_connections set last_error = ${msg} where brand_id = ${brandId}`;
    return { written: 0, error: msg };
  }
}
