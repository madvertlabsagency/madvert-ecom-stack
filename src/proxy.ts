import { NextResponse, type NextRequest } from 'next/server';
import { createServerClient } from '@supabase/ssr';

/**
 * 1. Customer-facing hosts never serve the admin app (only /api/proxy, webhooks and health).
 * 2. Refreshes the Supabase session cookie for admin pages and sends signed-out visitors to /login.
 * Authorization itself happens server-side in every page/action (requireStaff + RLS), not here.
 */
const PUBLIC_PREFIXES = ['/api/proxy', '/api/webhooks', '/api/jobs', '/api/cron', '/api/health', '/api/lens', '/login', '/join', '/auth'];

export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const host = (req.headers.get('host') ?? '').split(':')[0]!.toLowerCase();
  const adminHosts = (process.env.MT_ADMIN_HOSTS ?? '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
  // Lean mode has no admin app or database: only the App Proxy and health endpoints exist.
  if (process.env.MT_MODE === 'lean') {
    if (pathname === '/') return new NextResponse('Tracking service is running.', { status: 200, headers: { 'Content-Type': 'text/plain', 'X-Robots-Tag': 'noindex' } }); // Shopify app URL
    return pathname.startsWith('/api/proxy') || pathname === '/api/health' || pathname === '/api/cron/insta-klaviyo' ? NextResponse.next() : new NextResponse('Not found', { status: 404 });
  }
  const isPublicPath = PUBLIC_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  if (adminHosts.length && !adminHosts.includes(host) && !pathname.startsWith('/api/')) {
    return new NextResponse('Not found', { status: 404 });
  }
  if (isPublicPath) return NextResponse.next();

  let res = NextResponse.next({ request: req });
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return NextResponse.redirect(new URL('/login?e=config', req.url));
  const sb = createServerClient(url, key, {
    cookies: {
      getAll: () => req.cookies.getAll(),
      setAll: (list) => {
        list.forEach(({ name, value }) => req.cookies.set(name, value));
        res = NextResponse.next({ request: req });
        list.forEach(({ name, value, options }) => res.cookies.set(name, value, options));
      },
    },
  });
  const { data } = await sb.auth.getUser();
  if (!data.user && !pathname.startsWith('/api/')) {
    const to = new URL('/login', req.url);
    to.searchParams.set('next', pathname);
    return NextResponse.redirect(to);
  }
  res.headers.set('X-Robots-Tag', 'noindex, nofollow');
  return res;
}

export const config = { matcher: ['/((?!_next/static|_next/image|favicon.ico|brand/).*)'] };
