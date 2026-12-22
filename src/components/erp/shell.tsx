import * as React from 'react';
import { LayoutGrid } from 'lucide-react';
import type { Staff } from '@/core/auth';
import { CommandPalette, SidebarToggle, ThemeToggle, AutoSubmitSelect } from '@/components/admin/client';
import { AppIcon } from './app-icon';
import { COMPANY_LINKS, LIVE_APPS } from './modules';
import { switchBrandAction } from './brand-switch';
import { BrandMark, PlatformLogo } from './logos';
import { NavLinks } from './nav-links';

export interface NavGroup { group: string; items: { label: string; href: string }[] }

/**
 * The shared frame of every Madvert app. Each app shows only its own name, colour and menu; the other apps are one
 * tap away under "All apps" (and in the command palette). Brand selector, search, theme and sign-out are common.
 */
export function ErpShell({ staff, module, title, tagline, nav, quick = [], search, actions, banner, children }: {
  staff: Staff; module: string; title: string; tagline: string; nav: NavGroup[]; quick?: { label: string; href: string }[];
  search?: { action: string; placeholder: string }; actions?: React.ReactNode; banner?: React.ReactNode; children: React.ReactNode;
}) {
  const home = LIVE_APPS.find((m) => m.key === module)?.href ?? '/apps';
  const own = [...nav.flatMap((g) => g.items.map((i) => ({ ...i, group: g.group }))), ...quick.map((q) => ({ ...q, group: 'Quick actions' }))];
  const items = [...own, { label: 'All apps', href: '/apps', group: 'Apps' }, ...LIVE_APPS.filter((m) => m.key !== module).map((m) => ({ label: m.name, href: m.href, group: 'Apps' })), ...COMPANY_LINKS.map((c) => ({ ...c, group: 'Company' }))];
  const brand = staff.brand?.name;
  const signOut = <form action="/auth/signout" method="post"><button className="whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs text-muted" title={staff.email}>Sign out</button></form>;
  return (
    <div data-app={module} className="app-bg min-h-screen lg:grid lg:grid-cols-[256px_1fr] [[data-sidebar-collapsed]_&]:lg:grid-cols-[0_1fr]">
      <aside className="side hidden overflow-y-auto border-r border-line lg:sticky lg:top-0 lg:flex lg:h-screen lg:flex-col [[data-sidebar-collapsed]_&]:lg:hidden">
        {brand && <div className="flex items-center gap-2.5 px-4 pt-5">
          <BrandMark name={brand} /><span className="min-w-0 truncate text-sm font-extrabold tracking-tight">{brand}</span>
        </div>}
        <a href={home} className="fill-accent mx-3 mb-3 mt-4 flex items-center gap-3 rounded-2xl p-3 shadow-card">
          <AppIcon app={module} className="bg-white/20 bg-none shadow-none" />
          <span className="min-w-0">
            <span className="block text-[15px] font-extrabold leading-tight">{title}</span>
            <span className="block text-[11px] leading-snug text-white/90">{tagline}</span>
          </span>
        </a>
        <NavLinks nav={nav} home={home} label="Main" className="px-3 pb-6" />
        <div className="mt-auto flex items-center justify-center gap-2 border-t border-line px-4 py-4"><span className="text-[10px] font-semibold text-muted">Powered by</span><PlatformLogo className="h-5" /></div>
      </aside>
      <div className="min-w-0">
        <header className="sticky top-0 z-30 flex flex-wrap items-center gap-2 border-b border-line bg-surface/85 px-4 py-2.5 shadow-[0_8px_24px_-20px_rgb(30_41_82/.5)] backdrop-blur-lg print:hidden">
          <a href={home} className="flex min-w-0 grow items-center gap-2 text-sm font-extrabold lg:hidden">{brand && <BrandMark name={brand} className="size-7" />}<AppIcon app={module} className="size-7 rounded-lg" /><span className="truncate">{title}</span></a>
          <span className="hidden lg:block"><SidebarToggle /></span>
          <details className="lg:hidden">
            <summary className="cursor-pointer rounded-lg border border-line px-2.5 py-1.5 text-xs font-semibold">Menu</summary>
            <div className="side absolute left-2 right-2 mt-2 max-h-[70vh] overflow-y-auto rounded-2xl border border-line p-3 shadow-xl">
              <NavLinks nav={quick.length ? [...nav, { group: 'Quick actions', items: quick }] : nav} home={home} label="Sections" />
              <div className="mt-2 flex items-center justify-between border-t border-line pt-3"><ThemeToggle />{signOut}</div>
            </div>
          </details>
          <a href="/apps" className="flex items-center gap-1.5 rounded-lg border border-line px-2.5 py-1.5 text-xs font-semibold hover:bg-canvas"><LayoutGrid aria-hidden className="size-3.5" />All apps</a>
          {staff.brands.length > 0 && (
            <form action={switchBrandAction}>
              <label className="sr-only" htmlFor="brand-switch">Brand</label>
              <AutoSubmitSelect id="brand-switch" name="brand" defaultValue={staff.brand?.id} className="h-8 max-w-36 rounded-lg border border-line bg-surface px-2 text-xs font-semibold sm:max-w-52">
                {staff.brands.map((b) => <option key={b.id} value={b.id}>{b.name} ({b.organization_name})</option>)}
              </AutoSubmitSelect>
            </form>
          )}
          {search && <form action={search.action} className="min-w-24 flex-1">
            <label className="sr-only" htmlFor="global-search">Search</label>
            <input id="global-search" name="q" placeholder={search.placeholder} className="h-8 w-full max-w-md rounded-lg border border-line bg-canvas px-3 text-xs outline-none" />
          </form>}
          {!search && <div className="flex-1" />}
          <CommandPalette items={items} />
          {actions}
          <div className="hidden items-center lg:flex"><ThemeToggle />{signOut}</div>
        </header>
        {banner}
        <main className="mx-auto max-w-[1400px] p-4 md:p-6">{children}</main>
      </div>
    </div>
  );
}
