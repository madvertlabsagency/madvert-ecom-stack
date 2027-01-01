#!/usr/bin/env bash
# Starts a throwaway local Postgres 16 with the Supabase compatibility shim and all migrations applied.
# Usage: bash scripts/local-db.sh   ->   DATABASE_URL=postgres://postgres@127.0.0.1:54329/madvert
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PGBIN="${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | tail -1)}"
DATA="$ROOT/.local-pg"
PORT="${PGPORT_LOCAL:-54329}"
if [ "$(id -u)" = "0" ]; then RUN="runuser -u postgres --"; else RUN=""; fi
if [ ! -d "$DATA" ]; then
  mkdir -p "$DATA"; [ -n "$RUN" ] && chown postgres "$DATA"
  $RUN "$PGBIN/initdb" -D "$DATA" -U postgres --auth=trust >/dev/null
fi
if ! $RUN "$PGBIN/pg_ctl" -D "$DATA" status >/dev/null 2>&1; then
  $RUN "$PGBIN/pg_ctl" -D "$DATA" -o "-p $PORT -k /tmp -c listen_addresses=127.0.0.1" -l "$DATA/server.log" start >/dev/null
  sleep 1
fi
PSQL="psql -h 127.0.0.1 -p $PORT -U postgres -v ON_ERROR_STOP=1 -q"
$PSQL -d postgres -c "drop database if exists madvert" -c "create database madvert encoding 'UTF8' lc_collate 'C.UTF-8' lc_ctype 'C.UTF-8' template template0"
$PSQL -d madvert -f "$ROOT/scripts/supabase-compat.sql"
for f in "$ROOT"/supabase/migrations/*.sql; do $PSQL -d madvert -f "$f"; done
# Demo data is loaded from the admin (Settings › Load demo data): rows are flagged is_demo and kept out of analytics.
echo "DATABASE_URL=postgres://postgres@127.0.0.1:$PORT/madvert"
