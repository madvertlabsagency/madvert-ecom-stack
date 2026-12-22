import { requireStaff } from '@/core/auth';
import { asUser } from '@/core/db';
import { ErpShell } from '@/components/erp/shell';
import { GROWTH_NAV, QUICK_ACTIONS } from './nav';
import { DEMO_NOTICE } from '@/modules/growth/demo';

export const metadata = { title: { default: 'Madvert Growth', template: '%s · Madvert Growth' } };

export default async function GrowthLayout({ children }: { children: React.ReactNode }) {
  const staff = await requireStaff();
  const [st] = staff.brand ? await asUser(staff.userId, (tx) => tx`select is_demo from growth.settings where brand_id = ${staff.brand!.id}`) : [];
  return (
    <ErpShell staff={staff} module="marketing" title="Madvert Growth" tagline="Intelligence Behind Profitable Growth." nav={GROWTH_NAV} quick={QUICK_ACTIONS}
      search={{ action: '/marketing/creatives', placeholder: 'Search creatives, hooks, angles, tags' }}
      banner={st?.is_demo ? <div className="bg-fuchsia-600 px-4 py-1.5 text-center text-xs font-semibold text-white">{DEMO_NOTICE}</div> : null}>
      {children}
      <p className="mt-10 text-center text-[11px] text-muted print:hidden">Madvert Growth · A Product by Madvert Labs</p>
    </ErpShell>
  );
}
