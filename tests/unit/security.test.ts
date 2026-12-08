import { describe, expect, it, beforeAll } from 'vitest';
import { randomBytes } from 'node:crypto';
import { decrypt, encrypt, emailHash, hmacSha256, newToken, phoneHash } from '@/core/crypto';
import { signProxyQuery, verifyProxySignature, verifyWebhook } from '@/modules/track/shopify/hmac';
import { verifyGenericSignature, GenericPayload } from '@/modules/track/couriers/generic';
import { toCsv } from '@/modules/track/csv';
import { trackingUrl } from '@/modules/track/tokens';

beforeAll(() => { process.env.MT_ENCRYPTION_KEY = randomBytes(32).toString('base64'); });

describe('crypto', () => {
  it('round-trips AES-GCM and rejects tampering', () => {
    const box = encrypt('shpat_secret');
    expect(box).not.toContain('shpat');
    expect(decrypt(box)).toBe('shpat_secret');
    const parts = box.split('.');
    parts[3] = Buffer.from('tampered').toString('base64url');
    expect(() => decrypt(parts.join('.'))).toThrow();
  });
  it('issues 256-bit opaque tokens', () => {
    const a = newToken(), b = newToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a).not.toBe(b);
  });
  it('matches the same mobile number in local and international form', () => {
    expect(phoneHash('0300 1234567')).toBe(phoneHash('+92 300 1234567'));
    expect(phoneHash('0300 1234567')).not.toBe(phoneHash('0300 1234568'));
    expect(phoneHash('4567')).toBeNull();
    expect(emailHash(' Ayesha@Example.com ')).toBe(emailHash('ayesha@example.com'));
  });
});

describe('Shopify signatures', () => {
  const secret = 'hush';
  it('verifies webhook HMAC on the raw body', () => {
    const body = '{"id":1}';
    const sig = hmacSha256(secret, body, 'base64');
    expect(verifyWebhook(body, sig, secret)).toBe(true);
    expect(verifyWebhook('{"id":2}', sig, secret)).toBe(false);
    expect(verifyWebhook(body, null, secret)).toBe(false);
  });
  it('verifies App Proxy signatures (sorted key=value, no separator, hex)', () => {
    const ts = String(Math.floor(Date.now() / 1000));
    const q = signProxyQuery({ shop: 'shop.myshopify.com', path_prefix: '/apps/track', timestamp: ts, logged_in_customer_id: '' }, secret);
    expect(verifyProxySignature(q, secret)).toBe(true);
    const bad = new URLSearchParams(q); bad.set('shop', 'evil.myshopify.com');
    expect(verifyProxySignature(bad, secret)).toBe(false);
    const old = signProxyQuery({ shop: 'shop.myshopify.com', timestamp: String(Number(ts) - 3600) }, secret);
    expect(verifyProxySignature(old, secret)).toBe(false);
  });
  it('matches the documented algorithm for repeated params', () => {
    // extra=1&extra=2 is signed as "extra=1,2"
    const ts = String(Math.floor(Date.now() / 1000));
    const msg = ['extra=1,2', `shop=s.myshopify.com`, `timestamp=${ts}`].sort().join('');
    const q = new URLSearchParams(`extra=1&extra=2&shop=s.myshopify.com&timestamp=${ts}`);
    q.set('signature', hmacSha256('hush', msg, 'hex'));
    expect(verifyProxySignature(q, 'hush')).toBe(true);
  });
});

describe('generic courier webhook', () => {
  it('requires the sha256= HMAC header', () => {
    const body = '{"events":[]}';
    expect(verifyGenericSignature(body, `sha256=${hmacSha256('k', body, 'hex')}`, 'k')).toBe(true);
    expect(verifyGenericSignature(body, hmacSha256('k', body, 'hex'), 'k')).toBe(false);
  });
  it('rejects invented canonical statuses', () => {
    const r = GenericPayload.safeParse({ events: [{ tracking_number: 'ABC123', status: 'x', canonical_status: 'teleported', occurred_at: '2026-12-01T10:00:00+05:00' }] });
    expect(r.success).toBe(false);
  });
});

describe('exports and links', () => {
  it('neutralizes spreadsheet formula injection', () => {
    expect(toCsv(['a'], [['=HYPERLINK("x")']])).toBe('a\n"\'=HYPERLINK(""x"")"');
  });
  it('puts tokens in the URL fragment (never sent to servers or in Referer)', () => {
    expect(trackingUrl('https://earthlyelementals.pk/pages/tracking', 'abc')).toBe('https://earthlyelementals.pk/pages/tracking#t=abc');
  });
});
