'use client';
import { useEffect, useRef, useState } from 'react';
import { ImageOff, Play } from 'lucide-react';
import { cn } from '@/lib/utils';

/** A pill that opens a small glass panel. Works as plain <details>; the script only adds closing from outside. */
export function Menu({ label, icon, children, active, align = 'left', wide }: { label: React.ReactNode; icon?: React.ReactNode; children: React.ReactNode; active?: boolean; align?: 'left' | 'right'; wide?: boolean }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (e: Event) => { const d = ref.current; if (d?.open && (e instanceof KeyboardEvent ? e.key === 'Escape' : !d.contains(e.target as Node))) d.open = false; };
    document.addEventListener('pointerdown', close); document.addEventListener('keydown', close);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', close); };
  }, []);
  return (
    <details ref={ref} className="group relative">
      <summary className={cn('lens-pill cursor-pointer list-none [&::-webkit-details-marker]:hidden', active && 'lens-pill-on')}>{icon}{label}<span aria-hidden className="text-[9px] opacity-60 transition group-open:rotate-180">▼</span></summary>
      <div className={cn('lens-pop max-sm:fixed max-sm:inset-x-4 max-sm:top-24 max-sm:w-auto', align === 'right' ? 'right-0' : 'left-0', wide ? 'w-[26rem]' : 'w-60')}>{children}</div>
    </details>
  );
}

export function ShareButton() {
  const [done, setDone] = useState(false);
  return <button type="button" className="lens-pill" onClick={async () => { try { await navigator.clipboard.writeText(window.location.href); setDone(true); setTimeout(() => setDone(false), 1800); } catch { setDone(false); } }}>{done ? 'Link copied' : 'Copy link'}</button>;
}

/** An ad's picture. Videos show a still and play silently while the pointer is over them. A file that is gone shows its initials. */
export function Media({ img, video, alt, fit = 'cover', className }: { img?: string | null; video?: string | null; alt: string; fit?: 'cover' | 'contain'; className?: string }) {
  const [bad, setBad] = useState(false), [play, setPlay] = useState(false);
  const still = img && !bad;
  return (
    <span className={cn('relative block overflow-hidden bg-canvas', className)} onPointerEnter={(e) => e.pointerType === 'mouse' && setPlay(true)} onPointerLeave={() => setPlay(false)}>
      {/* eslint-disable-next-line @next/next/no-img-element -- remote ad pictures, never optimised or stored here */}
      {still ? <img src={img} alt={alt} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setBad(true)} className={cn('h-full w-full', fit === 'cover' ? 'object-cover' : 'object-contain')} />
        : video ? <video src={`${video}#t=0.5`} muted playsInline preload="metadata" aria-label={alt} className={cn('h-full w-full', fit === 'cover' ? 'object-cover' : 'object-contain')} />
        : <span className="lens-noimg grid h-full w-full place-items-center"><ImageOff className="size-5 opacity-50" aria-hidden /><span className="sr-only">No picture for {alt}</span></span>}
      {video && play && <video src={video} muted loop autoPlay playsInline className={cn('absolute inset-0 h-full w-full bg-black', fit === 'cover' ? 'object-cover' : 'object-contain')} />}
      {video && !play && <span className="lens-play"><Play className="size-3.5 translate-x-px fill-current" aria-hidden /></span>}
    </span>
  );
}

export const PrintButton = () => <button type="button" className="lens-pill" onClick={() => window.print()}>Print or PDF</button>;
export function CopyText({ value, label = 'Copy' }: { value: string; label?: string }) {
  const [done, setDone] = useState(false);
  return <button type="button" className="lens-pill" onClick={async () => { try { await navigator.clipboard.writeText(value); setDone(true); setTimeout(() => setDone(false), 1600); } catch { setDone(false); } }}>{done ? 'Copied' : label}</button>;
}
/** A video with its timed script: press a line to jump there; the line being spoken is marked. */
export function Transcript({ video, poster, lines }: { video: string | null; poster: string | null; lines: { s: number; e: number; t: string }[] }) {
  const ref = useRef<HTMLVideoElement>(null), [now, setNow] = useState(-1);
  const at = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  const timed = lines.some((l) => l.e > 0), text = lines.map((l) => `${at(l.s)}  ${l.t}`).join('\n');
  return <div className="grid gap-5 lg:grid-cols-[minmax(0,20rem)_1fr]">
    {video && <video ref={ref} controls playsInline preload="metadata" poster={poster ?? undefined} src={video} onTimeUpdate={(e) => setNow(e.currentTarget.currentTime)} className="aspect-[4/5] w-full rounded-2xl bg-black object-contain" />}
    <div className="min-w-0"><div className="mb-3 flex flex-wrap gap-2">{timed && <CopyText value={text} label="Copy with times" />}<CopyText value={lines.map((l) => l.t).join(' ')} label="Copy text only" /></div>
      {!timed ? <p className="max-h-[32rem] overflow-y-auto text-sm leading-relaxed">{lines.map((l) => l.t).join(' ')}</p> : <ol className="grid max-h-[32rem] gap-0.5 overflow-y-auto">{lines.map((l, i) => <li key={i}><button type="button" onClick={() => { const v = ref.current; if (v) { v.currentTime = l.s; void v.play().catch(() => {}); } }} className={cn('lens-line', now >= l.s && now < l.e && 'is-now')}><span className="lens-time">{at(l.s)}</span><span>{l.t}</span></button></li>)}</ol>}</div></div>;
}
/** Report templates in a window, as the first step of a new report. */
export function Dialog({ label, title, children, primary = true }: { label: React.ReactNode; title: string; children: React.ReactNode; primary?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  return <><button type="button" className={cn('lens-pill', primary && 'lens-pill-on')} onClick={() => ref.current?.showModal()}>{label}</button>
    <dialog ref={ref} aria-label={title} className="lens-dialog" onClick={(e) => e.target === ref.current && ref.current.close()}><div className="p-5 sm:p-7"><div className="mb-4 flex items-start justify-between gap-4"><h2 className="text-xl font-extrabold tracking-tight">{title}</h2><button type="button" className="lens-icon-btn shrink-0" aria-label="Close" onClick={() => ref.current?.close()}>×</button></div>{children}</div></dialog></>;
}
