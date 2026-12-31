#!/usr/bin/env bash
# Installs or updates TaskFlow on an Ubuntu server. Run with --help for details.
set -Eeuo pipefail

readonly BASE_DIR=/opt/taskflow
readonly APP_DIR="$BASE_DIR/app"
readonly BACKUP_DIR="$BASE_DIR/backups"
readonly SERVICE_USER=taskflow
readonly UNIT_DIR=/etc/systemd/system
readonly UNITS=(taskflow.service taskflow-backup.service taskflow-backup.timer)
readonly REQUIRED_COMMANDS=(docker systemctl curl rsync ufw)
# First Compose version with additional_contexts, which the image builds use.
readonly MIN_COMPOSE_VERSION=2.17.0
readonly HEALTH_TIMEOUT_SECONDS=120
readonly DEFAULT_PORT=8080

SOURCE_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
readonly SOURCE_DIR

dry_run=false
configure_firewall=true
http_port=""

usage() {
  cat <<USAGE
Usage: sudo scripts/deploy.sh [options]

Installs TaskFlow in $BASE_DIR and manages it with systemd. It can be run again at any time: it
updates the code and restarts only what changed. Data and generated secrets are kept.

Options:
  --port PORT       Port published by Nginx (default: the current one, or $DEFAULT_PORT the first time)
  --skip-firewall   Do not change the ufw configuration
  --dry-run         Print the commands that would change the system, without running them
  --help            Show this help

Requires Ubuntu with Docker Engine, Docker Compose $MIN_COMPOSE_VERSION or later, ufw, rsync and curl.

Security notes:
  * The "$SERVICE_USER" user belongs to the "docker" group, and whoever controls Docker controls the
    host: it is equivalent to root. That is why it has no login shell and cannot modify the code
    that it runs. Rootless Docker would be the alternative.
  * Docker publishes ports with its own iptables rules, which are evaluated before those of ufw. A
    "ufw deny" does NOT close a port published by a container. What protects this server is that
    only Nginx publishes one. To filter it by address, use the DOCKER-USER chain or the firewall of
    your cloud provider.
USAGE
}

log() { printf '==> %s\n' "$*"; }
warn() { printf 'warning: %s\n' "$*" >&2; }
die() {
  printf 'error: %s\n' "$*" >&2
  exit 1
}

on_error() {
  printf 'error: exit code %s at line %s: %s\n' "$1" "$2" "$3" >&2
  printf 'Fix the cause and run the script again: the completed steps are safe to repeat.\n' >&2
  exit "$1"
}
trap 'on_error "$?" "$LINENO" "$BASH_COMMAND"' ERR

# Every command that changes the system goes through here.
run() {
  if "$dry_run"; then
    printf '[dry-run]'
    printf ' %q' "$@"
    printf '\n'
  else
    # Reported here because the trap would only show the literal "$@".
    "$@" || on_error "$?" "${BASH_LINENO[0]}" "$*"
  fi
}

# With --dry-run it only warns, so that the plan can be reviewed on any machine.
require() {
  if "$dry_run"; then warn "$*"; else die "$*"; fi
}

is_port() {
  [[ "$1" =~ ^[1-9][0-9]{0,4}$ ]] && (($1 <= 65535))
}

parse_arguments() {
  while (($# > 0)); do
    case "$1" in
      --port)
        is_port "${2:-}" || die "--port needs a number between 1 and 65535"
        http_port="$2"
        shift
        ;;
      --skip-firewall) configure_firewall=false ;;
      --dry-run) dry_run=true ;;
      --help | -h)
        usage
        exit 0
        ;;
      *) die "unknown option: $1 (see --help)" ;;
    esac
    shift
  done
}

# Without --port, an update keeps the port that the server already uses.
resolve_port() {
  [[ -z "$http_port" ]] || return 0
  http_port="$(sed --quiet 's/^HTTP_PORT=//p' "$APP_DIR/.env" 2>/dev/null || true)"
  http_port="${http_port:-$DEFAULT_PORT}"
  is_port "$http_port" || die "HTTP_PORT is not valid in $APP_DIR/.env: $http_port"
}

