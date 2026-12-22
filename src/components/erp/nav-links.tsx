'use client';
import { usePathname, useSearchParams } from 'next/navigation';
import { cn } from '@/lib/utils';
import type { NavGroup } from './shell';

/** The menu entry for the open page: an exact match first, then the closest parent page (never the app's home). */
export function activeHref(hrefs: string[], home: string, path: string, query: string): string | null {
  const full = query ? `${path}?${query}` : path;
  if (hrefs.includes(full)) return full;
  if (hrefs.includes(path)) return path;
  return hrefs.filter((h) => h !== home && !/[?#]/.test(h) && path.startsWith(`${h}/`)).sort((a, b) => b.length - a.length)[0] ?? null;
}

export function NavLinks({ nav, home, label, className }: { nav: NavGroup[]; home: string; label: string; className?: string }) {
  const active = activeHref(nav.flatMap((g) => g.items.map((i) => i.href)), home, usePathname(), useSearchParams().toString());
  return (
    <nav aria-label={label} className={cn('grid gap-3', className)}>
      {nav.map((g) => (
        <div key={g.group} className="nav-section">
          <p className="nav-heading">{g.group}</p>
          {g.items.map((i) => <a key={i.href} href={i.href} aria-current={i.href === active ? 'page' : undefined} className="nav-link">{i.label}</a>)}
        </div>
      ))}
    </nav>
  );
}
