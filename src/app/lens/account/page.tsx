import { requireLens } from '@/modules/lens/context';
import { flat } from '@/modules/lens/metrics';
import { Flash } from '@/components/growth/ui';
import { Button, Input, Label } from '@/components/ui';
import { Panel, Title } from '@/components/lens/ui';
import { passwordAction } from '../actions';

export const metadata = { title: 'My password' };
export default async function Account({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = flat(await searchParams), st = await requireLens();
  return (
    <>
      <Title eyebrow="Setup" title="My password">You are signed in as {st.email}.</Title>
      <Flash sp={sp} />
      <div className="max-w-md"><Panel title="Change password"><form action={passwordAction} className="grid gap-3.5"><input type="hidden" name="username" autoComplete="username" value={st.email} readOnly /><Label>Present password<Input name="current" type="password" required autoComplete="current-password" /></Label><Label>New password, 10 characters or more<Input name="password" type="password" minLength={10} maxLength={72} required autoComplete="new-password" /></Label><Button>Change password</Button></form></Panel></div>
    </>
  );
}
