#!/bin/sh
# Creates every secret the stack needs, once, and hands each service only its own copies.
# Safe to run on every start: existing secrets are never regenerated.
set -eu
umask 077

ROOT="${SECRETS_DIR:-/secrets}"
SOURCE="$ROOT/.source"

mkdir -p "$SOURCE"
# Services run as different users and must be able to traverse the root, but not list it.
chmod 0711 "$ROOT"

generate() {
  if [ ! -s "$SOURCE/$1" ]; then
    # Written to a temporary file first: an interrupted run must not leave a truncated secret.
    head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n' >"$SOURCE/$1.tmp"
    mv "$SOURCE/$1.tmp" "$SOURCE/$1"
    echo "generated $1"
  fi
}

# install_for SERVICE UID GID FILE  (content from stdin)
install_for() {
  mkdir -p "$ROOT/$1"
  cat >"$ROOT/$1/$4.tmp"
  chown "$2:$3" "$ROOT/$1" "$ROOT/$1/$4.tmp"
  chmod 0500 "$ROOT/$1"
  chmod 0400 "$ROOT/$1/$4.tmp"
  mv "$ROOT/$1/$4.tmp" "$ROOT/$1/$4"
}

for name in postgres_password api_db_password worker_db_password rabbitmq_password jwt_secret worker_token; do
  generate "$name"
done

# UIDs come from the official images and from the worker Dockerfile.
for name in postgres_password api_db_password worker_db_password; do
  install_for postgres 70 70 "$name" <"$SOURCE/$name"
done

for name in api_db_password rabbitmq_password jwt_secret worker_token; do
  install_for api 1000 1000 "$name" <"$SOURCE/$name"
done

for name in worker_db_password rabbitmq_password worker_token; do
  install_for worker 10001 10001 "$name" <"$SOURCE/$name"
done

# The RabbitMQ image refuses to start with RABBITMQ_DEFAULT_PASS_FILE, so it gets a config file.
install_for rabbitmq 100 101 rabbitmq.conf <<CONF
default_user = taskflow
default_pass = $(cat "$SOURCE/rabbitmq_password")
default_user_tags.administrator = false
CONF

echo "secrets ready"
