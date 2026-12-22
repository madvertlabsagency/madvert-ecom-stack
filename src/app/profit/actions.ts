'use server';
import { randomUUID } from 'node:crypto';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireStaff } from '@/core/auth';
import { asSystem, asUser, staffAction } from '@/core/db';
import { audit } from '@/core/audit';
import { requireFinance, friendly } from '@/modules/profit/context';
import { initializeBrandFinance } from '@/modules/profit/coa';
import { parseMoney, parseMoneyOpt } from '@/modules/profit/money';
import * as svc from '@/modules/profit/service';

type F = FormData;
const s = (f: F, k: string) => { const v = f.get(k); return v === null ? '' : String(v).trim(); };
const opt = (f: F, k: string) => s(f, k) || null;
const back = (path: string, kind: 'ok' | 'err', msg: string) => `${path}${path.includes('?') ? '&' : '?'}${kind}=${encodeURIComponent(msg)}`;

/** Runs a finance operation for the selected brand with the user's permission checked in the database. */
async function run(path: string, ok: string, fn: (tx: Parameters<Parameters<typeof asSystem>[0]>[0], ctx: svc.Ctx, today: string) => Promise<unknown>, to?: string) {
  const staff = await requireFinance();
  let err: string | null = null;
  try {
    await staffAction(staff.userId, staff.brand.id, 'finance', (tx) => fn(tx, { brandId: staff.brand.id, userId: staff.userId, today: staff.today }, staff.today));
  } catch (e) { err = friendly(e); }
  revalidatePath('/profit', 'layout');
  redirect(err ? back(path, 'err', err) : back(to ?? path, 'ok', ok));
}

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------
const slug = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{1,62}$/, 'Use lowercase letters, digits and dashes');

export async function setupOrganization(f: F) {
  const staff = await requireStaff();
  if (!staff.isPlatformAdmin) redirect(back('/profit/setup', 'err', 'Only platform administrators can create organizations.'));
  let err: string | null = null;
  try {
    const name = z.string().trim().min(2).max(120).parse(s(f, 'name'));
    const sl = slug.parse(s(f, 'slug'));
    await asSystem(async (tx) => {
      const [o] = await tx`insert into core.organizations (name, slug) values (${name}, ${sl}) returning id`;
      await tx`insert into core.organization_members (organization_id, user_id, role) values (${o!.id}, ${staff.userId}, 'owner')`;
      await audit(tx, { organizationId: o!.id, actorUserId: staff.userId, actorKind: 'user', action: 'organization.created', details: { name, via: 'profit' } });
    });
  } catch (e) { err = friendly(e); }
  redirect(err ? back('/profit/setup', 'err', err) : back('/profit/setup', 'ok', 'Organization created'));
}

/**
 * Creates a brand (same records Madvert Track creates, so the brand works in both products) and sets up its books.
 * The brand id is generated here because `insert ... returning` would be checked against a SELECT policy that cannot
 * see the new row yet (see createBrand in Track).
 */
