/** Only pages that work are listed. Planned areas live in docs/engage/FEATURE_CHECKLIST.md, not as empty screens. */
export const ENGAGE_NAV: { group: string; items: { label: string; href: string }[] }[] = [
  { group: 'Command Center', items: [
    { label: 'Overview & priorities', href: '/customers' },
    { label: 'Retention performance', href: '/customers/retention' },
  ] },
  { group: 'CRM', items: [
    { label: 'All customers', href: '/customers/list' },
    { label: 'New customers', href: '/customers/list?view=new' },
    { label: 'Returning customers', href: '/customers/list?view=returning' },
    { label: 'VIP customers', href: '/customers/list?view=vip' },
    { label: 'At-risk & inactive', href: '/customers/list?view=lapsed' },
    { label: 'Wholesale customers', href: '/customers/list?view=wholesale' },
    { label: 'Customer segments', href: '/customers/segments' },
    { label: 'Duplicate review', href: '/customers/duplicates' },
  ] },
  { group: 'Customer Experience', items: [
    { label: 'Support tickets', href: '/customers/tickets' },
  ] },
  { group: 'Governance', items: [
    { label: 'Consent & opt-outs', href: '/customers/consent' },
  ] },
  { group: 'Reports', items: [
    { label: 'Export center', href: '/customers/reports' },
  ] },
  { group: 'Settings', items: [
    { label: 'Integrations & sync', href: '/customers/integrations' },
    { label: 'Settings & permissions', href: '/customers/settings' },
  ] },
];

export const QUICK_ACTIONS = [
  { label: 'Add Customer', href: '/customers/list#new' },
  { label: 'New Support Ticket', href: '/customers/tickets#new' },
  { label: 'Build Segment', href: '/customers/segments#new' },
  { label: 'Sync Customers', href: '/customers/integrations#sync' },
];
