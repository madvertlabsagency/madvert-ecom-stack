'use server';
import { randomUUID } from 'node:crypto';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { requireStaff } from '@/core/auth';
import { asUser } from '@/core/db';
import { audit } from '@/core/audit';
import { supplyAction, type Cap, type Ctx } from '@/modules/supply/access';
import { requireSupply, friendly } from '@/modules/supply/context';
import type { Tx } from '@/core/db';
import * as cat from '@/modules/supply/catalog';
import * as proc from '@/modules/supply/procurement';
import * as ops from '@/modules/supply/operations';
import * as prod from '@/modules/supply/production';
import { setKit, setOrderStock } from '@/modules/supply/orders';
import { seedDemo, resetDemo } from '@/modules/supply/demo';
import { sendToProfit, refreshFinanceStatuses } from '@/modules/supply/finance';
import { q } from '@/modules/supply/qty';

type F = FormData;
const s = (f: F, k: string) => { const v = f.get(k); return v === null ? '' : String(v).trim(); };
const opt = (f: F, k: string) => s(f, k) || null;
const int = (f: F, k: string) => (s(f, k) ? Number.parseInt(s(f, k), 10) : null);
const minor = (f: F, k: string) => { const v = s(f, k).replace(/,/g, ''); if (!v) return 0; if (!/^\d+(\.\d{1,2})?$/.test(v)) throw new Error(`${k}: enter an amount like 2500`); const [a, b = ''] = v.split('.'); return Number(a) * 100 + Number((b + '00').slice(0, 2)); };
const back = (path: string, kind: 'ok' | 'err', msg: string) => `${path}${path.includes('?') ? '&' : '?'}${kind}=${encodeURIComponent(msg)}`;

