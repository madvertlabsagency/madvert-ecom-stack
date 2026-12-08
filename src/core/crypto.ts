import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

function key(): Buffer {
  const raw = process.env.MT_ENCRYPTION_KEY;
  if (!raw) throw new Error('MT_ENCRYPTION_KEY is not set');
  const k = Buffer.from(raw, 'base64');
  if (k.length !== 32) throw new Error('MT_ENCRYPTION_KEY must decode to 32 bytes');
  return k;
}

/** AES-256-GCM. Output: v1.<iv>.<tag>.<ciphertext> (base64url). */
export function encrypt(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), ct.toString('base64url')].join('.');
}

export function decrypt(box: string): string {
  const [v, iv, tag, ct] = box.split('.');
  if (v !== 'v1' || !iv || !tag || ct === undefined) throw new Error('Unsupported ciphertext');
  const d = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64url'));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]).toString('utf8');
}

export const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

/** 256-bit opaque, URL-safe token. Not derived from any order data. */
export const newToken = () => randomBytes(32).toString('base64url');

export function hmacSha256(secret: string, data: string | Buffer, enc: 'hex' | 'base64'): string {
  return createHmac('sha256', secret).update(data).digest(enc);
}

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export const normalizeEmail = (e: string) => e.trim().toLowerCase();
export const emailHash = (e: string) => sha256(normalizeEmail(e));
export const digits = (s: string) => s.replace(/\D/g, '');
/** Last 10 digits cover local (03xx...) and international (+92 3xx...) forms of the same mobile number. */
export const phoneHash = (p: string) => {
  const d = digits(p);
  return d.length >= 10 ? sha256(d.slice(-10)) : null;
};
export const phoneLast4 = (p: string) => {
  const d = digits(p);
  return d.length >= 4 ? d.slice(-4) : null;
};

export function maskEmail(e: string | null | undefined): string | null {
  if (!e) return null;
  const [u, d] = e.split('@');
  return `${(u ?? '').slice(0, 1)}***@${d ?? ''}`;
}
export function maskPhone(p: string | null | undefined): string | null {
  if (!p) return null;
  const d = digits(p);
  return d.length > 4 ? `***${d.slice(-4)}` : '***';
}
