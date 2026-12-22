import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

/* shadcn/ui-style primitives (same API conventions: variants via cva, className merging). */

export const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-xl text-sm font-semibold transition max-sm:h-auto max-sm:min-h-9 max-sm:py-1.5 max-sm:whitespace-normal disabled:pointer-events-none disabled:opacity-50',
  {
    variants: {
      variant: {
        default: 'fill-accent shadow-sm hover:brightness-110',
        accent: 'fill-accent shadow-sm hover:brightness-110',
        outline: 'border border-line bg-surface hover:bg-canvas',
        ghost: 'hover:bg-canvas',
        danger: 'bg-bad text-white hover:opacity-90',
        link: 'text-electric underline-offset-4 hover:underline px-0',
      },
      size: { default: 'h-9 px-4', sm: 'h-8 px-3 text-xs', lg: 'h-11 px-6', icon: 'h-9 w-9' },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
);
export function Button({ className, variant, size, ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & VariantProps<typeof buttonVariants>) {
  return <button className={cn(buttonVariants({ variant, size }), className)} {...p} />;
}
export function LinkButton({ className, variant, size, ...p }: React.AnchorHTMLAttributes<HTMLAnchorElement> & VariantProps<typeof buttonVariants>) {
  return <a className={cn(buttonVariants({ variant, size }), className)} {...p} />;
}

export function Card({ className, ...p }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('rounded-2xl border border-line bg-surface shadow-card', className)} {...p} />;
}
export function CardHeader({ title, description, action }: { title: React.ReactNode; description?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 rounded-t-2xl border-b border-line head-tint px-5 py-4">
      <div><h2 className="text-sm font-bold">{title}</h2>{description && <p className="mt-0.5 text-xs text-muted">{description}</p>}</div>
      {action}
    </div>
  );
}
export function CardBody({ className, ...p }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('p-5', className)} {...p} />;
}

const badge = cva('inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset', {
  variants: {
    tone: {
      neutral: 'bg-slate-50 text-slate-700 ring-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:ring-slate-700',
      info: 'bg-sky-50 text-sky-700 ring-sky-200 dark:bg-sky-950 dark:text-sky-300 dark:ring-sky-900',
      ok: 'bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-950 dark:text-emerald-300 dark:ring-emerald-900',
      warn: 'bg-amber-50 text-amber-800 ring-amber-200 dark:bg-amber-950 dark:text-amber-300 dark:ring-amber-900',
      bad: 'bg-red-50 text-red-700 ring-red-200 dark:bg-red-950 dark:text-red-300 dark:ring-red-900',
      demo: 'bg-fuchsia-50 text-fuchsia-700 ring-fuchsia-200',
    },
  },
  defaultVariants: { tone: 'neutral' },
});
export function Badge({ className, tone, ...p }: React.HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badge>) {
  return <span className={cn(badge({ tone }), className)} {...p} />;
}

const field = 'h-9 w-full rounded-xl border border-line bg-surface px-3 text-sm outline-none transition-shadow focus:border-electric focus:ring-3 focus:ring-electric/15';
export const Input = (p: React.InputHTMLAttributes<HTMLInputElement>) => <input {...p} className={cn(field, p.className)} />;
export const Select = (p: React.SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={cn(field, 'pr-8', p.className)} />;
export const Textarea = (p: React.TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea {...p} className={cn(field, 'h-auto min-h-24 py-2', p.className)} />;
export function Label({ children, hint, className }: { children: React.ReactNode; hint?: React.ReactNode; className?: string }) {
  return <label className={cn('grid gap-1.5 text-xs font-semibold text-muted', className)}>{children}{hint && <span className="font-normal">{hint}</span>}</label>;
}

export function Table({ children }: { children: React.ReactNode }) {
  return <div className="overflow-x-auto"><table className="w-full text-left text-sm">{children}</table></div>;
}
export const Th = (p: React.ThHTMLAttributes<HTMLTableCellElement>) => <th {...p} className={cn('whitespace-nowrap border-b border-line px-4 py-2.5 text-[11px] font-bold uppercase tracking-wide text-muted', p.className)} />;
export const Td = (p: React.TdHTMLAttributes<HTMLTableCellElement>) => <td {...p} className={cn('border-b border-line px-4 py-3 align-top', p.className)} />;

export function Empty({ title, children }: { title: string; children?: React.ReactNode }) {
  return <div className="px-6 py-12 text-center"><p className="text-sm font-semibold">{title}</p>{children && <div className="mx-auto mt-1 max-w-md text-xs text-muted">{children}</div>}</div>;
}

export function PageHeader({ title, description, actions }: { title: string; description?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div><h1 className="text-gradient text-2xl font-extrabold tracking-tight">{title}</h1>{description && <p className="mt-1 max-w-3xl text-sm text-muted">{description}</p>}</div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function Notice({ tone = 'info', children }: { tone?: 'info' | 'warn' | 'bad' | 'ok'; children: React.ReactNode }) {
  const c = { info: 'border-sky-200 bg-sky-50 text-sky-900', warn: 'border-amber-200 bg-amber-50 text-amber-900', bad: 'border-red-200 bg-red-50 text-red-900', ok: 'border-emerald-200 bg-emerald-50 text-emerald-900' }[tone];
  return <div className={cn('mb-4 rounded-xl border px-4 py-3 text-sm', c)}>{children}</div>;
}
