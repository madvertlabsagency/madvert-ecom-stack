import { RefreshCw } from 'lucide-react';
import type { Tx } from '@/core/db';
import { lastRefresh, sourceStatus, type Refresh } from '@/modules/lens/refresh';
import { refreshAction } from '@/app/lens/actions';
import { Reload } from './reload';

export const refreshState = async (tx: Tx, brandId: string) => ({ ready: (await sourceStatus(tx, brandId)) !== 'none', last: await lastRefresh(tx, brandId) });
type State = Awaited<ReturnType<typeof refreshState>>;

/** Only shown once an ad source is connected, and only to people who may use it. */
export function RefreshButton({ s, can, path, id }: { s: State; can: boolean; path: string; id?: string }) {
  if (!s.ready || !can) return null;
  const busy = s.last?.status === 'running';
  return <form action={refreshAction}><input type="hidden" name="path" value={path} />{id && <input type="hidden" name="id" value={id} />}<button className="lens-pill disabled:opacity-70" disabled={busy}><RefreshCw className={`size-4 ${busy ? 'animate-spin motion-reduce:animate-none' : ''}`} aria-hidden />{busy ? 'Collecting' : 'Get new ads'}</button></form>;
}
const n = (v: number, one: string) => `${v.toLocaleString('en-US')} ${one}${v === 1 ? '' : 's'}`;
function says(r: Refresh) {
  const got = `${n(r.ads, 'running ad')} checked${r.transcripts ? `, ${n(r.transcripts, 'transcript')} added` : ''}`;
  return r.status === 'running' ? (r.left ? `${r.total - r.left} of ${n(r.total, 'brand')} done, ${got}.` : `${got}. Finishing transcripts and pictures.`)
    : r.status === 'done' ? `${got}, ${n(r.credits, 'credit')} used.` : `${r.status === 'failed' ? 'It did not finish.' : 'It stopped before the end.'} ${r.ads ? `${got}, and that is saved.` : 'Nothing was saved.'}`;
}
export function RefreshNote({ s, tz }: { s: State; tz: string }) {
  const r = s.last;
  if (!r) return null;
  return <div role="status" className="mb-4 text-xs text-muted">{r.status === 'running' && <Reload />}<p><b>Last collection, {r.created_at.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: tz })}.</b> {says(r)}</p>{r.notes.length > 0 && <ul className="mt-1 list-disc pl-4">{r.notes.slice(0, 8).map((x, i) => <li key={i}>{x}</li>)}</ul>}</div>;
}
