import type { NextConfig } from 'next';

const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'no-referrer' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
];

const config: NextConfig = {
  poweredByHeader: false,
  serverExternalPackages: ['postgres'],
  // Madvert ERP unified routes (docs/erp/MIGRATION_PLAN.md). Temporary redirects to where each department lives today,
  // so the canonical routes can move later without breaking bookmarks. Existing /profit and Track routes are untouched.
  async redirects() {
    return [
      { source: '/finance', destination: '/profit', permanent: false },
      { source: '/finance/:path*', destination: '/profit/:path*', permanent: false },
      { source: '/logistics', destination: '/track', permanent: false },
      { source: '/inventory', destination: '/supply/inventory', permanent: false },
      { source: '/growth', destination: '/marketing', permanent: false },
      { source: '/growth/:path*', destination: '/marketing/:path*', permanent: false },
      { source: '/procurement', destination: '/supply/purchase-orders', permanent: false },
      { source: '/warehouses', destination: '/supply/warehouses', permanent: false },
      { source: '/manufacturing', destination: '/supply/production', permanent: false },
    ];
  },
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
};

export default config;
