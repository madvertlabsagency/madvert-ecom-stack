import { randomUUID } from 'node:crypto';
import { asSystem, asUser, db } from '@/core/db';
import { ensureDefaultRules } from '@/modules/track/automations/engine';
import type { Role } from '@/core/auth';

export { asSystem, asUser, db };

export async function makeUser(email: string) {
  const id = randomUUID();
  await db()`insert into core.profiles (id, email) values (${id}, ${email})`;
  return id;
}

export async function makeTenant(name: string, role: Role = 'owner') {
  const userId = await makeUser(`${name.toLowerCase().replace(/\W/g, '')}-${Date.now()}@test.local`);
  const slug = `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Math.random().toString(36).slice(2, 8)}`;
  return asSystem(async (tx) => {
    const [o] = await tx`insert into core.organizations (name, slug) values (${name}, ${slug}) returning id`;
    const [b] = await tx`insert into core.brands (organization_id, name, slug, tracking_page_url, support_phone)
                         values (${o!.id}, ${name}, ${slug}, 'https://brand.example/pages/tracking', '+92 300 0000000') returning id`;
    await tx`insert into core.organization_members (organization_id, user_id, role) values (${o!.id}, ${userId}, ${role})`;
    await tx`insert into track.notification_settings (brand_id) values (${b!.id})`;
    await ensureDefaultRules(tx, b!.id);
    return { orgId: o!.id as string, brandId: b!.id as string, userId };
  });
}

export async function addMember(orgId: string, role: Role) {
  const userId = await makeUser(`${role}-${randomUUID().slice(0, 6)}@test.local`);
  await db()`insert into core.organization_members (organization_id, user_id, role) values (${orgId}, ${userId}, ${role})`;
  return userId;
}

export async function addStore(brandId: string, shop: string) {
  const [s] = await db()`insert into core.stores (brand_id, shop_domain, status, verified_at) values (${brandId}, ${shop}, 'verified', now()) returning id`;
  return s!.id as string;
}

export function restOrder(over: Record<string, unknown> = {}) {
  return {
    id: 1001, name: '#1001', email: 'ayesha@example.com', phone: '+923001234567',
    created_at: '2026-12-01T10:00:00+05:00', updated_at: '2026-12-01T10:00:00+05:00',
    financial_status: 'pending', fulfillment_status: null, currency: 'PKR', total_price: '2999.00',
    payment_gateway_names: ['Cash on Delivery (COD)'],
    customer: { id: 555, first_name: 'Ayesha' },
    shipping_address: { first_name: 'Ayesha', city: 'Lahore', province: 'Punjab', country_code: 'PK', phone: '03001234567', address1: '12 Secret Street' },
    line_items: [{ id: 1, product_id: 9001, variant_id: 9101, title: 'Pure Himalayan Shilajit Resin', variant_title: '30 g', quantity: 1 }],
    fulfillments: [], ...over,
  };
}
