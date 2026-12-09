import type { Tx } from '@/core/db';

export type AccountType = 'asset' | 'liability' | 'equity' | 'income' | 'expense';
export type ReportGroup =
  | 'money' | 'receivable' | 'inventory' | 'other_current_asset' | 'fixed_asset'
  | 'payable' | 'tax_liability' | 'other_liability' | 'loan'
  | 'capital' | 'drawings' | 'opening_equity' | 'retained_earnings'
  | 'revenue' | 'contra_revenue' | 'other_income'
  | 'cogs' | 'variable_cost' | 'operating_expense' | 'income_tax';

export interface AccountDef { code: string; name: string; type: AccountType; group: ReportGroup; key: string; money?: 'bank' | 'cash' | 'wallet' | 'card'; description?: string }

/**
 * Standard chart of accounts created for every brand. Founders see the plain names; codes and types are for the
 * accountant view. `key` is what posting templates use, so accounts can be renamed or renumbered safely.
 */
export const DEFAULT_ACCOUNTS: AccountDef[] = [
  { code: '1000', name: 'Cash in hand', type: 'asset', group: 'money', key: 'cash', money: 'cash' },
  { code: '1010', name: 'Main bank account', type: 'asset', group: 'money', key: 'bank', money: 'bank' },
  { code: '1020', name: 'Digital wallet', type: 'asset', group: 'money', key: 'wallet', money: 'wallet', description: 'JazzCash, Easypaisa or similar' },
  { code: '1100', name: 'Money owed to us by customers', type: 'asset', group: 'receivable', key: 'ar' },
  { code: '1110', name: 'COD held by couriers', type: 'asset', group: 'receivable', key: 'cod_receivable', description: 'Delivered COD not yet paid out by the courier' },
  { code: '1120', name: 'Recoverable input tax', type: 'asset', group: 'other_current_asset', key: 'input_tax' },
  { code: '1200', name: 'Inventory', type: 'asset', group: 'inventory', key: 'inventory', description: 'Raw materials, packaging stock and finished goods at cost' },
  { code: '1300', name: 'Supplier advances', type: 'asset', group: 'other_current_asset', key: 'supplier_advance' },
  { code: '1400', name: 'Equipment and other assets', type: 'asset', group: 'fixed_asset', key: 'equipment' },
  { code: '2000', name: 'Money we owe suppliers', type: 'liability', group: 'payable', key: 'ap' },
  { code: '2100', name: 'Sales tax collected', type: 'liability', group: 'tax_liability', key: 'output_tax' },
  { code: '2200', name: 'Customer advances', type: 'liability', group: 'other_liability', key: 'customer_advance' },
  { code: '2300', name: 'Loans', type: 'liability', group: 'loan', key: 'loans' },
  { code: '3000', name: 'Owner capital', type: 'equity', group: 'capital', key: 'owner_capital' },
  { code: '3010', name: 'Opening balances', type: 'equity', group: 'opening_equity', key: 'opening_equity' },
  { code: '3100', name: 'Owner withdrawals', type: 'equity', group: 'drawings', key: 'owner_drawings' },
  { code: '3200', name: 'Retained earnings', type: 'equity', group: 'retained_earnings', key: 'retained_earnings' },
  { code: '4000', name: 'Product sales', type: 'income', group: 'revenue', key: 'sales' },
  { code: '4010', name: 'Shipping charged to customers', type: 'income', group: 'revenue', key: 'shipping_income' },
  { code: '4100', name: 'Discounts given', type: 'income', group: 'contra_revenue', key: 'discounts' },
  { code: '4110', name: 'Returns and refunds', type: 'income', group: 'contra_revenue', key: 'sales_returns' },
  { code: '4200', name: 'Other income', type: 'income', group: 'other_income', key: 'other_income' },
  { code: '5000', name: 'Product costs (cost of goods sold)', type: 'expense', group: 'cogs', key: 'cogs' },
  { code: '5100', name: 'Advertising and marketing', type: 'expense', group: 'variable_cost', key: 'advertising' },
  { code: '5200', name: 'Courier and logistics', type: 'expense', group: 'variable_cost', key: 'logistics' },
  { code: '5300', name: 'Packaging used', type: 'expense', group: 'variable_cost', key: 'packaging' },
  { code: '5350', name: 'Payment gateway charges', type: 'expense', group: 'variable_cost', key: 'payment_fees' },
  { code: '5370', name: 'Returns, damage and write-offs', type: 'expense', group: 'variable_cost', key: 'write_offs' },
  { code: '5400', name: 'Salaries and people', type: 'expense', group: 'operating_expense', key: 'salaries' },
  { code: '5500', name: 'Operating expenses', type: 'expense', group: 'operating_expense', key: 'opex' },
  { code: '5600', name: 'Bank and financial charges', type: 'expense', group: 'operating_expense', key: 'financial_charges' },
  { code: '5650', name: 'Currency gains and losses', type: 'expense', group: 'operating_expense', key: 'fx' },
  { code: '5700', name: 'Taxes and duties (not recoverable)', type: 'expense', group: 'operating_expense', key: 'tax_expense' },
  { code: '5900', name: 'Income tax', type: 'expense', group: 'income_tax', key: 'income_tax' },
];

