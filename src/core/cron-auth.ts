import { safeEqual } from './crypto';

/** Vercel Cron sends `Authorization: Bearer $CRON_SECRET`; Supabase Cron (pg_net) sends the same header. */
export function isCronAuthorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  return safeEqual(req.headers.get('authorization') ?? '', `Bearer ${secret}`);
}
