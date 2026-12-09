/** Only pages that work are listed. Later-phase pages are tracked in docs/supply/FEATURE_CHECKLIST.md, not shown as empty screens. */
export const SUPPLY_NAV: { group: string; items: { label: string; href: string }[] }[] = [
  { group: 'Command Center', items: [
    { label: 'Overview', href: '/supply' },
    { label: 'Upcoming activities', href: '/supply#calendar' },
  ] },
  { group: 'Inventory', items: [
    { label: 'All inventory', href: '/supply/inventory' },
    { label: 'Raw materials', href: '/supply/inventory?kind=raw_material' },
    { label: 'Packaging', href: '/supply/inventory?kind=packaging' },
    { label: 'Finished products', href: '/supply/inventory?kind=finished_good' },
    { label: 'Expiring stock', href: '/supply/inventory/lots?expiring=1' },
    { label: 'Stock movements', href: '/supply/movements' },
    { label: 'Damage & wastage', href: '/supply/damage' },
  ] },
  { group: 'Procurement', items: [
    { label: 'Suppliers', href: '/supply/suppliers' },
    { label: 'Purchase orders', href: '/supply/purchase-orders' },
    { label: 'Incoming shipments', href: '/supply/shipments' },
    { label: 'Quality control', href: '/supply/quality' },
  ] },
  { group: 'Manufacturing', items: [
    { label: 'Production & BOMs', href: '/supply/production' },
  ] },
  { group: 'Warehouses', items: [
    { label: 'All locations', href: '/supply/warehouses' },
    { label: 'Stock transfers', href: '/supply/transfers' },
    { label: 'Physical counts', href: '/supply/counts' },
  ] },
  { group: 'Intelligence', items: [
    { label: 'Replenishment planner', href: '/supply/planning' },
    { label: 'What-if simulator', href: '/supply/planning?sim=1' },
  ] },
  { group: 'Reports', items: [
    { label: 'Export center', href: '/supply/reports' },
    { label: 'Finance requests', href: '/supply/finance' },
  ] },
  { group: 'Settings', items: [
    { label: 'Settings & permissions', href: '/supply/settings' },
  ] },
];

export const QUICK_ACTIONS = [
  { label: 'Add Stock', href: '/supply/inventory#add' },
  { label: 'Create Purchase Order', href: '/supply/purchase-orders#new' },
  { label: 'Receive Shipment', href: '/supply/shipments' },
  { label: 'Transfer Stock', href: '/supply/transfers#new' },
  { label: 'Start Production', href: '/supply/production#new' },
  { label: 'Record Damage', href: '/supply/damage#new' },
  { label: 'Count Stock', href: '/supply/counts' },
  { label: 'Add Supplier', href: '/supply/suppliers#new' },
];

/** Madvert ERP departments that exist today (see docs/erp/CONSOLIDATION_PLAN.md). */
export const ERP_MODULES = [
  { label: 'Supply chain', href: '/supply' },
  { label: 'Finance', href: '/profit' },
  { label: 'Logistics', href: '/' },
];
