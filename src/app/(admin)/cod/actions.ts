'use server';
import { z } from 'zod';
import { requireBrand } from '@/core/auth';
import { staffAction } from '@/core/db';
import { importSettlementCsv, type ImportReport } from '@/modules/track/csv';
import { supabaseServer } from '@/core/supabase';

export async function importSettlementAction(_p: (ImportReport & { batchId?: string }) | null, form: FormData): Promise<ImportReport & { batchId?: string }> {
  const staff = await requireBrand();
  const err = (message: string) => ({ total: 0, succeeded: 0, failed: 1, rows: [{ row: 0, ok: false, message }] });
  const reference = z.string().trim().min(2).max(80).safeParse(form.get('reference'));
  const settledOn = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).safeParse(form.get('settled_on'));
  if (!reference.success || !settledOn.success) return err('Payout reference and payout date are required (they are the settlement evidence).');
  const conn = String(form.get('courier_connection_id') ?? '') || null;
  const file = form.get('file');
  if (!(file instanceof File) || file.size === 0 || file.size > 2_000_000) return err('Choose a CSV file under 2 MB.');
  let evidencePath: string | null = null;
  const evidence = form.get('evidence');
  if (evidence instanceof File && evidence.size > 0) {
    if (evidence.size > 10_000_000) return err('Evidence file must be under 10 MB.');
    // Private bucket; staff upload with their own session, storage policies restrict by brand folder.
    const sb = await supabaseServer();
    const path = `${staff.brand.id}/${Date.now()}-${evidence.name.replace(/[^A-Za-z0-9._-]/g, '_')}`;
    const up = await sb.storage.from('settlement-evidence').upload(path, evidence, { upsert: false });
    if (up.error) return err(`Evidence upload failed: ${up.error.message}`);
    evidencePath = path;
  }
  const text = await file.text();
  try {
    return await staffAction(staff.userId, staff.brand.id, 'finance', (tx) => importSettlementCsv(tx, staff.brand.id, {
      courierConnectionId: conn, reference: reference.data, settledOn: settledOn.data, evidencePath, text, actorUserId: staff.userId }));
  } catch (e) { return err((e as Error).message); }
}
