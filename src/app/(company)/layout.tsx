import { requireStaff } from '@/core/auth';
import { ErpShell } from '@/components/erp/shell';
import { COMPANY_LINKS } from '@/components/erp/modules';

export const metadata = { title: { default: 'Company', template: '%s · Madvert' } };

/** Pages that belong to the whole company rather than to one app. */
export default async function CompanyLayout({ children }: { children: React.ReactNode }) {
  const staff = await requireStaff();
  return <ErpShell staff={staff} module="company" title="Company" tagline="Brands and team, for every app" nav={[{ group: 'Company', items: COMPANY_LINKS }]}>{children}</ErpShell>;
}
