'use client';
import { useState, useTransition } from 'react';
import { addClientAction, addLoginAction, resetPasswordAction, type LoginResult } from '@/app/lens/actions';
import { Button, Input, Label, Notice, Select } from '@/components/ui';
import { CopyText } from './client';

const SIGNS = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
/** 14 signs without look-alikes, from the browser's own secure generator. */
function strong() {
  const out: string[] = [];
  while (out.length < 14) for (const b of crypto.getRandomValues(new Uint8Array(32))) if (b < 224 && out.length < 14) out.push(SIGNS[b % 56]!);
  return out.join('');
}
/** Sends a form without clearing it, so a refused form keeps what was typed. The result is the card with the login details. */
function useLogin(action: (f: FormData) => Promise<LoginResult>) {
  const [busy, start] = useTransition(), [password, setPassword] = useState(''), [error, setError] = useState(''), [made, setMade] = useState<{ company: string; email: string; password: string; existing: boolean } | null>(null);
  return { busy, password, setPassword, error, made, close: () => { setMade(null); setPassword(''); },
    submit: (e: React.FormEvent<HTMLFormElement>) => { e.preventDefault(); const f = new FormData(e.currentTarget); start(async () => { const r = await action(f).catch(() => ({ error: 'It did not work. Try again.' })); if ('error' in r) setError(r.error); else { setError(''); setMade({ ...r, password }); } }); } };
}
type Login = ReturnType<typeof useLogin>;
const Password = ({ l, label = 'Password' }: { l: Login; label?: string }) => <div className="grid gap-1.5"><Label>{label}<Input name="password" value={l.password} onChange={(e) => l.setPassword(e.target.value)} minLength={10} maxLength={72} required autoComplete="off" spellCheck={false} /></Label><button type="button" className="w-fit text-xs font-semibold text-electric" onClick={() => l.setPassword(strong())}>Make a strong password</button></div>;
function Made({ l }: { l: Login }) {
  const m = l.made!, url = `${window.location.origin}/login`, lines = [['Company', m.company], ['Open', url], ['Email', m.email], ...(m.existing ? [] : [['Password', m.password]])] as [string, string][];
  return <div role="status"><p className="text-sm font-semibold">{m.existing ? 'This email already had an account, so it keeps its own password. It can open this company now.' : 'Login ready. Copy it now and send it yourself: the password is not shown again.'}</p>
    <dl className="my-4 grid gap-2 rounded-xl border border-line bg-surface p-3 text-sm">{lines.map(([k, v]) => <div key={k} className="grid grid-cols-[5.5rem_1fr] gap-2"><dt className="text-muted">{k}</dt><dd className="break-all font-semibold">{v}</dd></div>)}</dl>
    <div className="flex flex-wrap gap-2"><CopyText value={`Madvert Analytics\n${lines.map(([k, v]) => `${k}: ${v}`).join('\n')}`} label="Copy login details" /><button type="button" className="lens-pill" onClick={l.close}>Done</button></div></div>;
}
export function NewClient({ currencies, zones }: { currencies: readonly string[]; zones: string[] }) {
  const l = useLogin(addClientAction);
  if (l.made) return <Made l={l} />;
  return <form onSubmit={l.submit} className="grid gap-3.5">{l.error && <Notice tone="bad">{l.error}</Notice>}
    <Label>Company name<Input name="name" required maxLength={120} placeholder="Gracy Look" /></Label><Label>Website<Input name="website" placeholder="brand.com" /></Label>
    <Label>Name of the client<Input name="person" maxLength={120} autoComplete="off" /></Label><Label>Login email<Input name="email" type="email" required autoComplete="off" /></Label><Password l={l} />
    <div className="grid grid-cols-2 gap-3"><Label>Currency<Select name="currency">{currencies.map((c) => <option key={c}>{c}</option>)}</Select></Label><Label>Time zone<Select name="timezone">{zones.map((z) => <option key={z} value={z}>{z.split('/')[1]!.replace(/_/g, ' ')}</option>)}</Select></Label></div>
    <Label>Ad credits a month<Input name="credits" inputMode="numeric" defaultValue="25" /></Label><p className="-mt-2 text-xs text-muted">One credit brings about 10 competitor ads and comes out of your ad service. Empty means no limit.</p>
    <Button disabled={l.busy}>{l.busy ? 'Creating' : 'Create client account'}</Button></form>;
}
export function NewLogin({ brand, company, roles }: { brand: string; company: string; roles: [string, string][] }) {
  const l = useLogin(addLoginAction);
  if (l.made) return <Made l={l} />;
  return <form onSubmit={l.submit} className="grid gap-3.5">{l.error && <Notice tone="bad">{l.error}</Notice>}<input type="hidden" name="brand" value={brand} /><input type="hidden" name="company" value={company} />
    <Label>Name<Input name="person" maxLength={120} autoComplete="off" /></Label><Label>Login email<Input name="email" type="email" required autoComplete="off" /></Label><Password l={l} /><Label>Role<Select name="level" defaultValue="owner">{roles.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</Select></Label>
    <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" name="money" value="1" defaultChecked />Can see spend, ROAS and costs</label><Button disabled={l.busy}>{l.busy ? 'Creating' : 'Add login'}</Button></form>;
}
export function NewPassword({ brand, company, userId, email }: { brand: string; company: string; userId: string; email: string }) {
  const l = useLogin(resetPasswordAction);
  if (l.made) return <div className="w-full border-t border-line pt-3"><Made l={l} /></div>;
  return <details className="w-full"><summary className="w-fit cursor-pointer text-xs font-semibold text-electric">Set a new password</summary><form onSubmit={l.submit} className="mt-3 grid gap-3">{l.error && <Notice tone="bad">{l.error}</Notice>}{[['brand', brand], ['company', company], ['userId', userId], ['email', email]].map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}<Password l={l} label={`New password for ${email}`} /><Button size="sm" className="w-fit" disabled={l.busy}>{l.busy ? 'Saving' : 'Save the new password'}</Button></form></details>;
}
