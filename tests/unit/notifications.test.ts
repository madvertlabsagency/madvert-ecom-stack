import { describe, expect, it } from 'vitest';
import { etaText, renderEmailHtml, renderText, respectQuietHours } from '@/modules/track/notifications/render';
import { toWhatsAppNumber } from '@/modules/track/notifications/channels';
import { isCodGateway, orderFromRest } from '@/modules/track/shopify/mapping';

describe('templates', () => {
  it('fills placeholders and keeps unknown ones visible', () => {
    expect(renderText('Hi {{first_name}}, {{ order_number }} {{nope}}', { first_name: 'Ayesha', order_number: '#1' })).toBe('Hi Ayesha, #1 {{nope}}');
  });
  it('escapes HTML from template text', () => {
    const html = renderEmailHtml('<script>x</script> https://a.pk/x', { name: 'EE' });
    expect(html).not.toContain('<script>');
    expect(html).toContain('href="https://a.pk/x"');
  });
  it('never invents an ETA', () => {
    expect(etaText(null, null, 'Asia/Karachi')).toBe('awaiting courier confirmation');
    expect(etaText('2026-12-10T10:00:00Z', null, 'Asia/Karachi')).toBe('awaiting courier confirmation');
    expect(etaText('2026-12-10T10:00:00Z', 'courier', 'Asia/Karachi')).toContain('2026');
  });
  it('delays non-urgent messages until quiet hours end (brand time zone)', () => {
    const lateNight = new Date('2026-12-08T18:30:00Z'); // 23:30 in Karachi (UTC+5)
    const next = respectQuietHours(lateNight, 'Asia/Karachi', '21:00', '09:00');
    expect(next.toISOString()).toBe('2026-12-09T04:00:00.000Z'); // 09:00 Karachi
    const day = new Date('2026-12-08T07:00:00Z'); // 12:00 Karachi
    expect(respectQuietHours(day, 'Asia/Karachi', '21:00', '09:00')).toEqual(day);
  });
  it('normalizes Pakistani numbers for WhatsApp', () => {
    expect(toWhatsAppNumber('0300-1234567')).toBe('923001234567');
    expect(toWhatsAppNumber('+92 300 1234567')).toBe('923001234567');
    expect(toWhatsAppNumber('12')).toBeNull();
  });
});

describe('Shopify mapping', () => {
  it('maps a REST order webhook with multiple tracking numbers', () => {
    const o = orderFromRest({ id: 5, name: '#1001', email: 'a@b.pk', created_at: '2026-12-01T10:00:00+05:00', updated_at: '2026-12-01T11:00:00+05:00',
      payment_gateway_names: ['Cash on Delivery (COD)'], total_price: '2999.00', shipping_address: { first_name: 'Ali', city: 'Lahore', phone: '03001234567' },
      line_items: [{ id: 9, product_id: 77, title: 'Shilajit Resin', quantity: 1 }],
      fulfillments: [{ id: 3, status: 'success', shipment_status: 'in_transit', tracking_company: 'Leopards', tracking_numbers: ['LE1', 'LE2'], tracking_urls: ['https://x/1', 'https://x/2'] }] });
    expect(o.fulfillments[0]!.tracking.map((t) => t.number)).toEqual(['LE1', 'LE2']);
    expect(o.fulfillments[0]!.displayStatus).toBe('IN_TRANSIT');
    expect(isCodGateway(o.gateways)).toBe(true);
    expect(o.items[0]!.productId).toBe('77');
  });
  it('does not treat prepaid gateways as COD', () => {
    expect(isCodGateway(['shopify_payments', 'bogus'])).toBe(false);
  });
});
