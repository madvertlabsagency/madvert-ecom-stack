import * as React from 'react';
import { LayoutGrid } from 'lucide-react';
import type { Staff } from '@/core/auth';
import { CommandPalette, SidebarToggle, ThemeToggle, AutoSubmitSelect } from '@/components/admin/client';
import { AppIcon } from './app-icon';
import { COMPANY_LINKS, LIVE_APPS } from './modules';
import { switchBrandAction } from './brand-switch';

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
  const signOut = <form action="/auth/signout" method="post"><button className="whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs text-muted" title={staff.email}>Sign out</button></form>;
  return (
    <div data-app={module} className="min-h-screen lg:grid lg:grid-cols-[232px_1fr] [[data-sidebar-collapsed]_&]:lg:grid-cols-[0_1fr]">
      <aside className="hidden overflow-y-auto border-r border-white/10 bg-navy text-slate-300 lg:sticky lg:top-0 lg:block lg:h-screen [[data-sidebar-collapsed]_&]:lg:hidden">
        <a href={home} className="flex items-center gap-3 px-4 pb-4 pt-5">
          <AppIcon app={module} />
          <span className="min-w-0">
            <span className="block text-base font-extrabold leading-tight text-white">{title}</span>
            <span className="block text-[11px] leading-snug text-slate-400">{tagline}</span>
          </span>
        </a>
        <nav aria-label="Main" className="px-3 pb-8">
          {nav.map((g) => (
            <div key={g.group} className="mb-4">
              <p className="px-2 pb-1 text-[10px] font-bold uppercase tracking-widest text-slate-400">{g.group}</p>
              {g.items.map((i) => <a key={i.href} href={i.href} className="block rounded-md px-2 py-1.5 text-[13px] hover:bg-white/10 hover:text-white">{i.label}</a>)}
            </div>
          ))}
        </nav>
      </aside>
      <div className="min-w-0">
        <header className="sticky top-0 z-30 flex flex-wrap items-center gap-2 border-b border-line border-t-4 border-t-(--app-accent) bg-surface/95 px-4 py-2.5 backdrop-blur print:hidden">
          <a href={home} className="flex min-w-0 grow items-center gap-2 text-sm font-extrabold lg:hidden"><AppIcon app={module} className="size-7 rounded-lg" /><span className="truncate">{title}</span></a>
          <span className="hidden lg:block"><SidebarToggle /></span>
          <details className="lg:hidden">
            <summary className="cursor-pointer rounded-lg border border-line px-2.5 py-1.5 text-xs font-semibold">Menu</summary>
            <nav aria-label="App menu" className="absolute left-2 right-2 mt-2 max-h-[70vh] overflow-y-auto rounded-xl border border-line bg-surface p-3 shadow-xl">
              {own.map((i) => <a key={i.href + i.group} href={i.href} className="block rounded px-2 py-2 text-sm">{i.label}</a>)}
              <div className="mt-2 flex items-center justify-between border-t border-line pt-3"><ThemeToggle />{signOut}</div>
            </nav>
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
