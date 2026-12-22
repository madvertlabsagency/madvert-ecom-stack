import { defineConfig, devices } from '@playwright/test';
import fs from 'node:fs';

/** Lean mode end to end: Next app with MT_MODE=lean (no database) + the storefront/Shopify stand-in harness. */
const APP = 'http://localhost:3110';
const HARNESS = 'http://localhost:3210';
const env = {
  MT_MODE: 'lean',
  // No MT_ENCRYPTION_KEY: lean links use a key derived from the store's app secret.
  MT_LEAN_SHOPS: JSON.stringify([{ shop: 'ee-e2e.myshopify.com', clientId: 'e2e-client-id', clientSecret: 'e2e-shopify-secret', brand: 'Earthly Elementals', instaApiKey: 'iw_e2e' }]),
  INSTA_API_BASE: `${HARNESS}/insta/v2`,
  SHOPIFY_CLIENT_SECRET: 'e2e-shopify-secret',
  CRON_SECRET: 'e2e-cron-secret',
  SHOPIFY_API_BASE_OVERRIDE: HARNESS,
  THEME_DIR: process.env.THEME_DIR ?? '../earthlyelementalstheme',
  E2E_APP_URL: APP, E2E_SHOP: 'ee-e2e.myshopify.com', HARNESS_PORT: '3210',
};
const chromium = '/opt/pw-browsers/chromium';
export default defineConfig({
  testDir: 'tests/e2e-lean', timeout: 60_000, workers: 1, reporter: [['list']],
  use: { launchOptions: process.env.PW_CHROMIUM_PATH || fs.existsSync(chromium) ? { executablePath: process.env.PW_CHROMIUM_PATH ?? chromium } : {} },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    { command: 'node tests/e2e/harness.mjs', url: `${HARNESS}/pages/tracking`, env, reuseExistingServer: false, timeout: 30_000 },
    { command: 'npx next start -p 3110', url: `${APP}/api/health`, env: { ...env, NODE_ENV: 'production' }, reuseExistingServer: false, timeout: 120_000 },
  ],
});
