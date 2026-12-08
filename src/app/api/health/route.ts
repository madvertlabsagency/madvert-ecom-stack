import { NextResponse } from 'next/server';
import { db } from '@/core/db';

export const dynamic = 'force-dynamic';

/** Liveness for uptime monitors. Reveals nothing beyond up/down. */
export async function GET() {
  try {
    await db()`select 1`;
    return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ ok: false }, { status: 503 });
  }
}
