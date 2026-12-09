/** Read models for the Madvert Profit pages. Always called inside asUser, so RLS applies. */
import type { Tx } from '@/core/db';
import { toMinor } from './money';

const d10 = (v: unknown) => (v ? String(v instanceof Date ? v.toISOString() : v).slice(0, 10) : null);

export async function moneyAccounts(tx: Tx, brandId: string) {
  return (await tx`select id, name, money_kind from profit.accounts where brand_id = ${brandId} and report_group = 'money' and not is_archived order by code`)
    .map((r) => ({ id: r.id as string, name: r.name as string, kind: r.money_kind as string }));
}

export async function parties(tx: Tx, brandId: string, kind: 'vendor' | 'customer') {
  return (await tx`select id, name, vendor_type, phone, email, payment_terms_days from profit.parties where brand_id = ${brandId} and kind = ${kind} and not is_archived order by name`)
    .map((r) => ({ id: r.id as string, name: r.name as string, type: r.vendor_type as string | null, phone: r.phone as string | null, email: r.email as string | null, terms: r.payment_terms_days as number | null }));
}

export async function categories(tx: Tx, brandId: string) {
  return (await tx`select id, key, name, section, treatment from profit.categories where brand_id = ${brandId} and not is_archived order by section, name`)
    .map((r) => ({ id: r.id as string, key: r.key as string, name: r.name as string, section: r.section as string, treatment: r.treatment as string }));
}

export async function products(tx: Tx, brandId: string, on: string) {
  const rows = await tx`
    select p.id, p.sku, p.name, p.kind, p.default_price_minor,
      (select unit_cost_minor from profit.product_costs c where c.product_id = p.id and c.effective_from <= ${on} order by effective_from desc limit 1) as unit_cost,
      (select effective_from from profit.product_costs c where c.product_id = p.id and c.effective_from <= ${on} order by effective_from desc limit 1) as cost_from,
      (select components from profit.product_costs c where c.product_id = p.id and c.effective_from <= ${on} order by effective_from desc limit 1) as components,
      (select count(*) from profit.product_costs c where c.product_id = p.id)::int as cost_versions
    from profit.products p where p.brand_id = ${brandId} and not p.is_archived order by p.name`;
  return rows.map((r) => ({ id: r.id as string, sku: r.sku as string, name: r.name as string, kind: r.kind as string,
    price: r.default_price_minor === null ? null : toMinor(r.default_price_minor), unitCost: r.unit_cost === null ? null : toMinor(r.unit_cost),
    costFrom: d10(r.cost_from), components: (r.components ?? {}) as Record<string, number>, versions: r.cost_versions as number }));
}

export async function productCostHistory(tx: Tx, brandId: string) {
  return (await tx`select c.product_id, c.effective_from, c.unit_cost_minor, p.name from profit.product_costs c join profit.products p on p.id = c.product_id where c.brand_id = ${brandId} order by p.name, c.effective_from desc`)
    .map((r) => ({ productId: r.product_id as string, name: r.name as string, from: d10(r.effective_from)!, unitCost: toMinor(r.unit_cost_minor) }));
}

