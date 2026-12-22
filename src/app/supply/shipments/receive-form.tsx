import { Button, Input, Label } from '@/components/ui';
import { receiveAction } from '../actions';

/** Goods received note for one shipment. Quantities are in the item's base unit (g, ml or pieces). */
export function ReceiveForm({ shipmentId, lines, back, today, disabled }: { shipmentId: string; back: string; today: string; disabled?: boolean; lines: { id: string; sku: string; unit: string; open: number; trackExpiry: boolean }[] }) {
  return (
    <form action={receiveAction} className="grid gap-3 p-5">
      <input type="hidden" name="shipmentId" value={shipmentId} /><input type="hidden" name="back" value={back} /><input type="hidden" name="key" value={crypto.randomUUID()} />
      {lines.filter((l) => l.open > 0).map((l, i) => (
        <div key={l.id} className="grid gap-2 rounded-lg border border-line p-3 md:grid-cols-6">
          <input type="hidden" name={`line[${i}].shipmentLineId`} value={l.id} />
          <p className="text-sm font-semibold md:col-span-6">{l.sku} · {l.open.toLocaleString('en-PK')} {l.unit} still in transit</p>
          <Label>Received good ({l.unit})<Input name={`line[${i}].received`} inputMode="decimal" defaultValue={String(l.open)} /></Label>
          <Label>Arrived damaged<Input name={`line[${i}].damaged`} inputMode="decimal" placeholder="0" /></Label>
          <Label>Missing / short<Input name={`line[${i}].missing`} inputMode="decimal" placeholder="0" /></Label>
          <Label>Supplier batch<Input name={`line[${i}].supplierLot`} /></Label>
          <Label>Expiry{l.trackExpiry && ' (required)'}<Input type="date" name={`line[${i}].expiryDate`} /></Label>
          <Label>Made on<Input type="date" name={`line[${i}].mfgDate`} /></Label>
        </div>))}
      <div className="flex flex-wrap items-end gap-3">
        <Label>Received on<Input type="date" name="date" defaultValue={today} /></Label>
        <Label className="min-w-64 flex-1">Notes<Input name="notes" /></Label>
        <Button disabled={disabled}>Post goods received note</Button>
      </div>
      <p className="text-xs text-muted">Leave quantities blank for anything that has not arrived yet: it stays in transit. Items that need inspection go to quality hold, not to available stock.</p>
    </form>
  );
}