/** Runs one Supply operation with the capability checked in the database; redirects with a message. */
async function run(cap: Cap, path: string, ok: string, fn: (tx: Tx, ctx: Ctx) => Promise<unknown>, to?: (r: unknown) => string, warehouseId?: string | null) {
  const staff = await requireSupply();
  let err: string | null = null, result: unknown;
  try { result = await supplyAction(staff.userId, staff.brand.id, cap, (tx) => fn(tx, { brandId: staff.brand.id, userId: staff.userId, today: staff.today }), warehouseId); }
  catch (e) { err = friendly(e); }
  revalidatePath('/supply', 'layout');
  redirect(err ? back(path, 'err', err) : back(to ? to(result) : path, 'ok', ok));
}
/** Repeated form fields: line[0].itemId, line[0].qty ... */
function lines(f: F, prefix: string, keys: string[]) {
  const out: Record<string, string>[] = [];
  for (let i = 0; i < 50; i++) {
    const row: Record<string, string> = {}; let any = false;
    for (const k of keys) { const v = s(f, `${prefix}[${i}].${k}`); row[k] = v; if (v) any = true; }
    if (any) out.push(row);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Setup and demo workspace
// ---------------------------------------------------------------------------
export async function initializeAction() {
  const staff = await requireSupply({ allowUninitialized: true });
  let err: string | null = null;
  try { await supplyAction(staff.userId, staff.brand.id, 'configure', (tx) => cat.initializeSupply(tx, staff.brand.id)); } catch (e) { err = friendly(e); }
  redirect(err ? back('/supply/setup', 'err', err) : back('/supply/settings', 'ok', 'Madvert Supply is ready. Add your warehouses, items and suppliers.'));
}

/** Creates a separate demo brand (flagged is_demo) in the current organization, seeds it and switches to it. */
export async function createDemoAction() {
  const staff = await requireStaff();
  const brand = staff.brand;
  if (!brand || !['owner', 'admin'].includes(brand.role)) redirect(back('/supply/setup', 'err', 'Only an owner or admin can create the demo workspace.'));
  const id = randomUUID();
  let err: string | null = null;
  try {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }).format(new Date());
    await asUser(staff.userId, async (tx) => {
      await tx`insert into core.brands (id, organization_id, name, slug, currency, timezone, is_demo) values (${id}, ${brand!.organization_id}, 'Earthly Elementals — Supply Demo', ${'ee-supply-demo-' + id.slice(0, 6)}, 'PKR', 'Asia/Karachi', true)`;
      await tx`insert into track.notification_settings (brand_id) values (${id}) on conflict do nothing`;
      await tx`insert into track.brand_themes (brand_id) values (${id}) on conflict do nothing`;
      await audit(tx, { brandId: id, action: 'brand.created', details: { via: 'supply', demo: true } });
    });
    await supplyAction(staff.userId, id, 'configure', async (tx) => {
      const { initializeBrandFinance } = await import('@/modules/profit/coa');
      await initializeBrandFinance(tx, id, 'PKR');
      await seedDemo(tx, { brandId: id, userId: staff.userId, today });
    });
  } catch (e) { err = friendly(e); }
  if (!err) (await cookies()).set('mt_brand', id, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/' });
  redirect(err ? back('/supply/setup', 'err', err) : back('/supply', 'ok', 'Demo workspace created. Everything in it is fictional sample data.'));
}
export async function resetDemoAction() { await run('configure', '/supply/settings', 'Demo data reset', (tx, c) => resetDemo(tx, c), () => '/supply'); }

// ---------------------------------------------------------------------------
// Catalogue
// ---------------------------------------------------------------------------
export async function createWarehouseAction(f: F) {
  await run('configure', '/supply/warehouses', 'Warehouse added', (tx, c) => cat.createWarehouse(tx, c, { code: s(f, 'code'), name: s(f, 'name'), country: s(f, 'country') || 'PK', city: opt(f, 'city'), kind: (s(f, 'kind') || 'warehouse') as never, status: (s(f, 'status') || 'active') as never, capacityNote: opt(f, 'capacityNote') }));
}
export async function createItemAction(f: F) {
  await run('configure', '/supply/inventory', 'Item added', (tx, c) => cat.createItem(tx, c, { sku: s(f, 'sku'), name: s(f, 'name'), kind: s(f, 'kind') as never, baseUnit: s(f, 'baseUnit') as never, category: opt(f, 'category'),
    requiresQc: f.get('requiresQc') === 'on', trackExpiry: f.get('trackExpiry') === 'on', standardCost: opt(f, 'standardCost'), standardCostUnit: opt(f, 'standardCostUnit'), specStatus: 'unverified' }), (id) => `/supply/inventory/${id}`);
}
export async function createSupplierAction(f: F) {
  await run('procure', '/supply/suppliers', 'Supplier added', (tx, c) => cat.createSupplier(tx, c, { name: s(f, 'name'), companyName: opt(f, 'companyName'), contactName: opt(f, 'contactName'), phone: opt(f, 'phone'), email: s(f, 'email'),
    whatsapp: opt(f, 'whatsapp'), city: opt(f, 'city'), country: s(f, 'country') || 'PK', paymentTermsDays: int(f, 'terms'), advancePct: opt(f, 'advancePct'), notes: opt(f, 'notes'), vendorType: (s(f, 'vendorType') || 'other') as never }), (id) => `/supply/suppliers/${id}`);
}
export async function supplierItemAction(f: F) {
  const sid = s(f, 'supplierId');
  await run('procure', `/supply/suppliers/${sid}`, 'Material saved for this supplier', (tx, c) => cat.upsertSupplierItem(tx, c, { supplierId: sid, itemId: s(f, 'itemId'), price: opt(f, 'price'), priceUnit: opt(f, 'priceUnit'),
    moq: opt(f, 'moq'), moqUnit: opt(f, 'moqUnit'), productionLeadDays: int(f, 'productionLeadDays'), transportLeadDays: int(f, 'transportLeadDays'), isPreferred: f.get('isPreferred') === 'on' }));
}
export async function linkVendorAction(f: F) {
  const sid = s(f, 'supplierId');
  await run('finance', `/supply/suppliers/${sid}`, 'Linked to Madvert Profit', (tx, c) => cat.linkProfitVendor(tx, c, sid));
}
export async function grantRoleAction(f: F) {
  await run('configure', '/supply/settings', 'Role granted', async (tx, c) => {
    const [u] = await tx`select p.id from core.profiles p join core.organization_members m on m.user_id = p.id join core.brands b on b.organization_id = m.organization_id where b.id = ${c.brandId} and lower(p.email) = lower(${s(f, 'email')})`;
    if (!u) throw new Error('That person is not a member of this organization. Invite them from Team first.');
    await tx`insert into supply.role_grants (brand_id, user_id, role, granted_by) values (${c.brandId}, ${u.id}, ${s(f, 'role')}, ${c.userId}) on conflict do nothing`;
  });
}

export async function orderStockAction(f: F) {
  const on = s(f, 'mode') === 'on';
  await run('configure', '/supply/settings', on ? 'Shopify orders now take stock' : 'Shopify orders no longer take stock', async (tx, c) => {
    if (!on) return setOrderStock(tx, c, null);
    const at = s(f, 'from');
    if (!at) return setOrderStock(tx, c, new Date());
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(at)) throw new Error('Enter a date and time');
    const [r] = await tx`select (${at}::timestamp at time zone coalesce(timezone, 'Asia/Karachi')) as at from core.brands where id = ${c.brandId}`;
    return setOrderStock(tx, c, new Date(r!.at));
  });
}
export async function kitAction(f: F) {
  const parts = [...f.entries()].filter(([k, v]) => k.startsWith('part:') && String(v).trim() && Number(v) !== 0).map(([k, v]) => ({ itemId: k.slice(5), qty: String(v).trim() }));
  await run('configure', '/supply/settings', 'Bundle contents saved', (tx, c) => setKit(tx, c, s(f, 'bundleId'), parts));
}

