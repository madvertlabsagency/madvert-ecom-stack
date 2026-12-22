import { requireGrowth } from '@/modules/growth/context';
import { Button, Notice, PageHeader } from '@/components/ui';
import { Flash, Section } from '@/components/growth/ui';
import { initializeAction, createDemoAction } from '../actions';

export const metadata = { title: 'Set up' };
export default async function Setup({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireGrowth({ allowUninitialized: true });
  return (
    <>
      <PageHeader title="Set up Madvert Growth" description={`Brand: ${staff.brand.name}. Growth shares login, brands, team, products (Madvert Profit), stock (Madvert Supply) and deliveries (Madvert Track).`} />
      <Flash sp={sp} />
      {sp.denied && <Notice tone="bad">You do not have access to Marketing for this brand.</Notice>}
      {staff.settings && <Notice tone="ok">Growth is already set up for this brand. <a className="font-semibold underline" href="/marketing">Open the command center</a>.</Notice>}
      <Section title="Start with your real data" description="Creates an empty marketing workspace for this brand. Nothing is connected yet: you then connect a Meta ad account (read-only) or import a CSV, and Growth reads orders, costs and stock from the other departments.">
        <form action={initializeAction} className="p-5"><Button disabled={!staff.caps.configure || Boolean(staff.settings)}>Set up Growth for {staff.brand.name}</Button></form>
      </Section>
      <Section title="Explore the demo workspace" description="Fictional data only: 90 days of Meta and Google campaigns (Shilajit Resin Acquisition, Shilajit Gummies UGC, Moringa Product Launch, Wellness Product Bundles, Website Retargeting, a UAE test), 22 creatives, experiments, a launch plan and the six teaching scenarios (strong ROAS but weak profit, a winner without stock, creative fatigue, RTO turning profit negative, email improving contribution, not enough data). If you are in the Supply demo brand, Growth is added to it; otherwise a separate demo brand is created with Profit and Supply demo data.">
        <form action={createDemoAction} className="p-5"><Button variant="accent" disabled={!['owner', 'admin'].includes(staff.brand.role)}>Create the demo workspace</Button></form>
      </Section>
    </>
  );
}
