/**
 * Madvert ERP module registry (see docs/erp/MODULE_REGISTRY.md). One app, one login; each department keeps its own
 * routes, schema and service module. `href` is where the department lives today; `alias` is the unified ERP route
 * that redirects there (next.config.ts) until the department is moved.
 */
export interface ErpModule { key: string; label: string; href: string; alias?: string; status: 'live' | 'building' | 'planned'; schema?: string }
export const ERP_MODULES: ErpModule[] = [
  { key: 'executive', label: 'Executive', href: '/dashboard', status: 'live' },
  { key: 'supply', label: 'Supply chain', href: '/supply', alias: '/inventory', status: 'live', schema: 'supply' },
  { key: 'finance', label: 'Finance', href: '/profit', alias: '/finance', status: 'live', schema: 'profit' },
  { key: 'logistics', label: 'Logistics', href: '/', alias: '/logistics', status: 'live', schema: 'track' },
  { key: 'orders', label: 'Orders', href: '/dashboard#orders', status: 'planned' },
  { key: 'marketing', label: 'Marketing', href: '/marketing', alias: '/growth', status: 'live', schema: 'growth' },
  { key: 'research', label: 'Research', href: '/research', status: 'live', schema: 'research' },
  { key: 'customers', label: 'Customers', href: '/customers', status: 'live', schema: 'engage' },
  { key: 'intelligence', label: 'Intelligence', href: '/dashboard#roadmap', status: 'planned' },
];