export async function transactions(tx: Tx, brandId: string, f: { kinds?: string[]; from?: string; to?: string; partyId?: string; q?: string; limit?: number } = {}) {
  const rows = await tx`
    select t.id, t.number, t.kind, t.txn_date, t.channel, t.reference, t.external_order_ref, t.currency, t.original_total_minor, t.total_minor, t.tax_minor,
           t.paid_now_minor, t.status, t.cost_status, t.source_system, t.due_date, t.notes, t.void_reason, t.details,
           p.name as party, c.name as category, a.name as money_account,
           t.total_minor - t.paid_now_minor - coalesce((select sum(x.amount_minor) from profit.allocations x join profit.transactions px on px.id = x.payment_id
                                                       where x.document_id = t.id and px.status <> 'void'), 0) as outstanding
      from profit.transactions t left join profit.parties p on p.id = t.party_id left join profit.categories c on c.id = t.category_id
      left join profit.accounts a on a.id = t.money_account_id
     where t.brand_id = ${brandId}
       and (${f.kinds ?? null}::text[] is null or t.kind = any(${f.kinds ?? null}::text[]))
       and (${f.from ?? null}::date is null or t.txn_date >= ${f.from ?? null}::date)
       and (${f.to ?? null}::date is null or t.txn_date <= ${f.to ?? null}::date)
       and (${f.partyId ?? null}::uuid is null or t.party_id = ${f.partyId ?? null}::uuid)
       and (${f.q ?? null}::text is null or concat_ws(' ', t.number, t.reference, t.payment_reference, t.external_order_ref, t.notes, p.name, c.name) ilike '%' || ${f.q ?? null}::text || '%')
     order by t.txn_date desc, t.created_at desc limit ${f.limit ?? 200}`;
  return rows.map((r) => ({
    id: r.id as string, number: r.number as string, kind: r.kind as string, date: d10(r.txn_date)!, channel: r.channel as string | null, reference: r.reference as string | null,
    orderRef: r.external_order_ref as string | null, currency: r.currency as string, originalTotal: r.original_total_minor === null ? null : toMinor(r.original_total_minor),
    total: toMinor(r.total_minor), tax: toMinor(r.tax_minor), paidNow: toMinor(r.paid_now_minor), status: r.status as string, costStatus: r.cost_status as string,
    source: r.source_system as string, dueDate: d10(r.due_date), notes: r.notes as string | null, voidReason: r.void_reason as string | null,
    details: (r.details ?? {}) as Record<string, unknown>, party: r.party as string | null, category: r.category as string | null, moneyAccount: r.money_account as string | null,
    outstanding: ['sale', 'expense', 'purchase', 'asset_purchase', 'opening_balance'].includes(r.kind) && r.status === 'posted' ? Math.max(0, toMinor(r.outstanding)) : 0,
  }));
}

export async function saleDetail(tx: Tx, brandId: string, saleId: string) {
  const [s] = await tx`select t.id, t.number, t.txn_date, t.total_minor, t.party_id, p.name as party from profit.transactions t left join profit.parties p on p.id = t.party_id
                       where t.id = ${saleId} and t.brand_id = ${brandId} and t.kind = 'sale' and t.status = 'posted'`;
  if (!s) return null;
  const lines = await tx`
    select l.id, l.quantity, l.amount_minor, l.unit_cost_minor, coalesce(pr.name, l.description, 'Item') as name,
      coalesce((select sum(r.quantity) from profit.transaction_lines r join profit.transactions rt on rt.id = r.transaction_id where r.source_line_id = l.id and rt.status = 'posted'), 0) as returned
      from profit.transaction_lines l left join profit.products pr on pr.id = l.product_id where l.transaction_id = ${saleId} order by l.line_no`;
  return { id: s.id as string, number: s.number as string, date: d10(s.txn_date)!, total: toMinor(s.total_minor), party: s.party as string | null, hasCustomer: Boolean(s.party_id),
    lines: lines.map((l) => ({ id: l.id as string, name: l.name as string, quantity: Number(l.quantity), returned: Number(l.returned), amount: toMinor(l.amount_minor),
      unitCost: l.unit_cost_minor === null ? null : toMinor(l.unit_cost_minor) })) };
}

export async function journalFor(tx: Tx, brandId: string, transactionId: string) {
  return (await tx`
    select e.entry_number, e.entry_date, e.description, e.reverses_entry_id is not null as is_reversal, a.code, a.name, l.debit_minor, l.credit_minor
      from profit.journal_entries e join profit.journal_lines l on l.entry_id = e.id join profit.accounts a on a.id = l.account_id
     where e.brand_id = ${brandId} and e.transaction_id = ${transactionId} order by e.entry_number, l.id`)
    .map((r) => ({ entry: Number(r.entry_number), date: d10(r.entry_date)!, description: r.description as string, reversal: Boolean(r.is_reversal), code: r.code as string, account: r.name as string,
      debit: toMinor(r.debit_minor), credit: toMinor(r.credit_minor) }));
}
