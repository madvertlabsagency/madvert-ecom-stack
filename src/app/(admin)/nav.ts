export const NAV: { group: string; items: { label: string; href: string }[] }[] = [
  { group: 'Control tower', items: [
    { label: 'Overview', href: '/' },
    { label: 'All shipments', href: '/shipments' },
    { label: 'Awaiting fulfillment', href: '/shipments?view=awaiting' },
    { label: 'In transit', href: '/shipments?view=in_transit' },
    { label: 'Out for delivery', href: '/shipments?view=out_for_delivery' },
    { label: 'Delivered', href: '/shipments?view=delivered' },
    { label: 'Delivery exceptions', href: '/exceptions' },
    { label: 'Failed attempts', href: '/shipments?view=failed' },
    { label: 'Return to origin', href: '/shipments?view=rto' },
  ] },
  { group: 'Logistics', items: [
    { label: 'Courier partners', href: '/couriers' },
    { label: 'COD reconciliation', href: '/cod' },
    { label: 'Shipment analytics', href: '/analytics' },
    { label: 'Import CSV', href: '/import' },
  ] },
  { group: 'Engagement', items: [
    { label: 'Notification center', href: '/notifications' },
    { label: 'Notification templates', href: '/notifications/templates' },
    { label: 'Automation rules', href: '/automations' },
  ] },
  { group: 'Brand', items: [
    { label: 'Brand management', href: '/brands' },
    { label: 'Tracking page designer', href: '/designer' },
  ] },
  { group: 'Integrations', items: [
    { label: 'Shopify connections', href: '/integrations/shopify' },
    { label: 'Courier connections', href: '/integrations/couriers' },
  ] },
  { group: 'Administration', items: [
    { label: 'Setup wizard', href: '/setup' },
    { label: 'Team and permissions', href: '/team' },
    { label: 'Audit logs', href: '/audit' },
    { label: 'System health', href: '/health' },
    { label: 'Settings', href: '/settings' },
  ] },
];
