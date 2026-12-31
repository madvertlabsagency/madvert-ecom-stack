import { asUser } from '@/core/db';
import { requireFinance } from '@/modules/profit/context';
import { Badge, Button, Card, Input, Label, PageHeader } from '@/components/ui';
import { Flash, Section } from '@/components/profit/ui';
import { connectSheetAction, syncSheetsNow } from '../actions';
import { depsFromEnv } from '@/modules/profit/sheets/google';

export const metadata = { title: 'Integrations' };
type Tone = 'ok' | 'warn' | 'neutral' | 'bad' | 'info';

/** Honest status only: nothing is shown as connected unless a real authenticated request succeeded. */
export default async function Integrations({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireFinance();
  const [stores, [sheet], [outbox], [ai], [orders]] = await asUser(staff.userId, async (tx) => [
    await tx`select shop_domain, status, verified_at, last_order_sync_at from core.stores where brand_id = ${staff.brand.id}`,
    await tx`select * from profit.sheet_connections where brand_id = ${staff.brand.id}`,
    await tx`select count(*) filter (where status = 'pending')::int as pending, count(*) filter (where status = 'failed')::int as failed, count(*) filter (where status = 'synced')::int as synced from profit.sheet_outbox where brand_id = ${staff.brand.id}`,
    await tx`select count(*)::int as n, max(created_at) as last from profit.ai_usage where brand_id = ${staff.brand.id}`,
    await tx`select (select count(*) from track.orders where brand_id = ${staff.brand.id} and source = 'shopify')::int as n, (select count(*) from profit.transactions where brand_id = ${staff.brand.id} and kind = 'sale' and source_system = 'shopify' and status = 'posted')::int as booked`,
  ] as const);
  let saEmail: string | null = null; // the service account's email is not a secret; it is what the workbook is shared with
  try { saEmail = depsFromEnv()?.account.client_email ?? null; } catch { saEmail = null; }
  const sheetsReady = Boolean(saEmail);
  const aiKey = Boolean(process.env.ANTHROPIC_API_KEY);
  const card = (name: string, status: string, tone: Tone, body: React.ReactNode, doc: string) => (
    <Card className="p-4">
      <div className="flex items-start justify-between gap-2"><p className="font-bold">{name}</p><Badge tone={tone}>{status}</Badge></div>
      <div className="mt-2 text-xs text-muted">{body}</div>
      <p className="mt-2 text-[11px]"><span className="text-muted">Setup guide: </span><code>{doc}</code></p>
    </Card>
  );
  const store = stores[0];
  return (
    <>
      <PageHeader title="Integrations" description="What is connected, what is waiting, and what each needs. A source shows as connected only after a real authenticated request succeeded." />
      <Flash sp={sp} />
      <div className="mb-6 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {card('Shopify', store?.status === 'verified' ? 'Connected' : 'Not connected', store?.status === 'verified' ? 'ok' : 'neutral',
          <>{store ? <>Store {store.shop_domain} is connected in Madvert Track ({store.status}); Profit reuses that connection. </> : 'Connect the store once in Madvert Track. '}
            {orders!.booked} of {orders!.n} Shopify orders are in the books as sales (cancelled orders are not). Edits and cancellations update the sale; payments received and courier payouts are recorded by hand.</>, 'docs/profit/SHOPIFY_SETUP.md')}
        {card('Madvert Track', 'Contract defined', 'warn', 'Same database and login. Courier charges, RTO and verified COD settlements will flow in through the versioned contract (v1). Not yet posting to the books.', 'docs/profit/MADVERT_TRACK_INTEGRATION.md')}
        {card('Finance OS', 'Waiting for access', 'warn', 'The existing bookkeeping app was not found in the connected repositories. Until we inspect it, Madvert Profit keeps its own ledger and can export to it.', 'docs/profit/DATA_OWNERSHIP.md')}
        {card('Meta Marketing API', 'Not connected', 'neutral', 'Phase 4. Needs a Meta developer app (Madvert Profit), ads_read permission and a system-user token. Read-only; never changes campaigns or budgets.', 'docs/profit/META_APP_SETUP.md')}
        {card('Meta Ads MCP (optional)', 'Not connected', 'neutral', 'Optional read-only AI analysis. Not used for accounting data.', 'docs/profit/META_MCP_SETUP.md')}
        {card('Email marketing', 'Provider not chosen', 'neutral', 'Tell us which provider you use (Shopify Messaging, Klaviyo, Omnisend, Brevo, Mailchimp) before an adapter is built.', 'docs/profit/EMAIL_MARKETING_SETUP.md')}
        {card('Google Ads', 'Not connected', 'neutral', 'Phase 4. Record Google Ads invoices as expenses meanwhile.', 'docs/profit/FEATURE_CHECKLIST.md')}
        {card('Bank statements', 'Manual', 'neutral', 'Record payments by hand for now. Statement CSV import and matching is Phase 3.', 'docs/profit/FEATURE_CHECKLIST.md')}
        {card('AI receipt reading (Anthropic)', aiKey && staff.settings.ai_enabled ? 'Configured' : aiKey ? 'Off for this brand' : 'No API key', aiKey && staff.settings.ai_enabled ? 'info' : 'neutral',
          <>{aiKey ? 'Server key present.' : 'Add ANTHROPIC_API_KEY on the server.'} {ai!.n} extractions so far{ai!.last ? `, last ${new Date(ai!.last).toLocaleString('en-GB', { timeZone: staff.brand.timezone })}` : ''}. Shown as configured, not verified, until an extraction succeeds.</>, 'docs/profit/AI_ACCOUNTANT_SETUP.md')}
      </div>
      <Section title="Google Sheets" description="A live copy of approved records in your workbook (Earthly Elementals — Financial Master). The app writes; sheet edits never change the books.">
        <div id="sheets" className="grid gap-4 p-5 md:grid-cols-2">
          <div className="text-sm">
            <p>Status: <Badge tone={sheet?.status === 'verified' ? 'ok' : sheet?.status === 'error' ? 'bad' : 'neutral'}>{sheet?.status === 'verified' ? 'Connected' : sheet?.status === 'error' ? 'Error' : sheetsReady ? 'Not connected' : 'Service account not configured'}</Badge></p>
            {sheet?.spreadsheet_title && <p className="mt-1">Workbook: <a className="text-electric" href={`https://docs.google.com/spreadsheets/d/${sheet.spreadsheet_id}`} target="_blank" rel="noreferrer">{sheet.spreadsheet_title}</a></p>}
            <p className="mt-1 text-xs text-muted">Last successful sync: {sheet?.last_synced_at ? new Date(sheet.last_synced_at).toLocaleString('en-GB', { timeZone: staff.brand.timezone }) : 'never'} · waiting {outbox!.pending} · failed {outbox!.failed} · written {outbox!.synced}</p>
            <p className="mt-1 text-xs">Share the workbook with: {saEmail ? <code className="select-all">{saEmail}</code> : <span className="text-muted">set GOOGLE_SERVICE_ACCOUNT_JSON on the server first</span>}</p>
            {sheet?.last_error && <p className="mt-1 text-xs text-bad">{sheet.last_error}</p>}
            {sheet?.status === 'verified' && <form action={syncSheetsNow} className="mt-3"><Button size="sm">Sync now</Button></form>}
          </div>
          <form action={connectSheetAction} className="grid gap-2">
            <Label hint="Create the workbook in your Google Drive, share it (Editor) with the service account email shown here, then paste its link.">Workbook link or ID<Input name="spreadsheet" required defaultValue={sheet?.spreadsheet_id ?? ''} /></Label>
            <Button variant="outline" className="w-fit">{sheet ? 'Reconnect and test' : 'Connect and test'}</Button>
          </form>
        </div>
      </Section>
    </>
  );
}
