/**
 * Madvert app registry (see docs/erp/MODULE_REGISTRY.md). One login and one database, but every department is
 * presented as its own app: own name, colour (`[data-app]` in globals.css), icon and menu. `href` is where the app
 * lives; `alias` is the unified ERP route that redirects there (next.config.ts).
 */
export interface ErpModule {
  key: string; label: string; href: string; alias?: string; status: 'live' | 'building' | 'planned'; schema?: string;
  /** App name, what it is for, and one line on what a person does there. Required for live modules. */
  name?: string; purpose?: string; about?: string;
}
export const ERP_MODULES: ErpModule[] = [
  { key: 'executive', label: 'Executive', href: '/dashboard', status: 'live', name: 'Madvert Overview', purpose: 'Business summary', about: 'The main figures from every app, and everything waiting for your approval.' },
  { key: 'finance', label: 'Finance', href: '/profit', alias: '/finance', status: 'live', schema: 'profit', name: 'Madvert Profit', purpose: 'Finance and bookkeeping', about: 'Income, expenses, bills, cash and bank, profit reports.' },
  { key: 'supply', label: 'Supply chain', href: '/supply', alias: '/inventory', status: 'live', schema: 'supply', name: 'Madvert Supply', purpose: 'Stock and operations management', about: 'Inventory, purchase orders, suppliers, production and quality.' },
  { key: 'marketing', label: 'Marketing', href: '/marketing', alias: '/growth', status: 'live', schema: 'growth', name: 'Madvert Growth', purpose: 'Advertising and marketing', about: 'Ad campaigns, creatives, budgets and marketing results.' },
  { key: 'lens', label: 'Creative analytics', href: '/lens', status: 'live', schema: 'lens', name: 'Madvert Lens', purpose: 'Ad creative analytics', about: 'Competitors’ ads, what lasted and when it was tested, and how your own ads perform.' },
  { key: 'customers', label: 'Customers', href: '/customers', status: 'live', schema: 'engage', name: 'Madvert Engage', purpose: 'Customers and support', about: 'Customer profiles, support tickets, audiences and consent.' },
  { key: 'research', label: 'Research', href: '/research', status: 'live', schema: 'research', name: 'Madvert Research', purpose: 'Product and market research', about: 'New product ideas, competitors, evidence and scoring.' },
  { key: 'logistics', label: 'Logistics', href: '/track', alias: '/logistics', status: 'live', schema: 'track', name: 'Madvert Track', purpose: 'Orders and delivery tracking', about: 'Shipments, couriers, delivery problems and COD payments.' },
  { key: 'orders', label: 'Orders', href: '/dashboard#orders', status: 'planned' },
  { key: 'intelligence', label: 'Intelligence', href: '/dashboard#roadmap', status: 'planned' },
];

export type LiveApp = ErpModule & Required<Pick<ErpModule, 'name' | 'purpose' | 'about'>>;
export const LIVE_APPS = ERP_MODULES.filter((m) => m.status === 'live') as LiveApp[];

/** Company-wide pages shared by every app. */
export const COMPANY_LINKS = [
  { label: 'Connections', href: '/connections' },
  { label: 'Brands', href: '/brands' },
  { label: 'Team and permissions', href: '/team' },
  { label: 'Audit logs', href: '/audit' },
];

/** Where to go after sign-in: the requested page, or the apps screen. Only same-site paths are accepted. */
export const afterSignIn = (next: string) => (/^\/(?![\/\\])/.test(next) && next !== '/' ? next : '/apps');
