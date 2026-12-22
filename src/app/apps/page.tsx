import { ArrowRight } from 'lucide-react';
import { requireStaff } from '@/core/auth';
import { ThemeToggle } from '@/components/admin/client';
import { AppIcon } from '@/components/erp/app-icon';
import { COMPANY_LINKS, LIVE_APPS } from '@/components/erp/modules';
import { Notice } from '@/components/ui';

export const metadata = { title: 'Apps' };

/** The first screen after sign-in: every Madvert app as a separate tile. */
export default async function Apps() {
  const staff = await requireStaff();
  const overview = LIVE_APPS.find((m) => m.key === 'executive')!;
  return (
    <div className="min-h-screen">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-surface px-4 py-3 md:px-8">
        <p className="text-base font-extrabold tracking-tight">Madvert</p>
        <div className="flex items-center gap-1">
          <ThemeToggle />
          <form action="/auth/signout" method="post"><button className="rounded-lg px-2.5 py-1.5 text-xs text-muted" title={staff.email}>Sign out</button></form>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-8 md:px-8 md:py-12">
        <h1 className="text-2xl font-extrabold tracking-tight md:text-3xl">Choose an app</h1>
        <p className="mb-6 mt-1 text-sm text-muted">{staff.brand ? <>Working on <b className="text-ink">{staff.brand.name}</b>. Your data is shared between the apps.</> : 'One login for all of them.'}</p>
        {!staff.brand && <Notice>Add your brand first, then the apps can open. <a className="font-bold underline" href="/brands">Add a brand</a></Notice>}
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {LIVE_APPS.filter((m) => m !== overview).map((m) => (
            <li key={m.key} data-app={m.key}>
              <a href={m.href} className="flex h-full items-start gap-4 rounded-2xl border border-line bg-surface p-5 transition-colors hover:border-electric sm:flex-col">
                <AppIcon app={m.key} className="size-12 rounded-2xl" />
                <span>
                  <span className="block text-base font-extrabold">{m.name}</span>
                  <span className="block text-sm font-semibold text-electric">{m.purpose}</span>
                  <span className="mt-1.5 block text-sm text-muted">{m.about}</span>
                </span>
              </a>
            </li>
          ))}
        </ul>
        <a href={overview.href} data-app={overview.key} className="mt-3 flex items-center gap-4 rounded-2xl border border-line bg-surface p-5 transition-colors hover:border-electric">
          <AppIcon app={overview.key} className="size-12 rounded-2xl" />
          <span className="flex-1"><span className="block text-base font-extrabold">{overview.name}</span><span className="block text-sm text-muted">{overview.about}</span></span>
          <ArrowRight aria-hidden className="size-5 text-muted" />
        </a>
        <nav aria-label="Company" className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-line pt-5 text-sm">
          <span className="font-bold">Company</span>
          {COMPANY_LINKS.map((l) => <a key={l.href} href={l.href} className="py-1 text-muted underline-offset-4 hover:text-ink hover:underline">{l.label}</a>)}
        </nav>
      </main>
    </div>
  );
}
