import { requireStaff } from '@/core/auth';
import { ErpShell } from '@/components/erp/shell';

export const metadata = { title: { default: 'Madvert Overview', template: '%s · Madvert Overview' } };
export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const staff = await requireStaff();
  const nav = [{ group: 'Summary', items: [{ label: 'Business summary', href: '/dashboard' }, { label: 'Waiting for approval', href: '/dashboard#approvals' }, { label: 'Roadmap', href: '/dashboard#roadmap' }] }];
  return <ErpShell staff={staff} module="executive" title="Madvert Overview" tagline="Business summary" nav={nav}>{children}</ErpShell>;
}
