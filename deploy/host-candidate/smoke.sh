#!/usr/bin/env bash
# Execute only on an approved disposable Docker host. Never target a real DB.
set -euo pipefail

root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
name="henna-candidate-$(date +%s)-$$"
compose=(docker compose --ansi never --env-file /dev/null
  --project-directory "$root/deploy/host-candidate"
  --project-name "$name" --file "$root/deploy/host-candidate/compose.yaml")

cert_dir=""
if [[ "${1:-}" == "--web" && "$#" == 1 ]]; then
  cert_dir="$(mktemp -d)"
  export HANA_FIXTURE_CERT_DIR="$cert_dir"
  compose+=(--file "$root/deploy/host-candidate/compose.web.yaml")
elif (( $# != 0 )); then
  printf '%s\n' 'usage: smoke.sh [--web]' >&2
  exit 2
fi

cleanup() {
  local result=$?
  trap - EXIT
  if (( result != 0 )); then
    local logs_services=(api postgres)
    if [[ -n "$cert_dir" ]]; then logs_services+=(web); fi
    "${compose[@]}" logs --no-color --tail=80 "${logs_services[@]}" >&2 || true
  fi
  "${compose[@]}" down --volumes --remove-orphans >&2 || true
  if [[ -n "$cert_dir" ]]; then rm -rf -- "$cert_dir"; fi
  exit "$result"
}
trap cleanup EXIT

if [[ -n "$cert_dir" ]]; then
  (
    cd -- "$cert_dir"
    umask 077
    openssl req -x509 -newkey rsa:2048 -nodes -days 1 -sha256 \
      -subj '/CN=Henna temporary smoke CA' \
      -addext 'basicConstraints=critical,CA:TRUE' -addext 'keyUsage=critical,keyCertSign,cRLSign' \
      -keyout ca.key -out ca.crt 2>/dev/null
    openssl req -new -newkey rsa:2048 -nodes -sha256 -subj '/CN=api' \
      -keyout api.key -out api.csr 2>/dev/null
    printf '%s\n' 'basicConstraints=critical,CA:FALSE' 'keyUsage=critical,digitalSignature,keyEncipherment' \
      'extendedKeyUsage=serverAuth' 'subjectAltName=DNS:api' > api.ext
    openssl x509 -req -in api.csr -CA ca.crt -CAkey ca.key -CAcreateserial \
      -days 1 -sha256 -extfile api.ext -out api.crt
    openssl pkcs12 -export -in api.crt -inkey api.key -out api.pfx -passout pass:disposable_fixture_only
    chmod 0444 ca.crt api.pfx
    rm -f -- ca.key api.key api.csr api.ext api.crt ca.srl
  )
fi

"${compose[@]}" config --quiet
"${compose[@]}" build api
if [[ -n "$cert_dir" ]]; then "${compose[@]}" build web; fi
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

if [[ -n "$cert_dir" ]]; then
  "${compose[@]}" up -d --no-deps web
  "${compose[@]}" run --rm --no-deps --entrypoint python probe /probe/verify_web.py ready
fi

"${compose[@]}" stop postgres
"${compose[@]}" run --rm --no-deps probe db-down
if [[ -n "$cert_dir" ]]; then
  "${compose[@]}" run --rm --no-deps --entrypoint python probe /probe/verify_web.py db-down
fi
