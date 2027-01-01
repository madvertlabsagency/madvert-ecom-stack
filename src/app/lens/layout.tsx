import { requireStaff } from '@/core/auth';
import { ErpShell } from '@/components/erp/shell';
import { PlatformLogo } from '@/components/erp/logos';
import { LENS_NAV } from './nav';

export const metadata = { title: { default: 'Madvert Lens', template: '%s · Madvert Lens' } };
export default async function LensLayout({ children }: { children: React.ReactNode }) {
  const staff = await requireStaff();
  return (
    <ErpShell staff={staff} module="lens" title="Madvert Lens" tagline="by Madvert Labs" nav={LENS_NAV} search={{ action: '/lens/discover', placeholder: 'Search competitor ads, products, hooks' }}
      quick={[{ label: 'Find likely winners', href: '/lens/discover?tier=winner' }, { label: 'Add a brand', href: '/lens/competitors#add' }, { label: 'New board', href: '/lens/boards#new' }]}>
      {children}
      <p className="mt-10 flex items-center justify-center gap-2 text-[11px] text-muted print:hidden">Madvert Lens <span aria-hidden>·</span> <PlatformLogo className="h-4" /></p>
    </ErpShell>
  );
}
