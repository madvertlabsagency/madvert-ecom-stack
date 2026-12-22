import { test, expect } from '@playwright/test';

const STORE = 'http://localhost:3210';
const APP = 'http://localhost:3110';

test('lean mode: no admin app, health without a database', async ({ request }) => {
  expect((await request.get(`${APP}/api/health`)).ok()).toBe(true);
  expect((await request.get(`${APP}/shipments`)).status()).toBe(404);
  expect((await request.get(`${APP}/`)).status()).toBe(200); // used as the Shopify app URL
  expect((await request.get(`${APP}/api/jobs/run`)).status()).toBe(404);
  // The Klaviyo sync is reachable in lean mode but only with the cron secret.
  expect((await request.get(`${APP}/api/cron/insta-klaviyo`)).status()).toBe(401);
  expect((await request.get(`${APP}/api/cron/insta-klaviyo`, { headers: { Authorization: 'Bearer wrong' } })).status()).toBe(401);
});

test('customer tracks an Insta World order live from Shopify, then reopens it from the secure link', async ({ page, browser }) => {
  await page.goto(`${STORE}/pages/tracking`);
  await page.getByLabel('Order number').fill('1042');
  await page.getByLabel('Email or phone number').fill('0300 0000000');
  await page.getByRole('button', { name: 'Track order' }).click();
  await expect(page.getByRole('alert')).toContainText("couldn't find an order");

  await page.getByLabel('Email or phone number').fill('0321 1234567');
  await page.getByRole('button', { name: 'Track order' }).click();
  const parcel = page.locator('.tracking-parcel');
  await expect(parcel).toHaveCount(1);
  await expect(parcel.locator('.tracking-parcel__status')).toHaveText('Out for delivery');
  await expect(parcel.getByText('IW123456')).toBeVisible();
  await expect(parcel.getByText('Rider assigned')).toBeVisible();
  await expect(parcel.getByRole('link', { name: "Open on courier's site" })).toHaveAttribute('href', 'https://courier.example/iw');
  expect(await page.content()).not.toContain('03211234567');

  // The token the page keeps works as a secure link (#t=), and is stripped before analytics run.
  const token = await page.evaluate(() => sessionStorage.getItem('ee-track-token'));
  expect(token).toMatch(/^[A-Za-z0-9_-]{40,128}$/);
  const fresh = await browser.newPage();
  await fresh.goto(`${STORE}/pages/tracking#t=${token}`);
  await expect(fresh.locator('.tracking-parcel__status')).toHaveText('Out for delivery');
  expect(await fresh.evaluate(() => (window as unknown as { __analyticsUrl: string }).__analyticsUrl)).toBe(`${STORE}/pages/tracking`);
  await fresh.close();
});

test('an Insta World parcel shows Insta\'s own live history, without the courier\'s raw notes', async ({ page }) => {
  await page.goto(`${STORE}/pages/tracking`);
  await page.getByLabel('Order number').fill('#1043');
  await page.getByLabel('Email or phone number').fill('sana@example.com');
  await page.getByRole('button', { name: 'Track order' }).click();
  const parcel = page.locator('.tracking-parcel');
  await expect(parcel.locator('.tracking-parcel__status')).toHaveText('Delivery attempted');
  await expect(parcel.getByText('LP777')).toBeVisible();
  await expect(parcel.getByText('Delivery attempt failed')).toBeVisible();
  await expect(parcel.getByText('Picked up by courier')).toBeVisible();
  expect(await page.content()).not.toContain('Consignee not at home');
});
