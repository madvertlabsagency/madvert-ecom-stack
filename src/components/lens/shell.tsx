import * as React from 'react';
import { Building2, LayoutGrid, LogOut, Search } from 'lucide-react';
import { AutoSubmitSelect, CommandPalette, SidebarToggle, ThemeToggle } from '@/components/admin/client';
import { BrandMark, PlatformLogo } from '@/components/erp/logos';
import type { Project } from '@/modules/lens/context';
import type { LensNav } from '@/app/lens/nav';
import { switchProjectAction } from '@/app/lens/actions';
import { AnalyticsLogo, AnalyticsMark } from './logo';
import { In, LensNavLinks, MobileMenu } from './sidebar';

/** The frame of Madvert Analytics: frosted side menu, project switcher, search. People who only have this app see no other. */
export function LensShell({ nav, agency, projects, project, email, otherApps, children }: { nav: LensNav[]; agency: LensNav[] | null; projects: Project[]; project: Project; email: string; otherApps: boolean; children: React.ReactNode }) {
  const side = (id: string, label: string) => <><In agency>{agency && <><div className="lens-side-card flex items-center gap-2"><span className="lens-ico !size-7"><Building2 aria-hidden className="size-4" /></span><span className="min-w-0"><span className="block truncate text-[13px] font-bold">Agency view</span><span className="block truncate text-[11px] text-muted">{project.organization_name}</span></span></div><LensNavLinks nav={agency} label={label} /></>}</In>
    <In agency={false}>{agency && <a href="/lens/agency" className="lens-pill mb-2 w-full justify-center"><Building2 aria-hidden className="size-4" />Agency view</a>}{switcher(id)}<LensNavLinks nav={nav} label={label} /></In></>;
  const switcher = (id: string) => (
    <form action={switchProjectAction} className="lens-side-card flex items-center gap-2">
      <BrandMark name={project.name} className="size-7" />
      <label htmlFor={id} className="sr-only">Project</label>
      {projects.length > 1
        ? <AutoSubmitSelect id={id} name="brand" defaultValue={project.id} key={project.id} className="lens-switch">{projects.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</AutoSubmitSelect>
        : <span className="min-w-0 truncate text-[13px] font-bold">{project.name}</span>}
    </form>
  );
  const signOut = <form action="/auth/signout" method="post"><button className="lens-icon-btn" title={`Sign out ${email}`} aria-label="Sign out"><LogOut aria-hidden className="size-4" /></button></form>;
  const items = [...nav.flatMap((g) => g.items.map((i) => ({ label: i.label, href: i.href, group: g.group }))), { label: 'Likely competitor winners', href: '/lens/discover?tier=winner', group: 'Shortcut' }, { label: 'Write a brief', href: '/lens/briefs/new', group: 'Shortcut' }, { label: 'Add competitors', href: '/lens/competitors/add', group: 'Shortcut' }];
  return (
    <div data-app="lens" className="app-bg min-h-screen lg:grid lg:grid-cols-[225px_1fr] [[data-sidebar-collapsed]_&]:lg:grid-cols-[0_1fr]">
      <aside className="lens-side hidden lg:sticky lg:top-0 lg:flex lg:h-screen lg:flex-col [[data-sidebar-collapsed]_&]:lg:hidden print:!hidden">
        <a href="/lens" className="lens-side-card mb-2 block"><AnalyticsLogo /></a>
        <div className="-mx-3 min-h-0 flex-1 overflow-y-auto px-3 pb-3">{side('project-side', 'Main')}</div>
        <div className="flex items-center justify-center gap-1.5 pt-3"><span className="text-[10px] font-semibold text-muted">Powered by</span><PlatformLogo className="h-4" /></div>
      </aside>
      <div className="min-w-0">
        <header className="lens-top print:hidden">
          <a href="/lens" className="flex min-w-0 grow items-center gap-2 text-sm font-extrabold lg:hidden"><AnalyticsMark className="size-8" /><span className="truncate">Madvert Analytics</span></a>
          <span className="hidden lg:block"><SidebarToggle /></span>
          <In agency={false}><form action="/lens/discover" className="lens-search max-lg:order-last max-lg:w-full"><Search aria-hidden className="size-4 shrink-0 text-muted" /><label className="sr-only" htmlFor="lens-search">Search ads</label><input id="lens-search" name="q" placeholder="Search ads, scripts, products or creators" /></form></In>
          <In agency><span className="lens-pill lens-pill-on max-lg:order-last"><Building2 aria-hidden className="size-4" />Agency view</span></In>
          <span className="hidden grow lg:block" />
          <CommandPalette items={items} shipments={false} />
          {otherApps && <a href="/apps" className="lens-pill max-sm:!hidden"><LayoutGrid aria-hidden className="size-3.5" />All apps</a>}
          <span className="hidden items-center gap-2 lg:flex"><ThemeToggle />{signOut}</span>
          <MobileMenu>{side('project-mobile', 'Sections')}<div className="mt-3 flex items-center justify-between border-t border-line pt-3"><ThemeToggle />{otherApps && <a href="/apps" className="lens-pill">All apps</a>}{signOut}</div></MobileMenu>
        </header>
        <main className="mx-auto max-w-[1440px] p-4 md:p-6">{children}</main>
      </div>
    </div>
  );
}
