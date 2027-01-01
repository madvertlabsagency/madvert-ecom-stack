import { requireLens } from '@/modules/lens/context';
import { LensShell } from '@/components/lens/shell';
import { PlatformLogo } from '@/components/erp/logos';
import { LENS_NAV } from './nav';

export const metadata = { title: { default: 'Madvert Analytics', template: '%s · Madvert Analytics' }, icons: { icon: '/brand/madvert-analytics.svg' } };
export default async function LensLayout({ children }: { children: React.ReactNode }) {
  const st = await requireLens();
  // A page somebody may not use is not offered to them.
  const hide = new Set([...(st.caps.admin ? [] : ['/lens/team', '/lens/projects']), ...(st.caps.configure ? [] : ['/lens/connect', '/lens/settings'])]);
  const nav = LENS_NAV.map((g) => ({ ...g, items: g.items.filter((i) => !hide.has(i.href)) })).filter((g) => g.items.length);
  return (
    <LensShell nav={nav} projects={st.projects} project={st.brand} email={st.email} otherApps={st.otherApps}>
      {children}
      <p className="mt-10 flex items-center justify-center gap-2 text-[11px] text-muted print:hidden">Madvert Analytics. Powered by <PlatformLogo className="h-4" /></p>
    </LensShell>
  );
}
