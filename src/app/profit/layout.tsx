import { requireStaff } from '@/core/auth';
import { ErpShell } from '@/components/erp/shell';
import { PROFIT_NAV, QUICK_ACTIONS } from './nav';

export const metadata = { title: { default: 'Madvert Profit', template: '%s · Madvert Profit' } };

export default async function ProfitLayout({ children }: { children: React.ReactNode }) {
  const staff = await requireStaff();
  return (
    <ErpShell staff={staff} module="finance" title="Madvert Profit" tagline="Financial intelligence for modern eCommerce" nav={PROFIT_NAV} quick={QUICK_ACTIONS}
      search={{ action: '/profit/transactions', placeholder: 'Search transactions, vendors, references' }}>
      {children}
    </ErpShell>
  );
}
