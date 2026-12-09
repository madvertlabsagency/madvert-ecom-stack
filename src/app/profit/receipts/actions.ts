'use server';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { asSystem, staffAction } from '@/core/db';
import { supabaseServer } from '@/core/supabase';
import { requireFinance, friendly } from '@/modules/profit/context';
import { extractionProvider } from '@/modules/profit/ai';
import { ALLOWED_TYPES, MAX_BYTES, extract, linkDocument, registerDocument, saveExtraction, sha256 } from '@/modules/profit/receipts';
import { parseMoney, parseMoneyOpt } from '@/modules/profit/money';
import * as svc from '@/modules/profit/service';

const enc = encodeURIComponent;

/** Upload one or more receipts. Originals go to the private `finance-documents` bucket under the brand's folder. */
export async function uploadReceipts(form: FormData) {
  const staff = await requireFinance();
  const files = form.getAll('files').filter((f): f is File => f instanceof File && f.size > 0).slice(0, 10);
  if (!files.length) redirect('/profit/receipts?err=' + enc('Choose at least one file'));
  const notes: string[] = [];
  let lastId = '';
  for (const file of files) {
    try {
      if (!(ALLOWED_TYPES as readonly string[]).includes(file.type)) throw new Error(`${file.name}: upload a PDF or an image`);
      if (file.size > MAX_BYTES) throw new Error(`${file.name}: files must be under 10 MB`);
      const bytes = Buffer.from(await file.arrayBuffer());
      const hash = sha256(bytes);
      let storagePath: string | null = `${staff.brand.id}/${hash}-${file.name.replace(/[^A-Za-z0-9._-]/g, '_').slice(-80)}`;
      try {
        const sb = await supabaseServer();
        const up = await sb.storage.from('finance-documents').upload(storagePath, bytes, { contentType: file.type, upsert: false });
        if (up.error && !/exists/i.test(up.error.message)) throw up.error;
      } catch { storagePath = null; notes.push(`${file.name}: original could not be stored (storage not configured); the record was kept.`); }
      const doc = await staffAction(staff.userId, staff.brand.id, 'finance', (tx) => registerDocument(tx, staff.brand.id, staff.userId, { name: file.name, mime: file.type, size: file.size, hash, storagePath }));
      lastId = doc.id;
      if (doc.status === 'duplicate') { notes.push(`${file.name} was already uploaded; marked as duplicate.`); continue; }
      const { provider, reason, keys } = await staffAction(staff.userId, staff.brand.id, 'finance', async (tx) => ({
        ...(await extractionProvider(tx, staff.brand.id)), keys: (await tx`select key from profit.categories where brand_id = ${staff.brand.id}`).map((r) => r.key as string) }));
      if (!provider) { notes.push(`${file.name}: saved. ${reason} Enter the details by hand.`); continue; }
      let result: Parameters<typeof saveExtraction>[4];
      try { result = { ok: true, ...(await extract(provider, bytes, file.type, keys)) }; } catch (e) { result = { ok: false, error: friendly(e) }; }
      await asSystem((tx) => saveExtraction(tx, staff.brand.id, doc.id, staff.userId, result));
      notes.push(result.ok ? `${file.name}: details extracted, please review.` : `${file.name}: extraction failed (${result.error}); enter the details by hand.`);
    } catch (e) { notes.push(friendly(e)); }
  }
  revalidatePath('/profit/receipts');
  redirect(files.length === 1 && lastId ? `/profit/receipts/${lastId}?ok=${enc(notes.join(' '))}` : `/profit/receipts?ok=${enc(notes.join(' '))}`);
}

/** The person confirms (and corrects) the details; only then is the expense recorded and the receipt attached. */
export async function postReceipt(form: FormData) {
  const staff = await requireFinance();
  const s = (k: string) => String(form.get(k) ?? '').trim();
  const id = s('documentId');
  let err: string | null = null, txnId = '';
  try {
    await staffAction(staff.userId, staff.brand.id, 'finance', async (tx) => {
      const cur = s('currency') || staff.settings.reporting_currency;
      txnId = await svc.recordBill(tx, { brandId: staff.brand.id, userId: staff.userId }, {
        date: s('date'), vendorId: s('vendorId') || null, vendorName: s('vendorName') || null,
        lines: [{ categoryId: s('categoryId'), amountMinor: parseMoney(s('amount'), cur), taxMinor: parseMoneyOpt(s('tax'), cur), description: s('description') || null }],
        taxRecoverable: form.get('taxRecoverable') === 'on', currency: cur, fxRate: s('fxRate') || undefined, paymentStatus: s('paymentStatus') as never,
        paidNowMinor: parseMoneyOpt(s('paidNow')), moneyAccountId: s('moneyAccountId') || null, dueDate: s('dueDate') || null, reference: s('reference') || null,
        paymentReference: s('paymentReference') || null, notes: s('notes') || null, sourceSystem: 'ai', sourceRef: `document:${id}`, idempotencyKey: `document:${id}`,
        approvalStatus: form.get('pending') ? 'pending' : 'approved' });
      await linkDocument(tx, staff.brand.id, id, txnId);
    });
  } catch (e) { err = friendly(e); }
  revalidatePath('/profit', 'layout');
  redirect(err ? `/profit/receipts/${id}?err=${enc(err)}` : `/profit/transactions/${txnId}?ok=${enc('Recorded from receipt; the original is attached.')}`);
}
