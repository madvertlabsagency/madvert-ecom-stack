'use client';
import { useActionState } from 'react';
import { askAction, type AskState } from '../actions';

const SUGGESTED: Record<string, string[]> = {
  director: ['What should I focus on this week to grow contribution, not just revenue?', 'Where is money being lost after RTO and discounts?', 'Can we afford to scale Shilajit next month?'],
  media_buyer: ['Which campaigns should I cut, hold or scale, and why?', 'Is any campaign above break-even CPA?', 'What happens if I double the gummies budget?'],
  creative_strategist: ['Which hooks and angles produce profitable orders?', 'Which creatives are fatigued and what should replace them?', 'Write three new compliant hook ideas based on our winners.'],
  cro: ['Where is the biggest drop in the funnel?', 'Which CRO items should we do first?', 'Is mobile speed hurting conversion?'],
};

export function Chat({ modes, initialMode, disabledReason }: { modes: [string, string][]; initialMode: string; disabledReason: string | null }) {
  const [state, action, pending] = useActionState<AskState, FormData>(askAction, { result: null, question: '', error: null });
  return (
    <div className="grid gap-4">
      <form action={action} className="grid gap-3 rounded-xl border border-line bg-surface p-4">
        <div className="flex flex-wrap gap-2">
          {modes.map(([k, l]) => <label key={k} className="flex items-center gap-1.5 rounded-lg border border-line px-2.5 py-1.5 text-xs font-semibold has-[:checked]:border-electric has-[:checked]:bg-electric/10"><input type="radio" name="mode" value={k} defaultChecked={k === initialMode} />{l}</label>)}
        </div>
        <textarea name="question" required minLength={3} maxLength={2000} defaultValue={state.question} placeholder="Ask about campaigns, creatives, profit, stock or the funnel…" className="min-h-24 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm outline-none focus:border-electric" />
        <div className="flex flex-wrap items-center gap-3">
          <button disabled={pending} className="h-9 rounded-lg bg-electric px-4 text-sm font-semibold text-navy hover:bg-cyan disabled:opacity-50">{pending ? 'Analysing your data…' : 'Ask'}</button>
          {disabledReason && <span className="text-xs text-muted">{disabledReason}</span>}
        </div>
        <details className="text-xs text-muted"><summary className="cursor-pointer font-semibold">Suggested questions</summary>
          <ul className="mt-2 space-y-1">{Object.entries(SUGGESTED).flatMap(([m, qs]) => qs.map((q) => <li key={q}><span className="mr-1 rounded bg-canvas px-1 text-[10px] uppercase">{m.replace('_', ' ')}</span>{q}</li>))}</ul></details>
      </form>
      {state.error && <p className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">{state.error}</p>}
      {state.result && (
        <div className="rounded-xl border border-line bg-surface p-5">
          <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted">
            {state.result.source === 'ai' ? `Madvert Intelligence · ${state.result.toolsUsed.length ? `used ${[...new Set(state.result.toolsUsed)].join(', ')}` : 'no tools'}` : state.result.source === 'cache' ? 'Same question, same data: earlier answer' : 'Built-in analysis (no AI)'}
          </p>
          {state.result.reason && <p className="mb-3 text-xs text-amber-800">{state.result.reason}</p>}
          <div className="whitespace-pre-line text-sm leading-relaxed">{state.result.answer}</div>
          <p className="mt-4 text-[11px] text-muted">Suggestions only: nothing has been changed. Figures come from the same engine as the dashboards; check them before acting.</p>
        </div>
      )}
    </div>
  );
}
