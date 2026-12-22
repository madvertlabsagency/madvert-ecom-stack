import { requireGrowth } from '@/modules/growth/context';
import { read } from '@/modules/growth/page-data';
import { Badge, Button, Input, Label, Notice, PageHeader, Select, Table, Td, Th } from '@/components/ui';
import { Flash, Section, Status } from '@/components/growth/ui';
import { accountSettingsAction, disconnectAccountAction, importCsvAction, manualAccountAction, saveMetaAction, syncMetaAction, syncSheetAction, verifyMetaAction, verifySheetAction } from '../actions';

export const metadata = { title: 'Integrations' };
/** What each source needs, and its honest status. Nothing is "connected" until an authenticated request succeeded. */
const PLANNED: { name: string; status: string; needs: string; doc: string }[] = [
  { name: 'Google Ads API', status: 'awaiting_credentials', needs: 'Developer token (approved), OAuth client, refresh token, customer ID (and manager ID if any). Until then: import Google Ads CSV exports below.', doc: 'docs/marketing/GOOGLE_ADS_SETUP.md' },
  { name: 'Google Analytics 4', status: 'awaiting_credentials', needs: 'GA4 property ID and access for the server service account (Viewer).', doc: 'docs/marketing/GA4_SETUP.md' },
  { name: 'Google Search Console', status: 'awaiting_credentials', needs: 'Verified property URL and access for the service account (Restricted user).', doc: 'docs/marketing/SEARCH_CONSOLE_SETUP.md' },
  { name: 'TikTok Ads', status: 'awaiting_credentials', needs: 'TikTok Marketing API app, advertiser ID and access token. CSV import works today.', doc: 'docs/marketing/INTEGRATION_CONTRACTS.md' },
  { name: 'Email provider (Klaviyo / Omnisend / Shopify Messaging)', status: 'awaiting_credentials', needs: 'Which provider you use, and a read-only API key.', doc: 'docs/marketing/INTEGRATION_CONTRACTS.md' },
  { name: 'Meta Ads MCP (optional)', status: 'planned', needs: 'Meta’s official Ads MCP server lets an AI client such as Claude Desktop read your ads directly; Madvert does not need it. See the setup note.', doc: 'docs/marketing/META_MCP_SETUP.md' },
];
export default async function Integrations({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireGrowth();
  const d = await read(staff, async (tx) => ({
    accounts: await tx`select a.*, a.max_daily_budget_minor::bigint as cap, a.fx_to_brand::text as fx from growth.ad_accounts a where a.brand_id = ${staff.brand.id} order by a.provider, a.name`,
    runs: await tx`select r.*, a.name from growth.sync_runs r left join growth.ad_accounts a on a.id = r.ad_account_id where r.brand_id = ${staff.brand.id} order by r.started_at desc limit 15`,
    sheet: (await tx`select * from growth.sheet_connections where brand_id = ${staff.brand.id}`)[0] ?? null,
    outbox: (await tx`select count(*) filter (where status = 'pending')::int as pending, count(*) filter (where status = 'error')::int as errors from growth.sheet_outbox where brand_id = ${staff.brand.id}`)[0]!,
  }));
  const cfg = staff.caps.configure;
  const brandCur = staff.settings.currency;
  return (
    <>
      <PageHeader title="Integrations" description="Read-only connections. Tokens are encrypted on the server (AES-256-GCM) and never sent to the browser. Live write operations to ad platforms are disabled." />
      <Flash sp={sp} />
      {sp.imported && <Notice tone="ok">Imported: {sp.imported}</Notice>}
      <Section title="Advertising accounts">
        <Table><thead><tr><Th>Account</Th><Th>Status</Th><Th>Currency</Th><Th>Last sync</Th><Th>Settings</Th><Th /></tr></thead>
          <tbody>{d.accounts.map((a) => (
            <tr key={a.id}><Td><b>{a.name}</b><div className="text-[11px] text-muted">{a.provider} · {a.external_id}</div></Td><Td><Status s={a.status} />{a.last_error && <div className="max-w-56 text-[11px] text-red-600">{a.last_error}</div>}</Td>
              <Td className="text-xs">{a.currency}{a.currency.trim() !== brandCur && <div className="text-muted">1 {a.currency} = {a.fx ?? '?'} {brandCur}</div>}</Td>
              <Td className="text-xs text-muted">{a.last_synced_at ? new Date(a.last_synced_at).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : 'Never'}</Td>
              <Td><form action={accountSettingsAction} className="grid gap-1"><input type="hidden" name="id" value={a.id} />
                <div className="flex gap-1"><Input name="fx" defaultValue={a.fx ?? ''} placeholder={`${a.currency}→${brandCur}`} className="h-7 w-24 text-xs" /><Input name="maxDaily" defaultValue={a.cap === null ? '' : String(Number(a.cap) / 100)} placeholder="Max daily" className="h-7 w-24 text-xs" /><Input name="market" defaultValue={a.market ?? ''} placeholder="PK" maxLength={2} className="h-7 w-12 text-xs" /></div>
                <Button size="sm" variant="ghost" className="h-7" disabled={!cfg}>Save</Button></form></Td>
              <Td className="whitespace-nowrap">{a.provider === 'meta' && a.status !== 'demo' && a.status !== 'csv' && <form className="flex gap-1"><input type="hidden" name="id" value={a.id} />
                {['pending_verification', 'error'].includes(a.status) && <Button size="sm" formAction={verifyMetaAction} disabled={!cfg}>Verify</Button>}
                {a.status === 'connected' && <><Select name="days" className="h-8 w-24 text-xs"><option value="3">3 days</option><option value="30">30 days</option><option value="90">90 days</option></Select><Button size="sm" variant="outline" formAction={syncMetaAction} disabled={!cfg}>Sync</Button></>}
                {a.status !== 'disabled' && <Button size="sm" variant="ghost" formAction={disconnectAccountAction} disabled={!cfg}>Disconnect</Button>}</form>}
                {a.status === 'demo' && <Badge tone="demo">Demo data</Badge>}</Td></tr>
          ))}{d.accounts.length === 0 && <tr><Td colSpan={6} className="text-center text-muted">No accounts yet.</Td></tr>}</tbody></Table>
      </Section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Connect Meta (Marketing API, read-only)" description="Use a Meta Business system-user token with the ads_read permission for the ad account. Saved as “pending verification”; Verify makes a real request to Meta and only then shows Connected.">
          <form action={saveMetaAction} className="grid gap-3 p-5">
            <Label>Ad account ID<Input name="actId" required placeholder="act_1234567890" /></Label>
            <Label hint="Stored encrypted on the server. Never shown again.">System user access token<Input name="token" type="password" required autoComplete="off" /></Label>
            <div className="grid grid-cols-3 gap-2"><Label>Exchange rate to {brandCur}<Input name="fx" placeholder="if not PKR" /></Label><Label>Max daily budget<Input name="maxDaily" inputMode="decimal" /></Label><Label>Market<Input name="market" maxLength={2} placeholder="PK" /></Label></div>
            <Button disabled={!cfg}>Save</Button>
          </form>
        </Section>
        <Section title="Import advertising CSV" id="csv" description="For Google Ads, TikTok or any platform before its API is connected. Columns: date, campaign_id, campaign_name, spend, impressions, clicks, link_clicks, purchases, purchase_value (optional ad_id, ad_name, reach). Re-importing the same days updates them.">
          <form action={importCsvAction} className="grid gap-3 p-5">
            <Label>Into account<Select name="accountId" required>{d.accounts.filter((a) => a.status !== 'demo').map((a) => <option key={a.id} value={a.id}>{a.name} ({a.provider}, {a.currency})</option>)}</Select></Label>
            <input type="file" name="file" accept=".csv,text/csv" required className="text-sm" />
            <Button disabled={!staff.caps.operate}>Import</Button>
          </form>
          <form action={manualAccountAction} className="grid gap-2 border-t border-line p-5">
            <p className="text-xs font-semibold">New CSV account</p>
            <div className="grid grid-cols-2 gap-2"><Select name="provider"><option value="google_ads">Google Ads</option><option value="tiktok">TikTok</option><option value="meta">Meta</option><option value="manual">Other</option></Select><Input name="name" required placeholder="Account name" /></div>
            <div className="grid grid-cols-3 gap-2"><Input name="currency" required defaultValue={brandCur} maxLength={3} /><Input name="fx" placeholder="Rate to brand currency" /><Input name="externalId" placeholder="Customer ID (optional)" /></div>
            <Button size="sm" variant="outline" disabled={!cfg}>Add account</Button>
          </form>
        </Section>
      </div>

      <Section title="Google Sheets: Marketing Master" description="One-way mirror: Daily Dashboard, Campaigns, Creatives, Experiments, Alerts, Change Approvals, Content Calendar. Rows are updated in place by record ID; edits in the sheet are never read back. Uses the same Google service account as Madvert Profit: share the sheet with it as Editor.">
        <div className="grid gap-4 p-5 md:grid-cols-2">
          <div className="text-sm">{d.sheet ? <><p><Status s={d.sheet.status === 'verified' ? 'connected' : d.sheet.status} /> {d.sheet.title ?? d.sheet.spreadsheet_id}</p><p className="text-xs text-muted">Last update: {d.sheet.last_synced_at ? new Date(d.sheet.last_synced_at).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : 'never'} · {d.outbox.pending} rows waiting · {d.outbox.errors} failed</p>{d.sheet.last_error && <p className="text-xs text-red-600">{d.sheet.last_error}</p>}</> : <p className="text-muted">Not connected.</p>}</div>
          <div className="grid gap-2">
            <form action={verifySheetAction} className="flex gap-2"><Input name="spreadsheetId" placeholder="Spreadsheet ID from its URL" defaultValue={d.sheet?.spreadsheet_id ?? ''} /><Button variant="outline" disabled={!cfg}>Verify</Button></form>
            {d.sheet?.status === 'verified' && <form action={syncSheetAction}><Button size="sm" disabled={!cfg}>Update sheet now</Button></form>}
          </div>
        </div>
      </Section>

      <Section title="Other sources" description="Shown honestly: none of these is connected until its credentials are supplied and a real request succeeds.">
        <Table><tbody>{PLANNED.map((p) => <tr key={p.name}><Td><b>{p.name}</b></Td><Td><Status s={p.status} /></Td><Td className="text-xs">{p.needs}</Td><Td className="font-mono text-[11px] text-muted">{p.doc}</Td></tr>)}
          <tr><Td><b>Shopify orders, deliveries, COD</b></Td><Td><Badge tone="ok">Madvert Track</Badge></Td><Td className="text-xs">Already in the ERP. Growth reads them; nothing is copied.</Td><Td /></tr>
          <tr><Td><b>Product costs, expenses, cash</b></Td><Td><Badge tone="ok">Madvert Profit</Badge></Td><Td className="text-xs">Ad platform invoices are booked in Profit; Growth uses platform spend so costs are never counted twice.</Td><Td /></tr>
          <tr><Td><b>Stock and replenishment</b></Td><Td><Badge tone="ok">Madvert Supply</Badge></Td><Td className="text-xs">Used for stock risk, readiness and launch gating.</Td><Td /></tr></tbody></Table>
      </Section>

      <Section title="Sync history"><Table><thead><tr><Th>When</Th><Th>Account</Th><Th>Kind</Th><Th>Status</Th><Th className="text-right">Rows</Th><Th>Message</Th></tr></thead>
        <tbody>{d.runs.map((r) => <tr key={r.id}><Td className="text-xs">{new Date(r.started_at).toISOString().slice(0, 16).replace('T', ' ')}</Td><Td className="text-xs">{r.name ?? r.provider}</Td><Td className="text-xs">{r.kind}</Td><Td><Status s={r.status === 'ok' ? 'connected' : r.status} /></Td><Td className="text-right text-xs">{r.rows_upserted}</Td><Td className="max-w-80 text-xs text-muted">{r.message}</Td></tr>)}</tbody></Table></Section>
    </>
  );
}
