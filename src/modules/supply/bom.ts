/**
 * Bill-of-materials arithmetic (pure). Gross requirement of a component for N finished units:
 *   N × qty_per_output / output_qty / (yield_pct / 100)
 * e.g. 30 g processed Shilajit at a validated 75 % yield needs 40 g raw Shilajit per jar.
 */
import { q, s, div, divCeil, floorWhole, mul, min, type Q } from './qty';

export interface Component { itemId: string; sku: string; name: string; baseUnit: string; qtyPerOutput: string; yieldPct: string }
export interface Bom { outputQty: string; components: Component[] }

/** Raw quantity of one component needed per one finished unit. */
export const perUnit = (b: Bom, c: Component): Q => div(div(q(c.qtyPerOutput), q(b.outputQty)) * 100n, q(c.yieldPct));

export function requirements(b: Bom, units: Q) {
  return b.components.map((c) => {
    const each = perUnit(b, c);
    const need = mul(units, each);
    return { ...c, perUnit: s(each), required: need, requiredStr: s(need) };
  });
}

export interface CapacityRow extends Component { perUnit: Q; available: Q; canMake: Q; required?: Q; shortage?: Q }
/**
 * How many whole finished units the available components allow, which component limits it, and the shortage of
 * each component for a target quantity. Example: Shilajit enough for 400 jars, boxes for 100 -> boxes limit to 100.
 */
export function capacity(b: Bom, available: Map<string, Q>, target?: Q) {
  const rows: CapacityRow[] = b.components.map((c) => {
    const each = perUnit(b, c);
    const have = available.get(c.itemId) ?? 0n;
    const can = floorWhole(div(have, each));
    const row: CapacityRow = { ...c, perUnit: each, available: have, canMake: can };
    if (target !== undefined) { row.required = mul(target, each); row.shortage = row.required > have ? row.required - have : 0n; }
    return row;
  });
  const maxUnits = rows.length ? min(...rows.map((r) => r.canMake)) : 0n;
  const limiting = rows.filter((r) => r.canMake === maxUnits).map((r) => r.sku);
  return { maxUnits, limiting, rows };
}

/** Whole finished units a quantity of component makes. */
export const unitsFrom = (b: Bom, c: Component, qty: Q) => floorWhole(div(qty, perUnit(b, c)));
export const unitsNeededFor = (qty: Q, each: Q) => divCeil(qty, each);
