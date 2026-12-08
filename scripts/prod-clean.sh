#!/usr/bin/env sh
# Removes the production stack AND its data volumes. Guarded on purpose:
# takes a database dump first and asks you to type the project name.
set -eu

compose="docker compose -f compose.yaml -f compose.prod.yaml --env-file .env.production --profile tools"
project="inventory-prod"

# Fail loudly on a missing or broken .env.production before asking anything.
$compose config -q

echo "This removes the $project containers and DELETES its database volume."
printf "Type '%s' to continue: " "$project"
read -r answer
if [ "$answer" != "$project" ]; then
  echo "Aborted"
  exit 1
fi

if $compose ps --status running --services 2>/dev/null | grep -qx postgres; then
  echo "Taking a safety dump first..."
  sh scripts/db.sh dump prod
else
  printf "Postgres is not running, so no dump can be taken. Continue anyway? [y/N] "
  read -r go
  [ "$go" = "y" ] || { echo "Aborted"; exit 1; }
fi

$compose down --volumes --remove-orphans
