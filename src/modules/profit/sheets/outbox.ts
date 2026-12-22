import type { Tx } from '@/core/db';
import { minorToDecimal, toMinor } from '../money';

/** Workbook tabs (Earthly Elementals — Financial Master). Ledger rows are written by the app; people never edit them. */
export const SHEET_TABS = [
  'Executive Summary', 'Sales', 'Offline Sales', 'Expenses', 'Suppliers', 'Vendors', 'Purchases', 'Accounts Payable', 'Accounts Receivable',
  'Bank & Cash', 'Meta Ads', 'Email Marketing', 'Influencer Marketing', 'Courier Costs', 'COD Settlements', 'Returns & Damage', 'Product Costs',
  'Inventory Value', 'Tax Register', 'P&L', 'Balance Sheet', 'Cash Flow', 'Forecasts', 'Budgets', 'Reconciliation', 'Audit References',
] as const;

export const TXN_HEADER = ['Record ID', 'Number', 'Date', 'Type', 'Party', 'Category', 'Channel', 'Reference', 'Currency', 'Original total', 'Exchange rate',
  'Total (reporting)', 'Tax', 'Paid at entry', 'Status', 'Source', 'Version'];

export function tabFor(kind: string, channel: string | null, categoryKey: string | null): string {
  if (kind === 'sale') return channel === 'shopify' ? 'Sales' : 'Offline Sales';
  if (kind === 'expense') {
    if (categoryKey === 'meta_ads') return 'Meta Ads';
    if (categoryKey === 'influencers' || categoryKey === 'product_gifting') return 'Influencer Marketing';
    if (categoryKey === 'email_marketing') return 'Email Marketing';
    if (categoryKey && ['courier_delivery', 'reverse_logistics', 'rto_charges', 'pickup', 'courier_deductions'].includes(categoryKey)) return 'Courier Costs';
    return 'Expenses';
  }
  if (kind === 'purchase' || kind === 'asset_purchase') return 'Purchases';
  if (kind === 'return' || kind === 'stock_loss') return 'Returns & Damage';
  if (kind === 'opening_balance' || kind === 'manual_journal' || kind === 'cost_adjustment') return 'Audit References';
  return 'Bank & Cash';
}

/**
 * Queues the current state of an approved transaction for the Google Sheets mirror. Each change is a new version of
 * the same record id, so the sheet row is updated in place (never duplicated) and a voided record shows as void.
 */
export async function enqueueSheetRow(tx: Tx, brandId: string, transactionId: string): Promise<void> {
  const [t] = await tx`
    select t.*, p.name as party_name, c.name as category_name, c.key as category_key
      from profit.transactions t left join profit.parties p on p.id = t.party_id left join profit.categories c on c.id = t.category_id
     where t.id = ${transactionId} and t.brand_id = ${brandId}`;
  if (!t || (t.status !== 'posted' && t.status !== 'void')) return;
  const [{ v }] = await tx`select coalesce(max(version), 0) + 1 as v from profit.sheet_outbox where brand_id = ${brandId} and record_id = ${transactionId}` as unknown as [{ v: number }];
  const cur = String(t.currency);
  const [s] = await tx`select reporting_currency from profit.brand_settings where brand_id = ${brandId}`;
  const rc = String(s?.reporting_currency ?? 'PKR');
  const row = [t.id, t.number, String(t.txn_date instanceof Date ? t.txn_date.toISOString().slice(0, 10) : t.txn_date).slice(0, 10), t.kind, t.party_name ?? '', t.category_name ?? '',
    t.channel ?? '', t.reference ?? '', cur, t.original_total_minor === null ? '' : minorToDecimal(toMinor(t.original_total_minor), cur), String(t.fx_rate),
    minorToDecimal(toMinor(t.total_minor), rc), minorToDecimal(toMinor(t.tax_minor), rc), minorToDecimal(toMinor(t.paid_now_minor), rc), t.status, t.source_system, String(v)];
  await tx`insert into profit.sheet_outbox (brand_id, tab, record_id, version, row_data)
           values (${brandId}, ${tabFor(t.kind, t.channel, t.category_key)}, ${transactionId}, ${v}, ${tx.json(row as never)})`;
}
