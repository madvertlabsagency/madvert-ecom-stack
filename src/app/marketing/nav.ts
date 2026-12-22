/** Only pages that work are listed. Planned items live in docs/marketing/FEATURE_CHECKLIST.md, not as empty screens. */
export const GROWTH_NAV: { group: string; items: { label: string; href: string }[] }[] = [
  { group: 'Command Center', items: [
    { label: 'Overview', href: '/marketing' },
    { label: 'Daily briefing', href: '/marketing/briefing' },
    { label: 'Alerts', href: '/marketing/alerts' },
  ] },
  { group: 'Advertising', items: [
    { label: 'Campaigns', href: '/marketing/campaigns' },
    { label: 'Budget & approvals', href: '/marketing/approvals' },
    { label: 'Scaling simulator', href: '/marketing/simulator' },
    { label: 'Attribution', href: '/marketing/attribution' },
  ] },
  { group: 'Creative Department', items: [
    { label: 'Creative library', href: '/marketing/creatives' },
    { label: 'Creative intelligence', href: '/marketing/creatives/insights' },
    { label: 'Fatigue monitor', href: '/marketing/creatives/fatigue' },
    { label: 'Briefs & UGC scripts', href: '/marketing/briefs' },
    { label: 'Production pipeline', href: '/marketing/production' },
    { label: 'Testing lab', href: '/marketing/experiments' },
  ] },
  { group: 'Website & Conversion', items: [
    { label: 'Funnel', href: '/marketing/funnel' },
    { label: 'CRO backlog', href: '/marketing/cro' },
    { label: 'Tracking & UTMs', href: '/marketing/tracking' },
  ] },
  { group: 'Growth Channels', items: [
    { label: 'Email, SEO & influencers', href: '/marketing/channels' },
    { label: 'Content calendar', href: '/marketing/content' },
  ] },
  { group: 'Strategy', items: [
    { label: 'Plans & launches', href: '/marketing/plans' },
    { label: 'Research & competitors', href: '/marketing/research' },
    { label: 'Knowledge base', href: '/marketing/knowledge' },
  ] },
  { group: 'Intelligence', items: [
    { label: 'Madvert Intelligence', href: '/marketing/intelligence' },
  ] },
  { group: 'Reports', items: [
    { label: 'Export center', href: '/marketing/reports' },
  ] },
  { group: 'Settings', items: [
    { label: 'Integrations', href: '/marketing/integrations' },
    { label: 'Settings & permissions', href: '/marketing/settings' },
  ] },
];

export const QUICK_ACTIONS = [
  { label: 'Ask Madvert Intelligence', href: '/marketing/intelligence' },
  { label: 'Add Creative', href: '/marketing/creatives#new' },
  { label: 'New Brief', href: '/marketing/briefs#new' },
  { label: 'New Experiment', href: '/marketing/experiments#new' },
  { label: 'Propose Budget Change', href: '/marketing/approvals#new' },
  { label: 'Build UTM Link', href: '/marketing/tracking#utm' },
  { label: 'Import Ad CSV', href: '/marketing/integrations#csv' },
];
