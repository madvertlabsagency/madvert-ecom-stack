import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { isAnalyticsHost } from '@/core/host';
import { AnalyticsLogo } from '@/components/lens/logo';
import { supabaseServer } from '@/core/supabase';
import { EarthlyLogo, PlatformLogo } from '@/components/erp/logos';
import { afterSignIn } from '@/components/erp/modules';
import { Button, Card, Input, Label, Notice } from '@/components/ui';

export const metadata = { title: 'Sign in' };

async function signIn(form: FormData) {
  'use server';
  const email = String(form.get('email') ?? '').trim();
  const password = String(form.get('password') ?? '');
  const next = String(form.get('next') ?? '/');
  const sb = await supabaseServer();
  const { error } = await sb.auth.signInWithPassword({ email, password });
  if (error) redirect(`/login?e=invalid&next=${encodeURIComponent(next)}`);
  const to = afterSignIn(next);
  // The agency starts in its agency view; that page sends everybody else on to their own company.
  redirect(to === '/lens' || (to === '/apps' && isAnalyticsHost((await headers()).get('host'))) ? '/lens/agency' : to);
}

export default async function Login({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams, lens = isAnalyticsHost((await headers()).get('host')) || /^\/(lens|join)(\/|\?|$)/.test(sp.next ?? '');
  return (
    <main data-app={lens ? 'lens' : undefined} className="app-bg grid min-h-screen place-items-center p-4">
      <div className="w-full max-w-sm">
        {lens ? <div className="mb-8 flex justify-center"><AnalyticsLogo className="scale-150" /></div> : <EarthlyLogo className="mx-auto mb-6 h-36" />}
        <Card className="rounded-3xl p-7">
        <h1 className="text-gradient text-2xl font-extrabold tracking-tight">Sign in</h1>
        <p className="mb-6 mt-1 text-sm text-muted">{lens ? 'Use the email and password you were given.' : 'One login for all your apps. Accounts are created by an administrator.'}</p>
        {sp.e === 'invalid' && <Notice tone="bad">Email or password is incorrect.</Notice>}
        {sp.e === 'noproject' && <Notice tone="warn">This account has no project yet. Ask your agency for access.</Notice>}
        {sp.e === 'config' && <Notice tone="warn">Authentication is not configured on this deployment.</Notice>}
        <form action={signIn} className="grid gap-4">
          <input type="hidden" name="next" value={sp.next ?? '/'} />
          <Label>Email<Input name="email" type="email" autoComplete="email" required /></Label>
          <Label>Password<Input name="password" type="password" autoComplete="current-password" required /></Label>
          <Button type="submit" className="w-full">Sign in</Button>
        </form>
        </Card>
        <div className="mt-6 flex items-center justify-center gap-2"><span className="text-[11px] font-semibold text-muted">Powered by</span><PlatformLogo /></div>
      </div>
    </main>
  );
}
