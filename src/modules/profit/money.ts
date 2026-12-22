/**
 * Exact money handling. Authoritative amounts are integers in minor units (PKR paisa, USD cents).
 * JavaScript numbers are exact for integers up to 2^53 (≈ 90 trillion PKR in paisa), and every function here
 * asserts that. Decimal input is parsed as text, never through floating point, and currency conversion uses BigInt.
 */

const EXPONENTS: Record<string, number> = { PKR: 2, USD: 2, AED: 2, SAR: 2, EUR: 2, GBP: 2, QAR: 2, OMR: 3, KWD: 3, BHD: 3, JPY: 0 };
export const exponent = (currency: string) => EXPONENTS[currency.toUpperCase()] ?? 2;

export function assertMinor(n: number, what = 'amount'): number {
  if (!Number.isSafeInteger(n)) throw new Error(`${what} must be a whole number of minor units`);
  return n;
}

/** Postgres bigint arrives as a string; numeric too. Converts exactly or throws. */
export function toMinor(v: unknown): number {
  if (v === null || v === undefined || v === '') return 0;
  if (typeof v === 'bigint') return assertMinor(Number(v));
  if (typeof v === 'number') return assertMinor(v);
  const s = String(v);
  if (!/^-?\d+$/.test(s)) throw new Error(`Not an integer amount: ${s}`);
  return assertMinor(Number(s));
}

/**
 * Parses what a person typed ("25,500", "25500.5", "Rs 1,299.00") into minor units. Rejects more decimals than the
 * currency has (no silent rounding) and anything that is not a plain number.
 */
export function parseMoney(input: string | number | null | undefined, currency = 'PKR'): number {
  if (input === null || input === undefined) throw new Error('Amount is required');
  const raw = String(input).trim().replace(/^(rs\.?|pkr|usd|aed|sar|\$)\s*/i, '').replace(/[,\s]/g, '');
  if (raw === '') throw new Error('Amount is required');
  const m = /^(-)?(\d+)(?:\.(\d+))?$/.exec(raw);
  if (!m) throw new Error(`"${input}" is not a valid amount`);
  const exp = exponent(currency);
  const frac = (m[3] ?? '').replace(/0+$/, '');
  if (frac.length > exp) throw new Error(`${currency} amounts have at most ${exp} decimal places`);
  const minor = BigInt(m[2]!) * 10n ** BigInt(exp) + BigInt((frac + '0'.repeat(exp)).slice(0, exp) || '0');
  const n = Number(m[1] ? -minor : minor);
  return assertMinor(n);
}

/** Optional amount: empty means 0. */
export const parseMoneyOpt = (input: unknown, currency = 'PKR') =>
  input === null || input === undefined || String(input).trim() === '' ? 0 : parseMoney(String(input), currency);

/** Minor units -> "25,500.00" style string (exact, no float). */
export function formatMinor(minor: number, currency = 'PKR', opts: { symbol?: boolean; decimals?: boolean } = {}): string {
  assertMinor(minor);
  const exp = exponent(currency);
  const neg = minor < 0;
  const abs = BigInt(Math.abs(minor));
  const unit = 10n ** BigInt(exp);
  const whole = (abs / unit).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const frac = exp > 0 ? (abs % unit).toString().padStart(exp, '0') : '';
  const showDecimals = opts.decimals ?? true;
  const body = showDecimals && exp > 0 ? `${whole}.${frac}` : whole;
  const sym = opts.symbol === false ? '' : `${currency === 'PKR' ? 'Rs' : currency} `;
  return `${neg ? '-' : ''}${sym}${body}`;
}

/** Minor units -> decimal string for exports ("25500.00"). */
export function minorToDecimal(minor: number, currency = 'PKR'): string {
  return formatMinor(minor, currency, { symbol: false }).replace(/,/g, '');
}

/** Round half away from zero of a / b for BigInt. */
function divRound(a: bigint, b: bigint): bigint {
  const q = a / b, r = a % b;
  if (r === 0n) return q;
  const twice = (r < 0n ? -r : r) * 2n;
  const bAbs = b < 0n ? -b : b;
  if (twice >= bAbs) return q + ((a < 0n) !== (b < 0n) ? -1n : 1n);
  return q;
}

/** Parses an exchange rate like "278.45" into a scaled BigInt (10 decimal places, the DB precision). */
const RATE_SCALE = 10n ** 10n;
export function parseRate(rate: string | number): bigint {
  const s = String(rate).trim();
  const m = /^(\d+)(?:\.(\d{1,10}))?$/.exec(s);
  if (!m) throw new Error(`"${rate}" is not a valid exchange rate`);
  const v = BigInt(m[1]!) * RATE_SCALE + BigInt((m[2] ?? '').padEnd(10, '0') || '0');
  if (v <= 0n) throw new Error('Exchange rate must be greater than zero');
  return v;
}

/**
 * Converts an amount in `from` minor units to the reporting currency's minor units:
 *   reporting = original × rate, where rate = reporting units per 1 unit of `from`. Rounded half away from zero.
 */
export function convert(originalMinor: number, rate: string | number, from: string, to: string): number {
  assertMinor(originalMinor);
  const r = parseRate(rate);
  const num = BigInt(originalMinor) * r * 10n ** BigInt(exponent(to));
  const den = RATE_SCALE * 10n ** BigInt(exponent(from));
  return assertMinor(Number(divRound(num, den)));
}

/** quantity (decimal string, up to 3 dp) × unit minor, rounded half away from zero. */
export function multiplyQty(unitMinor: number, quantity: string | number): number {
  assertMinor(unitMinor);
  const s = String(quantity).trim();
  const m = /^(\d+)(?:\.(\d{1,3}))?$/.exec(s);
  if (!m) throw new Error(`"${quantity}" is not a valid quantity`);
  const q = BigInt(m[1]!) * 1000n + BigInt((m[2] ?? '').padEnd(3, '0') || '0');
  return assertMinor(Number(divRound(BigInt(unitMinor) * q, 1000n)));
}

/** Splits a total into parts proportional to weights, exact (largest remainder), sum preserved. */
export function allocateProportionally(total: number, weights: number[]): number[] {
  assertMinor(total);
  const sumW = weights.reduce((a, b) => a + b, 0);
  if (sumW <= 0) return weights.map((_, i) => (i === 0 ? total : 0));
  const T = BigInt(total), S = BigInt(sumW);
  const base = weights.map((w) => (T * BigInt(w)) / S);
  let rest = T - base.reduce((a, b) => a + b, 0n);
  const order = weights.map((w, i) => ({ i, rem: (T * BigInt(w)) % S })).sort((a, b) => (b.rem > a.rem ? 1 : b.rem < a.rem ? -1 : a.i - b.i));
  for (const o of order) { if (rest <= 0n) break; base[o.i]! += 1n; rest -= 1n; }
  return base.map((b) => Number(b));
}

/** Ratio in basis points (1 bp = 0.01%), or null when the denominator is zero. For display, not for posting. */
export function ratioBp(numerator: number, denominator: number): number | null {
  if (!denominator) return null;
  return Number(divRound(BigInt(numerator) * 10000n, BigInt(denominator)));
}
export const formatBp = (bp: number | null) => (bp === null ? '—' : `${(bp / 100).toFixed(1)}%`);
