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

  # The same API remains healthy and trusted by the probe. Only the BFF loses
  # its private trust anchor; it must not cache or fall back to plaintext.
  untrusted=("${compose[@]}" --file "$root/deploy/host-candidate/compose.web-untrusted.yaml")
  "${untrusted[@]}" up -d --force-recreate --no-deps --no-build web
  "${compose[@]}" run --rm --no-deps --entrypoint python probe /probe/verify_web.py tls-untrusted
  "${compose[@]}" up -d --force-recreate --no-deps --no-build web
  "${compose[@]}" run --rm --no-deps --entrypoint python probe /probe/verify_web.py ready

  # No host/database arguments: this destructive rehearsal only sees the unique
  # project, internal network and fixture account created above.
  fixture_psql=("${compose[@]}" exec -T postgres psql --no-psqlrc --no-password -X
    -U henna_candidate -v ON_ERROR_STOP=1)
  "${fixture_psql[@]}" -d henna_candidate <<'SQL'
CREATE SCHEMA smoke_restore;
CREATE TABLE smoke_restore.marker (id integer PRIMARY KEY, value text NOT NULL);
INSERT INTO smoke_restore.marker VALUES (1, 'saved-before-backup');
SQL
  archive="$cert_dir/fixture.dump"
  (
    umask 077
    "${compose[@]}" exec -T postgres pg_dump --no-password -U henna_candidate \
      --format=custom --dbname=henna_candidate > "$archive"
  )
  test -s "$archive"
  "${fixture_psql[@]}" -d henna_candidate \
    -c "UPDATE smoke_restore.marker SET value = 'changed-after-backup' WHERE id = 1"
  "${fixture_psql[@]}" -d postgres -c 'CREATE DATABASE henna_candidate_restored TEMPLATE template0'
  "${compose[@]}" exec -T postgres pg_restore --no-password -U henna_candidate \
    --dbname=henna_candidate_restored --single-transaction --exit-on-error --no-owner --no-privileges \
    < "$archive"
  marker_query='SELECT value FROM smoke_restore.marker WHERE id = 1'
  test "$("${fixture_psql[@]}" -d henna_candidate -Atq -c "$marker_query")" = changed-after-backup
  test "$("${fixture_psql[@]}" -d henna_candidate_restored -Atq -c "$marker_query")" = saved-before-backup

  # Prove the existing API and web work with the recovered DB, not the source.
  # Keep the source separate until the disposable project is torn down.
  "${compose[@]}" stop api
  "${fixture_psql[@]}" -d postgres -c 'ALTER DATABASE henna_candidate RENAME TO henna_candidate_original'
  "${fixture_psql[@]}" -d postgres -c 'ALTER DATABASE henna_candidate_restored RENAME TO henna_candidate'
  test "$("${fixture_psql[@]}" -d henna_candidate -Atq -c "$marker_query")" = saved-before-backup
  "${compose[@]}" start api
  "${compose[@]}" run --rm --no-deps probe restart
  "${compose[@]}" run --rm --no-deps --entrypoint python probe /probe/verify_web.py ready
  rm -f -- "$archive"
  printf '%s\n' 'Restored fixture verified: original marker recovered; API and web ready without rerunning migrations.'
fi

"${compose[@]}" stop postgres
"${compose[@]}" run --rm --no-deps probe db-down
if [[ -n "$cert_dir" ]]; then
  "${compose[@]}" run --rm --no-deps --entrypoint python probe /probe/verify_web.py db-down
fi
