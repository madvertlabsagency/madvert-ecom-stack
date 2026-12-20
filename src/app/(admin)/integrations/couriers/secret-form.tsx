'use client';
import { useActionState } from 'react';

export function SecretForm({ id, action }: { id: string; action: (p: { secret?: string; error?: string } | null, f: FormData) => Promise<{ secret?: string; error?: string }> }) {
  const [state, formAction, pending] = useActionState(action, null);
  return (
    <form action={formAction} className="grid gap-2">
      <input type="hidden" name="id" value={id} />
      <button disabled={pending} className="h-8 w-fit rounded-lg border border-line px-3 text-xs font-semibold">Generate new signing secret</button>
      {state?.secret && <p className="rounded bg-amber-50 p-2 font-mono text-[11px] text-amber-900">Copy now, it is shown only once: {state.secret}</p>}
      {state?.error && <p className="text-xs text-red-600">{state.error}</p>}
    </form>
  );
}
