/** Only pages that work are listed. Later-phase modules are tracked in docs/profit/FEATURE_CHECKLIST.md, not as empty pages. */
export const PROFIT_NAV: { group: string; items: { label: string; href: string }[] }[] = [
  { group: 'Home', items: [
    { label: 'Dashboard', href: '/profit' },
  ] },
  { group: 'Money', items: [
    { label: 'Sales', href: '/profit/sales' },
    { label: 'Expenses', href: '/profit/expenses' },
    { label: 'Bank & Cash', href: '/profit/money' },
    { label: 'Money We Owe', href: '/profit/owe' },
    { label: 'Money Owed to Us', href: '/profit/owed' },
    { label: 'All transactions', href: '/profit/transactions' },
  ] },
  { group: 'Profitability', items: [
    { label: 'Product Profitability', href: '/profit/products' },
    { label: 'Returns & Damage', href: '/profit/returns' },
  ] },
  { group: 'Operations Finance', items: [
    { label: 'Suppliers & Vendors', href: '/profit/vendors' },
  ] },
  { group: 'Intelligence', items: [
    { label: 'Receipt inbox', href: '/profit/receipts' },
  ] },
  { group: 'Reports', items: [
    { label: 'Profit & Loss', href: '/profit/reports?r=pnl' },
    { label: 'Balance Sheet', href: '/profit/reports?r=balance' },
    { label: 'Cash Flow', href: '/profit/reports?r=cash' },
    { label: 'Trial Balance', href: '/profit/reports?r=trial' },
  ] },
  { group: 'Settings', items: [
    { label: 'Setup & opening balances', href: '/profit/setup' },
    { label: 'Integrations', href: '/profit/integrations' },
    { label: 'Accounts & periods', href: '/profit/settings' },
  ] },
];

export const QUICK_ACTIONS = [
  { label: 'Record Sale', href: '/profit/sales#new' },
  { label: 'Add Expense', href: '/profit/expenses#new' },
  { label: 'Pay Supplier', href: '/profit/owe#pay' },
  { label: 'Receive Payment', href: '/profit/owed#receive' },
  { label: 'Add Capital', href: '/profit/money#owner' },
  { label: 'Transfer Money', href: '/profit/money#transfer' },
];
