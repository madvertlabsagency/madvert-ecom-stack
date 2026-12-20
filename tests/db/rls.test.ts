import { describe, expect, it, beforeAll } from 'vitest';
import { addMember, asSystem, asUser, makeTenant } from './helpers';
import { staffAction } from '@/core/db';
import { audit } from '@/core/audit';
import { encrypt } from '@/core/crypto';

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let shipB: string;

beforeAll(async () => {
  A = await makeTenant('Earthly Elementals');
  B = await makeTenant('Markhor Patches');
  shipB = await asSystem(async (tx) => {
    const [o] = await tx`insert into track.orders (brand_id, source, external_id, order_number) values (${B.brandId}, 'manual', ${'x' + Date.now()}, '#9') returning id`;
    const [s] = await tx`insert into track.shipments (brand_id, order_id, tracking_number) values (${B.brandId}, ${o!.id}, 'MP-1') returning id`;
    await tx`insert into core.integration_secrets (brand_id, owner_kind, owner_id, name, ciphertext) values (${B.brandId}, 'store', ${s!.id}, 'admin_access_token', ${encrypt('shpat_x')})`;
    await tx`insert into track.tracking_tokens (brand_id, order_id, token_hash, token_ciphertext) values (${B.brandId}, ${o!.id}, ${'h' + Date.now()}, 'c')`;
    return s!.id as string;
  });
});

describe('tenant isolation (RLS)', () => {
  it('a member of brand A cannot read brand B data', async () => {
    await asUser(A.userId, async (tx) => {
      expect((await tx`select id from core.brands`).map((r) => r.id)).toEqual([A.brandId]);
      expect(await tx`select id from track.shipments where id = ${shipB}`).toHaveLength(0);
      expect(await tx`select id from track.orders where brand_id = ${B.brandId}`).toHaveLength(0);
      expect(await tx`select id from core.organizations where id = ${B.orgId}`).toHaveLength(0);
    });
  });
  it('a member of brand A cannot write into brand B', async () => {
    await expect(asUser(A.userId, (tx) => tx`insert into track.shipments (brand_id, tracking_number) values (${B.brandId}, 'EVIL')`)).rejects.toThrow(/row-level security/);
    const updated = await asUser(A.userId, (tx) => tx`update track.shipments set tracking_number = 'EVIL' where id = ${shipB} returning id`);
    expect(updated).toHaveLength(0);
  });
  it('staff can never read secrets or tracking tokens, even in their own brand', async () => {
    await expect(asUser(B.userId, (tx) => tx`select * from core.integration_secrets`)).rejects.toThrow(/permission denied/);
    await expect(asUser(B.userId, (tx) => tx`select * from track.tracking_tokens`)).rejects.toThrow(/permission denied/);
  });
  it('viewer and finance roles cannot create shipments; operations can', async () => {
    const viewer = await addMember(A.orgId, 'viewer');
    const finance = await addMember(A.orgId, 'finance');
    const ops = await addMember(A.orgId, 'operations');
    await expect(asUser(viewer, (tx) => tx`insert into track.shipments (brand_id) values (${A.brandId})`)).rejects.toThrow(/row-level security/);
    await expect(asUser(finance, (tx) => tx`insert into track.shipments (brand_id) values (${A.brandId})`)).rejects.toThrow(/row-level security/);
    const ok = await asUser(ops, (tx) => tx`insert into track.shipments (brand_id) values (${A.brandId}) returning id`);
    expect(ok).toHaveLength(1);
    await expect(staffAction(viewer, A.brandId, 'operate', async () => 1)).rejects.toThrow(/permission/);
    await expect(staffAction(A.userId, B.brandId, 'read', async () => 1)).rejects.toThrow(/permission/);
  });
  it('audit log is append-only and the actor cannot be spoofed', async () => {
    await asUser(A.userId, (tx) => audit(tx, { brandId: A.brandId, actorUserId: B.userId, action: 'test.spoof' }));
    const [row] = await asSystem((tx) => tx`select actor_user_id, actor_kind from core.audit_logs where action = 'test.spoof' and brand_id = ${A.brandId}`);
    expect(row!.actor_user_id).toBe(A.userId);
    expect(row!.actor_kind).toBe('user');
    const del = await asUser(A.userId, (tx) => tx`delete from core.audit_logs returning id`);
    expect(del).toHaveLength(0);
  });
  it('a support user cannot change templates (manage only)', async () => {
    const support = await addMember(A.orgId, 'support');
    await expect(asUser(support, (tx) => tx`insert into track.notification_templates (brand_id, event, channel, body) values (${A.brandId}, 'delivered', 'email', 'x')`)).rejects.toThrow(/row-level security/);
  });
  it('anonymous role has no access to any table', async () => {
    await expect(asSystem(async (tx) => { await tx`set local role anon`; return tx`select * from track.shipments`; })).rejects.toThrow(/permission denied/);
  });
  it('system work on a pooled connection previously used by a staff member still writes audit rows (empty claims setting)', async () => {
    for (let i = 0; i < 12; i++) {
      await asUser(A.userId, (tx) => tx`select 1`);
      await asSystem((tx) => audit(tx, { brandId: A.brandId, actorKind: 'system', action: `pool.check.${i}` }));
    }
    const [r] = await asSystem((tx) => tx`select count(*)::int as n from core.audit_logs where brand_id = ${A.brandId} and action like 'pool.check.%' and actor_user_id is null`);
    expect(r!.n).toBeGreaterThanOrEqual(12);
  });
  it('org owners can create brands (without RETURNING); other roles and other orgs cannot', async () => {
    const id = crypto.randomUUID();
    await asUser(A.userId, (tx) => tx`insert into core.brands (id, organization_id, name, slug) values (${id}, ${A.orgId}, 'Second brand', ${`second-${id.slice(0, 6)}`})`);
    const [seen] = await asUser(A.userId, (tx) => tx`select core.brand_role(${id}) as role`);
    expect(seen!.role).toBe('owner');
    await expect(asUser(B.userId, (tx) => tx`insert into core.brands (organization_id, name, slug) values (${A.orgId}, 'Hijack', ${`hijack-${id.slice(0, 6)}`})`)).rejects.toThrow(/row-level security/);
    const viewer = await addMember(A.orgId, 'viewer');
    await expect(asUser(viewer, (tx) => tx`insert into core.brands (organization_id, name, slug) values (${A.orgId}, 'Viewer brand', ${`viewer-${id.slice(0, 6)}`})`)).rejects.toThrow(/row-level security/);
  });
});
