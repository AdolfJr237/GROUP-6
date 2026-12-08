#!/usr/bin/env sh
# Database helpers for the Docker stack.
#   scripts/db.sh dump    [dev|prod]           -> backups/<env>-<timestamp>.dump
#   scripts/db.sh restore [dev|prod] <file>    -> restores a dump (drops existing objects)
set -eu

action="${1:-}"
target="${2:-dev}"

case "$target" in
  dev)  compose="docker compose -f compose.yaml -f compose.dev.yaml" ;;
  prod) compose="docker compose -f compose.yaml -f compose.prod.yaml --env-file .env.production" ;;
  *) echo "Unknown target '$target' (use dev or prod)" >&2; exit 1 ;;
esac

case "$action" in
  dump)
    mkdir -p backups
    # Dumps hold real data: readable by the owner only.
    umask 077
    file="backups/${target}-$(date +%Y%m%d-%H%M%S).dump"
    # Write to a temp file and rename on success, so a failed dump never
    # leaves a normal looking but truncated backup behind.
    trap 'rm -f "$file.tmp"' EXIT
    # Credentials come from the container's own env, never from the host shell.
    $compose exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$file.tmp"
    mv "$file.tmp" "$file"
    trap - EXIT
    echo "Saved $file"
    ;;
  restore)
    file="${3:-}"
    if [ -z "$file" ] || [ ! -f "$file" ]; then
      echo "Usage: scripts/db.sh restore [dev|prod] <file.dump>" >&2
      exit 1
    fi
    if [ "$target" = "prod" ]; then
      printf "This overwrites the PROD database from %s. Type 'restore' to continue: " "$file"
      read -r answer
      [ "$answer" = "restore" ] || { echo "Aborted"; exit 1; }
    fi
    $compose exec -T postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --no-owner' < "$file"
    echo "Restored $file"
    ;;
  *)
    echo "Usage: scripts/db.sh <dump|restore> [dev|prod] [file]" >&2
    exit 1
    ;;
esac