export async function setupBrand(f: F) {
  const staff = await requireStaff();
  let err: string | null = null, brandId = '';
  try {
    const d = z.object({ organization_id: z.string().uuid(), name: z.string().trim().min(2).max(120), slug, currency: z.string().regex(/^[A-Z]{3}$/), timezone: z.string().min(3).max(60) })
      .parse({ organization_id: s(f, 'organization_id'), name: s(f, 'name'), slug: s(f, 'slug'), currency: s(f, 'currency') || 'PKR', timezone: s(f, 'timezone') || 'Asia/Karachi' });
    new Intl.DateTimeFormat('en', { timeZone: d.timezone });
    brandId = randomUUID();
    await asUser(staff.userId, async (tx) => {
      await tx`insert into core.brands (id, organization_id, name, slug, currency, timezone) values (${brandId}, ${d.organization_id}, ${d.name}, ${d.slug}, ${d.currency}, ${d.timezone})`;
      await tx`insert into track.notification_settings (brand_id) values (${brandId}) on conflict do nothing`;
      await tx`insert into track.brand_themes (brand_id) values (${brandId}) on conflict do nothing`;
      await audit(tx, { brandId, action: 'brand.created', details: { name: d.name, via: 'profit' } });
    });
    await staffAction(staff.userId, brandId, 'manage', async (tx) => {
      const { ensureDefaultRules } = await import('@/modules/track/automations/engine');
      await ensureDefaultRules(tx, brandId);
      await tx`insert into track.courier_connections (brand_id, provider_code, label, status, verified_at) values (${brandId}, 'manual', 'Manual tracking', 'verified', now())`;
      await initializeBrandFinance(tx, brandId, d.currency);
      await audit(tx, { brandId, actorUserId: staff.userId, action: 'profit.initialized' });
    });
  } catch (e) { err = friendly(e); }
  if (!err) (await cookies()).set('mt_brand', brandId, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/' });
  redirect(err ? back('/profit/setup', 'err', err) : back('/profit/setup', 'ok', 'Brand created and books set up'));
}

/** Sets up the books for an existing brand (e.g. one created in Madvert Track). */
export async function initializeFinance() {
  const staff = await requireStaff();
  if (!staff.brand) redirect('/profit/setup');
  let err: string | null = null;
  try {
    await staffAction(staff.userId, staff.brand.id, 'manage', async (tx) => {
      await initializeBrandFinance(tx, staff.brand!.id, staff.brand!.currency);
      await audit(tx, { brandId: staff.brand!.id, actorUserId: staff.userId, action: 'profit.initialized' });
    });
  } catch (e) { err = friendly(e); }
  redirect(err ? back('/profit/setup', 'err', err) : back('/profit/setup', 'ok', 'Books set up'));
}

export async function saveOpeningBalances(f: F) {
  const date = s(f, 'date');
  await run('/profit/setup', 'Opening balances saved', async (tx, ctx) => {
    const cur = (await tx`select reporting_currency from profit.brand_settings where brand_id = ${ctx.brandId}`)[0]!.reporting_currency as string;
    let n = 0;
    for (const [k, v] of f.entries()) {
      if (!k.startsWith('acct:') || String(v).trim() === '') continue;
      const amount = parseMoney(String(v), cur);
      if (amount !== 0) { await svc.recordOpeningBalance(tx, ctx, date, { kind: 'money', accountId: k.slice(5), amountMinor: amount }); n++; }
    }
    const inv = parseMoneyOpt(s(f, 'inventory'), cur), assets = parseMoneyOpt(s(f, 'assets'), cur);
    if (inv) { await svc.recordOpeningBalance(tx, ctx, date, { kind: 'inventory', amountMinor: inv }); n++; }
    if (assets) { await svc.recordOpeningBalance(tx, ctx, date, { kind: 'asset', amountMinor: assets }); n++; }
    if (!n) throw new Error('Enter at least one opening amount');
  });
}

export async function saveOpeningPayable(f: F) {
  await run('/profit/setup', 'Opening supplier balance saved', (tx, ctx) =>
    svc.recordOpeningBalance(tx, ctx, s(f, 'date'), { kind: 'payable', vendorId: s(f, 'vendorId'), amountMinor: parseMoney(s(f, 'amount')), reference: opt(f, 'reference'), dueDate: opt(f, 'dueDate') }));
}

// ---------------------------------------------------------------------------
// Everyday actions
// ---------------------------------------------------------------------------
export async function recordSaleAction(f: F) {
  await run('/profit/sales', 'Sale recorded', async (tx, ctx) => {
    const lines: { productId: string | null; description: string | null; quantity: string; unitPriceMinor: number; discountMinor: number; taxMinor: number }[] = [];
    for (let i = 0; i < 5; i++) {
      const price = s(f, `price${i}`), product = s(f, `product${i}`), desc = s(f, `desc${i}`);
      if (!price && !product && !desc) continue;
      lines.push({ productId: product || null, description: desc || null, quantity: s(f, `qty${i}`) || '1', unitPriceMinor: parseMoney(price), discountMinor: parseMoneyOpt(s(f, `discount${i}`)), taxMinor: parseMoneyOpt(s(f, `tax${i}`)) });
    }
    const status = s(f, 'paymentStatus');
    let paid = 0;
    if (status === 'paid' || status === 'partial') {
      if (status === 'partial') paid = parseMoney(s(f, 'paidNow'));
      else {
        // Fully paid: compute the total exactly as the sale will (lines + shipping + tax).
        const { multiplyQty } = await import('@/modules/profit/money');
        paid = lines.reduce((t, l) => t + multiplyQty(l.unitPriceMinor, l.quantity) - (l.discountMinor ?? 0) + (l.taxMinor ?? 0), 0) + parseMoneyOpt(s(f, 'shipping'));
      }
    }
    return svc.recordSale(tx, ctx, { date: s(f, 'date'), channel: s(f, 'channel') as never, customerId: opt(f, 'customerId'), customerName: opt(f, 'customerName'), lines,
      shippingMinor: parseMoneyOpt(s(f, 'shipping')), paidNowMinor: paid, moneyAccountId: opt(f, 'moneyAccountId'), paymentMethod: opt(f, 'paymentMethod'),
      reference: opt(f, 'reference'), externalOrderRef: opt(f, 'orderRef'), notes: opt(f, 'notes'), idempotencyKey: opt(f, 'key') });
  });
}

export async function recordBillAction(f: F) {
  const path = s(f, 'back') || '/profit/expenses';
  await run(path, 'Saved', async (tx, ctx) => {
    const cur = s(f, 'currency') || undefined;
    return svc.recordBill(tx, ctx, { date: s(f, 'date'), vendorId: opt(f, 'vendorId'), vendorName: opt(f, 'vendorName'),
      lines: [{ categoryId: s(f, 'categoryId'), amountMinor: parseMoney(s(f, 'amount'), cur), taxMinor: parseMoneyOpt(s(f, 'tax'), cur), description: opt(f, 'description'), productId: opt(f, 'productId') }],
      taxRecoverable: f.get('taxRecoverable') === 'on', currency: cur, fxRate: opt(f, 'fxRate') ?? undefined, paymentStatus: s(f, 'paymentStatus') as never,
      paidNowMinor: parseMoneyOpt(s(f, 'paidNow')), moneyAccountId: opt(f, 'moneyAccountId'), dueDate: opt(f, 'dueDate'), reference: opt(f, 'reference'),
      paymentReference: opt(f, 'paymentReference'), notes: opt(f, 'notes'), idempotencyKey: opt(f, 'key') });
  });
}

export async function paySupplierAction(f: F) {
  const docs = f.getAll('bill').map(String).filter(Boolean);
  await run(s(f, 'back') || '/profit/owe', 'Supplier payment recorded', (tx, ctx) => svc.paySupplier(tx, ctx, {
    date: s(f, 'date'), vendorId: s(f, 'vendorId'), moneyAccountId: s(f, 'moneyAccountId'), amountMinor: parseMoney(s(f, 'amount')), feeMinor: parseMoneyOpt(s(f, 'fee')),
    allocations: docs.length === 1 ? [{ documentId: docs[0]!, amountMinor: parseMoney(s(f, 'amount')), settleInFull: f.get('settleInFull') === 'on' }] : undefined,
    reference: opt(f, 'reference'), idempotencyKey: opt(f, 'key') }));
}

export async function receivePaymentAction(f: F) {
  await run('/profit/owed', 'Payment received', (tx, ctx) => svc.receivePayment(tx, ctx, {
    date: s(f, 'date'), customerId: s(f, 'customerId'), moneyAccountId: s(f, 'moneyAccountId'), amountMinor: parseMoney(s(f, 'amount')), reference: opt(f, 'reference'), idempotencyKey: opt(f, 'key') }));
}

export async function ownerMoneyAction(f: F) {
  const kind = s(f, 'kind');
  await run('/profit/money', kind === 'capital' ? 'Capital added' : kind === 'withdrawal' ? 'Withdrawal recorded' : 'Transfer recorded', (tx, ctx) => {
    const base = { date: s(f, 'date'), moneyAccountId: s(f, 'moneyAccountId'), amountMinor: parseMoney(s(f, 'amount')), notes: opt(f, 'notes'), idempotencyKey: opt(f, 'key') };
    if (kind === 'capital') return svc.addCapital(tx, ctx, base);
    if (kind === 'withdrawal') return svc.ownerWithdrawal(tx, ctx, base);
    return svc.transferMoney(tx, ctx, { ...base, toAccountId: s(f, 'toAccountId'), feeMinor: parseMoneyOpt(s(f, 'fee')) });
  });
}

export async function addMoneyAccountAction(f: F) {
  await run('/profit/money', 'Account added', (tx, ctx) => svc.createMoneyAccount(tx, ctx, { name: s(f, 'name'), moneyKind: s(f, 'moneyKind') as never }));
}

export async function createPartyAction(f: F) {
  const kind = s(f, 'kind') as 'vendor' | 'customer';
  await run(s(f, 'back') || '/profit/vendors', kind === 'vendor' ? 'Vendor added' : 'Customer added', (tx, ctx) => svc.createParty(tx, ctx, {
    kind, name: s(f, 'name'), vendorType: (opt(f, 'vendorType') as never) ?? null, contactName: opt(f, 'contactName'), phone: opt(f, 'phone'), email: s(f, 'email'),
    address: opt(f, 'address'), paymentTermsDays: s(f, 'terms') ? Number(s(f, 'terms')) : null, notes: opt(f, 'notes') }));
}

export async function saveProductAction(f: F) {
  await run('/profit/products', 'Product saved', (tx, ctx) => svc.upsertProduct(tx, ctx, { sku: s(f, 'sku'), name: s(f, 'name'), kind: s(f, 'kind') as never, defaultPriceMinor: s(f, 'price') ? parseMoney(s(f, 'price')) : null }));
}

export async function setProductCostAction(f: F) {
  const components: Record<string, number> = {};
  for (const c of svc.COST_COMPONENTS) { const v = s(f, c); if (v) components[c] = parseMoney(v); }
  await run('/profit/products', 'Product cost saved', (tx, ctx) => svc.setProductCost(tx, ctx, { productId: s(f, 'productId'), effectiveFrom: s(f, 'effectiveFrom'), components, notes: opt(f, 'notes') }));
}

export async function recordReturnAction(f: F) {
  const saleId = s(f, 'saleId');
  await run(`/profit/returns?sale=${saleId}`, 'Return recorded', (tx, ctx) => {
    const lines: { saleLineId: string; quantity: string; refundMinor: number; condition: 'resalable' | 'damaged' | 'expired' | 'lost' }[] = [];
    for (const k of f.keys()) {
      if (!k.startsWith('qty:')) continue;
      const id = k.slice(4), q = s(f, k);
      if (!q || q === '0') continue;
      lines.push({ saleLineId: id, quantity: q, refundMinor: parseMoneyOpt(s(f, `refund:${id}`)), condition: s(f, `cond:${id}`) as never });
    }
    return svc.recordReturn(tx, ctx, {
    date: s(f, 'date'), saleId, returnType: s(f, 'returnType') as never, lines, shippingRefundMinor: parseMoneyOpt(s(f, 'shippingRefund')), settlement: s(f, 'settlement') as never,
    moneyAccountId: opt(f, 'moneyAccountId'), reason: opt(f, 'reason'), idempotencyKey: opt(f, 'key') });
  }, '/profit/returns');
}

export async function recordStockLossAction(f: F) {
  await run('/profit/returns', 'Stock loss recorded', (tx, ctx) => svc.recordStockLoss(tx, ctx, {
    date: s(f, 'date'), lines: [{ productId: s(f, 'productId'), quantity: s(f, 'quantity'), condition: s(f, 'condition') as never }], reason: opt(f, 'reason'), idempotencyKey: opt(f, 'key') }));
}

export async function voidAction(f: F) {
  await run(s(f, 'back') || '/profit/transactions', 'Voided. A reversing entry was posted; nothing was deleted.', (tx, ctx, today) => svc.voidTransaction(tx, ctx, s(f, 'id'), s(f, 'reason'), today));
}

export async function approveAction(f: F) {
  await run(s(f, 'back') || '/profit/expenses', 'Approved and posted', (tx, ctx) => svc.approveTransaction(tx, ctx, s(f, 'id')));
}

export async function closeBooksAction(f: F) {
  const staff = await requireFinance();
  if (!['owner', 'admin'].includes(staff.brand.role)) redirect(back('/profit/settings', 'err', 'Only owners and admins can close or reopen periods.'));
  await run('/profit/settings', f.get('reopen') ? 'Period reopened' : 'Books closed', (tx, ctx) => svc.closeBooks(tx, ctx, f.get('reopen') ? (opt(f, 'through')) : s(f, 'through'), s(f, 'reason') || 'No reason given'));
}

export async function saveCostEstimates(f: F) {
  await run('/profit/settings', 'Typical costs saved', async (tx, ctx) => {
    const v = (k: string) => { const t = s(f, k); if (!t) return null; const n = parseMoney(t); if (n < 0) throw new Error('A cost cannot be negative'); return n; };
    const pct = s(f, 'adTaxPct');
    if (pct && !/^\d{1,2}(\.\d{1,2})?$/.test(pct)) throw new Error('Tax on ads must be a percentage like 7');
    const [w, d = ''] = pct.split('.');
    const e = { courierLowMinor: v('courierLow'), courierHighMinor: v('courierHigh'), adsPerOrderMinor: v('adsPerOrder'), teamMonthlyMinor: v('teamMonthly'), toolsMonthlyMinor: v('toolsMonthly'),
      adTaxBp: pct ? Number(w) * 100 + Number(d.padEnd(2, '0')) : null };
    if (e.courierLowMinor !== null && e.courierHighMinor !== null && e.courierLowMinor > e.courierHighMinor) throw new Error('The lowest courier rate is more than the highest');
    await tx`update profit.brand_settings set cost_estimates = ${tx.json(e as never)}, updated_at = now() where brand_id = ${ctx.brandId}`;
    await audit(tx, { brandId: ctx.brandId, actorUserId: ctx.userId, action: 'profit.cost_estimates.saved', details: e });
  });
}

export async function saveFinanceSettings(f: F) {
  await run('/profit/settings', 'Settings saved', async (tx, ctx) => {
    const fy = z.coerce.number().int().min(1).max(12).parse(s(f, 'fy'));
    await tx`update profit.brand_settings set fiscal_year_start_month = ${fy}, advanced_mode = ${f.get('advanced') === 'on'}, ai_enabled = ${f.get('ai') === 'on'},
             ai_monthly_budget_minor = ${s(f, 'aiBudget') ? parseMoney(s(f, 'aiBudget'), 'USD') : null} where brand_id = ${ctx.brandId}`;
    await audit(tx, { brandId: ctx.brandId, actorUserId: ctx.userId, action: 'profit.settings.updated', details: { fy, ai: f.get('ai') === 'on' } });
  });
}

// ---------------------------------------------------------------------------
// Google Sheets
// ---------------------------------------------------------------------------
export async function connectSheetAction(f: F) {
  const staff = await requireFinance();
  const { depsFromEnv, verifySpreadsheet } = await import('@/modules/profit/sheets/google');
  const raw = s(f, 'spreadsheet');
  const id = /\/d\/([A-Za-z0-9_-]+)/.exec(raw)?.[1] ?? raw;
  let msg: string;
  try {
    const deps = depsFromEnv();
    if (!deps) throw new Error('Google service account is not configured on the server (GOOGLE_SERVICE_ACCOUNT_JSON). See GOOGLE_SHEETS_SETUP.md.');
    const r = await staffAction(staff.userId, staff.brand.id, 'manage', async (tx) => {
      const out = await verifySpreadsheet(tx, staff.brand.id, id, deps);
      await audit(tx, { brandId: staff.brand.id, actorUserId: staff.userId, action: out.ok ? 'profit.sheets.connected' : 'profit.sheets.connect_failed', details: { id } });
      return out;
    });
    if (!r.ok) throw new Error(r.error);
    // Backfill: queue every posted or voided transaction so the new workbook starts complete.
    await staffAction(staff.userId, staff.brand.id, 'manage', async (tx) => {
      const { enqueueSheetRow } = await import('@/modules/profit/sheets/outbox');
      const ids = await tx`select id from profit.transactions where brand_id = ${staff.brand.id} and status in ('posted', 'void') order by txn_date, created_at`;
      for (const t of ids) await enqueueSheetRow(tx, staff.brand.id, t.id);
    });
    msg = `ok=${encodeURIComponent(`Connected to "${r.title}". Records will appear within a few minutes, or press Sync now.`)}`;
  } catch (e) { msg = `err=${encodeURIComponent(friendly(e))}`; }
  redirect(`/profit/integrations?${msg}#sheets`);
}

export async function syncSheetsNow() {
  const staff = await requireFinance();
  const { depsFromEnv, syncBrand } = await import('@/modules/profit/sheets/google');
  let msg: string;
  try {
    const deps = depsFromEnv();
    if (!deps) throw new Error('Google service account is not configured on the server.');
    const r = await staffAction(staff.userId, staff.brand.id, 'finance', (tx) => syncBrand(tx, staff.brand.id, deps));
    if (r.error) throw new Error(r.error);
    msg = `ok=${encodeURIComponent(`${r.written} rows written to Google Sheets`)}`;
  } catch (e) { msg = `err=${encodeURIComponent(friendly(e))}`; }
  revalidatePath('/profit/integrations');
  redirect(`/profit/integrations?${msg}#sheets`);
}
