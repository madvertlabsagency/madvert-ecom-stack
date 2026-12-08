import Papa from 'papaparse';
import { z } from 'zod';
import type { Tx } from '@/core/db';
import { audit } from '@/core/audit';
import { recordEvent } from './events';
import { isStatus } from './status';
import { recomputeCodStatus } from './cod';

export interface RowResult { row: number; ok: boolean; message: string }
export interface ImportReport { total: number; succeeded: number; failed: number; rows: RowResult[] }

const MAX_ROWS = 2000;

export function parseCsv(text: string): Record<string, string>[] {
  const res = Papa.parse<Record<string, string>>(text.replace(/^﻿/, ''), {
    header: true, skipEmptyLines: 'greedy', transformHeader: (h) => h.trim().toLowerCase().replace(/[\s-]+/g, '_'),
  });
  if (res.data.length > MAX_ROWS) throw new Error(`CSV has ${res.data.length} rows; the limit is ${MAX_ROWS} per file.`);
  return res.data;
}

const ShipmentRow = z.object({
  tracking_number: z.string().trim().min(3).max(64),
  order_number: z.string().trim().max(40).optional().default(''),
  courier: z.string().trim().max(60).optional().default(''),
  status: z.string().trim().min(1).max(80),
  occurred_at: z.string().trim().min(8),
  description: z.string().trim().max(500).optional().default(''),
  location: z.string().trim().max(160).optional().default(''),
  cod_amount: z.string().trim().optional().default(''),
  city: z.string().trim().max(80).optional().default(''),
});

export const SHIPMENT_CSV_HEADER = 'order_number,tracking_number,courier,status,occurred_at,description,location,cod_amount,city';

/**
 * Shipment/event CSV (fallback for couriers without API access). One row = one tracking event.
 * `status` may be a canonical code (e.g. out_for_delivery) or the courier's own wording, which is then
 * mapped through the brand's status mappings. Unmapped wording is stored as "unknown" and flagged.
 */
export async function importShipmentsCsv(tx: Tx, brandId: string, text: string, actorUserId: string | null): Promise<ImportReport> {
  const rows = parseCsv(text);
  const out: RowResult[] = [];
  for (let i = 0; i < rows.length; i++) {
    const n = i + 2;
    const parsed = ShipmentRow.safeParse(rows[i]);
    if (!parsed.success) { out.push({ row: n, ok: false, message: parsed.error.issues.map((x) => `${x.path.join('.')}: ${x.message}`).join('; ') }); continue; }
    const r = parsed.data;
    const when = new Date(r.occurred_at);
    if (Number.isNaN(when.getTime())) { out.push({ row: n, ok: false, message: 'occurred_at is not a valid date' }); continue; }
    if (when.getTime() > Date.now() + 10 * 60_000) { out.push({ row: n, ok: false, message: 'occurred_at is in the future' }); continue; }
    try {
      await tx.savepoint(async (sp) => {
        const [prov] = r.courier
          ? await sp`select code from track.courier_providers where code = lower(${r.courier}) or lower(name) = lower(${r.courier})`
          : [];
        const providerCode = (prov?.code as string) ?? 'manual';
        const [order] = r.order_number
          ? await sp`select id, ship_city from track.orders where brand_id = ${brandId}
                       and order_number_normalized = lower(regexp_replace(${r.order_number}, '[^A-Za-z0-9]', '', 'g')) limit 1`
          : [];
        let [ship] = await sp`select id from track.shipments where brand_id = ${brandId}
                                and tracking_number_normalized = upper(regexp_replace(${r.tracking_number}, '\\s', '', 'g'))`;
        if (!ship) {
          [ship] = await sp`insert into track.shipments (brand_id, order_id, provider_code, courier_name, tracking_number, ship_city, cod_amount, created_by, current_status_at)
                            values (${brandId}, ${order?.id ?? null}, ${providerCode}, ${r.courier || null}, ${r.tracking_number},
                                    ${r.city || order?.ship_city || null}, ${r.cod_amount ? Number(r.cod_amount) : null}, 'csv', ${new Date(0)})
                            returning id`;
        }
        const canonical = isStatus(r.status) ? r.status : null;
        const res = await recordEvent(sp, { brandId, shipmentId: ship!.id, source: 'csv', providerCode,
          providerStatus: canonical ? null : r.status, canonicalStatus: canonical, description: r.description || null,
          location: r.location || null, occurredAt: when, actorUserId });
        out.push({ row: n, ok: true, message: !res.inserted ? 'Duplicate event, skipped' : res.applied ? `Status now ${res.status}` : `Stored in history (${res.reason})` });
      });
    } catch (err) {
      out.push({ row: n, ok: false, message: (err as Error).message.slice(0, 200) });
    }
  }
  await audit(tx, { brandId, actorUserId, action: 'csv.shipments_imported', details: { rows: rows.length, failed: out.filter((x) => !x.ok).length } });
  return summarize(out);
}

