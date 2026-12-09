import { requireStaff } from '@/core/auth';
import { ErpShell } from '@/components/erp/shell';
import { ERP_MODULES } from '@/components/erp/modules';

export const metadata = { title: { default: 'Madvert ERP', template: '%s · Madvert ERP' } };
export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const staff = await requireStaff();
  const nav = [{ group: 'Departments', items: ERP_MODULES.filter((m) => m.status === 'live' && m.key !== 'executive').map((m) => ({ label: m.label, href: m.href })) },
    { group: 'Command Center', items: [{ label: 'Executive dashboard', href: '/dashboard' }, { label: 'Approval center', href: '/dashboard#approvals' }, { label: 'Roadmap', href: '/dashboard#roadmap' }] }];
  return <ErpShell staff={staff} module="executive" title="Madvert ERP" tagline="The Intelligent Commerce Operating System." nav={nav}>{children}</ErpShell>;
}
