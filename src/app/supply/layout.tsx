import { requireStaff } from '@/core/auth';
import { asUser } from '@/core/db';
import { ErpShell } from '@/components/erp/shell';
import { SUPPLY_NAV, QUICK_ACTIONS } from './nav';
import { DEMO_NOTICE } from '@/modules/supply/demo';

export const metadata = { title: { default: 'Madvert Supply', template: '%s · Madvert Supply' } };

export default async function SupplyLayout({ children }: { children: React.ReactNode }) {
  const staff = await requireStaff();
  const [st] = staff.brand ? await asUser(staff.userId, (tx) => tx`select is_demo from supply.settings where brand_id = ${staff.brand!.id}`) : [];
  return (
    <ErpShell staff={staff} module="supply" title="Madvert Supply" tagline="From Raw Material to Ready-to-Sell." nav={SUPPLY_NAV} quick={QUICK_ACTIONS}
      search={{ action: '/supply/inventory', placeholder: 'Search SKUs, materials, products' }}
      banner={st?.is_demo ? <div className="bg-fuchsia-600 px-4 py-1.5 text-center text-xs font-semibold text-white">{DEMO_NOTICE}</div> : null}>
      {children}
    </ErpShell>
  );
}
