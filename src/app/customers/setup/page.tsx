import { requireEngage } from '@/modules/engage/context';
import { Button, Notice, PageHeader } from '@/components/ui';
import { Flash, Section } from '@/components/engage/ui';
import { initializeAction, createDemoAction } from '../actions';

export const metadata = { title: 'Set up' };
export default async function Setup({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireEngage({ allowUninitialized: true });
  return (
    <>
      <PageHeader title="Set up Madvert Engage" description={`Brand: ${staff.brand.name}. Engage shares login, brands, team and the Shopify connection, and reads orders and deliveries from Madvert Track.`} />
      <Flash sp={sp} />
      {sp.denied && <Notice tone="bad">You do not have access to Customers for this brand.</Notice>}
      {staff.settings && <Notice tone="ok">Engage is already set up for this brand. <a className="font-semibold underline" href="/customers">Open the overview</a>.</Notice>}
      <Section title="Start with your real customers" description="Creates the customer workspace for this brand. Then run a sync: Engage builds one profile per customer from the Shopify orders Madvert Track has already imported, matching them by Shopify customer id, email or phone (never by name). Nothing is sent to customers; external messaging stays off.">
        <form action={initializeAction} className="p-5"><Button disabled={!staff.caps.configure || Boolean(staff.settings)}>Set up Engage for {staff.brand.name}</Button></form>
      </Section>
      <Section title="Explore the demo workspace" description="Fictional data only: 160+ customers with 18 months of orders for Shilajit resin, gummies and Moringa, VIPs, lapsed and new customers, wholesale accounts, consent records, opt-outs, a duplicate pair to review and 30+ support tickets (including two escalated health concerns). Contact details are non-contactable and nothing is ever synchronised or sent. If you are already in a demo brand, Engage is added to it; otherwise a separate demo brand is created.">
        <form action={createDemoAction} className="p-5"><Button variant="accent" disabled={!['owner', 'admin'].includes(staff.brand.role)}>Create the demo workspace</Button></form>
      </Section>
    </>
  );
}
