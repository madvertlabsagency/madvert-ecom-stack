/** Only pages that work are listed. Planned items live in docs/research/FEATURE_CHECKLIST.md, not as empty screens. */
export const RESEARCH_NAV: { group: string; items: { label: string; href: string }[] }[] = [
  { group: 'Command Center', items: [
    { label: 'Overview', href: '/research' },
    { label: 'Alerts', href: '/research/alerts' },
  ] },
  { group: 'Product Research', items: [
    { label: 'Opportunities', href: '/research/opportunities' },
    { label: 'Validation pipeline', href: '/research/validation' },
    { label: 'Scorecards', href: '/research/scorecards' },
  ] },
  { group: 'Market Intelligence', items: [
    { label: 'Markets', href: '/research/markets' },
    { label: 'Supplier discovery', href: '/research/suppliers' },
  ] },
  { group: 'Competitor Intelligence', items: [
    { label: 'Competitors', href: '/research/competitors' },
    { label: 'Price & offer monitor', href: '/research/competitors/changes' },
    { label: 'Advertisement research', href: '/research/ads' },
  ] },
  { group: 'Customer Intelligence', items: [
    { label: 'Voice of customer', href: '/research/voc' },
    { label: 'Customer avatars', href: '/research/avatars' },
  ] },
  { group: 'Product Development', items: [
    { label: 'Development pipeline', href: '/research/development' },
    { label: 'Improvements & handoffs', href: '/research/improvements' },
    { label: 'Evidence & compliance', href: '/research/evidence' },
  ] },
  { group: 'Intelligence', items: [
    { label: 'Research tasks (agents)', href: '/research/tasks' },
    { label: 'Data sources', href: '/research/sources' },
  ] },
  { group: 'Reports', items: [
    { label: 'Export center', href: '/research/reports' },
  ] },
  { group: 'Settings', items: [
    { label: 'Scoring, AI & schedules', href: '/research/settings' },
  ] },
];

export const QUICK_ACTIONS = [
  { label: 'New Opportunity', href: '/research/opportunities#new' },
  { label: 'Add Competitor', href: '/research/competitors#new' },
  { label: 'Record Competitor Price', href: '/research/competitors/changes#observe' },
  { label: 'Import Reviews', href: '/research/voc#import' },
  { label: 'Add Evidence', href: '/research/evidence#new' },
  { label: 'New Research Task', href: '/research/tasks#new' },
];
