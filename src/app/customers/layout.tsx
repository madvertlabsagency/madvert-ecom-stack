import { requireStaff } from '@/core/auth';
import { asUser } from '@/core/db';
import { ErpShell } from '@/components/erp/shell';
import { ENGAGE_NAV, QUICK_ACTIONS } from './nav';
import { DEMO_NOTICE } from '@/modules/engage/demo';

export const metadata = { title: { default: 'Madvert Engage', template: '%s · Madvert Engage' } };

export default async function EngageLayout({ children }: { children: React.ReactNode }) {
  const staff = await requireStaff();
  const [st] = staff.brand ? await asUser(staff.userId, (tx) => tx`select is_demo, automation_emergency_stop from engage.settings where brand_id = ${staff.brand!.id}`) : [];
  return (
    <ErpShell staff={staff} module="customers" title="Madvert Engage" tagline="Turn Customers Into Relationships." nav={ENGAGE_NAV} quick={QUICK_ACTIONS}
      search={{ action: '/customers/list', placeholder: 'Search customers by name, code, city, tag or order number' }}
      banner={<>{st?.is_demo ? <div className="bg-fuchsia-600 px-4 py-1.5 text-center text-xs font-semibold text-white">{DEMO_NOTICE}</div> : null}
        {st?.automation_emergency_stop ? <div className="bg-red-600 px-4 py-1.5 text-center text-xs font-semibold text-white">Emergency stop is on: no customer automation may run.</div> : null}</>}>
      {children}
      <p className="mt-10 text-center text-[11px] text-muted print:hidden">Madvert Engage · A Product by Madvert Labs</p>
    </ErpShell>
  );
}
