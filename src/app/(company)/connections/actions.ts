'use server';
import { after } from 'next/server';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { requireBrand } from '@/core/auth';
import { staffAction, type Tx } from '@/core/db';
import { connectInsta, connectKlaviyo, connectShopify, disconnect } from '@/modules/erp/connections';
import { runJobs } from '@/modules/track/jobs';

const field = (f: FormData, k: string) => String(f.get(k) ?? '');

async function run(fn: (tx: Tx, brandId: string) => Promise<string>) {
  const staff = await requireBrand();
  let q: string;
  try {
    q = `ok=${encodeURIComponent(await staffAction(staff.userId, staff.brand.id, 'manage', (tx) => fn(tx, staff.brand.id)))}`;
    after(() => runJobs('connect', 45_000, 5).catch(() => undefined)); // start the first import now, not at the next cron run
  } catch (e) {
    q = `err=${encodeURIComponent((e as Error).message.slice(0, 250))}`;
  }
  redirect(`/connections?${q}`);
}

export async function connectShopifyAction(f: FormData) {
  await run((tx, b) => connectShopify(tx, b, { shop: field(f, 'shop'), clientId: field(f, 'client_id'), clientSecret: field(f, 'client_secret') }).then((m) => `${m}. Orders are being imported.`));
}
export async function connectInstaAction(f: FormData) {
  await run((tx, b) => connectInsta(tx, b, field(f, 'api_key')).then((m) => `${m}. Parcels are being matched to orders.`));
}
export async function connectKlaviyoAction(f: FormData) {
  await run((tx, b) => connectKlaviyo(tx, b, field(f, 'api_key')));
}
export async function disconnectAction(f: FormData) {
  const service = z.enum(['shopify', 'instaworld', 'klaviyo']).parse(f.get('service'));
  await run((tx, b) => disconnect(tx, b, service).then(() => 'Disconnected. The saved key was deleted.'));
}
