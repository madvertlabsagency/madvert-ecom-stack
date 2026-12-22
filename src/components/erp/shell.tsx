import * as React from 'react';
import type { Staff } from '@/core/auth';
import { CommandPalette, SidebarToggle, ThemeToggle, AutoSubmitSelect } from '@/components/admin/client';
import { ERP_MODULES } from './modules';
import { switchBrandAction } from './brand-switch';

export interface NavGroup { group: string; items: { label: string; href: string }[] }

/**
 * The shared Madvert ERP shell: department switcher, global brand selector, search, command palette (every
 * department's pages and quick actions), theme toggle and sign-out. Each department passes its own navigation.
 * Profit and Track adopt it by replacing their layout body with <ErpShell module="finance" ...>.
 */
export function ErpShell({ staff, module, title, tagline, nav, quick = [], search, banner, children }: {
  staff: Staff; module: string; title: string; tagline: string; nav: NavGroup[]; quick?: { label: string; href: string }[];
  search?: { action: string; placeholder: string }; banner?: React.ReactNode; children: React.ReactNode;
}) {
  const live = ERP_MODULES.filter((m) => m.status === 'live');
  const items = [...nav.flatMap((g) => g.items.map((i) => ({ ...i, group: g.group }))), ...quick.map((q) => ({ ...q, group: 'Quick actions' })), ...live.map((m) => ({ label: m.label, href: m.href, group: 'Madvert ERP' }))];
  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[232px_1fr] [[data-sidebar-collapsed]_&]:lg:grid-cols-[0_1fr]">
      <aside className="hidden overflow-y-auto border-r border-white/10 bg-navy text-slate-300 lg:sticky lg:top-0 lg:block lg:h-screen [[data-sidebar-collapsed]_&]:lg:hidden">
        <a href={live.find((m) => m.key === module)?.href ?? '/dashboard'} className="block px-5 pb-3 pt-5">
          <p className="text-[10px] font-bold uppercase tracking-[0.25em] text-electric">Madvert ERP</p>
          <p className="text-lg font-extrabold text-white">{title}</p>
          <p className="text-[11px] text-slate-400">{tagline}</p>
        </a>
        <nav aria-label="Departments" className="mx-3 mb-4 grid grid-cols-2 gap-1 rounded-lg bg-white/5 p-1 text-center text-[11px] font-semibold">
          {live.map((m) => <a key={m.key} href={m.href} aria-current={m.key === module ? 'page' : undefined} className={`rounded-md px-1 py-1.5 ${m.key === module ? 'bg-electric text-navy' : 'hover:bg-white/10 hover:text-white'}`}>{m.label}</a>)}
        </nav>
        <nav aria-label="Main" className="px-3 pb-8">
          {nav.map((g) => (
            <div key={g.group} className="mb-4">
              <p className="px-2 pb-1 text-[10px] font-bold uppercase tracking-widest text-slate-500">{g.group}</p>
              {g.items.map((i) => <a key={i.href} href={i.href} className="block rounded-md px-2 py-1.5 text-[13px] hover:bg-white/5 hover:text-white">{i.label}</a>)}
            </div>
          ))}
        </nav>
      </aside>
      <div className="min-w-0">
        <header className="sticky top-0 z-30 flex flex-wrap items-center gap-2 border-b border-line bg-surface/95 px-4 py-2.5 backdrop-blur print:hidden">
          <SidebarToggle />
          <details className="lg:hidden">
            <summary className="cursor-pointer rounded-lg border border-line px-2.5 py-1.5 text-xs font-semibold">Menu</summary>
            <nav className="absolute left-2 right-2 mt-2 max-h-[70vh] overflow-y-auto rounded-xl border border-line bg-surface p-3 shadow-xl">
              {items.map((i) => <a key={i.href + i.group} href={i.href} className="block rounded px-2 py-2 text-sm">{i.label}</a>)}
            </nav>
          </details>
          {staff.brands.length > 0 && (
            <form action={switchBrandAction}>
              <label className="sr-only" htmlFor="brand-switch">Brand</label>
              <AutoSubmitSelect id="brand-switch" name="brand" defaultValue={staff.brand?.id} className="h-8 rounded-lg border border-line bg-surface px-2 text-xs font-semibold">
                {staff.brands.map((b) => <option key={b.id} value={b.id}>{b.organization_name} / {b.name}</option>)}
              </AutoSubmitSelect>
            </form>
          )}
          {search && <form action={search.action} className="min-w-40 flex-1">
            <label className="sr-only" htmlFor="global-search">Search</label>
            <input id="global-search" name="q" placeholder={search.placeholder} className="h-8 w-full max-w-md rounded-lg border border-line bg-canvas px-3 text-xs outline-none" />
          </form>}
          {!search && <div className="flex-1" />}
          <CommandPalette items={items} />
          <ThemeToggle />
          <form action="/auth/signout" method="post"><button className="rounded-lg px-2.5 py-1.5 text-xs text-muted" title={staff.email}>Sign out</button></form>
        </header>
        {banner}
        <main className="mx-auto max-w-[1400px] p-4 md:p-6">{children}</main>
      </div>
    </div>
  );
}
