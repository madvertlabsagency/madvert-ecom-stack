import { requireResearch } from '@/modules/research/context';
import { Button, Notice, PageHeader } from '@/components/ui';
import { Flash, Section } from '@/components/research/ui';
import { initializeAction, createDemoAction } from '../actions';

export const metadata = { title: 'Set up' };
export default async function Setup({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireResearch({ allowUninitialized: true });
  return (
    <>
      <PageHeader title="Set up Madvert Research" description={`Brand: ${staff.brand.name}. Research shares login, brands, team, products (Madvert Profit), suppliers (Madvert Supply) and marketing (Madvert Growth) with the rest of the ERP.`} />
      <Flash sp={sp} />
      {sp.denied && <Notice tone="bad">You do not have access to Research for this brand.</Notice>}
      {staff.settings && <Notice tone="ok">Research is already set up for this brand. <a className="font-semibold underline" href="/research">Open the command center</a>.</Notice>}
      <Section title="Start with your real research" description="Creates an empty research workspace: the source registry (with each platform's real API availability), five starter market profiles with no data in them, default scoring weights and schedules. Nothing is connected and no findings are created.">
        <form action={initializeAction} className="p-5"><Button disabled={!staff.caps.configure || Boolean(staff.settings)}>Set up Research for {staff.brand.name}</Button></form>
      </Section>
      <Section title="Explore the demo workspace" description="Fictional data only: 15 product opportunities (strong, weak, rejected and insufficient-evidence examples), 10 fictional competitors with price history, 30 reviews, 10 ads, 5 market comparisons, 5 supplier candidates and 3 complete validations. If you are already in a demo brand, Research is added to it; otherwise a separate demo brand is created with Profit, Supply and Growth demo data.">
        <form action={createDemoAction} className="p-5"><Button variant="accent" disabled={!['owner', 'admin'].includes(staff.brand.role)}>Create the demo workspace</Button></form>
      </Section>
    </>
  );
}
