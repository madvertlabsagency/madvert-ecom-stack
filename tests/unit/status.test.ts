import { describe, expect, it } from 'vitest';
import { decide, exceptionFor, STATUS_META, STATUSES } from '@/modules/track/status';

const t = (h: number) => new Date(Date.UTC(2026, 11, 1, h));

describe('status state machine', () => {
  it('moves forward with newer events', () => {
    expect(decide({ status: 'confirmed', at: t(1) }, { status: 'picked_up', at: t(2) })).toEqual({ apply: true });
    expect(decide({ status: 'in_transit', at: t(1) }, { status: 'out_for_delivery', at: t(2) })).toEqual({ apply: true });
  });
  it('never regresses on an older (out-of-order) event', () => {
    expect(decide({ status: 'out_for_delivery', at: t(5) }, { status: 'in_transit', at: t(3) })).toEqual({ apply: false, reason: 'older_than_current' });
    expect(decide({ status: 'delivered', at: t(9) }, { status: 'out_for_delivery', at: t(8) })).toEqual({ apply: false, reason: 'older_than_current' });
  });
  it('keeps late-arriving forward progress, but never late exceptions or terminal states', () => {
    expect(decide({ status: 'in_transit', at: t(5) }, { status: 'out_for_delivery', at: t(4) })).toEqual({ apply: true });
    expect(decide({ status: 'in_transit', at: t(5) }, { status: 'delivered', at: t(4) })).toEqual({ apply: false, reason: 'older_than_current' });
    expect(decide({ status: 'delivery_attempted', at: t(5) }, { status: 'delivered', at: t(4) })).toEqual({ apply: false, reason: 'older_than_current' });
    expect(decide({ status: 'in_transit', at: t(5) }, { status: 'delivery_delayed', at: t(4) })).toEqual({ apply: false, reason: 'older_than_current' });
  });
  it('ignores a newer but lower status that is not an exception (noisy carriers)', () => {
    expect(decide({ status: 'out_for_delivery', at: t(5) }, { status: 'in_transit', at: t(6) })).toEqual({ apply: false, reason: 'regression' });
  });
  it('allows re-attempts after a failed attempt', () => {
    expect(decide({ status: 'delivery_attempted', at: t(5) }, { status: 'out_for_delivery', at: t(20) })).toEqual({ apply: true });
    expect(decide({ status: 'delivery_delayed', at: t(5) }, { status: 'in_transit', at: t(6) })).toEqual({ apply: true });
  });
  it('accepts newer exceptions even at a lower stage', () => {
    expect(decide({ status: 'out_for_delivery', at: t(5) }, { status: 'delivery_delayed', at: t(6) })).toEqual({ apply: true });
  });
  it('locks terminal states except allowed moves', () => {
    expect(decide({ status: 'delivered', at: t(5) }, { status: 'in_transit', at: t(6) })).toEqual({ apply: false, reason: 'terminal' });
    expect(decide({ status: 'delivered', at: t(5) }, { status: 'return_requested', at: t(6) })).toEqual({ apply: true });
    expect(decide({ status: 'cancelled', at: t(5) }, { status: 'picked_up', at: t(6) })).toEqual({ apply: false, reason: 'terminal' });
    expect(decide({ status: 'returned_to_origin', at: t(5) }, { status: 'delivered', at: t(6) })).toEqual({ apply: false, reason: 'terminal' });
  });
  it('lets a verified correction override anything', () => {
    expect(decide({ status: 'delivered', at: t(9) }, { status: 'out_for_delivery', at: t(1), isCorrection: true })).toEqual({ apply: true });
  });
  it('never applies unknown statuses', () => {
    expect(decide({ status: 'confirmed', at: t(1) }, { status: 'unknown', at: t(2) })).toEqual({ apply: false, reason: 'unknown_status' });
  });
  it('ignores duplicates of the current status', () => {
    expect(decide({ status: 'in_transit', at: t(1) }, { status: 'in_transit', at: t(2) })).toEqual({ apply: false, reason: 'same' });
  });
  it('covers all 22 canonical statuses with metadata', () => {
    expect(STATUSES).toHaveLength(22);
    for (const s of STATUSES) expect(STATUS_META[s].label.length).toBeGreaterThan(2);
  });
  it('opens operations/returns tasks for the right statuses', () => {
    expect(exceptionFor('delivery_attempted')?.task).toBe('operations');
    expect(exceptionFor('returning_to_origin')?.task).toBe('returns');
    expect(exceptionFor('delivered')).toBeNull();
  });
});

import { zonedLocalToUtc } from '@/lib/utils';
describe('staff event times', () => {
  it('converts brand-local wall time to UTC', () => {
    expect(zonedLocalToUtc('2026-12-01T10:30', 'Asia/Karachi').toISOString()).toBe('2026-12-01T05:30:00.000Z');
    expect(zonedLocalToUtc('2026-07-01T10:30', 'Europe/London').toISOString()).toBe('2026-07-01T09:30:00.000Z');
  });
  it('treats the current minute as now when asked, keeping seconds', () => {
    const now = new Date('2026-12-01T05:30:42.123Z');
    expect(zonedLocalToUtc('2026-12-01T10:30', 'Asia/Karachi', now)).toBe(now);
  });
});
