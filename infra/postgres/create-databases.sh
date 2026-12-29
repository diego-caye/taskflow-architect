#!/bin/sh
# Creates one database and one login role per service. Idempotent.
# Runs as an init hook of the PostgreSQL image and as a one-off task against RDS, where the
# administrator is not a superuser.
set -eu

read_secret() {
  eval "value=\${$1:-}"
  eval "file=\${$1_FILE:-}"
  if [ -z "$value" ] && [ -n "$file" ]; then
    value="$(cat "$file")"
  fi
  if [ -z "$value" ]; then
    echo "error: $1 or $1_FILE is required" >&2
    exit 1
  fi
  printf '%s' "$value"
}

API_DB_PASSWORD="$(read_secret API_DB_PASSWORD)"
WORKER_DB_PASSWORD="$(read_secret WORKER_DB_PASSWORD)"
export API_DB_PASSWORD WORKER_DB_PASSWORD
export PGUSER="${PGUSER:-${POSTGRES_USER:-postgres}}"

create_database() {
  SERVICE_ROLE="$1" SERVICE_PASSWORD="$2" psql --quiet --no-psqlrc --set ON_ERROR_STOP=1 --dbname postgres <<'SQL'
\getenv role SERVICE_ROLE
\getenv password SERVICE_PASSWORD

SELECT format('CREATE ROLE %I LOGIN', :'role')
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = :'role') \gexec

ALTER ROLE :"role" PASSWORD :'password';

-- Without superuser, creating a database owned by another role requires membership in it.
GRANT :"role" TO CURRENT_USER;

SELECT format('CREATE DATABASE %I OWNER %I', :'role', :'role')
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = :'role') \gexec

-- PostgreSQL lets every role connect to every database by default.
REVOKE ALL ON DATABASE :"role" FROM PUBLIC;
SQL
  echo "database $1 ready"
}

create_database taskflow_api "$API_DB_PASSWORD"
create_database taskflow_worker "$WORKER_DB_PASSWORD"
