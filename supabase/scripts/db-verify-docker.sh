#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
project="locker-verify-${UID:-local}-$(date +%s)-$$"
compose=(docker compose --project-name "$project" --file "$root/supabase/docker-compose.yml" --profile db)

cleanup() {
  "${compose[@]}" down --remove-orphans >/dev/null
}
trap cleanup EXIT INT TERM

"${compose[@]}" up --detach --wait postgres
printf 'PostgreSQL container architecture: '
"${compose[@]}" exec -T postgres uname -m
printf 'PostgreSQL version: '
"${compose[@]}" exec -T postgres psql -U postgres -XqAt -c 'show server_version'

bash "$root/.github/scripts/verify-postgres.sh" \
  "${compose[@]}" exec -T postgres psql -U postgres
