#!/usr/bin/env bash
# Applies every migration in db/migrations to a THROWAWAY local PostgreSQL cluster,
# re-applies to verify migrations are not accidentally re-runnable, runs db/tests/*.sql,
# and checks concurrent job claiming with FOR UPDATE SKIP LOCKED.
#
# Usage: scripts/test-db.sh            (uses PG_BIN or /usr/lib/postgresql/16/bin)
#        PG_TEST_URL=postgres://...    (use an existing empty database instead; never a shared one)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PG_BIN="${PG_BIN:-/usr/lib/postgresql/16/bin}"
CLEANUP=""

if [[ -z "${PG_TEST_URL:-}" ]]; then
  WORK="$(mktemp -d /tmp/tailedge-pgtest.XXXXXX)"
  chmod 755 "$WORK"
  RUN=()
  if [[ "$(id -u)" == "0" ]]; then chown postgres "$WORK"; RUN=(runuser -u postgres --); fi
  "${RUN[@]}" "$PG_BIN/initdb" -D "$WORK/data" -A trust -U tailedge >/dev/null
  "${RUN[@]}" "$PG_BIN/pg_ctl" -D "$WORK/data" -o "-k $WORK -p 55432 -c listen_addresses=''" -l "$WORK/log" -w start >/dev/null
  CLEANUP="$WORK"
  trap '"${RUN[@]}" "$PG_BIN/pg_ctl" -D "$CLEANUP/data" -m fast stop >/dev/null 2>&1 || true' EXIT
  PG_TEST_URL="postgresql://tailedge@localhost/postgres?host=$WORK&port=55432"
fi

PSQL=(psql "$PG_TEST_URL" -v ON_ERROR_STOP=1 -q -X)
echo "== applying migrations"
for f in "$ROOT"/db/migrations/*.sql; do echo "   $(basename "$f")"; "${PSQL[@]}" -f "$f"; done

echo "== re-applying 0001 must fail (no silent double-apply)"
if "${PSQL[@]}" -f "$ROOT/db/migrations/0001_foundation.sql" >/dev/null 2>&1; then echo "FAIL: re-apply succeeded"; exit 1; fi
echo "   ok (rejected)"

echo "== behavioural SQL tests"
for f in "$ROOT"/db/tests/*.sql; do echo "   $(basename "$f")"; "${PSQL[@]}" -t -f "$f"; done

echo "== concurrent claim with SKIP LOCKED"
CLAIM="UPDATE jobs SET status='running', locked_by=:'w', locked_until=now()+interval '5 min'
       WHERE id = (SELECT id FROM jobs WHERE status='queued' ORDER BY id FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING id;"
# Session A claims inside a transaction and holds the row lock for 3 s.
( printf "BEGIN;\n%s\nSELECT pg_sleep(3);\nCOMMIT;\n" "$CLAIM" | "${PSQL[@]}" -t -A -v w=A > /tmp/tailedge-claim-a.txt ) &
sleep 1
B=$(printf "%s\n" "$CLAIM" | "${PSQL[@]}" -t -A -v w=B | head -1)
wait
A=$(head -1 /tmp/tailedge-claim-a.txt)
echo "   worker A claimed job $A, worker B claimed job $B"
[[ -n "$A" && -n "$B" && "$A" != "$B" ]] || { echo "FAIL: concurrent claim overlap"; exit 1; }
rm -f /tmp/tailedge-claim-a.txt
echo "== TypeScript DB integration tests (fresh database per test file)"
( cd "$ROOT" && PG_TEST_URL="$PG_TEST_URL" npx vitest run tests/db )
echo "== DB TESTS PASSED"
