import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { requireStaff } from '@/core/auth';
import { CommandPalette, SidebarToggle, ThemeToggle, AutoSubmitSelect } from '@/components/admin/client';
import { PROFIT_NAV, QUICK_ACTIONS } from './nav';

export const metadata = { title: { default: 'Madvert Profit', template: '%s · Madvert Profit' } };

async function switchBrand(form: FormData) {
  'use server';
  const staff = await requireStaff();
  const id = String(form.get('brand') ?? '');
  if (staff.brands.some((b) => b.id === id)) {
    (await cookies()).set('mt_brand', id, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/' });
  }
  revalidatePath('/profit', 'layout');
}

export default async function ProfitLayout({ children }: { children: React.ReactNode }) {
  const staff = await requireStaff();
  const items = [...PROFIT_NAV.flatMap((g) => g.items.map((i) => ({ ...i, group: g.group }))), ...QUICK_ACTIONS.map((q) => ({ ...q, group: 'Quick actions' }))];
  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[232px_1fr] [[data-sidebar-collapsed]_&]:lg:grid-cols-[0_1fr]">
      <aside className="hidden overflow-y-auto border-r border-white/10 bg-navy text-slate-300 lg:sticky lg:top-0 lg:block lg:h-screen [[data-sidebar-collapsed]_&]:lg:hidden">
        <a href="/profit" className="block px-5 py-5">
          <p className="text-[10px] font-bold uppercase tracking-[0.25em] text-electric">Madvert Labs</p>
          <p className="text-lg font-extrabold text-white">Madvert Profit</p>
          <p className="text-[11px] text-slate-400">Financial intelligence for modern eCommerce</p>
        </a>
        <nav aria-label="Main" className="px-3 pb-8">
          {PROFIT_NAV.map((g) => (
            <div key={g.group} className="mb-4">
              <p className="px-2 pb-1 text-[10px] font-bold uppercase tracking-widest text-slate-500">{g.group}</p>
              {g.items.map((i) => <a key={i.href} href={i.href} className="block rounded-md px-2 py-1.5 text-[13px] hover:bg-white/5 hover:text-white">{i.label}</a>)}
            </div>
          ))}
          <a href="/" className="mt-6 block rounded-md px-2 py-1.5 text-[12px] text-slate-500 hover:text-white">Open Madvert Track</a>
        </nav>
      </aside>
      <div className="min-w-0">
        <header className="sticky top-0 z-30 flex flex-wrap items-center gap-2 border-b border-line bg-surface/95 px-4 py-2.5 backdrop-blur print:hidden">
          <SidebarToggle />
          <details className="lg:hidden">
            <summary className="cursor-pointer rounded-lg border border-line px-2.5 py-1.5 text-xs font-semibold">Menu</summary>
            <nav className="absolute left-2 right-2 mt-2 max-h-[70vh] overflow-y-auto rounded-xl border border-line bg-surface p-3 shadow-xl">
              {items.map((i) => <a key={i.href + i.group} href={i.href} className="block rounded px-2 py-1.5 text-sm">{i.label}</a>)}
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
          <form action="/profit/transactions" className="min-w-40 flex-1">
            <label className="sr-only" htmlFor="global-search">Search transactions</label>
            <input id="global-search" name="q" placeholder="Search transactions, vendors, references" className="h-8 w-full max-w-md rounded-lg border border-line bg-canvas px-3 text-xs outline-none" />
          </form>
          <CommandPalette items={items} />
          <ThemeToggle />
          <form action="/auth/signout" method="post"><button className="rounded-lg px-2.5 py-1.5 text-xs text-muted" title={staff.email}>Sign out</button></form>
        </header>
        <main className="mx-auto max-w-[1400px] p-4 md:p-6">{children}</main>
      </div>
    </div>
  );
}
