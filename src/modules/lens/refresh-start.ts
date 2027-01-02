import 'server-only';
import { env } from '@/core/env';

export async function startStep(id: string) {
  const r = await fetch(`${env().MT_APP_URL}/api/lens/refresh`, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20_000), headers: { authorization: `Bearer ${process.env.CRON_SECRET ?? ''}`, 'content-type': 'application/json' }, body: JSON.stringify({ id }) });
  if (r.status !== 202) throw new Error(`refresh step ${r.status}`);
}
