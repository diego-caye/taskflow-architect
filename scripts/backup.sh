#!/usr/bin/env bash
# Dumps both databases and keeps the most recent copies of each one.
#
# Restore one with:
#   docker compose exec -T postgres pg_restore --username=postgres --clean --if-exists \
#     --dbname=taskflow_api < taskflow_api-<timestamp>.dump
#
# After restoring taskflow_api, rebuild the data of the worker (see "Operación" in the README): it is
# ahead of the restored tasks and would ignore their next events.
set -Eeuo pipefail

APP_DIR="${APP_DIR:-/opt/taskflow/app}"
BACKUP_DIR="${BACKUP_DIR:-/opt/taskflow/backups}"
KEEP="${KEEP:-7}"
readonly APP_DIR BACKUP_DIR KEEP
readonly DATABASES=(taskflow_api taskflow_worker)

die() {
  echo "error: $*" >&2
  exit 1
}

[[ "$KEEP" =~ ^[1-9][0-9]*$ ]] || die "KEEP must be a positive integer"
[[ "$BACKUP_DIR" == /*/* && -d "$BACKUP_DIR" ]] || die "BACKUP_DIR must be an existing absolute path"
cd "$APP_DIR"
umask 077

in_postgres() {
  docker compose exec -T postgres "$@"
}

timestamp="$(date -u +%Y%m%dT%H%M%SZ)"
for database in "${DATABASES[@]}"; do
  # Always the same name: what an interrupted run leaves behind is overwritten by the next one.
  partial="$BACKUP_DIR/$database.partial"
  file="$BACKUP_DIR/$database-$timestamp.dump"

  in_postgres pg_dump --username=postgres --format=custom "$database" >"$partial"
  # A dump that cannot be read back is not a backup. Only a verified one gets its final name, and
  # old copies are deleted after that.
  in_postgres pg_restore --list <"$partial" >/dev/null
  mv -- "$partial" "$file"
  echo "saved $file ($(stat --format=%s -- "$file") bytes)"

  # The timestamp sorts chronologically, so everything after the first KEEP is old.
  mapfile -t old_dumps < <(
    find "$BACKUP_DIR" -maxdepth 1 -type f -name "$database-*.dump" | sort --reverse |
      tail --lines="+$((KEEP + 1))"
  )
  for old in "${old_dumps[@]}"; do
    find "$old" -maxdepth 0 -type f -name "$database-*.dump" -printf 'deleted %p\n' -delete
  done
done
