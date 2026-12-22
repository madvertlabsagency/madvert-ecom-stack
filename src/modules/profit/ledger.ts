import type { Tx } from '@/core/db';
import { finalize, reverseLines, type JLine } from './templates';
import { toMinor } from './money';

export interface PostInput {
  brandId: string;
  date: string;              // YYYY-MM-DD in the brand's time zone
  description: string;
  transactionId?: string | null;
  lines: JLine[];
  createdBy?: string | null;
  reversesEntryId?: string | null;
}

/** Resolves account keys/ids for a brand. Ids must belong to the brand (checked again by the DB trigger). */
async function resolveAccounts(tx: Tx, brandId: string, lines: JLine[]): Promise<string[]> {
  const rows = await tx<{ id: string; system_key: string | null; is_archived: boolean }[]>`
    select id, system_key, is_archived from profit.accounts where brand_id = ${brandId}`;
  const byKey = new Map(rows.filter((r) => r.system_key).map((r) => [r.system_key!, r.id]));
  const ids = new Set(rows.map((r) => r.id));
  return lines.map((l) => {
    if ('key' in l.account) {
      const id = byKey.get(l.account.key);
      if (!id) throw new Error(`Account "${l.account.key}" is missing from this brand's chart of accounts`);
      return id;
    }
    if (!ids.has(l.account.id)) throw new Error('Unknown account for this brand');
    return l.account.id;
  });
}

/** Posts a balanced journal entry. Balance, brand consistency and period locks are re-checked by the database. */
export async function postEntry(tx: Tx, p: PostInput): Promise<string> {
  const lines = finalize(p.lines);
  const accountIds = await resolveAccounts(tx, p.brandId, lines);
  const [{ n }] = await tx`select profit.next_number(${p.brandId}, 'journal') as n` as unknown as [{ n: string }];
  const [e] = await tx`insert into profit.journal_entries (brand_id, entry_number, entry_date, description, transaction_id, reverses_entry_id, created_by)
                       values (${p.brandId}, ${n}, ${p.date}, ${p.description.slice(0, 300)}, ${p.transactionId ?? null}, ${p.reversesEntryId ?? null}, ${p.createdBy ?? null})
                       returning id`;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    await tx`insert into profit.journal_lines (entry_id, brand_id, account_id, debit_minor, credit_minor, party_id, product_id, category_id, memo, original_currency, original_amount_minor)
             values (${e!.id}, ${p.brandId}, ${accountIds[i]!}, ${l.debit}, ${l.credit}, ${l.partyId ?? null}, ${l.productId ?? null}, ${l.categoryId ?? null},
                     ${l.memo ?? null}, ${l.originalCurrency ?? null}, ${l.originalAmount ?? null})`;
  }
  return e!.id as string;
}

/** Posts the mirror image of an entry, dated `date` (defaults to the original date when that period is open). */
export async function reverseEntry(tx: Tx, brandId: string, entryId: string, date: string, reason: string, userId: string | null): Promise<string> {
  const [e] = await tx`select id, description, transaction_id, reversed_by_entry_id, reverses_entry_id from profit.journal_entries
                       where id = ${entryId} and brand_id = ${brandId} for update`;
  if (!e) throw new Error('Entry not found');
  if (e.reversed_by_entry_id) throw new Error('This entry has already been reversed');
  if (e.reverses_entry_id) throw new Error('A reversal cannot itself be reversed; record the transaction again instead');
  const rows = await tx`select account_id, debit_minor, credit_minor, party_id, product_id, category_id, memo, original_currency, original_amount_minor
                        from profit.journal_lines where entry_id = ${entryId} order by id`;
  const lines: JLine[] = rows.map((r) => ({ account: { id: r.account_id }, debit: toMinor(r.debit_minor), credit: toMinor(r.credit_minor),
    partyId: r.party_id, productId: r.product_id, categoryId: r.category_id, memo: r.memo, originalCurrency: r.original_currency,
    originalAmount: r.original_amount_minor === null ? null : toMinor(r.original_amount_minor) }));
  const id = await postEntry(tx, { brandId, date, description: `Reversal: ${e.description} (${reason})`, transactionId: e.transaction_id,
    lines: reverseLines(lines), createdBy: userId, reversesEntryId: entryId });
  await tx`update profit.journal_entries set reversed_by_entry_id = ${id} where id = ${entryId}`;
  return id;
}
