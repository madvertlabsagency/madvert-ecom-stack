import { PERIODS } from '@/modules/growth/page-data';
import { cn } from '@/lib/utils';

export function PeriodTabs({ path, current, extra = '' }: { path: string; current: string; extra?: string }) {
  return (
    <nav aria-label="Period" className="flex flex-wrap gap-1 rounded-lg border border-line bg-surface p-1 text-xs font-semibold print:hidden">
      {PERIODS.map(([k, l]) => <a key={k} href={`${path}?p=${k}${extra}`} aria-current={current === k ? 'page' : undefined} className={cn('rounded-md px-2.5 py-1', current === k ? 'bg-navy text-white dark:bg-electric dark:text-navy' : 'hover:bg-canvas')}>{l}</a>)}
    </nav>
  );
}
