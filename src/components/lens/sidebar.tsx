'use client';
import { useEffect, useRef } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { BarChart3, Clapperboard, Coins, Flame, FolderKanban, House, KeyRound, LayoutGrid, Lock, Medal, Menu as MenuIcon, PenLine, Plug, Rocket, Search, SlidersHorizontal, Sparkles, SquareStack, Target, Trophy, Users, type LucideIcon } from 'lucide-react';
import { activeHref } from '@/components/erp/nav-links';
import type { LensNav } from '@/app/lens/nav';

const ICONS = { home: House, spark: Sparkles, chart: BarChart3, trophy: Trophy, rocket: Rocket, medal: Medal, flame: Flame, search: Search, users: Users, target: Target, grid: LayoutGrid, board: SquareStack, pen: PenLine, film: Clapperboard, plug: Plug, key: KeyRound, folder: FolderKanban, sliders: SlidersHorizontal, lock: Lock, coins: Coins } satisfies Record<string, LucideIcon>;
export type NavIcon = keyof typeof ICONS;

export function LensNavLinks({ nav, label }: { nav: LensNav[]; label: string }) {
  const active = activeHref(nav.flatMap((g) => g.items.map((i) => i.href)), '/lens', usePathname(), useSearchParams().toString());
  return <nav aria-label={label}>{nav.map((g) => <div key={g.group}><p className="lens-nav-label">{g.group}</p>{g.items.map((i) => { const Icon = ICONS[i.icon]; return <a key={i.href} href={i.href} aria-current={i.href === active ? 'page' : undefined} className="lens-nav-link"><Icon aria-hidden className="size-4 shrink-0" strokeWidth={2} />{i.label}</a>; })}</div>)}</nav>;
}
/** Shows its content only in the agency view, or only inside one company. */
export function In({ agency, children }: { agency: boolean; children: React.ReactNode }) { return /^\/lens\/agency(\/|$)/.test(usePathname()) === agency ? <>{children}</> : null; }
/** The menu on a phone. Closes on a tap outside and on Escape. */
export function MobileMenu({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (e: Event) => { const d = ref.current; if (d?.open && (e instanceof KeyboardEvent ? e.key === 'Escape' : !d.contains(e.target as Node))) d.open = false; };
    document.addEventListener('pointerdown', close); document.addEventListener('keydown', close);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', close); };
  }, []);
  return <details ref={ref} className="lg:hidden"><summary className="lens-pill cursor-pointer list-none [&::-webkit-details-marker]:hidden"><MenuIcon aria-hidden className="size-4" />Menu</summary><div className="lens-pop !fixed inset-x-3 !top-16 max-h-[78vh] overflow-y-auto">{children}</div></details>;
}
