import { describe, expect, it } from 'vitest';
import { q, s, div, divCeil, mul, ceilTo, costOf, floorWhole } from '@/modules/supply/qty';
import { toBase, fromBase, pricePerBase, display, factor } from '@/modules/supply/units';
import { capacity, requirements, perUnit, type Bom } from '@/modules/supply/bom';
import { averageDemand, forecast, policy, project, recommendQty, inventoryPosition, abc, eoq, addDays, orderBy } from '@/modules/supply/planning';

describe('exact quantities', () => {
  it('parses, formats and does arithmetic without floating point', () => {
    expect(s(q('0.1') + q('0.2'))).toBe('0.3');
    expect(s(q('12.5'))).toBe('12.5');
    expect(s(mul(q('1.5'), q('1000')))).toBe('1500');
    expect(s(div(q('1'), q('3')))).toBe('0.333333');
    expect(s(divCeil(q('10'), q('3')))).toBe('3.333334');
    expect(s(ceilTo(q('730'), q('250')))).toBe('750');
    expect(s(floorWhole(q('342.5')))).toBe('342');
    expect(() => q('1.2.3')).toThrow();
    expect(() => q('0.0000001')).toThrow(/decimal places/);
    expect(costOf(q('1800'), '1230.769231')).toBe(2_215_385);
    expect(costOf(q('5'), null)).toBeNull();
  });
});

describe('units', () => {
  it('converts within a dimension and refuses incompatible units', () => {
    expect(s(toBase('12', 'kg', 'g'))).toBe('12000');
    expect(s(toBase('250', 'mg', 'g'))).toBe('0.25');
    expect(s(toBase('1.5', 'l', 'ml'))).toBe('1500');
    expect(s(fromBase(q('12500'), 'kg', 'g'))).toBe('12.5');
    expect(() => toBase('1', 'kg', 'pc')).toThrow(/incompatible/);
    expect(() => toBase('1', 'pc', 'g')).toThrow(/incompatible/);
    expect(s(toBase('4', 'carton', 'pc', [{ code: 'carton', to_base: '250' }]))).toBe('1000');
    expect(s(factor('kg', 'g'))).toBe('1000');
    // PKR 12,000 per kg = 1,200 paisa per gram
    expect(pricePerBase(q('12000') * 100n, 'kg', 'g')).toBe('1200');
    expect(display(q('12000'), 'g')).toBe('12 kg');
    expect(display(q('450'), 'pc')).toBe('450 pcs');
  });
});

const shilajit: Bom = { outputQty: '1', components: [
  { itemId: 'raw', sku: 'RM-SHI-001', name: 'Raw', baseUnit: 'g', qtyPerOutput: '30', yieldPct: '75' },
  { itemId: 'jar', sku: 'PK-JAR-001', name: 'Jar', baseUnit: 'pc', qtyPerOutput: '1', yieldPct: '100' },
  { itemId: 'box', sku: 'PK-BOX-001', name: 'Box', baseUnit: 'pc', qtyPerOutput: '1', yieldPct: '100' },
] };

describe('bill of materials', () => {
  it('applies the validated yield: 30 g processed at 75 % needs 40 g raw', () => {
    expect(s(perUnit(shilajit, shilajit.components[0]!))).toBe('40');
    expect(requirements(shilajit, q('300')).map((r) => r.requiredStr)).toEqual(['12000', '300', '300']);
  });
  it('finds the packaging bottleneck (Shilajit for 400 jars, boxes for 100)', () => {
    const c = capacity(shilajit, new Map([['raw', q('16000')], ['jar', q('500')], ['box', q('100')]]), q('400'));
    expect(s(c.maxUnits)).toBe('100');
    expect(c.limiting).toEqual(['PK-BOX-001']);
    expect(s(c.rows.find((r) => r.sku === 'PK-BOX-001')!.shortage!)).toBe('300');
    expect(s(c.rows.find((r) => r.sku === 'RM-SHI-001')!.shortage!)).toBe('0');
  });
});

