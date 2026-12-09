import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { requireStaff } from '@/core/auth';
import { asUser } from '@/core/db';
import { CommandPalette, SidebarToggle, ThemeToggle, AutoSubmitSelect } from '@/components/admin/client';
import { ERP_MODULES, SUPPLY_NAV, QUICK_ACTIONS } from './nav';
import { DEMO_NOTICE } from '@/modules/supply/demo';

export const metadata = { title: { default: 'Madvert Supply', template: '%s · Madvert Supply' } };

async function switchBrand(form: FormData) {
  'use server';
  const staff = await requireStaff();
  const id = String(form.get('brand') ?? '');
  if (staff.brands.some((b) => b.id === id)) {
    (await cookies()).set('mt_brand', id, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/' });
  }
  revalidatePath('/supply', 'layout');
}

export default async function SupplyLayout({ children }: { children: React.ReactNode }) {
  const staff = await requireStaff();
  const items = [...SUPPLY_NAV.flatMap((g) => g.items.map((i) => ({ ...i, group: g.group }))), ...QUICK_ACTIONS.map((q) => ({ ...q, group: 'Quick actions' })), ...ERP_MODULES.map((m) => ({ ...m, group: 'Madvert ERP' }))];
  const [st] = staff.brand ? await asUser(staff.userId, (tx) => tx`select is_demo from supply.settings where brand_id = ${staff.brand!.id}`) : [];
  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[232px_1fr] [[data-sidebar-collapsed]_&]:lg:grid-cols-[0_1fr]">
      <aside className="hidden overflow-y-auto border-r border-white/10 bg-navy text-slate-300 lg:sticky lg:top-0 lg:block lg:h-screen [[data-sidebar-collapsed]_&]:lg:hidden">
        <a href="/supply" className="block px-5 py-5">
          <p className="text-[10px] font-bold uppercase tracking-[0.25em] text-electric">Madvert ERP</p>
          <p className="text-lg font-extrabold text-white">Madvert Supply</p>
          <p className="text-[11px] text-slate-400">From Raw Material to Ready-to-Sell.</p>
        </a>
        <div className="mx-3 mb-4 grid grid-cols-3 gap-1 rounded-lg bg-white/5 p-1 text-center text-[11px] font-semibold">
          {ERP_MODULES.map((m) => <a key={m.href} href={m.href} className={`rounded-md px-1 py-1.5 ${m.href === '/supply' ? 'bg-electric text-navy' : 'hover:bg-white/10 hover:text-white'}`}>{m.label}</a>)}
        </div>
        <nav aria-label="Main" className="px-3 pb-8">
          {SUPPLY_NAV.map((g) => (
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
            <form action={switchBrand}>
              <label className="sr-only" htmlFor="brand-switch">Brand</label>
              <AutoSubmitSelect id="brand-switch" name="brand" defaultValue={staff.brand?.id} className="h-8 rounded-lg border border-line bg-surface px-2 text-xs font-semibold">
                {staff.brands.map((b) => <option key={b.id} value={b.id}>{b.organization_name} / {b.name}</option>)}
              </AutoSubmitSelect>
            </form>
          )}
          <form action="/supply/inventory" className="min-w-40 flex-1">
            <label className="sr-only" htmlFor="global-search">Search inventory</label>
            <input id="global-search" name="q" placeholder="Search SKUs, materials, products" className="h-8 w-full max-w-md rounded-lg border border-line bg-canvas px-3 text-xs outline-none" />
          </form>
          <CommandPalette items={items} />
          <ThemeToggle />
          <form action="/auth/signout" method="post"><button className="rounded-lg px-2.5 py-1.5 text-xs text-muted" title={staff.email}>Sign out</button></form>
        </header>
        {st?.is_demo && <div className="bg-fuchsia-600 px-4 py-1.5 text-center text-xs font-semibold text-white">{DEMO_NOTICE}</div>}
        <main className="mx-auto max-w-[1400px] p-4 md:p-6">{children}</main>
      </div>
    </div>
  );
}
