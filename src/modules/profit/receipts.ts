/** Receipt inbox: store, de-duplicate, extract (optional AI), review, post. Nothing is posted without a person. */
import { createHash } from 'node:crypto';
import type { Tx } from '@/core/db';
import { audit } from '@/core/audit';
import { parseMoney, toMinor } from './money';
import type { ExtractionProvider, ReceiptExtractionT } from './ai/types';
import { costMicros } from './ai/pricing';

export const ALLOWED_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'] as const;
export const MAX_BYTES = 10_000_000;
export const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');

export interface Stored { id: string; status: string; duplicateOf: string | null }

/** Registers an uploaded file. The same file uploaded twice is marked duplicate and never processed again. */
export async function registerDocument(tx: Tx, brandId: string, userId: string | null, f: { name: string; mime: string; size: number; hash: string; storagePath: string | null }): Promise<Stored> {
  if (!(ALLOWED_TYPES as readonly string[]).includes(f.mime)) throw new Error('Upload a PDF or a JPG, PNG or WebP image');
  if (f.size <= 0 || f.size > MAX_BYTES) throw new Error('Files must be under 10 MB');
  const [dup] = await tx`select id from profit.documents where brand_id = ${brandId} and sha256 = ${f.hash} and status <> 'duplicate'`;
  const [d] = await tx`insert into profit.documents (brand_id, storage_path, file_name, mime_type, size_bytes, sha256, status, duplicate_of, uploaded_by)
                       values (${brandId}, ${dup ? null : f.storagePath}, ${f.name.slice(0, 200)}, ${f.mime}, ${f.size}, ${f.hash}, ${dup ? 'duplicate' : 'uploaded'}, ${dup?.id ?? null}, ${userId})
                       returning id, status, duplicate_of`;
  await audit(tx, { brandId, actorUserId: userId, action: dup ? 'profit.document.duplicate' : 'profit.document.uploaded', entityType: 'document', entityId: d!.id, details: { name: f.name } });
  return { id: d!.id, status: d!.status, duplicateOf: d!.duplicate_of };
}

/** Runs extraction outside any database transaction (slow network call); results are saved by saveExtraction. */
export async function extract(provider: ExtractionProvider, bytes: Buffer, mime: string, categoryKeys: string[]) {
  return provider.extractReceipt({ bytes, mimeType: mime, categoryKeys });
}

export async function saveExtraction(tx: Tx, brandId: string, docId: string, userId: string | null,
  r: { ok: true; data: ReceiptExtractionT; model: string; provider: string; inputTokens: number; outputTokens: number } | { ok: false; error: string }) {
  if (r.ok) {
    await tx`update profit.documents set status = 'needs_review', extraction = ${tx.json(r.data as never)}, extraction_model = ${r.model}, extraction_error = null where id = ${docId} and brand_id = ${brandId}`;
    await tx`insert into profit.ai_usage (brand_id, feature, provider, model, input_tokens, output_tokens, cost_usd_micros, document_id, user_id)
             values (${brandId}, 'receipt_extraction', ${r.provider}, ${r.model}, ${r.inputTokens}, ${r.outputTokens}, ${costMicros(r.model, r.inputTokens, r.outputTokens)}, ${docId}, ${userId})`;
  } else {
    await tx`update profit.documents set status = 'needs_review', extraction_error = ${r.error.slice(0, 300)} where id = ${docId} and brand_id = ${brandId}`;
  }
}

/**
 * Possible duplicates of an extracted document among posted transactions: same invoice number with the same vendor,
 * same payment reference, or the same total on the same date.
 */
export async function possibleDuplicates(tx: Tx, brandId: string, x: ReceiptExtractionT | null) {
  if (!x) return [];
  let total: number | null = null;
  try { total = x.total ? parseMoney(x.total, x.currency ?? 'PKR') : null; } catch { total = null; }
  const rows = await tx`
    select t.id, t.number, t.txn_date, t.total_minor, t.reference, p.name as party from profit.transactions t left join profit.parties p on p.id = t.party_id
     where t.brand_id = ${brandId} and t.status <> 'void' and (
       (${x.invoice_number}::text is not null and lower(t.reference) = lower(${x.invoice_number}::text) and (${x.vendor_name}::text is null or p.name ilike ${x.vendor_name}::text))
       or (${x.payment_reference}::text is not null and lower(t.payment_reference) = lower(${x.payment_reference}::text))
       or (${total}::bigint is not null and ${x.invoice_date}::date is not null and t.total_minor = ${total}::bigint and t.txn_date = ${x.invoice_date}::date))
     limit 10`;
  return rows.map((r) => ({ id: r.id as string, number: r.number as string, date: String(r.txn_date instanceof Date ? r.txn_date.toISOString() : r.txn_date).slice(0, 10), total: toMinor(r.total_minor), reference: r.reference as string | null, party: r.party as string | null }));
}

export async function linkDocument(tx: Tx, brandId: string, docId: string, transactionId: string) {
  const r = await tx`update profit.documents set status = 'posted', transaction_id = ${transactionId} where id = ${docId} and brand_id = ${brandId} and status in ('uploaded', 'needs_review', 'confirmed', 'failed') returning id`;
  if (!r.length) throw new Error('This document was already posted or is a duplicate');
}
