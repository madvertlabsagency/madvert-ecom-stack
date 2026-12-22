import { asUser } from '@/core/db';
import { requireFinance } from '@/modules/profit/context';
import { Badge, Button, Input, Label, PageHeader, Select, Table, Td, Th } from '@/components/ui';
import { Flash, Section } from '@/components/profit/ui';
import type { CostEstimates } from '@/modules/profit/estimate';
import { minorToDecimal } from '@/modules/profit/money';
import { closeBooksAction, saveCostEstimates, saveFinanceSettings } from '../actions';

export const metadata = { title: 'Accounts & periods' };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export default async function Settings({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireFinance();
  const [accounts, cats, logs, [s]] = await asUser(staff.userId, async (tx) => [
    await tx`select code, name, type, report_group, system_key from profit.accounts where brand_id = ${staff.brand.id} order by code`,
    await tx`select c.name, c.section, c.treatment, a.code, a.name as account from profit.categories c join profit.accounts a on a.id = c.account_id where c.brand_id = ${staff.brand.id} order by c.section, c.name`,
    await tx`select l.created_at, l.action, l.details, p.email from core.audit_logs l left join core.profiles p on p.id = l.actor_user_id where l.brand_id = ${staff.brand.id} and l.action like 'profit.%' order by l.created_at desc limit 100`,
    await tx`select ai_monthly_budget_minor, cost_estimates from profit.brand_settings where brand_id = ${staff.brand.id}`,
  ] as const);
  const est = (s?.cost_estimates ?? {}) as CostEstimates;
  const m = (v?: number | null) => (v ? minorToDecimal(v, staff.settings.reporting_currency) : '');
  const advanced = staff.settings.advanced_mode || sp.advanced === '1';
  return (
    <>
      <PageHeader title="Accounts, periods and settings" description="Everyday use never needs this page. It is here for closing months and for your accountant." />
      <Flash sp={sp} />
      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Settings">
          <form action={saveFinanceSettings} className="grid gap-3 p-5 sm:grid-cols-2">
            <Label>Financial year starts in<Select name="fy" defaultValue={String(staff.settings.fiscal_year_start_month)}>{MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</Select></Label>
            <Label>Reporting currency<Input value={staff.settings.reporting_currency} disabled /></Label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="advanced" defaultChecked={staff.settings.advanced_mode} /> Accountant view (show chart of accounts)</label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="ai" defaultChecked={staff.settings.ai_enabled} /> Use AI to read receipts</label>
            <Label hint="AI stops when this is reached. Empty means AI is not used.">Monthly AI budget (USD)<Input name="aiBudget" inputMode="decimal" defaultValue={s?.ai_monthly_budget_minor ? String(Number(s.ai_monthly_budget_minor) / 100) : ''} /></Label>
            <Button className="self-end sm:w-fit">Save</Button>
          </form>
        </Section>
        <Section title="Typical costs" description="Used only for the estimate on the dashboard until the real amounts are recorded. Never posted to the books.">
          <form action={saveCostEstimates} className="grid gap-3 p-5 sm:grid-cols-2">
            <Label>Courier per parcel, lowest<Input name="courierLow" inputMode="decimal" defaultValue={m(est.courierLowMinor)} /></Label>
            <Label>Courier per parcel, highest<Input name="courierHigh" inputMode="decimal" defaultValue={m(est.courierHighMinor)} /></Label>
            <Label>Meta Ads per order<Input name="adsPerOrder" inputMode="decimal" defaultValue={m(est.adsPerOrderMinor)} /></Label>
            <Label>Tax on ads, %<Input name="adTaxPct" inputMode="decimal" defaultValue={est.adTaxBp ? String(est.adTaxBp / 100) : ''} /></Label>
            <Label>Tools and subscriptions per month<Input name="toolsMonthly" inputMode="decimal" defaultValue={m(est.toolsMonthlyMinor)} /></Label>
            <Label>Team per month<Input name="teamMonthly" inputMode="decimal" defaultValue={m(est.teamMonthlyMinor)} /></Label>
            <Button className="sm:w-fit">Save typical costs</Button>
          </form>
        </Section>
        <Section title="Close the books" description={staff.settings.books_locked_through ? `Closed through ${staff.settings.books_locked_through}. Nothing can be recorded on or before that date.` : 'No period is closed yet.'}>
          <form action={closeBooksAction} className="grid gap-3 p-5 sm:grid-cols-3">
            <Label>Close through<Input type="date" name="through" required /></Label>
            <Label className="sm:col-span-2">Reason<Input name="reason" placeholder="November reviewed and reconciled" /></Label>
            <Button className="sm:w-fit">Close period</Button>
          </form>
          {staff.settings.books_locked_through && (
            <form action={closeBooksAction} className="flex flex-wrap items-end gap-3 border-t border-line p-5">
              <input type="hidden" name="reopen" value="1" />
              <Label hint="Leave empty to reopen everything">Reopen: keep closed through<Input type="date" name="through" /></Label>
              <Label>Reason (required)<Input name="reason" required /></Label>
              <Button variant="outline">Reopen</Button>
            </form>
          )}
        </Section>
      </div>
      {advanced ? (
        <div className="grid gap-6 xl:grid-cols-2">
          <Section title="Chart of accounts">
            <Table><thead><tr><Th>Code</Th><Th>Account</Th><Th>Type</Th><Th>Report line</Th></tr></thead>
              <tbody>{accounts.map((a) => <tr key={a.code}><Td>{a.code}</Td><Td>{a.name}</Td><Td>{a.type}</Td><Td className="text-xs">{a.report_group}</Td></tr>)}</tbody></Table>
          </Section>
          <Section title="Categories and how they are recorded">
            <Table><thead><tr><Th>Category</Th><Th>Treatment</Th><Th>Account</Th></tr></thead>
              <tbody>{cats.map((c) => <tr key={c.name + c.code}><Td>{c.name}<div className="text-[11px] text-muted">{c.section}</div></Td><Td><Badge tone={c.treatment === 'expense' ? 'neutral' : 'info'}>{c.treatment}</Badge></Td><Td>{c.code} {c.account}</Td></tr>)}</tbody></Table>
          </Section>
        </div>
      ) : <p className="mb-6 text-xs text-muted"><a className="text-electric" href="/profit/settings?advanced=1">Show the chart of accounts</a></p>}
      <Section title="Finance audit log" description="Every finance action, who did it and when. Entries cannot be edited or deleted.">
        <Table><thead><tr><Th>When</Th><Th>Who</Th><Th>Action</Th><Th>Details</Th></tr></thead>
          <tbody>{logs.map((l, i) => <tr key={i}><Td className="whitespace-nowrap text-xs">{new Date(l.created_at).toLocaleString('en-GB', { timeZone: staff.brand.timezone })}</Td><Td className="text-xs">{l.email ?? 'system'}</Td><Td className="text-xs">{l.action.replace('profit.', '')}</Td><Td className="max-w-md truncate text-xs text-muted">{JSON.stringify(l.details)}</Td></tr>)}</tbody></Table>
      </Section>
    </>
  );
}
