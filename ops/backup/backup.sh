#!/usr/bin/env bash
# TailEdge logical database backup (runs as a Railway cron service, see docs/DEPLOYMENT.md § Backups).
#
# 1. pg_dump (custom format, consistent snapshot) of DATABASE_URL.
# 2. Upload to the S3-compatible bucket under ${BACKUP_PREFIX}/daily/, plus a .sha256 sidecar.
# 3. Delete dumps older than BACKUP_RETENTION_DAYS (bucket lifecycle rules are not supported on Railway).
# 4. Restore check (default: every run): download the object back from the bucket, verify the checksum,
#    restore it into a scratch database on the same server, compare schema version and row counts,
#    then drop the scratch database. Any failure exits non-zero so Railway marks the run as failed.
#
# Never prints connection strings or credentials. Never touches any database other than the source
# (read-only dump) and the scratch database named in RESTORE_DB (dropped and recreated).
set -euo pipefail

log() { printf '%s backup: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }
fail() { log "FAILED: $*"; exit 1; }

: "${DATABASE_URL:?DATABASE_URL is required}"
: "${S3_BUCKET:?S3_BUCKET is required}"
: "${AWS_ACCESS_KEY_ID:?AWS_ACCESS_KEY_ID is required}"
: "${AWS_SECRET_ACCESS_KEY:?AWS_SECRET_ACCESS_KEY is required}"
: "${S3_ENDPOINT:?S3_ENDPOINT is required}"
export AWS_DEFAULT_REGION="${AWS_DEFAULT_REGION:-auto}"
PREFIX="${BACKUP_PREFIX:-tailedge}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
RESTORE_CHECK="${RESTORE_CHECK:-always}"     # always | never
RESTORE_DB="${RESTORE_DB:-tailedge_restore_check}"
# Restored row counts must reach this share of the live counts taken after the dump (tables only grow or
# are upserted; a small tolerance covers rows deleted between the dump snapshot and the count).
MIN_ROW_RATIO="${RESTORE_MIN_ROW_RATIO:-0.98}"

[[ "$RESTORE_DB" =~ ^[a-z_][a-z0-9_]*$ ]] || fail "RESTORE_DB must be a plain lowercase identifier"
[[ "$RESTORE_DB" == *restore* ]] || fail "RESTORE_DB must contain 'restore' (safety guard)"

s3cp() { aws --endpoint-url "$S3_ENDPOINT" s3 cp --only-show-errors "$@"; }
s3rm() { aws --endpoint-url "$S3_ENDPOINT" s3 rm --only-show-errors "$@"; }
s3ls() { aws --endpoint-url "$S3_ENDPOINT" s3 ls "$@"; }

# Replace the database name in a postgres URL, keeping host, credentials and query parameters.
with_db() { printf '%s' "$DATABASE_URL" | sed -E "s#^(postgres(ql)?://[^/]+/)[^?]*#\\1$1#"; }

SOURCE_DB="$(psql "$DATABASE_URL" -XAtqc 'select current_database()')"
[[ "$SOURCE_DB" != "$RESTORE_DB" ]] || fail "source and scratch database are the same"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
KEY="$PREFIX/daily/tailedge-$STAMP.dump"

# --- 1. dump ---------------------------------------------------------------------------------------
t0=$(date +%s)
pg_dump --format=custom --compress=6 --no-owner --no-privileges --dbname="$DATABASE_URL" --file="$WORK/db.dump"
SIZE=$(stat -c %s "$WORK/db.dump")
SHA=$(sha256sum "$WORK/db.dump" | cut -d' ' -f1)
log "dumped database in $(( $(date +%s) - t0 ))s, ${SIZE} bytes, sha256 ${SHA}"

# Row counts of the source right after the dump (dump snapshot <= these counts for append/upsert tables).
count_sql="select string_agg(format('%s=%s', c.relname, (xpath('/row/n/text()',
  query_to_xml(format('select count(*) as n from %I.%I', n.nspname, c.relname), false, true, '')))[1]::text), ' ' order by c.relname)
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where c.relkind in ('r','p') and n.nspname = 'public'"
SOURCE_COUNTS="$(psql "$DATABASE_URL" -XAtqc "$count_sql")"
SOURCE_SCHEMA="$(psql "$DATABASE_URL" -XAtqc "select coalesce(string_agg(version, ',' order by version), '') from schema_migrations")"

