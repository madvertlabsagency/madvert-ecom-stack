import { requireStaff, can } from '@/core/auth';
import { asUser } from '@/core/db';
import { todayIn, addDays } from '@/modules/profit/periods';
import { moneyAccounts, parties } from '@/modules/profit/queries';
import { Button, Card, CardBody, CardHeader, Input, Label, Notice, PageHeader, Select } from '@/components/ui';
import { Flash } from '@/components/profit/ui';
import { initializeFinance, saveOpeningBalances, saveOpeningPayable, setupBrand, setupOrganization } from '../actions';

export const metadata = { title: 'Setup' };

export default async function Setup({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireStaff();
  const orgs = await asUser(staff.userId, (tx) => tx`select o.id, o.name from core.organizations o order by o.name`);
  const manageable = await asUser(staff.userId, (tx) => tx`select o.id, o.name from core.organizations o where core.org_role(o.id) in ('owner', 'admin') order by o.name`);
  const brand = staff.brand;
  const finance = brand && can(brand.role, 'finance');
  const [settings] = brand && finance ? await asUser(staff.userId, (tx) => tx`select reporting_currency from profit.brand_settings where brand_id = ${brand.id}`) : [];
  const accounts = settings ? await asUser(staff.userId, (tx) => moneyAccounts(tx, brand!.id)) : [];
  const vendors = settings ? await asUser(staff.userId, (tx) => parties(tx, brand!.id, 'vendor')) : [];
  const [opening] = settings ? await asUser(staff.userId, (tx) => tx`select count(*)::int as n from profit.transactions where brand_id = ${brand!.id} and kind = 'opening_balance' and status = 'posted'`) : [];
  const today = todayIn(brand?.timezone ?? 'Asia/Karachi');

  const steps = [
    ['Organization', orgs.length > 0], ['Brand', Boolean(brand)], ['Books set up', Boolean(settings)], ['Opening balances', (opening?.n ?? 0) > 0],
  ] as const;

  return (
    <>
      <PageHeader title="Set up Madvert Profit" description="Four steps. Everything can be changed later except posted transactions, which are corrected by reversal." />
      <Flash sp={sp} />
      {sp.denied && <Notice tone="warn">Your role in {brand?.name} does not include finance. Ask an owner to give you the finance, admin or owner role.</Notice>}
      <ol className="mb-6 flex flex-wrap gap-2 text-xs">
        {steps.map(([l, done], i) => <li key={l} className={`rounded-full border px-3 py-1 font-semibold ${done ? 'border-ok text-ok' : 'border-line text-muted'}`}>{i + 1}. {l}{done ? ' ✓' : ''}</li>)}
      </ol>

      {orgs.length === 0 && (
        <Card className="mb-6"><CardHeader title="1. Create your organization" description="The company that owns your brands (for example Madvert Labs)." />
          <CardBody>
            {staff.isPlatformAdmin ? (
              <form action={setupOrganization} className="grid max-w-lg gap-3 sm:grid-cols-2">
                <Label>Name<Input name="name" required placeholder="Madvert Labs" /></Label>
                <Label>Short name<Input name="slug" required placeholder="madvert-labs" /></Label>
                <Button className="sm:col-span-2">Create organization</Button>
              </form>
            ) : <p className="text-sm text-muted">Ask a platform administrator to add you to an organization.</p>}
          </CardBody>
        </Card>
      )}

      {manageable.length > 0 && (
        <Card className="mb-6"><CardHeader title={brand ? 'Add another brand' : '2. Create your brand'} description="A brand is one business with its own books (Earthly Elementals, SewLoomCraft, Markhor Patches). Brands created here also appear in Madvert Track." />
          <CardBody>
            <form action={setupBrand} className="grid gap-3 sm:grid-cols-5">
              <Label>Organization<Select name="organization_id">{manageable.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</Select></Label>
              <Label>Brand name<Input name="name" required placeholder="Earthly Elementals" /></Label>
              <Label>Short name<Input name="slug" required placeholder="earthly-elementals" /></Label>
              <Label>Currency<Input name="currency" defaultValue="PKR" maxLength={3} /></Label>
              <Label>Time zone<Input name="timezone" defaultValue="Asia/Karachi" /></Label>
              <Button className="sm:col-span-5 sm:w-fit">Create brand and set up books</Button>
            </form>
          </CardBody>
        </Card>
      )}

      {brand && finance && !settings && (
        <Card className="mb-6"><CardHeader title={`3. Set up books for ${brand.name}`} description="Creates the standard chart of accounts (bank, cash, wallet, inventory, payables, sales, expenses) and the expense categories." />
          <CardBody><form action={initializeFinance}><Button>Set up books</Button></form></CardBody>
        </Card>
      )}

      {settings && (
        <>
          <Card className="mb-6"><CardHeader title="4. Opening balances" description="What the business had on the day before you start recording. Leave blank what doesn't apply; a negative bank balance means overdrawn." />
            <CardBody>
              <form action={saveOpeningBalances} className="grid gap-3 sm:grid-cols-3">
                <Label>Balances as of<Input type="date" name="date" defaultValue={addDays(today.slice(0, 8) + '01', -1)} required /></Label>
                {accounts.map((a) => <Label key={a.id}>{a.name}<Input name={`acct:${a.id}`} inputMode="decimal" placeholder="0" /></Label>)}
                <Label hint="Stock, raw materials and packaging at cost">Inventory value<Input name="inventory" inputMode="decimal" placeholder="0" /></Label>
                <Label hint="Equipment and other assets">Assets<Input name="assets" inputMode="decimal" placeholder="0" /></Label>
                <Button className="sm:col-span-3 sm:w-fit">Save opening balances</Button>
              </form>
            </CardBody>
          </Card>
          <Card className="mb-6"><CardHeader title="Opening supplier balances" description="Bills you already owed before starting. Add the vendor first in Suppliers & Vendors." />
            <CardBody>
              {vendors.length ? (
                <form action={saveOpeningPayable} className="grid gap-3 sm:grid-cols-5">
                  <Label>As of<Input type="date" name="date" defaultValue={addDays(today.slice(0, 8) + '01', -1)} required /></Label>
                  <Label>Vendor<Select name="vendorId">{vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</Select></Label>
                  <Label>Amount owed<Input name="amount" inputMode="decimal" required /></Label>
                  <Label>Bill number<Input name="reference" /></Label>
                  <Label>Due date<Input type="date" name="dueDate" /></Label>
                  <Button className="sm:col-span-5 sm:w-fit">Add opening balance</Button>
                </form>
              ) : <p className="text-sm text-muted">No vendors yet. <a className="text-electric" href="/profit/vendors">Add a vendor</a>.</p>}
            </CardBody>
          </Card>
          <Notice tone="ok">Setup is done when you have opening balances. Next: <a className="underline" href="/profit/money#owner">add owner capital</a>, <a className="underline" href="/profit/vendors">add suppliers</a>, <a className="underline" href="/profit/products">add product costs</a>, then record sales and expenses.</Notice>
        </>
      )}
    </>
  );
}
