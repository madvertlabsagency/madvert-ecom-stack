import { ArrowRight } from 'lucide-react';
import { requireStaff } from '@/core/auth';
import { ThemeToggle } from '@/components/admin/client';
import { AppIcon } from '@/components/erp/app-icon';
import { BrandMark, PlatformLogo } from '@/components/erp/logos';
import { COMPANY_LINKS, LIVE_APPS } from '@/components/erp/modules';
import { Notice } from '@/components/ui';

export const metadata = { title: 'Apps' };

/** The first screen after sign-in: every Madvert app as a separate tile. */
export default async function Apps() {
  const staff = await requireStaff();
  const overview = LIVE_APPS.find((m) => m.key === 'executive')!;
  return (
    <div className="app-bg flex min-h-screen flex-col">
      <header className="flex items-center justify-between gap-3 border-b border-line bg-surface/85 px-4 py-3 backdrop-blur-lg md:px-8">
        <PlatformLogo className="h-7" />
        <div className="flex items-center gap-1">
          <ThemeToggle />
          <form action="/auth/signout" method="post"><button className="rounded-lg px-2.5 py-1.5 text-xs text-muted" title={staff.email}>Sign out</button></form>
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 md:px-8 md:py-12">
        <div className="mb-8 flex items-center gap-4 md:gap-5">
          {staff.brand && <span className="grid size-18 shrink-0 place-items-center rounded-3xl border border-line bg-surface shadow-card md:size-22"><BrandMark name={staff.brand.name} className="size-12 md:size-15" /></span>}
          <div className="min-w-0">
            <h1 className="text-gradient text-2xl font-extrabold tracking-tight md:text-4xl">{staff.brand?.name ?? 'Choose an app'}</h1>
            <p className="mt-1 text-sm text-muted">{staff.brand ? 'Choose an app. Your data is shared between them.' : 'One login for all of them.'}</p>
          </div>
        </div>
        {!staff.brand && <Notice>Add your brand first, then the apps can open. <a className="font-bold underline" href="/brands">Add a brand</a></Notice>}
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {LIVE_APPS.filter((m) => m !== overview).map((m) => (
            <li key={m.key} data-app={m.key}>
              <a href={m.href} className="lift head-tint flex h-full items-start gap-4 rounded-3xl border border-line bg-surface p-5 shadow-card sm:flex-col">
                <AppIcon app={m.key} className="size-13 rounded-2xl" />
                <span>
                  <span className="text-gradient block text-lg font-extrabold">{m.name}</span>
                  <span className="block text-sm font-semibold">{m.purpose}</span>
                  <span className="mt-1.5 block text-sm text-muted">{m.about}</span>
                </span>
              </a>
            </li>
          ))}
        </ul>
        <a href={overview.href} data-app={overview.key} className="lift mt-4 flex items-center gap-4 rounded-3xl border border-line bg-surface p-5 shadow-card">
          <AppIcon app={overview.key} className="size-13 rounded-2xl" />
          <span className="flex-1"><span className="text-gradient block text-lg font-extrabold">{overview.name}</span><span className="block text-sm text-muted">{overview.about}</span></span>
          <ArrowRight aria-hidden className="size-5 text-muted" />
        </a>
        <nav aria-label="Company" className="mt-8 flex flex-wrap items-center gap-2 text-sm">
          <span className="mr-2 font-bold">Company</span>
          {COMPANY_LINKS.map((l) => <a key={l.href} href={l.href} className="rounded-full border border-line bg-surface px-4 py-1.5 font-semibold shadow-card hover:border-electric">{l.label}</a>)}
        </nav>
      </main>
    </div>
  );
}
