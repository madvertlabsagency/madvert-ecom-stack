import { redirect } from 'next/navigation';
import { supabaseServer } from '@/core/supabase';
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
  redirect(afterSignIn(next));
}

export default async function Login({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  return (
    <main className="grid min-h-screen place-items-center bg-navy p-4">
      <Card className="w-full max-w-sm p-8">
        <p className="text-xs font-bold uppercase tracking-[0.2em] text-electric">Madvert Labs</p>
        <h1 className="mt-1 text-2xl font-extrabold">Sign in to Madvert</h1>
        <p className="mb-6 mt-1 text-sm text-muted">One login for all Madvert apps. Accounts are created by an administrator.</p>
        {sp.e === 'invalid' && <Notice tone="bad">Email or password is incorrect.</Notice>}
        {sp.e === 'config' && <Notice tone="warn">Authentication is not configured on this deployment.</Notice>}
        <form action={signIn} className="grid gap-4">
          <input type="hidden" name="next" value={sp.next ?? '/'} />
          <Label>Email<Input name="email" type="email" autoComplete="email" required /></Label>
          <Label>Password<Input name="password" type="password" autoComplete="current-password" required /></Label>
          <Button type="submit" className="w-full">Sign in</Button>
        </form>
      </Card>
    </main>
  );
}