// ---------------------------------------------------------------------------
// Stock
// ---------------------------------------------------------------------------
export async function addStockAction(f: F) {
  await run('operate', s(f, 'back') || '/supply/inventory', 'Stock added', (tx, c) => ops.addStock(tx, c, { itemId: s(f, 'itemId'), warehouseId: s(f, 'warehouseId'), qty: s(f, 'qty'), unit: s(f, 'unit'), reason: s(f, 'reason') as never,
    unitCost: opt(f, 'unitCost'), costUnit: opt(f, 'unit'), lotCode: opt(f, 'lotCode'), supplierLot: opt(f, 'supplierLot'), expiryDate: s(f, 'expiryDate'), mfgDate: s(f, 'mfgDate'), note: opt(f, 'note'), idempotencyKey: opt(f, 'key') }), undefined, s(f, 'warehouseId'));
}
export async function setLotCostAction(f: F) {
  await run('configure', s(f, 'back') || '/supply/inventory', 'Lot cost saved', (tx, c) => ops.setLotCost(tx, c, s(f, 'lotId'), s(f, 'unitCost').replace(/,/g, '')));
}
export async function reportDamageAction(f: F) {
  await run('operate', '/supply/damage', 'Damage recorded. It needs approval before it is written off.', (tx, c) => ops.reportDamage(tx, c, { itemId: s(f, 'itemId'), warehouseId: s(f, 'warehouseId'), qty: s(f, 'qty'), unit: s(f, 'unit'),
    reason: s(f, 'reason') as never, department: opt(f, 'department'), description: opt(f, 'description'), recoveryMinor: minor(f, 'recovery'), idempotencyKey: opt(f, 'key') }), undefined, s(f, 'warehouseId'));
}
export async function decideDamageAction(f: F) {
  const d = s(f, 'decision') as 'approve' | 'reject';
  await run('approve', '/supply/damage', d === 'approve' ? 'Written off. A write-off request was sent to Finance.' : 'Returned to available stock', (tx, c) => ops.decideDamage(tx, c, s(f, 'id'), d, (s(f, 'disposition') || 'write_off') as never));
}
export async function createTransferAction(f: F) {
  const ls = lines(f, 'line', ['itemId', 'qty', 'unit']).filter((l) => l.itemId && l.qty);
  await run('operate', '/supply/transfers', 'Transfer drafted', (tx, c) => ops.createTransfer(tx, c, { fromWarehouseId: s(f, 'from'), toWarehouseId: s(f, 'to'), carrier: opt(f, 'carrier'), trackingNumber: opt(f, 'tracking'),
    expectedArrival: s(f, 'expectedArrival'), transportMinor: minor(f, 'transport'), notes: opt(f, 'notes'), lines: ls.map((l) => ({ itemId: l.itemId!, qty: l.qty!, unit: l.unit || 'pc' })) }), (id) => `/supply/transfers/${id}`, s(f, 'from'));
}
export async function transferStepAction(f: F) {
  const id = s(f, 'id'), step = s(f, 'step');
  const path = `/supply/transfers/${id}`;
  if (step === 'approve') return run('approve', path, 'Transfer approved', (tx, c) => ops.approveTransfer(tx, c, id));
  if (step === 'dispatch') return run('operate', path, 'Dispatched: stock left the source and is in transit', (tx, c) => ops.dispatchTransfer(tx, c, id, s(f, 'date') || c.today));
  if (step === 'receive') {
    const ls = lines(f, 'line', ['lineId', 'received', 'damaged', 'missing']).filter((l) => l.lineId);
    return run('operate', path, 'Receipt recorded', (tx, c) => ops.receiveTransfer(tx, c, { transferId: id, receivedOn: s(f, 'date') || c.today, lines: ls.map((l) => ({ lineId: l.lineId!, received: l.received || '0', damaged: l.damaged || '0', missing: l.missing || '0' })) }));
  }
}
export async function startCountAction(f: F) {
  await run('operate', '/supply/counts', 'Count started. Enter what you find on the shelf.', (tx, c) => ops.startCount(tx, c, s(f, 'warehouseId')), (id) => `/supply/counts/${id}`, s(f, 'warehouseId'));
}
export async function enterCountAction(f: F) {
  const id = s(f, 'id');
  const ls = lines(f, 'line', ['lineId', 'counted', 'reason']).filter((l) => l.lineId);
  await run('operate', `/supply/counts/${id}`, 'Counts saved', (tx, c) => ops.enterCount(tx, c, id, ls.map((l) => ({ lineId: l.lineId!, counted: l.counted ?? '', reason: l.reason || null }))));
}
export async function approveCountAction(f: F) {
  const id = s(f, 'id');
  await run('approve', `/supply/counts/${id}`, 'Count approved and differences adjusted', (tx, c) => ops.approveCount(tx, c, id));
}

