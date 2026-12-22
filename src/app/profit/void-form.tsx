import { voidAction } from './actions';

/** Correction = reversal. Asks for a reason; nothing is deleted. */
export function VoidForm({ id, back }: { id: string; back: string }) {
  return (
    <details className="inline-block text-xs">
      <summary className="cursor-pointer text-muted hover:text-bad">Void</summary>
      <form action={voidAction} className="mt-1 flex gap-1">
        <input type="hidden" name="id" value={id} /><input type="hidden" name="back" value={back} />
        <input name="reason" required placeholder="Reason" className="h-7 w-36 rounded border border-line bg-surface px-2" />
        <button className="h-7 rounded bg-bad px-2 font-semibold text-white">Post reversal</button>
      </form>
    </details>
  );
}
