import { defineConfig, devices } from '@playwright/test';
import fs from 'node:fs';

/**
 * End-to-end: the real Next.js app (production build) + tests/e2e/harness.mjs, which renders the real theme files
 * from THEME_DIR as the storefront, signs App Proxy requests like Shopify, and stands in for Supabase Auth and the
 * Shopify Admin API. Requires the local Postgres from scripts/local-db.sh (npm run test:e2e does this).
 */
const APP = 'http://localhost:3100';
const HARNESS = 'http://localhost:3200';
const env = {
  DATABASE_URL: process.env.DATABASE_URL ?? 'postgres://postgres@127.0.0.1:54329/madvert',
  MT_ENCRYPTION_KEY: 'k8Jm0g2m7x3nq4N2nWlq3m1Vv7r0bq3xY5c6d7e8f9A=',
  CRON_SECRET: 'e2e-cron-secret-0123456789abcdef',
  SHOPIFY_CLIENT_ID: 'e2e-client-id',
  SHOPIFY_CLIENT_SECRET: 'e2e-shopify-secret',
  SHOPIFY_API_BASE_OVERRIDE: HARNESS,
  NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:3200',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'e2e-anon-key',
  MT_BOOTSTRAP_ADMIN_EMAILS: 'owner@e2e.local',
  MT_APP_URL: APP,
  ADLIB_API_BASE_OVERRIDE: `${HARNESS}/adlib`,
  THEME_DIR: process.env.THEME_DIR ?? '../earthlyelementalstheme',
  E2E_APP_URL: APP,
  E2E_SHOP: 'ee-e2e.myshopify.com',
  HARNESS_PORT: '3200',
};
Object.assign(process.env, env);
const chromium = '/opt/pw-browsers/chromium';

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: APP,
    // Use the preinstalled browser when Playwright's own download is absent (CI images, sandboxes).
    launchOptions: process.env.PW_CHROMIUM_PATH || fs.existsSync(chromium) ? { executablePath: process.env.PW_CHROMIUM_PATH ?? chromium } : {},
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    { command: 'node tests/e2e/harness.mjs', url: `${HARNESS}/pages/tracking`, env, reuseExistingServer: false, timeout: 30_000 },
    { command: 'npx next start -p 3100', url: `${APP}/api/health`, env: { ...env, NODE_ENV: 'production' }, reuseExistingServer: false, timeout: 120_000 },
  ],
});
