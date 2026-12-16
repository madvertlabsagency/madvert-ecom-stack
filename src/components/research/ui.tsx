import * as React from 'react';
import { Badge, Input, Label, Select, Textarea } from '@/components/ui';
import { VERDICT_LABEL, type Verdict } from '@/modules/research/scoring';
import { cn } from '@/lib/utils';

export { Section, Stat, Flash, Help } from '@/components/supply/ui';
export { Money, KV, Status, Tile } from '@/components/growth/ui';

const VERDICT_TONE: Record<Verdict, 'ok' | 'info' | 'warn' | 'bad' | 'neutral'> = { strong: 'ok', worth_validating: 'info', more_research: 'warn', high_risk: 'bad', rejected: 'bad', insufficient_evidence: 'neutral' };
export const VerdictBadge = ({ v }: { v: string | null | undefined }) => (v ? <Badge tone={VERDICT_TONE[v as Verdict] ?? 'neutral'}>{VERDICT_LABEL[v as Verdict] ?? v}</Badge> : <span className="text-muted">—</span>);

/** Score out of 100 with how much of the weighted criteria was actually rated, so a high score on thin data reads as such. */
export function Score({ score, coverage, size = 'sm' }: { score: number | null | undefined; coverage?: number | string | null; size?: 'sm' | 'lg' }) {
  if (score === null || score === undefined) return <span className="text-muted">—</span>;
  const cov = coverage === null || coverage === undefined ? null : Math.round(Number(coverage) * 100);
  return (
    <span className="inline-flex items-baseline gap-1 tabular-nums">
      <span className={cn('font-extrabold', size === 'lg' ? 'text-3xl' : 'text-sm')}>{score}</span><span className="text-[11px] text-muted">/100</span>
      {cov !== null && <span className={cn('ml-1 text-[10px]', cov < 60 ? 'text-amber-600' : 'text-muted')} title="Share of the weighted criteria that has a rating">{cov}% rated</span>}
    </span>
  );
}
/** How a statement may be read: verified fact, third-party estimate, hypothesis or unverified. */
const REL: Record<string, ['ok' | 'info' | 'warn' | 'neutral', string]> = { verified_fact: ['ok', 'Verified'], third_party_estimate: ['info', 'Estimate'], hypothesis: ['warn', 'Hypothesis'], unverified: ['neutral', 'Unverified'] };
export const Reliability = ({ r }: { r: string }) => <Badge tone={REL[r]?.[0] ?? 'neutral'}>{REL[r]?.[1] ?? r}</Badge>;
export const Fictional = ({ on }: { on: boolean | null | undefined }) => (on ? <Badge tone="demo">Fictional</Badge> : null);
export const human = (s: string | null | undefined) => (s ? s.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase()) : '—');
export const Ext = ({ href, children }: { href: string | null | undefined; children?: React.ReactNode }) =>
  href ? <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="break-all text-electric hover:underline">{children ?? href.replace(/^https?:\/\//, '').slice(0, 60)}</a> : <span className="text-muted">—</span>;

/** Compact form field helpers so every Research form looks the same. */
export function F({ label, name, hint, className, ...p }: { label: string; name: string; hint?: string; className?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return <Label hint={hint} className={className}>{label}<Input name={name} {...p} /></Label>;
}
export function T({ label, name, hint, className, ...p }: { label: string; name: string; hint?: string; className?: string } & React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <Label hint={hint} className={className}>{label}<Textarea name={name} {...p} /></Label>;
}
export function S({ label, name, options, hint, className, ...p }: { label: string; name: string; options: readonly (string | [string, string])[]; hint?: string; className?: string } & React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <Label hint={hint} className={className}>{label}<Select name={name} {...p}>{options.map((o) => (Array.isArray(o) ? <option key={o[0]} value={o[0]}>{o[1]}</option> : <option key={o} value={o}>{human(o)}</option>))}</Select></Label>;
}
export const Grid = ({ children, cols = 3 }: { children: React.ReactNode; cols?: 2 | 3 | 4 }) => <div className={cn('grid gap-4 p-5', cols === 2 ? 'md:grid-cols-2' : cols === 4 ? 'md:grid-cols-4' : 'md:grid-cols-3')}>{children}</div>;
export const Check = ({ name, label, defaultChecked }: { name: string; label: string; defaultChecked?: boolean }) => (
  <label className="flex items-center gap-2 text-xs font-semibold text-muted"><input type="checkbox" name={name} defaultChecked={defaultChecked} className="h-4 w-4" />{label}</label>
);
/** Read-only notice for roles without the capability a form needs. */
export const CanNot = ({ what }: { what: string }) => <p className="px-5 pb-4 text-xs text-muted">Your role can view this but not {what}.</p>;
/** A date column as YYYY-MM-DD whether the driver returned a Date or a string. */
export const dt = (v: unknown): string => (v === null || v === undefined || v === '' ? '' : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