export interface CategoryDef { key: string; name: string; section: string; treatment: 'expense' | 'inventory' | 'asset'; account: string }

const c = (section: string, treatment: CategoryDef['treatment'], account: string, items: [string, string][]): CategoryDef[] =>
  items.map(([key, name]) => ({ key, name, section, treatment, account }));

/** Default categories from the brief. Inventory purchases go to Inventory (expensed later as product cost when sold). */
export const DEFAULT_CATEGORIES: CategoryDef[] = [
  ...c('Product and manufacturing', 'inventory', 'inventory', [
    ['raw_materials', 'Raw materials'], ['finished_goods', 'Finished goods purchases'], ['packaging_stock', 'Packaging stock'],
    ['labels', 'Labels'], ['printing', 'Printing'], ['manufacturing_labor', 'Manufacturing labor'], ['processing', 'Processing'],
    ['formulation', 'Formulation'], ['inbound_transport', 'Inbound transport'], ['import_duties', 'Import duties'],
  ]),
  ...c('Product and manufacturing', 'expense', 'opex', [['quality_control', 'Quality control'], ['lab_testing', 'Lab testing']]),
  ...c('Product and manufacturing', 'expense', 'write_offs', [['production_waste', 'Production waste']]),
  ...c('Marketing', 'expense', 'advertising', [
    ['meta_ads', 'Meta Ads'], ['google_ads', 'Google Ads'], ['tiktok_ads', 'TikTok Ads'], ['influencers', 'Influencer payments'],
    ['product_gifting', 'Product gifting'], ['affiliate', 'Affiliate commissions'], ['photography', 'Photography'],
    ['videography', 'Videography'], ['creative', 'Creative production'], ['email_marketing', 'Email marketing'],
    ['sms_whatsapp', 'SMS and WhatsApp marketing'], ['agency_fees', 'Agency fees'],
  ]),
  ...c('Logistics', 'expense', 'logistics', [
    ['courier_delivery', 'Courier delivery charges'], ['reverse_logistics', 'Reverse logistics'], ['rto_charges', 'Return-to-origin charges'],
    ['pickup', 'Pickup charges'], ['courier_deductions', 'Courier deductions'], ['storage', 'Storage'], ['warehouse_transport', 'Warehouse transportation'],
  ]),
  ...c('Logistics', 'expense', 'packaging', [['packaging_used', 'Packaging (used directly)']]),
  ...c('Logistics', 'expense', 'write_offs', [['damaged_shipments', 'Damaged shipment losses']]),
  ...c('Administration', 'expense', 'salaries', [['salaries', 'Salaries'], ['freelancers', 'Freelancers']]),
  ...c('Administration', 'expense', 'opex', [
    ['rent', 'Rent'], ['utilities', 'Utilities'], ['internet', 'Internet'], ['software', 'Software subscriptions'],
    ['professional_services', 'Professional services'], ['office', 'Office expenses'], ['other', 'Other expenses'],
  ]),
  ...c('Taxes and financial charges', 'expense', 'tax_expense', [
    ['nonrecoverable_tax', 'Non-recoverable taxes'], ['advertising_tax', 'Advertising taxes'], ['statutory', 'Other statutory payments'],
  ]),
  ...c('Taxes and financial charges', 'expense', 'financial_charges', [
    ['bank_charges', 'Bank charges'], ['fx_fees', 'Currency conversion fees'], ['foreign_txn', 'Foreign transaction charges'],
  ]),
  ...c('Taxes and financial charges', 'expense', 'payment_fees', [['payment_processing', 'Payment processing fees']]),
  ...c('Assets', 'asset', 'equipment', [['equipment', 'Equipment'], ['other_assets', 'Other business assets']]),
];

/** Creates settings, chart of accounts and categories for a brand. Idempotent. */
export async function initializeBrandFinance(tx: Tx, brandId: string, currency: string): Promise<void> {
  await tx`insert into profit.brand_settings (brand_id, reporting_currency) values (${brandId}, ${currency}) on conflict do nothing`;
  for (const a of DEFAULT_ACCOUNTS) {
    await tx`insert into profit.accounts (brand_id, code, name, type, report_group, system_key, money_kind, description)
             values (${brandId}, ${a.code}, ${a.name}, ${a.type}, ${a.group}, ${a.key}, ${a.money ?? null}, ${a.description ?? null})
             on conflict do nothing`;
  }
  for (const cat of DEFAULT_CATEGORIES) {
    await tx`insert into profit.categories (brand_id, key, name, section, treatment, account_id)
             select ${brandId}, ${cat.key}, ${cat.name}, ${cat.section}, ${cat.treatment}, id
               from profit.accounts where brand_id = ${brandId} and system_key = ${cat.account}
             on conflict do nothing`;
  }
}

/** Natural-balance sign: +1 when debits increase the account. */
export const debitNormal = (type: AccountType) => type === 'asset' || type === 'expense';
