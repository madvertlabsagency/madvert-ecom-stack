'use client';
import * as React from 'react';
import { useRouter } from 'next/navigation';

export function ThemeToggle() {
  const toggle = () => {
    const dark = !document.documentElement.classList.contains('dark');
    document.documentElement.classList.toggle('dark', dark);
    try { localStorage.setItem('mt-theme', dark ? 'dark' : 'light'); } catch {}
  };
  return <button type="button" onClick={toggle} className="rounded-lg border border-line px-2.5 py-1.5 text-xs font-semibold" aria-label="Toggle dark mode">Theme</button>;
}

export function SidebarToggle() {
  return (
    <button type="button" className="rounded-lg border border-line px-2.5 py-1.5 text-xs font-semibold" aria-label="Toggle sidebar"
      onClick={() => document.documentElement.toggleAttribute('data-sidebar-collapsed')}>Menu</button>
  );
}

export function CopyButton({ value, label = 'Copy' }: { value: string; label?: string }) {
  const [done, setDone] = React.useState(false);
  return (
    <button type="button" className="rounded-md border border-line px-2 py-1 text-xs font-semibold"
      onClick={async () => { await navigator.clipboard.writeText(value); setDone(true); setTimeout(() => setDone(false), 1500); }}>
      {done ? 'Copied' : label}
    </button>
  );
}

export function AutoSubmitSelect(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} onChange={(e) => e.currentTarget.form?.requestSubmit()} />;
}

export function ConfirmButton({ message, children, className }: { message: string; children: React.ReactNode; className?: string }) {
  const [armed, setArmed] = React.useState(false);
  return armed
    ? <button type="submit" className={className}>{message}</button>
    : <button type="button" className={className} onClick={() => setArmed(true)}>{children}</button>;
}

type Item = { label: string; href: string; group: string };
export function CommandPalette({ items, shipments = true }: { items: Item[]; shipments?: boolean }) {
  const [open, setOpen] = React.useState(false);
  const [q, setQ] = React.useState('');
  const [i, setI] = React.useState(0);
  const router = useRouter();
  React.useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setOpen((o) => !o); setQ(''); setI(0); }
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);
  const list = [
    ...items.filter((x) => x.label.toLowerCase().includes(q.toLowerCase())),
    ...(shipments && q.trim().length >= 3 ? [{ label: `Search shipments for "${q.trim()}"`, href: `/shipments?q=${encodeURIComponent(q.trim())}`, group: 'Search' }] : []),
  ];
  const go = (it?: Item) => { if (it) { setOpen(false); router.push(it.href); } };
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="hidden rounded-lg border border-line px-2.5 py-1.5 text-xs text-muted md:block">Jump to… <kbd className="ml-2 font-mono">Ctrl K</kbd></button>
      {open && (
        <div className="fixed inset-0 z-50 flex items-start justify-center bg-navy/50 p-4 pt-[12vh]" onClick={() => setOpen(false)}>
          <div role="dialog" aria-label="Command palette" className="w-full max-w-lg overflow-hidden rounded-xl border border-line bg-surface shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <input autoFocus value={q} placeholder={shipments ? 'Type a page name or a tracking/order number' : 'Type a page name'}
              onChange={(e) => { setQ(e.target.value); setI(0); }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') { e.preventDefault(); setI((n) => Math.min(n + 1, list.length - 1)); }
                if (e.key === 'ArrowUp') { e.preventDefault(); setI((n) => Math.max(n - 1, 0)); }
                if (e.key === 'Enter') go(list[i]);
              }}
              className="w-full border-b border-line bg-transparent px-4 py-3 text-sm outline-none" />
            <ul className="max-h-80 overflow-y-auto py-1">
              {list.map((it, n) => (
                <li key={it.href + it.label}>
                  <button type="button" onMouseEnter={() => setI(n)} onClick={() => go(it)}
                    className={`flex w-full justify-between px-4 py-2 text-left text-sm ${n === i ? 'bg-canvas' : ''}`}>
                    <span>{it.label}</span><span className="text-xs text-muted">{it.group}</span>
                  </button>
                </li>
              ))}
              {list.length === 0 && <li className="px-4 py-6 text-center text-xs text-muted">No matches</li>}
            </ul>
          </div>
        </div>
      )}
    </>
  );
}
