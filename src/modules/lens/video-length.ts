/** Length of an mp4 from its own header, read with small range requests. Only for hosts our ad files come from. */
const allowed = (h: string) => h === 'motionswipefile.blob.core.windows.net' || h.endsWith('.fbcdn.net') || (!!process.env.MEDIA_URL && h === new URL(process.env.MEDIA_URL).hostname);
export function mp4Seconds(buf: Buffer): number | null {
  const at = buf.indexOf('mvhd');
  if (at < 0 || buf.length < at + 36) return null;
  const v1 = buf[at + 4] === 1, scale = buf.readUInt32BE(at + (v1 ? 24 : 16)), len = v1 ? Number(buf.readBigUInt64BE(at + 28)) : buf.readUInt32BE(at + 20), s = scale ? len / scale : 0;
  return s > 0 && s < 36000 ? Math.round(s * 10) / 10 : null;
}
export async function videoSeconds(url: string, f: typeof fetch = fetch): Promise<number | null> {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' || !allowed(u.hostname)) return null;
    for (const range of ['bytes=0-131071', 'bytes=-524288']) {
      const r = await f(url, { headers: { range }, redirect: 'error', signal: AbortSignal.timeout(10_000) });
      if (r.status !== 206) { await r.body?.cancel(); return null; }
      const s = mp4Seconds(Buffer.from(await r.arrayBuffer()));
      if (s) return s;
    }
  } catch { /* A missing length only hides the ad from the length filter. */ }
  return null;
}
