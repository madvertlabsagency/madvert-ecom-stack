'use client';
import { useEffect, useState, useTransition } from 'react';
import { acceptInviteAction, lookupInvite } from '@/app/lens/actions';
import { Button, Input, Label, Notice } from '@/components/ui';

const KEY = 'ma-invite';
type Invite = Awaited<ReturnType<typeof lookupInvite>>;
/** The token stays in the address fragment, which browsers never send to a server; it is kept only while you sign in. */
export function JoinForm() {
  const [token, setToken] = useState(''), [invite, setInvite] = useState<Invite | undefined>(undefined), [error, setError] = useState(''), [busy, start] = useTransition();
  useEffect(() => {
    const t = window.location.hash.slice(1) || sessionStorage.getItem(KEY) || '';
    void (async () => { const i = t ? await lookupInvite(t).catch(() => null) : null; setToken(t); setInvite(i); if (i && t) sessionStorage.setItem(KEY, t); else sessionStorage.removeItem(KEY); window.history.replaceState(null, '', '/join'); })();
  }, []);
  if (invite === undefined) return <p className="py-6 text-center text-sm text-muted">Opening your invite</p>;
  if (!invite) return <><h1 className="text-xl font-extrabold">This invite does not work</h1><p className="mt-2 text-sm text-muted">It was used already, cancelled, or is older than 7 days. Ask the person who invited you for a new link.</p></>;
  const submit = (password: string) => start(async () => { const r = await acceptInviteAction(token, password); if (r?.error) setError(r.error); });
  const mine = invite.signedInAs === invite.email;
  return <><h1 className="text-2xl font-extrabold tracking-tight">You are invited</h1><p className="mt-2 text-sm">Project{invite.projects.length > 1 ? 's' : ''}: <b>{invite.projects.join(', ')}</b></p><p className="mt-1 text-sm text-muted">{invite.level}. {invite.about}</p>{error && <div className="mt-4"><Notice tone="bad">{error}</Notice></div>}
    {!invite.hasAccount ? <form className="mt-5 grid gap-4" action={(f) => submit(String(f.get('password')))}><Label>Email<Input value={invite.email} readOnly autoComplete="username" /></Label><Label>Choose a password, 10 characters or more<Input name="password" type="password" minLength={10} maxLength={72} required autoComplete="new-password" /></Label><Button disabled={busy}>{busy ? 'Joining' : 'Create my account'}</Button></form>
      : mine ? <Button className="mt-5 w-full" disabled={busy} onClick={() => submit('')}>Open the project</Button>
      : <div className="mt-5"><p className="mb-4 text-sm">{invite.email} already has an account. Sign in with it first, and you come back here.</p><a className="lens-pill lens-pill-on" href="/login?next=/join">Sign in</a></div>}</>;
}
