'use server';
import { after } from 'next/server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { requireBrand } from '@/core/auth';
import { asUser, staffAction } from '@/core/db';
import { audit } from '@/core/audit';
import { enqueue } from '@/core/jobs';
import { verifyStore } from '@/modules/track/shopify/importer';
import { writeBackTrackingUrl } from '@/modules/track/automations/engine';
import { runJobs } from '@/modules/track/jobs';

export async function addStore(form: FormData) {
  const staff = await requireBrand();
  const shop = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/, 'Use the store’s .myshopify.com domain').parse(form.get('shop_domain'));
  await asUser(staff.userId, async (tx) => {
    await tx`insert into core.stores (brand_id, shop_domain) values (${staff.brand.id}, ${shop})`;
    await tx`insert into core.brand_domains (brand_id, hostname, purpose) values (${staff.brand.id}, ${shop}, 'myshopify') on conflict (hostname) do nothing`;
    await audit(tx, { brandId: staff.brand.id, action: 'store.added', details: { shop } });
  });
  revalidatePath('/integrations/shopify');
}

export async function verifyStoreAction(form: FormData) {
  const staff = await requireBrand();
  const id = z.string().uuid().parse(form.get('id'));
  const r = await staffAction(staff.userId, staff.brand.id, 'manage', (tx) => verifyStore(tx, staff.brand.id, id));
  redirect(`/integrations/shopify?${r.ok ? 'ok' : 'err'}=${encodeURIComponent(r.message)}`);
}

export async function startImport(form: FormData) {
  const staff = await requireBrand();
  const id = z.string().uuid().parse(form.get('id'));
  const days = z.coerce.number().int().min(1).max(365).parse(form.get('days') ?? 60);
  const since = new Date(Date.now() - days * 86400000).toISOString();
  await staffAction(staff.userId, staff.brand.id, 'manage', async (tx) => {
    const [st] = await tx`select status from core.stores where id = ${id} and brand_id = ${staff.brand.id}`;
    if (st?.status !== 'verified') throw new Error('Verify the store connection first.');
    await enqueue(tx, 'shopify.import_orders', { storeId: id, cursor: null, since }, { brandId: staff.brand.id, idempotencyKey: `import:${id}:start:${Date.now()}` });
    await audit(tx, { brandId: staff.brand.id, action: 'store.import_started', entityType: 'store', entityId: id, details: { days } });
  });
  after(() => runJobs('import-kick', 25_000, 3).catch(() => undefined));
  redirect('/integrations/shopify?ok=Import%20started');
}

/**
 * Write-back test: checks the branded tracking page answers, then writes the branded URL to ONE chosen
 * fulfillment (notifyCustomer: false) and records the test. Only then can write-back be enabled.
 */
export async function testWriteback(form: FormData) {
  const staff = await requireBrand();
  const storeId = z.string().uuid().parse(form.get('id'));
  const shipmentId = z.string().uuid().parse(form.get('shipment_id'));
  let message = '';
  try {
    await staffAction(staff.userId, staff.brand.id, 'manage', async (tx) => {
      const [b] = await tx`select tracking_page_url from core.brands where id = ${staff.brand.id}`;
      if (!b?.tracking_page_url) throw new Error('Set the tracking page URL in Brand management first.');
      const res = await fetch(b.tracking_page_url, { method: 'GET', redirect: 'follow' });
      if (!res.ok) throw new Error(`Tracking page returned HTTP ${res.status}. Publish the theme page before enabling write-back.`);
      await tx`update core.stores set writeback_enabled = true, writeback_tested_at = now() where id = ${storeId} and brand_id = ${staff.brand.id}`;
      const out = await writeBackTrackingUrl(tx, staff.brand.id, shipmentId);
      if (out !== 'written') throw new Error(`Write-back did not run: ${out}`);
      await tx`update core.stores set writeback_enabled = false where id = ${storeId}`; // test only; enabling is a separate decision
      await audit(tx, { brandId: staff.brand.id, action: 'store.writeback_tested', entityType: 'store', entityId: storeId, details: { shipmentId } });
    });
    message = 'ok=Write-back test passed. Check the fulfillment in Shopify, then enable write-back.';
  } catch (e) {
    message = `err=${encodeURIComponent((e as Error).message.slice(0, 200))}`;
  }
  redirect(`/integrations/shopify?${message}`);
}

export async function setWriteback(form: FormData) {
  const staff = await requireBrand();
  const id = z.string().uuid().parse(form.get('id'));
  const on = form.get('on') === '1';
  await asUser(staff.userId, async (tx) => {
    const r = await tx`update core.stores set writeback_enabled = ${on} where id = ${id} and brand_id = ${staff.brand.id} and (${!on} or writeback_tested_at is not null) returning id`;
    if (!r.length) throw new Error('Run the write-back test first.');
    await audit(tx, { brandId: staff.brand.id, action: on ? 'store.writeback_enabled' : 'store.writeback_disabled', entityType: 'store', entityId: id });
  });
  revalidatePath('/integrations/shopify');
}