const SettlementRow = z.object({
  tracking_number: z.string().trim().min(3).max(64),
  cod_amount: z.string().trim().optional().default(''),
  courier_charges: z.string().trim().optional().default('0'),
  deductions: z.string().trim().optional().default('0'),
  net_amount: z.string().trim().min(1),
});
export const SETTLEMENT_CSV_HEADER = 'tracking_number,cod_amount,courier_charges,deductions,net_amount';

const money = (s: string) => {
  const v = Number(s.replace(/[,\s]/g, '').replace(/^(PKR|Rs\.?)/i, ''));
  if (!Number.isFinite(v)) throw new Error(`"${s}" is not an amount`);
  return Math.round(v * 100) / 100;
};

/**
 * COD settlement CSV from a courier payout statement. Requires the payout reference and date: a delivered
 * parcel is never treated as paid without this evidence. Re-importing the same batch overwrites, never doubles.
 */
export async function importSettlementCsv(tx: Tx, brandId: string, args: { courierConnectionId: string | null; reference: string; settledOn: string; evidencePath: string | null; text: string; actorUserId: string | null }): Promise<ImportReport & { batchId: string }> {
  const rows = parseCsv(args.text);
  const [batch] = await tx`
    insert into track.settlement_batches (brand_id, courier_connection_id, reference, settled_on, source, evidence_path, imported_by)
    values (${brandId}, ${args.courierConnectionId}, ${args.reference}, ${args.settledOn}, 'csv', ${args.evidencePath}, ${args.actorUserId})
    on conflict (brand_id, courier_connection_id, reference) do update set settled_on = excluded.settled_on,
      evidence_path = coalesce(excluded.evidence_path, track.settlement_batches.evidence_path)
    returning id`;
  const batchId = batch!.id as string;
  const out: RowResult[] = [];
  let gross = 0, charges = 0, net = 0;
  for (let i = 0; i < rows.length; i++) {
    const n = i + 2;
    const p = SettlementRow.safeParse(rows[i]);
    if (!p.success) { out.push({ row: n, ok: false, message: p.error.issues.map((x) => `${x.path.join('.')}: ${x.message}`).join('; ') }); continue; }
    try {
      const r = p.data;
      const ch = money(r.courier_charges || '0'), de = money(r.deductions || '0'), ne = money(r.net_amount);
      const [ship] = await tx`select s.id, s.cod_amount, o.total_amount from track.shipments s left join track.orders o on o.id = s.order_id
                               where s.brand_id = ${brandId} and s.tracking_number_normalized = upper(regexp_replace(${r.tracking_number}, '\\s', '', 'g'))`;
      if (!ship) { out.push({ row: n, ok: false, message: 'No shipment with this tracking number' }); continue; }
      const expected = r.cod_amount ? money(r.cod_amount) : Number(ship.cod_amount ?? ship.total_amount ?? 0);
      await tx`
        insert into track.cod_settlements (brand_id, shipment_id, batch_id, expected_amount, courier_charges, deductions, settled_amount, settlement_reference, settled_on)
        values (${brandId}, ${ship.id}, ${batchId}, ${expected}, ${ch}, ${de}, ${ne}, ${args.reference}, ${args.settledOn})
        on conflict (shipment_id) do update set batch_id = excluded.batch_id, courier_charges = excluded.courier_charges,
          deductions = excluded.deductions, settled_amount = excluded.settled_amount, settlement_reference = excluded.settlement_reference,
          settled_on = excluded.settled_on`;
      await recomputeCodStatus(tx, brandId, ship.id);
      gross += expected; charges += ch + de; net += ne;
      out.push({ row: n, ok: true, message: 'Settlement recorded' });
    } catch (err) {
      out.push({ row: n, ok: false, message: (err as Error).message.slice(0, 200) });
    }
  }
  await tx`update track.settlement_batches set gross_amount = ${gross}, charges_amount = ${charges}, net_amount = ${net},
             line_count = ${out.filter((x) => x.ok).length} where id = ${batchId}`;
  await audit(tx, { brandId, actorUserId: args.actorUserId, action: 'cod.settlement_imported', entityType: 'settlement_batch', entityId: batchId,
    details: { reference: args.reference, rows: rows.length } });
  return { ...summarize(out), batchId };
}

function summarize(rows: RowResult[]): ImportReport {
  const ok = rows.filter((r) => r.ok).length;
  return { total: rows.length, succeeded: ok, failed: rows.length - ok, rows };
}

export function toCsv(header: string[], rows: (string | number | null | undefined)[][]): string {
  const esc = (v: string | number | null | undefined) => {
    const s = v === null || v === undefined ? '' : String(v);
    const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s; // neutralize spreadsheet formula injection
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return [header.join(','), ...rows.map((r) => r.map(esc).join(','))].join('\n');
}
