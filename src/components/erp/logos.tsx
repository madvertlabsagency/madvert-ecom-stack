import { cn } from '@/lib/utils';

/* eslint-disable @next/next/no-img-element -- small static files from public/brand, no optimisation needed */
const Pair = ({ light, dark, alt, className }: { light: string; dark: string; alt: string; className?: string }) => (
  <>
    <img src={`/brand/${light}.webp`} loading="lazy" alt={alt} className={cn('dark:hidden', className)} />
    <img src={`/brand/${dark}.webp`} loading="lazy" alt={alt} className={cn('hidden dark:block', className)} />
  </>
);

/** Platform logo (Madvert Labs), shown small next to the brand's own. */
export const PlatformLogo = ({ className }: { className?: string }) => <Pair light="madvert-labs" dark="madvert-labs-dark" alt="Madvert Labs" className={cn('h-6 w-auto', className)} />;
export const EarthlyLogo = ({ className }: { className?: string }) => <Pair light="earthly-elementals" dark="earthly-elementals-dark" alt="Earthly Elementals" className={cn('h-40 w-auto', className)} />;

/** The brand's emblem. Brands without a logo file show their initials. */
export function BrandMark({ name, className }: { name: string; className?: string }) {
  if (name.trim().toLowerCase() .startsWith('earthly elementals')) return <Pair light="earthly-elementals-mark" dark="earthly-elementals-mark-dark" alt="" className={cn('size-9 shrink-0', className)} />;
  const initials = name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  return <span aria-hidden className={cn('grid size-9 shrink-0 place-items-center rounded-full border border-line bg-surface text-xs font-extrabold', className)}>{initials}</span>;
}
