import { asUser } from '@/core/db';
import { requireFinance } from '@/modules/profit/context';
import { vendorBalances } from '@/modules/profit/reports';
import { Button, Empty, Input, Label, PageHeader, Select, Table, Td, Th } from '@/components/ui';
import { Flash, Money, Section } from '@/components/profit/ui';
import { createPartyAction } from '../actions';

export const metadata = { title: 'Suppliers & Vendors' };
const TYPES = [['raw_material', 'Raw material supplier'], ['finished_goods', 'Finished product supplier'], ['packaging', 'Packaging supplier'], ['manufacturing', 'Manufacturing vendor'],
  ['transport', 'Transport provider'], ['courier', 'Courier company'], ['influencer', 'Influencer'], ['creator', 'Creator'], ['employee', 'Employee'], ['freelancer', 'Freelancer'],
  ['agency', 'Marketing agency'], ['software', 'Software provider'], ['advertising', 'Advertising platform'], ['other', 'Other']];

export default async function Vendors({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireFinance();
  const cur = staff.settings.reporting_currency;
  const vendors = await asUser(staff.userId, (tx) => vendorBalances(tx, staff.brand.id));
  return (
    <>
      <PageHeader title="Suppliers & Vendors" description="Everyone you buy from or pay: suppliers, couriers, influencers, staff, agencies and software." />
      <Flash sp={sp} />
      <Section title="Add a vendor">
        <form action={createPartyAction} className="grid gap-3 p-5 md:grid-cols-4">
          <input type="hidden" name="kind" value="vendor" />
          <Label>Name<Input name="name" required /></Label>
          <Label>Type<Select name="vendorType">{TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Label>
          <Label>Contact person<Input name="contactName" /></Label>
          <Label>Phone<Input name="phone" /></Label>
          <Label>Email<Input name="email" type="email" /></Label>
          <Label hint="Days after the bill date">Payment terms<Input name="terms" inputMode="numeric" placeholder="e.g. 15" /></Label>
          <Label className="md:col-span-2">Address<Input name="address" /></Label>
          <Label className="md:col-span-3">Notes<Input name="notes" /></Label>
          <Button className="self-end md:w-fit">Add vendor</Button>
        </form>
      </Section>
      <Section title="Vendor directory">
        {vendors.length === 0 ? <Empty title="No vendors yet" /> : (
          <Table><thead><tr><Th>Vendor</Th><Th>Type</Th><Th className="text-right">Purchased</Th><Th className="text-right">Paid</Th><Th className="text-right">Owed</Th><Th className="text-right">Advance</Th><Th>Next due</Th></tr></thead>
            <tbody>{vendors.map((v) => (
              <tr key={v.id}><Td><a className="font-semibold text-electric" href={`/profit/vendors/${v.id}`}>{v.name}</a></Td><Td>{TYPES.find((t) => t[0] === v.type)?.[1] ?? v.type}</Td>
                <Td className="text-right"><Money v={v.purchased} cur={cur} /></Td><Td className="text-right"><Money v={v.paid} cur={cur} /></Td><Td className="text-right font-bold"><Money v={v.outstanding} cur={cur} /></Td>
                <Td className="text-right">{v.advances ? <Money v={v.advances} cur={cur} /> : '–'}</Td><Td>{v.nextDue ?? '–'}</Td></tr>
            ))}</tbody></Table>
        )}
      </Section>
    </>
  );
}