# --- 2. upload -------------------------------------------------------------------------------------
t0=$(date +%s)
s3cp "$WORK/db.dump" "s3://$S3_BUCKET/$KEY"
printf '%s  %s\n' "$SHA" "$(basename "$KEY")" > "$WORK/db.dump.sha256"
s3cp "$WORK/db.dump.sha256" "s3://$S3_BUCKET/$KEY.sha256"
log "uploaded s3://<bucket>/$KEY in $(( $(date +%s) - t0 ))s"

# --- 3. retention ----------------------------------------------------------------------------------
cutoff=$(date -u -d "@$(( $(date +%s) - RETENTION_DAYS * 86400 ))" +%Y%m%dT%H%M%SZ)
LISTING="$(s3ls "s3://$S3_BUCKET/$PREFIX/daily/")" || fail "cannot list backups for retention"
deleted=0; kept=0
while read -r _ _ _ name; do
  [[ "$name" =~ ^tailedge-([0-9]{8}T[0-9]{6}Z)\.dump(\.sha256)?$ ]] || continue
  if [[ "${BASH_REMATCH[1]}" < "$cutoff" ]]; then
    s3rm "s3://$S3_BUCKET/$PREFIX/daily/$name"; deleted=$((deleted + 1))
  elif [[ -z "${BASH_REMATCH[2]}" ]]; then
    kept=$((kept + 1))
  fi
done <<< "$LISTING"
(( kept >= 1 )) || fail "retention: the dump just uploaded is not listed"
log "retention ${RETENTION_DAYS}d: deleted ${deleted} objects, ${kept} dumps kept"

# --- 4. restore check ------------------------------------------------------------------------------
if [[ "$RESTORE_CHECK" == "never" ]]; then log "restore check skipped (RESTORE_CHECK=never)"; exit 0; fi
t0=$(date +%s)
rm -f "$WORK/db.dump"
s3cp "s3://$S3_BUCKET/$KEY" "$WORK/restore.dump"
GOT=$(sha256sum "$WORK/restore.dump" | cut -d' ' -f1)
[[ "$GOT" == "$SHA" ]] || fail "checksum mismatch after download"

psql "$DATABASE_URL" -XqtA -v ON_ERROR_STOP=1 -c "drop database if exists $RESTORE_DB" -c "create database $RESTORE_DB"
SCRATCH_URL="$(with_db "$RESTORE_DB")"
cleanup_scratch() { psql "$DATABASE_URL" -XqtA -c "drop database if exists $RESTORE_DB" >/dev/null 2>&1 || true; }
trap 'cleanup_scratch; rm -rf "$WORK"' EXIT

pg_restore --no-owner --no-privileges --exit-on-error --dbname="$SCRATCH_URL" "$WORK/restore.dump"
RESTORED_DB="$(psql "$SCRATCH_URL" -XAtqc 'select current_database()')"
[[ "$RESTORED_DB" == "$RESTORE_DB" ]] || fail "restore did not target the scratch database"

RESTORED_SCHEMA="$(psql "$SCRATCH_URL" -XAtqc "select coalesce(string_agg(version, ',' order by version), '') from schema_migrations")"
[[ "$RESTORED_SCHEMA" == "$SOURCE_SCHEMA" ]] || fail "schema_migrations differ (source: $SOURCE_SCHEMA, restored: $RESTORED_SCHEMA)"
RESTORED_COUNTS="$(psql "$SCRATCH_URL" -XAtqc "$count_sql")"

declare -A restored=()
for kv in $RESTORED_COUNTS; do restored[${kv%%=*}]=${kv#*=}; done
tables=0; total=0
for kv in $SOURCE_COUNTS; do
  t=${kv%%=*}; src=${kv#*=}; got=${restored[$t]:-missing}
  [[ "$got" != missing ]] || fail "table $t missing after restore"
  if (( src > 0 )); then
    awk -v g="$got" -v s="$src" -v r="$MIN_ROW_RATIO" 'BEGIN { exit !(g >= s * r) }' \
      || fail "table $t: restored $got rows, source has $src (minimum ratio $MIN_ROW_RATIO)"
  fi
  tables=$((tables + 1)); total=$((total + got))
done
(( tables > 0 )) || fail "no tables compared"
log "restore check passed in $(( $(date +%s) - t0 ))s: ${tables} tables, ${total} rows, schema ${SOURCE_SCHEMA##*,}"
log "done: $KEY"
