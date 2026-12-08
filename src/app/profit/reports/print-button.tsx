'use client';
export function PrintButton() {
  return <button type="button" onClick={() => window.print()} className="inline-flex h-8 items-center rounded-lg border border-line bg-surface px-3 text-xs font-semibold hover:bg-canvas">Print report</button>;
}
