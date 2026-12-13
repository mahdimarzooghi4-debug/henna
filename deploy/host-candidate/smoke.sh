#!/usr/bin/env bash
# Execute only on an approved disposable Docker host. Never target a real DB.
set -euo pipefail

root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
name="henna-candidate-$(date +%s)-$$"
compose=(docker compose --ansi never --env-file /dev/null
  --project-directory "$root/deploy/host-candidate"
  --project-name "$name" --file "$root/deploy/host-candidate/compose.yaml")

cleanup() {
  local result=$?
  trap - EXIT
  if (( result != 0 )); then
    "${compose[@]}" logs --no-color --tail=80 api postgres >&2 || true
  fi
  "${compose[@]}" down --volumes --remove-orphans >&2 || true
  exit "$result"
}
trap cleanup EXIT

"${compose[@]}" config --quiet
"${compose[@]}" build api
"${compose[@]}" pull postgres probe
"${compose[@]}" up -d --wait --wait-timeout 60 postgres
"${compose[@]}" up -d --no-deps api
"${compose[@]}" run --rm --no-deps probe before

# Apply reviewed repository migrations once per module group through the same image;
# never let the service process perform migrations on startup.
"${compose[@]}" stop api
"${compose[@]}" run --rm --no-deps api --apply-migrations
"${compose[@]}" run --rm --no-deps api --apply-commerce-migrations
"${compose[@]}" start api
"${compose[@]}" run --rm --no-deps probe after

"${compose[@]}" restart api
"${compose[@]}" run --rm --no-deps probe restart

"${compose[@]}" stop postgres
"${compose[@]}" run --rm --no-deps probe db-down
