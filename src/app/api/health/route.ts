import { NextResponse } from 'next/server';
import { db } from '@/core/db';
import { isLeanMode, leanShops } from '@/modules/track/lean/config';

export const dynamic = 'force-dynamic';

/** Liveness for uptime monitors. Reveals nothing beyond up/down. */
export async function GET() {
  if (isLeanMode()) {
    let ok = false;
    try { ok = leanShops().length > 0; } catch { ok = false; }
    return NextResponse.json({ ok, mode: 'lean' }, { status: ok ? 200 : 503, headers: { 'Cache-Control': 'no-store' } });
  }
  try {
    await db()`select 1`;
    return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ ok: false }, { status: 503 });
  }
}
