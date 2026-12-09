/**
 * Replenishment arithmetic (pure functions, no database). Formulas are documented in
 * docs/supply/SUPPLY_CHAIN_CALCULATIONS.md. Forecasts are estimates, so this file uses ordinary numbers;
 * stock movements themselves always use exact decimals (qty.ts).
 */

export interface DemandDay { day: string; qty: number; stockout?: boolean }
export type Sufficiency = 'none' | 'low' | 'fair' | 'good';

export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10);
}
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);

/**
 * Average daily demand over the last `window` days before `today`, ignoring stockout days (when nothing could be
 * sold, zero sales is not zero demand). Days with no record count as zero demand.
 */
export function averageDemand(history: DemandDay[], today: string, window: number) {
  const from = addDays(today, -window);
  const byDay = new Map<string, DemandDay>();
  for (const h of history) if (h.day >= from && h.day < today) { const e = byDay.get(h.day); byDay.set(h.day, { day: h.day, qty: (e?.qty ?? 0) + h.qty, stockout: Boolean(e?.stockout || h.stockout) }); }
  const vals: number[] = [];
  for (let i = window; i >= 1; i--) { const d = byDay.get(addDays(today, -i)); if (d?.stockout) continue; vals.push(d?.qty ?? 0); }
  const n = vals.length;
  const mean = n ? vals.reduce((a, b) => a + b, 0) / n : 0;
  const sd = n > 1 ? Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)) : 0;
  return { mean, sd, days: n, excludedStockoutDays: window - n };
}

export interface Forecast { daily: number; conservative: number; optimistic: number; sd: number; historyDays: number; sufficiency: Sufficiency; method: string; ma7: number; ma28: number; ma90: number; trendPct: number | null; note: string }

/**
 * Weighted moving average: 50 % last 7 days, 30 % last 28, 20 % last 90 (weights of windows without enough
 * history are dropped and the rest renormalised). Scenarios: ± one standard error of the daily mean scaled to
 * the window, floored at ±15 % so a short calm history does not look falsely certain.
 */
export function forecast(history: DemandDay[], today: string, override?: { daily: number; reason: string } | null): Forecast {
  const first = history.length ? history.reduce((m, h) => (h.day < m ? h.day : m), history[0]!.day) : null;
  const historyDays = first ? Math.max(0, daysBetween(first, today)) : 0;
  const a7 = averageDemand(history, today, 7), a28 = averageDemand(history, today, 28), a90 = averageDemand(history, today, 90);
  const parts: [number, number][] = [[0.5, a7.mean]];
  if (historyDays >= 28) parts.push([0.3, a28.mean]);
  if (historyDays >= 90) parts.push([0.2, a90.mean]);
  const w = parts.reduce((s, [x]) => s + x, 0);
  const daily = historyDays === 0 ? 0 : parts.reduce((s, [x, v]) => s + x * v, 0) / w;
  const sd = historyDays >= 28 ? a28.sd : a7.sd;
  const sufficiency: Sufficiency = historyDays === 0 ? 'none' : historyDays < 28 ? 'low' : historyDays < 90 ? 'fair' : 'good';
  const spread = Math.max(0.15, daily > 0 ? sd / daily / Math.sqrt(7) : 0.15);
  const trendPct = a28.mean > 0 && historyDays >= 28 ? Math.round(((a7.mean - a28.mean) / a28.mean) * 1000) / 10 : null;
  const base = override ? override.daily : daily;
  return {
    daily: base, conservative: base * (1 - spread), optimistic: base * (1 + spread), sd, historyDays, sufficiency,
    method: override ? `Manual override (${override.reason})` : 'Weighted moving average (7/28/90 days, stockout days excluded)',
    ma7: a7.mean, ma28: a28.mean, ma90: a90.mean, trendPct,
    note: sufficiency === 'none' ? 'No sales history: forecast is zero until data exists or an override is set.'
      : sufficiency === 'low' ? `Only ${historyDays} days of history: treat as a rough guide.` : sufficiency === 'fair' ? 'Under 90 days of history: seasonality is not considered.' : 'Enough history for averages; seasonality not modelled yet.',
  };
}

/** Normal z for a service level (one-sided), for the safety stock formula. */
export function zFor(serviceLevel: number) {
  const table: [number, number][] = [[0.5, 0], [0.8, 0.8416], [0.85, 1.0364], [0.9, 1.2816], [0.95, 1.6449], [0.975, 1.96], [0.98, 2.0537], [0.99, 2.3263], [0.995, 2.5758]];
  for (let i = 1; i < table.length; i++) if (serviceLevel <= table[i]![0]) {
    const [x0, y0] = table[i - 1]!, [x1, y1] = table[i]!; return y0 + ((serviceLevel - x0) / (x1 - x0)) * (y1 - y0);
  }
  return 2.5758;
}

export interface PolicyIn { daily: number; sd: number; leadDays: number; safetyDays: number; targetCoverDays: number; serviceLevel?: number | null; historyDays: number; reorderPointOverride?: number | null }
/**
 * Safety stock = safety days × daily demand, or z × σ_daily × √lead time when a service level is set and there are
 * at least 56 days of history. Reorder point = daily demand × total lead time + safety stock.
 */
