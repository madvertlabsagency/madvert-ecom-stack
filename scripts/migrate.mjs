// Applies supabase/migrations/*.sql in order to DATABASE_URL, once each. Used by the ERP's Vercel project, whose build
// command is `node scripts/migrate.mjs && next build` (docs/DEPLOYMENT.md). Safe to re-run: applied files are recorded
// in madvert_meta.migrations, each file runs in one transaction, and a lock keeps two builds from running together.
// The app's role cannot create policies on storage.objects, so with MIGRATIONS_SKIP_STORAGE=1 the `do $$ ... end $$;`
// blocks that touch storage are left out and named in the log; run those once in the Supabase SQL editor.
import fs from 'node:fs';
import path from 'node:path';
import postgres from 'postgres';

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set');
const dir = path.join(import.meta.dirname, '..', 'supabase', 'migrations');
const skipStorage = process.env.MIGRATIONS_SKIP_STORAGE === '1';
const sql = postgres(process.env.DATABASE_URL, { prepare: false, max: 1, connect_timeout: 15, onnotice: () => {} });
try {
  await sql.begin((tx) => tx.unsafe(`select pg_advisory_xact_lock(728401);
    create schema if not exists madvert_meta;
    create table if not exists madvert_meta.migrations (name text primary key, applied_at timestamptz not null default now())`));
  for (const name of fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    const text = fs.readFileSync(path.join(dir, name), 'utf8');
    const query = skipStorage
      ? text.replace(/^do \$\$\n[\s\S]*?^end \$\$;/gm, (block) => (block.includes('storage.objects') ? '' : block)) : text;
    const applied = await sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(728401)`;
      if ((await tx`select 1 from madvert_meta.migrations where name = ${name}`).length) return false;
      await tx.unsafe(query);
      await tx`insert into madvert_meta.migrations (name) values (${name})`;
      return true;
    });
    console.log(`${applied ? 'applied ' : 'present '} ${name}${applied && query !== text ? ' (storage block skipped: run it in the SQL editor)' : ''}`);
  }
} finally {
  await sql.end();
}
