/**
 * Exact decimal quantities. Stored as numeric(20,6) in Postgres; in TypeScript they are BigInt micro-units
 * (1 g = 1_000_000n) so adding, subtracting and comparing never goes through floating point.
 */
export const SCALE = 6;
const F = 10n ** BigInt(SCALE);

export type Q = bigint;

/** "12.5" -> 12_500_000n. Rejects anything that is not a plain decimal with at most 6 places. */
export function q(v: string | number | bigint | null | undefined): Q {
  if (v === null || v === undefined || v === '') return 0n;
  if (typeof v === 'bigint') return v * F;
  const s = typeof v === 'number' ? numToStr(v) : String(v).trim().replace(/,/g, '');
  const m = /^(-)?(\d+)(?:\.(\d+))?$/.exec(s);
  if (!m) throw new Error(`"${v}" is not a valid quantity`);
  const frac = (m[3] ?? '').replace(/0+$/, '');
  if (frac.length > SCALE) throw new Error(`"${v}" has more than ${SCALE} decimal places`);
  const n = BigInt(m[2]!) * F + BigInt((frac + '0'.repeat(SCALE)).slice(0, SCALE));
  return m[1] ? -n : n;
}
function numToStr(n: number) {
  if (!Number.isFinite(n)) throw new Error('Quantity must be finite');
  return n.toFixed(SCALE);
}

/** 12_500_000n -> "12.5" (for SQL numeric parameters and display). */
export function s(v: Q): string {
  const neg = v < 0n, a = neg ? -v : v;
  const i = a / F, f = (a % F).toString().padStart(SCALE, '0').replace(/0+$/, '');
  return `${neg ? '-' : ''}${i}${f ? '.' + f : ''}`;
}

/** Multiply two quantities, rounding half away from zero at 6 places. */
export function mul(a: Q, b: Q): Q { return roundDiv(a * b, F); }
/** a / b rounded half away from zero at 6 places. */
export function div(a: Q, b: Q): Q { if (b === 0n) throw new Error('Division by zero'); return roundDiv(a * F, b); }
/** a / b rounded up (for "how many units do we need"). */
export function divCeil(a: Q, b: Q): Q { if (b === 0n) throw new Error('Division by zero'); const n = a * F; return n % b === 0n ? n / b : n / b + (n > 0n === b > 0n ? 1n : 0n); }
function roundDiv(n: bigint, d: bigint): bigint {
  const neg = (n < 0n) !== (d < 0n); const an = n < 0n ? -n : n, ad = d < 0n ? -d : d;
  const r = (an * 2n + ad) / (ad * 2n);
  return neg ? -r : r;
}
/** Whole units only (floor), e.g. "how many jars can we make". */
export const floorWhole = (a: Q): Q => (a >= 0n ? (a / F) * F : -(((-a + F - 1n) / F) * F));
export const ceilWhole = (a: Q): Q => (a % F === 0n ? a : a > 0n ? (a / F + 1n) * F : (a / F) * F);
/** Round up to a multiple of `step` (MOQ pack sizes). */
export const ceilTo = (a: Q, step: Q): Q => (step <= 0n ? a : ((a + step - 1n) / step) * step);
export const min = (...v: Q[]) => v.reduce((x, y) => (y < x ? y : x));
export const max = (...v: Q[]) => v.reduce((x, y) => (y > x ? y : x));
export const sum = (v: Q[]) => v.reduce((x, y) => x + y, 0n);
export const ZERO = 0n;
export const ONE = F;
/** For charts and ratios only, never for stored quantities. */
export const toNumber = (v: Q) => Number(v) / Number(F);

/** Money: quantity (Q) × unit cost (numeric minor per base unit, as string) -> integer minor units, half away from zero. */
export function costOf(qty: Q, unitCostMinor: string | null | undefined): number | null {
  if (unitCostMinor === null || unitCostMinor === undefined) return null;
  const c = q(unitCostMinor);
  const minorTimesF2 = qty * c; // scaled by F^2
  const r = roundDiv(minorTimesF2, F * F);
  const n = Number(r);
  if (!Number.isSafeInteger(n)) throw new Error('Amount too large');
  return n;
}
