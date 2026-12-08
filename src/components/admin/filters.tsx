import { Button, Input, Select } from '@/components/ui';
import { STATUSES, STATUS_META } from '@/modules/track/status';

export function FilterBar({ sp, couriers, show = ['date', 'courier', 'city', 'status'], extra }: {
  sp: Record<string, string>; couriers?: { value: string; label: string }[]; show?: string[]; extra?: React.ReactNode;
}) {
  return (
    <form className="mb-4 flex flex-wrap items-end gap-2 rounded-xl border border-line bg-surface p-3" role="search" aria-label="Filters">
      {sp.view && <input type="hidden" name="view" value={sp.view} />}
      {show.includes('q') && <label className="grid gap-1 text-[11px] font-semibold text-muted">Search<Input name="q" defaultValue={sp.q} placeholder="Order, tracking no., city" className="h-8 w-56" /></label>}
      {show.includes('date') && <>
        <label className="grid gap-1 text-[11px] font-semibold text-muted">From<Input type="date" name="from" defaultValue={sp.from} className="h-8 w-36" /></label>
        <label className="grid gap-1 text-[11px] font-semibold text-muted">To<Input type="date" name="to" defaultValue={sp.to} className="h-8 w-36" /></label>
      </>}
      {show.includes('courier') && couriers && (
        <label className="grid gap-1 text-[11px] font-semibold text-muted">Courier
          <Select name="courier" defaultValue={sp.courier} className="h-8 w-44"><option value="">All couriers</option>{couriers.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</Select>
        </label>)}
      {show.includes('city') && <label className="grid gap-1 text-[11px] font-semibold text-muted">City<Input name="city" defaultValue={sp.city} className="h-8 w-32" /></label>}
      {show.includes('status') && (
        <label className="grid gap-1 text-[11px] font-semibold text-muted">Status
          <Select name="status" defaultValue={sp.status} className="h-8 w-44"><option value="">Any status</option>{STATUSES.map((s) => <option key={s} value={s}>{STATUS_META[s].label}</option>)}</Select>
        </label>)}
      {extra}
      <Button size="sm" type="submit">Apply</Button>
      <a href="?" className="px-2 text-xs text-muted underline">Reset</a>
    </form>
  );
}
