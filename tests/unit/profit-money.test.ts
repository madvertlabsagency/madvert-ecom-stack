import { describe, expect, it } from 'vitest';
import { allocateProportionally, convert, formatMinor, multiplyQty, parseMoney, ratioBp } from '@/modules/profit/money';
import { resolvePeriod, todayIn } from '@/modules/profit/periods';

describe('money (exact minor units)', () => {
  it('parses what people type without floating point', () => {
    expect(parseMoney('25,500')).toBe(2_550_000);
    expect(parseMoney('Rs 1,299.50')).toBe(129_950);
    expect(parseMoney('0.1')).toBe(10);
    expect(parseMoney('0.29')).toBe(29); // 0.29 * 100 = 28.999999999999996 in floating point
    expect(parseMoney('12.345', 'OMR')).toBe(12_345);
    expect(() => parseMoney('1.005')).toThrow(/at most 2 decimal/);
    expect(() => parseMoney('12abc')).toThrow(/not a valid amount/);
    expect(() => parseMoney('')).toThrow(/required/);
  });
  it('formats exactly', () => {
    expect(formatMinor(2_550_000)).toBe('Rs 25,500.00');
    expect(formatMinor(-5)).toBe('-Rs 0.05');
    expect(formatMinor(123456789, 'USD')).toBe('USD 1,234,567.89');
  });
  it('converts currencies with an exact decimal rate, rounding half away from zero', () => {
    expect(convert(10_000, '280.50', 'USD', 'PKR')).toBe(2_805_000);     // $100 at 280.50
    expect(convert(1, '278.455', 'USD', 'PKR')).toBe(278);               // 1 cent -> 2.78455 PKR -> 278 paisa
    expect(convert(1, '278.465', 'USD', 'PKR')).toBe(278);               // 2.78465 -> 278 (below .5 paisa)
    expect(convert(10, '0.05', 'USD', 'PKR')).toBe(1);                   // 0.005 PKR rounds up to 1 paisa? 0.5 paisa -> 1
    expect(convert(1_000, '1', 'PKR', 'PKR')).toBe(1_000);
  });
  it('multiplies by decimal quantities and allocates without losing a paisa', () => {
    expect(multiplyQty(140_000, '10')).toBe(1_400_000);
    expect(multiplyQty(333, '1.5')).toBe(500); // 499.5 -> 500
    const parts = allocateProportionally(1000, [1, 1, 1]);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(1000);
    expect(parts).toEqual([334, 333, 333]);
  });
  it('ratios are basis points and undefined for zero denominators', () => {
    expect(ratioBp(17_200, 31_200)).toBe(5513);
    expect(ratioBp(1, 0)).toBeNull();
  });
});

describe('periods in the brand time zone', () => {
  // 2026-12-08 21:30 UTC is already 9 December in Karachi (UTC+5).
  const now = new Date('2026-12-08T21:30:00Z');
  it('uses the local calendar date', () => {
    expect(todayIn('Asia/Karachi', now)).toBe('2026-12-09');
    expect(resolvePeriod({ preset: 'today' }, 'Asia/Karachi', 7, now)).toMatchObject({ from: '2026-12-09', to: '2026-12-09' });
  });
  it('knows months, quarters and the July financial year', () => {
    expect(resolvePeriod({ preset: 'last_month' }, 'Asia/Karachi', 7, now)).toMatchObject({ from: '2026-11-01', to: '2026-11-30' });
    expect(resolvePeriod({ preset: 'quarter' }, 'Asia/Karachi', 7, now)).toMatchObject({ from: '2026-10-01' });
    expect(resolvePeriod({ preset: 'fy' }, 'Asia/Karachi', 7, now)).toMatchObject({ from: '2026-07-01', label: 'Financial year 2026-27' });
    expect(resolvePeriod({ preset: 'custom', from: '2026-12-05', to: '2026-12-01' }, 'Asia/Karachi', 7, now).preset).toBe('month');
  });
});
