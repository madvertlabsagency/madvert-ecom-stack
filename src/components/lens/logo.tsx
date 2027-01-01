import { useId } from 'react';
import { cn } from '@/lib/utils';

/** Our own mark: an M whose valley holds a lens. Drawn by hand, so it stays sharp at any size. */
export function AnalyticsMark({ className }: { className?: string }) {
  const id = useId(); // Two logos on a page must not share gradient ids: a hidden one would switch the other off.
  return (
    <svg viewBox="0 0 48 48" aria-hidden className={cn('size-9 shrink-0', className)}>
      <defs>
        <linearGradient id={`${id}b`} x1="4" y1="2" x2="44" y2="46" gradientUnits="userSpaceOnUse"><stop stopColor="#5b3df5" /><stop offset=".55" stopColor="#3b6cf6" /><stop offset="1" stopColor="#16c8f0" /></linearGradient>
        <linearGradient id={`${id}s`} x1="24" y1="0" x2="24" y2="26" gradientUnits="userSpaceOnUse"><stop stopColor="#fff" stopOpacity=".42" /><stop offset="1" stopColor="#fff" stopOpacity="0" /></linearGradient>
      </defs>
      <rect width="48" height="48" rx="14" fill={`url(#${id}b)`} /><path d="M0 14C0 6.300 6.300 0 14 0h20c7.700 0 14 6.300 14 14v4C36 26 12 26 0 18Z" fill={`url(#${id}s)`} />
      <path d="M10.500 35V14.500L24 26.500 37.500 14.500V35" fill="none" stroke="#fff" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="24" cy="35" r="4.600" fill="#fff" /><circle cx="24" cy="35" r="2" fill="#ff4f9a" />
    </svg>
  );
}
export const AnalyticsLogo = ({ className, sub = true }: { className?: string; sub?: boolean }) => (
  <span className={cn('inline-flex items-center gap-2.5', className)}><AnalyticsMark /><span className="leading-none"><span className="block text-[15px] font-extrabold tracking-tight">Madvert <span className="lens-word">Analytics</span></span>{sub && <span className="mt-1 block text-[10.5px] font-semibold text-muted">by Madvert Labs</span>}</span></span>
);
