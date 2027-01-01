import { redirect } from 'next/navigation';
import { requireLens, read } from '@/modules/lens/context';
import { flat } from '@/modules/lens/metrics';
import { Flash, Status } from '@/components/growth/ui';
import { Button, Input, Label, Select } from '@/components/ui';
import { Panel, Title } from '@/components/lens/ui';
import { csvAction, disconnectAction, saveMetaAction, syncMetaAction, verifyMetaAction } from '../actions';

export const metadata = { title: 'Ad accounts' };
const WHO: Record<string, string> = { meta: 'Meta', google_ads: 'Google Ads', tiktok: 'TikTok', manual: 'Other' };
export default async function Connect({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = flat(await searchParams), st = await requireLens();
  if (!st.caps.configure) redirect('/lens');
  const accounts = await read(st, (tx) => tx<{ id: string; name: string; provider: string; external_id: string; status: string; currency: string; last_error: string | null; last_synced_at: Date | null; days: number }[]>`select a.id, a.name, a.provider, a.external_id, a.status, a.currency, a.last_error, a.last_synced_at, (select count(distinct i.day)::int from growth.insights_daily i join growth.campaigns k on k.id = i.campaign_id where k.ad_account_id = a.id) as days from growth.ad_accounts a where a.brand_id = ${st.brand.id} and a.status <> 'disabled' order by a.created_at`);
  const when = (d: Date | null) => d?.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: st.brand.timezone });
  return (
    <>
      <Title eyebrow="Setup" title="Ad accounts">Where your own results come from. Access is read only: this app cannot change or publish an ad.</Title>
      <Flash sp={sp} />
      {accounts.length > 0 && <Panel title="Connected to this project"><ul className="grid gap-2.5">{accounts.map((a) => <li key={a.id} className="lens-row"><span className="min-w-0 flex-1"><b className="block truncate">{a.name}</b><span className="text-xs text-muted">{WHO[a.provider]}, {a.currency.trim()}. {a.days ? `${a.days} days of results` : 'No results yet'}{a.last_synced_at ? `, refreshed ${when(a.last_synced_at)}` : ''}</span>{a.last_error && <span className="block text-xs text-red-700 dark:text-red-300">{a.last_error}</span>}</span>{a.status === 'csv' ? <span className="lens-tag">Filled from files or the daily collector</span> : <Status s={a.status} />}
        {a.provider === 'meta' && !['csv', 'demo'].includes(a.status) && <form className="flex flex-wrap gap-2"><input type="hidden" name="id" value={a.id} />{a.status !== 'connected' && <Button size="sm" formAction={verifyMetaAction}>Verify</Button>}{a.status === 'connected' && <><label className="sr-only" htmlFor={`d-${a.id}`}>Days</label><select id={`d-${a.id}`} name="days" className="lens-select !h-8 !w-28"><option value="7">7 days</option><option value="30">30 days</option><option value="90">90 days</option></select><Button size="sm" formAction={syncMetaAction}>Refresh</Button></>}<Button size="sm" variant="outline" formAction={disconnectAction}>Disconnect</Button></form>}</li>)}</ul></Panel>}
      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="Meta (Facebook and Instagram ads)" note="Use a system user token from Meta Business settings with the ads_read permission. It is stored encrypted and never shown again. After Verify, results refresh every 30 minutes."><form action={saveMetaAction} className="grid gap-3"><Label>Ad account ID<Input name="actId" required placeholder="act_1234567890" /></Label><Label>Access token<Input name="token" type="password" required autoComplete="off" /></Label><Label>Exchange rate to {st.cur}, if the account uses another currency<Input name="fx" inputMode="decimal" placeholder="278.5" /></Label><Button>Save</Button></form></Panel>
        <Panel title="Google Ads and TikTok, by file" note="Export a daily report from the platform and add it here. Adding the same days again updates them, so nothing is counted twice."><form action={csvAction} className="grid gap-3 sm:grid-cols-2"><Label>Platform<Select name="provider"><option value="google_ads">Google Ads</option><option value="tiktok">TikTok</option><option value="meta">Meta</option><option value="manual">Other</option></Select></Label><Label>Account name<Input name="name" required maxLength={80} placeholder="Google Pakistan" /></Label><Label>Currency<Input name="currency" required maxLength={3} defaultValue={st.cur} /></Label><Label>Exchange rate to {st.cur}<Input name="fx" inputMode="decimal" placeholder="Only if different" /></Label><Label className="sm:col-span-2">CSV file<input type="file" name="file" accept=".csv,text/csv" required className="block w-full text-sm" /></Label><div className="sm:col-span-2"><Button>Import the file</Button></div></form><p className="mt-4 text-xs text-muted">Columns: date, campaign_id, campaign_name, ad_id, ad_name, spend, impressions, clicks, link_clicks, purchases, purchase_value. The ad columns are needed for creative reports.</p></Panel>
      </div>
    </>
  );
}
