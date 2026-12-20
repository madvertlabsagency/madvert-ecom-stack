import 'server-only';
import postgres from 'postgres';
import { env } from './env';

export type Sql = postgres.Sql;
/** All domain functions run inside a transaction (asUser / asSystem). */
export type Tx = postgres.TransactionSql;

let client: postgres.Sql | null = null;

/** Shared connection pool. Use Supabase's transaction pooler URL in production (prepare: false). */
export function db(): postgres.Sql {
  if (!client) {
    client = postgres(env().DATABASE_URL, {
      prepare: false,
      max: Number(process.env.DB_POOL_MAX ?? 5),
      idle_timeout: 20,
      connect_timeout: 10,
      onnotice: () => {},
      transform: { undefined: null },
    });
  }
  return client;
}

/**
 * Runs `fn` in a transaction as the signed-in staff member: role `authenticated` with the user's id in
 * `request.jwt.claims`, exactly as Supabase does. Every query inside is filtered by RLS.
 */
export async function asUser<T>(userId: string, fn: (tx: postgres.TransactionSql) => Promise<T>): Promise<T> {
  return db().begin(async (tx) => {
    await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: userId, role: 'authenticated' })}, true)`;
    await tx`set local role authenticated`;
    return fn(tx);
  }) as Promise<T>;
}

/** Server-only work (webhooks, jobs, App Proxy). Callers must scope every query by brand. */
export async function asSystem<T>(fn: (tx: postgres.TransactionSql) => Promise<T>): Promise<T> {
  return db().begin(fn) as Promise<T>;
}

export type Need = 'manage' | 'operate' | 'finance' | 'support' | 'read';

/**
 * Staff-initiated domain operations (record events, imports, connections). Authorization is checked inside
 * the database with the user's own claims (core.can_brand, the same function RLS uses); then the operation
 * runs with the server role so multi-table domain logic (events, exceptions, jobs, audit) stays consistent.
 * The user's id is kept in the claims, so audit entries are attributed to them.
 */
export async function staffAction<T>(userId: string, brandId: string, need: Need, fn: (tx: postgres.TransactionSql) => Promise<T>): Promise<T> {
  return db().begin(async (tx) => {
    await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: userId, role: 'authenticated' })}, true)`;
    await tx`set local role authenticated`;
    const [ok] = need === 'read'
      ? await tx`select core.can_read_brand(${brandId}) as ok`
      : await tx`select core.can_brand(${brandId}, ${need}) as ok`;
    if (!ok?.ok) throw new Error('You do not have permission for this action.');
    await tx`reset role`;
    return fn(tx);
  }) as Promise<T>;
}
