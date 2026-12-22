import { requireSupply } from '@/modules/supply/context';
import { Button, Notice, PageHeader } from '@/components/ui';
import { Flash, Section } from '@/components/supply/ui';
import { initializeAction, createDemoAction } from '../actions';

export const metadata = { title: 'Set up' };
export default async function Setup({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireSupply({ allowUninitialized: true });
  return (
    <>
      <PageHeader title="Set up Madvert Supply" description={`Brand: ${staff.brand.name}. Supply shares login, brands and team with Madvert Track and Madvert Profit.`} />
      <Flash sp={sp} />
      {sp.denied && <Notice tone="bad">You do not have access to Supply for this brand.</Notice>}
      {staff.settings && <Notice tone="ok">Supply is already set up for this brand. <a className="font-semibold underline" href="/supply">Open the dashboard</a>.</Notice>}
      <Section title="Start with your real data" description="Creates an empty Supply workspace for this brand. Add warehouses, items, suppliers and opening stock from Settings, Inventory and Suppliers.">
        <form action={initializeAction} className="p-5"><Button disabled={!staff.caps.configure || Boolean(staff.settings)}>Set up Supply for {staff.brand.name}</Button></form>
      </Section>
      <Section title="Explore the demo workspace" description="Creates a separate brand, “Earthly Elementals — Supply Demo”, filled with fictional sample data: Karachi and Chitral stock, a planned UAE warehouse, Jahangeer Bhai and eight demo suppliers, purchase orders in every state, 120 days of sample sales. It is never connected to Shopify and can be reset.">
        <form action={createDemoAction} className="p-5"><Button variant="accent" disabled={!['owner', 'admin'].includes(staff.brand.role)}>Create the demo workspace</Button></form>
      </Section>
    </>
  );
}