// ---------------------------------------------------------------------------
// Procurement
// ---------------------------------------------------------------------------
export async function createPoAction(f: F) {
  const ls = lines(f, 'line', ['itemId', 'qty', 'unit', 'price']).filter((l) => l.itemId && l.qty);
  await run('procure', '/supply/purchase-orders', 'Purchase order drafted', (tx, c) => proc.createPurchaseOrder(tx, c, {
    supplierId: s(f, 'supplierId'), warehouseId: s(f, 'warehouseId'), orderDate: s(f, 'orderDate') || c.today, expectedDispatch: s(f, 'expectedDispatch'), expectedDelivery: s(f, 'expectedDelivery'),
    transportMinor: minor(f, 'transport'), advanceMinor: minor(f, 'advance'), discountMinor: minor(f, 'discount'), taxMinor: minor(f, 'tax'), paymentTermsDays: int(f, 'terms'), qualityRequirements: opt(f, 'quality'), notes: opt(f, 'notes'),
    lines: ls.map((l) => ({ itemId: l.itemId!, qty: l.qty!, unit: l.unit || 'pc', price: l.price || '0' })), idempotencyKey: opt(f, 'key') }), (id) => `/supply/purchase-orders/${id}`);
}
export async function poStepAction(f: F) {
  const id = s(f, 'id'), step = s(f, 'step');
  const path = `/supply/purchase-orders/${id}`;
  if (step === 'submit') return run('procure', path, 'Submitted for approval', (tx, c) => proc.submitPurchaseOrder(tx, c, id));
  if (step === 'approve') return run('approve', path, 'Approved. Finance can see the commitment; nothing has been paid.', (tx, c) => proc.approvePurchaseOrder(tx, c, id));
  if (step === 'close') return run('procure', path, 'Order closed', (tx, c) => proc.closePurchaseOrder(tx, c, id));
  return run('procure', path, 'Order updated', (tx, c) => proc.advancePurchaseOrder(tx, c, id, step, { expectedDispatch: opt(f, 'expectedDispatch'), expectedDelivery: opt(f, 'expectedDelivery'), reason: opt(f, 'reason') }));
}
export async function dispatchAction(f: F) {
  const id = s(f, 'id');
  const ls = lines(f, 'line', ['poLineId', 'qty']).filter((l) => l.poLineId && l.qty && l.qty !== '0');
  await run('operate', `/supply/purchase-orders/${id}`, 'Dispatch recorded: goods are in transit (not yet in stock)', (tx, c) => proc.recordDispatch(tx, c, { purchaseOrderId: id, dispatchedOn: s(f, 'date') || c.today,
    expectedArrival: s(f, 'expectedArrival'), origin: opt(f, 'origin'), carrier: opt(f, 'carrier'), trackingNumber: opt(f, 'tracking'), transportMinor: minor(f, 'transport'), lines: ls.map((l) => ({ poLineId: l.poLineId!, qty: l.qty! })), idempotencyKey: opt(f, 'key') }));
}
export async function receiveAction(f: F) {
  const ls = lines(f, 'line', ['shipmentLineId', 'received', 'damaged', 'missing', 'supplierLot', 'expiryDate', 'mfgDate']).filter((l) => l.shipmentLineId);
  await run('operate', s(f, 'back') || '/supply/shipments', 'Goods received note posted', (tx, c) => proc.receiveShipment(tx, c, { shipmentId: s(f, 'shipmentId'), receivedOn: s(f, 'date') || c.today, notes: opt(f, 'notes'),
    lines: ls.map((l) => ({ shipmentLineId: l.shipmentLineId!, received: l.received || '0', damaged: l.damaged || '0', missing: l.missing || '0', supplierLot: l.supplierLot || null, expiryDate: l.expiryDate || '', mfgDate: l.mfgDate || '' })), idempotencyKey: opt(f, 'key') }));
}
export async function inspectAction(f: F) {
  await run('quality', s(f, 'back') || '/supply/quality', 'Quality decision recorded', (tx, c) => proc.decideInspection(tx, c, { inspectionId: s(f, 'id'), decision: s(f, 'decision') as never, accepted: s(f, 'accepted') || '0', rejected: s(f, 'rejected') || '0',
    rejectionReason: opt(f, 'reason'), correctiveAction: opt(f, 'corrective'), notes: opt(f, 'notes') }));
}

