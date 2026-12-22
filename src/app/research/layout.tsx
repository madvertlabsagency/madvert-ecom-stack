import { requireStaff } from '@/core/auth';
import { asUser } from '@/core/db';
import { ErpShell } from '@/components/erp/shell';
import { RESEARCH_NAV, QUICK_ACTIONS } from './nav';
import { DEMO_NOTICE } from '@/modules/research/demo';

export const metadata = { title: { default: 'Madvert Research', template: '%s · Madvert Research' } };

export default async function ResearchLayout({ children }: { children: React.ReactNode }) {
  const staff = await requireStaff();
  const [st] = staff.brand ? await asUser(staff.userId, (tx) => tx`select is_demo from research.settings where brand_id = ${staff.brand!.id}`) : [];
  return (
    <ErpShell staff={staff} module="research" title="Madvert Research" tagline="Discover. Validate. Differentiate." nav={RESEARCH_NAV} quick={QUICK_ACTIONS}
      search={{ action: '/research/opportunities', placeholder: 'Search opportunities, categories, codes' }}
      banner={st?.is_demo ? <div className="bg-fuchsia-600 px-4 py-1.5 text-center text-xs font-semibold text-white">{DEMO_NOTICE}</div> : null}>
      {children}
      <p className="mt-10 text-center text-[11px] text-muted print:hidden">Madvert Research · A Product by Madvert Labs</p>
    </ErpShell>
  );
}