describe('forecasting and replenishment', () => {
  const today = '2026-12-09';
  const flat = Array.from({ length: 100 }, (_, i) => ({ day: addDays(today, -(i + 1)), qty: 10 }));
  it('averages demand and excludes stockout days', () => {
    expect(averageDemand(flat, today, 7).mean).toBe(10);
    const withOut = flat.map((d, i) => (i < 3 ? { ...d, qty: 0, stockout: true } : d));
    const a = averageDemand(withOut, today, 7);
    expect(a.mean).toBe(10);
    expect(a.excludedStockoutDays).toBe(3);
  });
  it('labels data sufficiency honestly', () => {
    expect(forecast([], today).sufficiency).toBe('none');
    expect(forecast([], today).daily).toBe(0);
    expect(forecast(flat.slice(0, 10), today).sufficiency).toBe('low');
    const f = forecast(flat, today);
    expect(f.sufficiency).toBe('good');
    expect(f.daily).toBeCloseTo(10, 6);
    expect(f.conservative).toBeLessThan(10);
    expect(f.optimistic).toBeGreaterThan(10);
    expect(forecast(flat, today, { daily: 50, reason: 'Ramadan campaign' }).daily).toBe(50);
  });
  it('computes safety stock, reorder point and recommended quantity', () => {
    const p = policy({ daily: 10, sd: 0, leadDays: 10, safetyDays: 14, targetCoverDays: 45, historyDays: 100 });
    expect(p.safetyStock).toBe(140);
    expect(p.reorderPoint).toBe(240);
    expect(p.targetStock).toBe(690);
    const stat = policy({ daily: 10, sd: 3, leadDays: 9, safetyDays: 14, targetCoverDays: 45, historyDays: 100, serviceLevel: 0.95 });
    expect(stat.safetyStock).toBeCloseTo(1.6449 * 3 * 3, 3);
    expect(inventoryPosition({ available: 130, qualityHold: 0, ownInTransit: 200, supplierInTransit: 0, onOrder: 0, inProduction: 300, backorders: 0 })).toBe(630);
    expect(recommendQty({ position: 300, reorderPoint: 240, targetStock: 690 })).toBe(0);
    expect(recommendQty({ position: 200, reorderPoint: 240, targetStock: 690, moq: 500, pack: 250 })).toBe(500);
    expect(recommendQty({ position: 100, reorderPoint: 240, targetStock: 690, pack: 250 })).toBe(750);
  });
  it('projects day by day and flags a stockout before the next arrival', () => {
    const p = project({ today, available: 130, daily: 10, arrivals: [{ date: addDays(today, 20), qty: 200, label: 'Transfer' }] });
    expect(p.coverDays).toBe(13);
    expect(p.stockoutDate).toBe(addDays(today, 14));
    expect(p.stockoutBeforeNextArrival).toBe(true);
    expect(p.lostUnitsBeforeNextArrival).toBe(60);
    const ok = project({ today, available: 130, daily: 10, arrivals: [{ date: addDays(today, 7), qty: 200, label: 'Transfer' }] });
    expect(ok.stockoutBeforeNextArrival).toBe(false);
    expect(ok.stockoutDate).toBe(addDays(today, 34));
    expect(orderBy(ok.stockoutDate, 10, today)).toBe(addDays(today, 24));
  });
  it('classifies ABC and keeps EOQ advisory', () => {
    const m = abc([{ id: 'a', value: 800 }, { id: 'b', value: 150 }, { id: 'c', value: 50 }]);
    expect([m.get('a'), m.get('b'), m.get('c')]).toEqual(['A', 'B', 'C']);
    expect(eoq(3650, 2500, 50)).toBeCloseTo(604.15, 1);
    expect(eoq(0, 1, 1)).toBeNull();
  });
});