check_prerequisites() {
  log "Checking prerequisites"
  ((EUID == 0)) || require "this script must run as root"
  grep --quiet '^ID=ubuntu$' /etc/os-release 2>/dev/null || require "this script supports Ubuntu only"

  local command
  for command in "${REQUIRED_COMMANDS[@]}"; do
    if [[ "$command" == ufw ]] && ! "$configure_firewall"; then continue; fi
    command -v "$command" >/dev/null || require "missing command: $command"
  done

  local version
  version="$(docker compose version --short 2>/dev/null || true)"
  # Sorted by version, the minimum has to come first.
  printf '%s\n' "$MIN_COMPOSE_VERSION" "${version#v}" | sort --version-sort --check=quiet ||
    require "Docker Compose $MIN_COMPOSE_VERSION or later is needed, found: ${version:-none}"
}

create_service_user() {
  log "Creating the system user"
  if id -- "$SERVICE_USER" >/dev/null 2>&1; then
    echo "user $SERVICE_USER already exists"
  else
    run useradd --system --user-group --no-create-home --home-dir "$BASE_DIR" \
      --shell /usr/sbin/nologin "$SERVICE_USER"
  fi
  run usermod --append --groups docker "$SERVICE_USER"
}

install_files() {
  log "Installing the files in $BASE_DIR"
  run install --directory --owner=root --group="$SERVICE_USER" --mode=0750 "$BASE_DIR"
  run install --directory --owner="$SERVICE_USER" --group="$SERVICE_USER" --mode=0700 "$BACKUP_DIR"
  # Owned by root: the service can read its code but not change it. The permissions below are open
  # because the images inherit them, and the parent directory already keeps other users out.
  run rsync --archive --delete --chown=root:"$SERVICE_USER" --chmod=D0755,F0644 \
    --exclude=/.git --exclude=/.env --exclude=node_modules --exclude=.venv --exclude=.terraform \
    "$SOURCE_DIR/" "$APP_DIR/"
  run chmod 0755 "$APP_DIR/scripts/backup.sh"

  # An existing .env may have been customized, so only the port is updated.
  if [[ ! -e "$APP_DIR/.env" ]]; then
    run install --owner=root --group="$SERVICE_USER" --mode=0640 \
      "$SOURCE_DIR/.env.example" "$APP_DIR/.env"
  fi
  run sed --in-place "s/^HTTP_PORT=.*/HTTP_PORT=$http_port/" "$APP_DIR/.env"
}

install_services() {
  log "Installing the systemd units"
  local unit
  for unit in "${UNITS[@]}"; do
    run install --owner=root --group=root --mode=0644 \
      "$SOURCE_DIR/scripts/systemd/$unit" "$UNIT_DIR/$unit"
  done
  run systemctl daemon-reload

  log "Starting the stack (the first time it builds the images)"
  run systemctl enable taskflow.service
  # Reload runs "docker compose up" again, which only recreates the containers that changed.
  run systemctl reload-or-restart taskflow.service
  run systemctl enable --now taskflow-backup.timer
}

set_up_firewall() {
  if ! "$configure_firewall"; then
    log "Skipping the firewall"
    return
  fi
  log "Configuring the firewall"
  # The SSH rules go first: enabling ufw without them would lock the administrator out.
  # A ListenAddress can have its own port, which sshd does not report as "port".
  local ssh_ports port
  ssh_ports="$({ sshd -T 2>/dev/null || true; } |
    awk '$1 == "port" || $1 == "listenaddress" { sub(/.*:/, "", $2); print $2 }' | sort --unique)"
  for port in ${ssh_ports:-22}; do
    run ufw allow "$port/tcp" comment SSH
  done
  run ufw allow "$http_port/tcp" comment TaskFlow
  run ufw default deny incoming
  run ufw default allow outgoing
  run ufw --force enable
  warn "Docker bypasses ufw for published ports (see --help)"
}

check_health() {
  local url="http://127.0.0.1:$http_port/health/ready"
  log "Waiting for $url"
  if "$dry_run"; then
    run curl --fail --silent "$url"
    return
  fi

  local deadline=$((SECONDS + HEALTH_TIMEOUT_SECONDS)) response
  while ((SECONDS < deadline)); do
    if response="$(curl --fail --silent --max-time 5 "$url")"; then
      printf '\nOK: TaskFlow is running on port %s\n%s\n' "$http_port" "$response"
      return
    fi
    sleep 3
  done
  printf '\nFAILED: TaskFlow did not become healthy in %s seconds\n' "$HEALTH_TIMEOUT_SECONDS" >&2
  (cd "$APP_DIR" && docker compose ps --all) >&2 || true
  die "check the logs with: journalctl -u taskflow.service"
}

main() {
  parse_arguments "$@"
  resolve_port
  check_prerequisites
  create_service_user
  install_files
  install_services
  set_up_firewall
  check_health
}

main "$@"