export function policy(p: PolicyIn) {
  const statistical = Boolean(p.serviceLevel && p.historyDays >= 56 && p.sd > 0);
  const safety = statistical ? zFor(p.serviceLevel!) * p.sd * Math.sqrt(Math.max(1, p.leadDays)) : p.daily * p.safetyDays;
  const reorderPoint = p.reorderPointOverride ?? p.daily * p.leadDays + safety;
  return { safetyStock: safety, reorderPoint, safetyMethod: statistical ? `z(${p.serviceLevel}) × σ × √lead` : `${p.safetyDays} safety days`, targetStock: p.daily * (p.leadDays + p.targetCoverDays) + safety };
}

export interface PositionIn { available: number; qualityHold: number; ownInTransit: number; supplierInTransit: number; onOrder: number; inProduction: number; backorders: number }
/** Inventory position: usable now + everything confirmed and coming − demand already owed. Reserved stock is excluded from available, so it is not subtracted twice. */
export const inventoryPosition = (p: PositionIn) => p.available + p.qualityHold + p.ownInTransit + p.supplierInTransit + p.onOrder + p.inProduction - p.backorders;

/** Recommended order: bring the position up to the target, then round to MOQ and pack size. 0 when above the reorder point. */
export function recommendQty(a: { position: number; reorderPoint: number; targetStock: number; moq?: number | null; pack?: number | null; maxQty?: number | null }) {
  if (a.position > a.reorderPoint) return 0;
  let need = Math.max(0, a.targetStock - a.position);
  if (need <= 0) return 0;
  if (a.moq && need < a.moq) need = a.moq;
  if (a.pack && a.pack > 0) need = Math.ceil(need / a.pack - 1e-9) * a.pack;
  if (a.maxQty !== null && a.maxQty !== undefined) need = Math.min(need, Math.max(0, a.maxQty - a.position));
  return Math.ceil(need - 1e-9);
}

export interface Arrival { date: string; qty: number; label: string }
/**
 * Day-by-day projection of usable stock. Arrivals are added on their expected date (plus inspection days), demand is
 * taken every day. Returns the first day stock cannot cover demand, and whether that happens before the next arrival.
 */
export function project(a: { today: string; available: number; daily: number; arrivals: Arrival[]; horizon?: number; inspectionDays?: number }) {
  const horizon = a.horizon ?? 120, insp = a.inspectionDays ?? 0;
  const arrivals = a.arrivals.map((x) => ({ ...x, usable: addDays(x.date < a.today ? a.today : x.date, insp) })).sort((x, y) => x.usable.localeCompare(y.usable));
  const next = arrivals.find((x) => x.usable >= a.today) ?? null;
  const series: { day: string; stock: number; arriving: number }[] = [];
  let stock = a.available, stockout: string | null = null, shortUnits = 0;
  for (let i = 0; i <= horizon; i++) {
    const day = addDays(a.today, i);
    const arriving = arrivals.filter((x) => x.usable === day).reduce((s, x) => s + x.qty, 0);
    stock += arriving;
    if (i > 0) stock -= a.daily;
    if (stock < 0) { if (!stockout) stockout = day; if (!next || day < next.usable) shortUnits += Math.min(a.daily, -stock); stock = 0; }
    series.push({ day, stock: Math.round(stock * 100) / 100, arriving });
  }
  const coverDays = a.daily > 0 ? a.available / a.daily : null;
  return { series, stockoutDate: stockout, nextArrival: next, coverDays, stockoutBeforeNextArrival: Boolean(stockout && next && stockout < next.usable), lostUnitsBeforeNextArrival: Math.round(shortUnits) };
}

/** Latest date to place an order so it arrives before the projected stockout. */
export const orderBy = (stockoutDate: string | null, leadDays: number, today: string) => (stockoutDate ? (addDays(stockoutDate, -leadDays) < today ? today : addDays(stockoutDate, -leadDays)) : null);

/** ABC by annual consumption value: A = top 80 % of value, B = next 15 %, C = the rest. */
export function abc(items: { id: string; value: number }[]) {
  const sorted = [...items].sort((a, b) => b.value - a.value);
  const total = sorted.reduce((s, x) => s + x.value, 0);
  let run = 0; const out = new Map<string, 'A' | 'B' | 'C'>();
  for (const it of sorted) { const share = total > 0 ? run / total : 1; out.set(it.id, share < 0.8 ? 'A' : share < 0.95 ? 'B' : 'C'); run += it.value; }
  return out;
}

/** Economic order quantity √(2DS/H). Advisory only: the caller must respect MOQ, shelf life and cash. */
export const eoq = (annualDemand: number, orderCost: number, holdingCostPerUnitYear: number) => (annualDemand > 0 && orderCost > 0 && holdingCostPerUnitYear > 0 ? Math.sqrt((2 * annualDemand * orderCost) / holdingCostPerUnitYear) : null);
