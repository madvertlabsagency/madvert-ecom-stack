// Keeps our own copy of public ad pictures and videos, so they still open after the source removes them.
//   POST /keep  {url, key}  (Authorization: Bearer <key>)  copies one file into the bucket
//   GET  /m/<key>           serves it (keys are random, nothing can be listed)
// Bindings: MEDIA (R2 bucket madvert-analytics-media), KEEP_HASH (SHA-256 of the key). Deployed on media.madvertlabs.com.
const FROM = [/^motionswipefile\.blob\.core\.windows\.net$/, /^[a-z0-9.-]+\.fbcdn\.net$/];
const TYPES = { 'image/jpeg': 1, 'image/png': 1, 'image/webp': 1, 'image/gif': 1, 'video/mp4': 1 }, MAX = 60e6, KEY = /^[a-f0-9-]{36}$/;
const say = (status, body) => Response.json(body, { status });
/** Only the SHA-256 of the key is stored here; the key itself lives in the app (MEDIA_SECRET). */
async function allowed(header, hash) {
  const key = /^Bearer ([a-f0-9]{64})$/.exec(header ?? '')?.[1];
  if (!key || !/^[a-f0-9]{64}$/.test(hash ?? '')) return false;
  const bytes = new Uint8Array(hash.match(/../g).map((x) => parseInt(x, 16)));
  return crypto.subtle.timingSafeEqual(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key)), bytes);
}
export default {
  async fetch(req, env) {
    const u = new URL(req.url);
    if (req.method === 'POST' && u.pathname === '/keep') {
      if (!(await allowed(req.headers.get('authorization'), env.KEEP_HASH))) return say(401, { error: 'unauthorized' });
      const b = await req.json().catch(() => ({}));
      let from; try { from = new URL(b.url); } catch { return say(400, { error: 'url' }); }
      if (from.protocol !== 'https:' || !FROM.some((r) => r.test(from.hostname)) || !KEY.test(b.key ?? '')) return say(400, { error: 'not allowed' });
      const r = await fetch(from, { redirect: 'manual' }), type = (r.headers.get('content-type') ?? '').split(';')[0], size = Number(r.headers.get('content-length'));
      if (!r.ok || !(size > 0) || size > MAX) { await r.body?.cancel(); return say(422, { error: 'source', status: r.status, size }); }
      const kind = TYPES[type] ? type : /\.mp4$/.test(from.pathname) ? 'video/mp4' : /\.jpe?g$/.test(from.pathname) ? 'image/jpeg' : null;
      if (!kind) { await r.body?.cancel(); return say(422, { error: 'type', type }); }
      await env.MEDIA.put(b.key, r.body, { httpMetadata: { contentType: kind } });
      return say(200, { ok: true, size, type: kind });
    }
    const key = /^\/m\/([a-f0-9-]{36})$/.exec(u.pathname)?.[1];
    if (!key || !['GET', 'HEAD'].includes(req.method)) return say(404, { error: 'not found' });
    const o = await env.MEDIA.get(key, { range: req.headers, onlyIf: req.headers });
    if (!o) return say(404, { error: 'not found' });
    const h = new Headers({ 'cache-control': 'public, max-age=31536000, immutable', 'accept-ranges': 'bytes', 'x-robots-tag': 'noindex', 'x-content-type-options': 'nosniff', etag: o.httpEtag });
    o.writeHttpMetadata(h);
    if (!('body' in o) || !o.body) return new Response(null, { status: 304, headers: h });
    const part = req.headers.has('range') && o.range, start = part ? o.range.offset ?? Math.max(0, o.size - (o.range.suffix ?? 0)) : 0, len = part ? o.range.length ?? o.size - start : o.size;
    h.set('content-length', String(len));
    if (part) h.set('content-range', `bytes ${start}-${start + len - 1}/${o.size}`);
    return new Response(req.method === 'HEAD' ? null : o.body, { status: part ? 206 : 200, headers: h });
  },
};
