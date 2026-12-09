import { q, s, div, mul, type Q } from './qty';

export type BaseUnit = 'g' | 'ml' | 'pc';
export const UNITS: Record<string, { name: string; dimension: 'mass' | 'volume' | 'count'; toBase: string }> = {
  mg: { name: 'Milligram', dimension: 'mass', toBase: '0.001' },
  g: { name: 'Gram', dimension: 'mass', toBase: '1' },
  kg: { name: 'Kilogram', dimension: 'mass', toBase: '1000' },
  ml: { name: 'Millilitre', dimension: 'volume', toBase: '1' },
  l: { name: 'Litre', dimension: 'volume', toBase: '1000' },
  pc: { name: 'Piece', dimension: 'count', toBase: '1' },
};
const DIM: Record<BaseUnit, string> = { g: 'mass', ml: 'volume', pc: 'count' };
export interface PackUnit { code: string; to_base: string }

/** Factor that turns 1 `unit` into the item's base unit. Throws for incompatible units (kg of a piece item). */
export function factor(unit: string, base: BaseUnit, packs: PackUnit[] = []): Q {
  const pack = packs.find((p) => p.code === unit);
  if (pack) return q(pack.to_base);
  const u = UNITS[unit];
  if (!u) throw new Error(`Unknown unit "${unit}"`);
  if (u.dimension !== DIM[base]) throw new Error(`Cannot measure an item kept in ${base} in ${unit}: the units are incompatible`);
  return q(u.toBase);
}
/** Quantity in `unit` -> base units. */
export const toBase = (qty: string | Q, unit: string, base: BaseUnit, packs: PackUnit[] = []): Q => mul(typeof qty === 'bigint' ? qty : q(qty), factor(unit, base, packs));
/** Base units -> `unit`. */
export const fromBase = (qty: Q, unit: string, base: BaseUnit, packs: PackUnit[] = []): Q => div(qty, factor(unit, base, packs));
/** Price per `unit` -> price per base unit (string for numeric columns). */
export const pricePerBase = (price: string | Q, unit: string, base: BaseUnit, packs: PackUnit[] = []): string => s(div(typeof price === 'bigint' ? price : q(price), factor(unit, base, packs)));

/** Display unit: kg for large gram amounts, l for large ml amounts. */
export function display(qty: Q, base: BaseUnit): string {
  const n = qty < 0n ? -qty : qty;
  if (base === 'g' && n >= q(1000)) return `${fmt(div(qty, q(1000)))} kg`;
  if (base === 'ml' && n >= q(1000)) return `${fmt(div(qty, q(1000)))} l`;
  return `${fmt(qty)} ${base === 'pc' ? 'pcs' : base}`;
}
function fmt(v: Q) {
  const str = s(v); const [i, f] = str.split('.');
  const neg = i!.startsWith('-'); const digits = neg ? i!.slice(1) : i!;
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${neg ? '-' : ''}${grouped}${f ? '.' + f.slice(0, 3).replace(/0+$/, '') : ''}`.replace(/\.$/, '');
}
export const unitsFor = (base: BaseUnit) => Object.entries(UNITS).filter(([, u]) => u.dimension === DIM[base]).map(([k]) => k);