// ---------------------------------------------------------------------------
// Production
// ---------------------------------------------------------------------------
export async function createProductionAction(f: F) {
  await run('produce', '/supply/production', 'Production order drafted', (tx, c) => prod.createProductionOrder(tx, c, { itemId: s(f, 'itemId'), warehouseId: s(f, 'warehouseId'), qty: s(f, 'qty'), mode: (s(f, 'mode') || 'in_house') as never,
    plannedStart: opt(f, 'plannedStart'), plannedEnd: opt(f, 'plannedEnd'), notes: opt(f, 'notes') }), (id) => `/supply/production/${id}`);
}
export async function productionStepAction(f: F) {
  const id = s(f, 'id'), step = s(f, 'step'), path = `/supply/production/${id}`;
  if (step === 'approve') return run('approve', path, 'Production approved', (tx, c) => prod.approveProduction(tx, c, id));
  if (step === 'reserve') return run('produce', path, 'Materials reserved', (tx, c) => prod.reserveMaterials(tx, c, id));
  if (step === 'start') return run('produce', path, 'Materials issued to production', (tx, c) => prod.startProduction(tx, c, id));
  if (step === 'cancel') return run('produce', path, 'Production cancelled', (tx, c) => prod.cancelProduction(tx, c, id));
  if (step === 'complete') {
    const consumed: Record<string, string> = {};
    for (const [k, v] of f.entries()) if (k.startsWith('consumed.') && String(v).trim()) consumed[k.slice(9)] = String(v).trim();
    return run('produce', path, 'Batch completed. It is in quality hold until a quality controller releases it.', (tx, c) => prod.completeProduction(tx, c, { productionOrderId: id, goodQty: s(f, 'good'), rejectedQty: s(f, 'rejected') || '0',
      laborMinor: minor(f, 'labor'), processingMinor: minor(f, 'processing'), overheadMinor: minor(f, 'overhead'), lotCode: opt(f, 'lotCode'), expiryDate: opt(f, 'expiryDate'), consumed }));
  }
}

// ---------------------------------------------------------------------------
// Finance requests
// ---------------------------------------------------------------------------
export async function sendToProfitAction(f: F) {
  await run('finance', '/supply/finance', 'Sent to Madvert Profit', (tx, c) => sendToProfit(tx, c, s(f, 'id'), { categoryId: opt(f, 'categoryId'), alreadyInInventory: f.get('alreadyInInventory') === 'on' }));
}
export async function refreshFinanceAction() {
  await run('read', '/supply/finance', 'Statuses refreshed from Madvert Profit', async (tx, c) => refreshFinanceStatuses(tx, c.brandId));
}

export async function reserveForOrderAction(f: F) {
  await run('operate', '/supply/inventory', 'Reserved', (tx, c) => ops.reserve(tx, c, { itemId: s(f, 'itemId'), warehouseId: s(f, 'warehouseId'), qty: q(s(f, 'qty')), refType: 'manual_order', refId: randomUUID(), key: opt(f, 'key') ?? undefined }));
}
