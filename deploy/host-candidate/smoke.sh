#!/usr/bin/env bash
# Execute only on an approved disposable Docker host. Never target a real DB.
set -euo pipefail

root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
name="henna-candidate-$(date +%s)-$$"
compose=(docker compose --ansi never --env-file /dev/null
  --project-directory "$root/deploy/host-candidate"
  --project-name "$name" --file "$root/deploy/host-candidate/compose.yaml")

cert_dir=""
recovery=()
if [[ "${1:-}" == "--web" && "$#" == 1 ]]; then
  cert_dir="$(mktemp -d)"
  export HANA_FIXTURE_CERT_DIR="$cert_dir"
  compose+=(--file "$root/deploy/host-candidate/compose.web.yaml")
  recovery=("${compose[@]}" --file "$root/deploy/host-candidate/compose.recovery.yaml")
elif (( $# != 0 )); then
  printf '%s\n' 'usage: smoke.sh [--web]' >&2
  exit 2
fi

cleanup() {
  local result=$?
  trap - EXIT
  local cleanup_compose=("${compose[@]}")
  local logs_services=(api postgres)
  if [[ -n "$cert_dir" ]]; then
    cleanup_compose=("${recovery[@]}")
    logs_services+=(web postgres-recovery)
  fi
  if (( result != 0 )); then
    "${cleanup_compose[@]}" logs --no-color --tail=80 "${logs_services[@]}" >&2 || true
  fi
  "${cleanup_compose[@]}" down --volumes --remove-orphans >&2 || true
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
  marker_query='SELECT value FROM smoke_restore.marker WHERE id = 1'
  test "$("${fixture_psql[@]}" -d henna_candidate -Atq -c "$marker_query")" = changed-after-backup
  data_mount='{{range .Mounts}}{{if eq .Destination "/var/lib/postgresql/data"}}{{.Name}}{{end}}{{end}}'
  source_id="$("${compose[@]}" ps -q postgres)"
  source_volume="$(docker inspect --format "$data_mount" "$source_id")"
  test -n "$source_volume"

  # Take the entire source DB process offline before starting recovery. The
  # isolated destination can recover only what was copied into the archive.
  "${compose[@]}" stop api postgres
  test -z "$("${compose[@]}" ps --status running -q postgres)"
  "${recovery[@]}" config --quiet
  "${recovery[@]}" up -d --wait --wait-timeout 60 postgres-recovery
  recovery_id="$("${recovery[@]}" ps -q postgres-recovery)"
  recovery_volume="$(docker inspect --format "$data_mount" "$recovery_id")"
  test -n "$recovery_volume"
  test "$source_id" != "$recovery_id"
  test "$source_volume" != "$recovery_volume"

  # Deliberately provision a non-superuser owner on the fresh instance rather
  # than restoring global roles or ACLs from the source superuser.
  recovery_psql=("${recovery[@]}" exec -T postgres-recovery psql --no-psqlrc --no-password -X
    -U henna_restore_operator -v ON_ERROR_STOP=1)
  "${recovery_psql[@]}" -d postgres <<'SQL'
CREATE ROLE henna_candidate LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS
  PASSWORD 'henna_disposable_recovery_only';
CREATE DATABASE henna_candidate OWNER henna_candidate TEMPLATE template0;
REVOKE CONNECT ON DATABASE henna_candidate FROM PUBLIC;
SQL
  test "$("${recovery_psql[@]}" -d postgres -Atq -c "SELECT rolcanlogin AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls) FROM pg_roles WHERE rolname='henna_candidate'")" = t
  "${recovery[@]}" exec -T postgres-recovery pg_restore --no-password -U henna_restore_operator \
    --role=henna_candidate --dbname=henna_candidate --single-transaction --exit-on-error \
    --no-owner --no-privileges < "$archive"
  recovery_app_psql=("${recovery[@]}" exec -T -e PGPASSWORD=henna_disposable_recovery_only postgres-recovery
    psql --no-psqlrc --no-password -X -h 127.0.0.1 -U henna_candidate -v ON_ERROR_STOP=1)
  test "$("${recovery_app_psql[@]}" -d henna_candidate -Atq -c 'SELECT current_user')" = henna_candidate
  test "$("${recovery_app_psql[@]}" -d henna_candidate -Atq -c "$marker_query")" = saved-before-backup

  "${recovery[@]}" up -d --force-recreate --no-deps --no-build api
  "${recovery[@]}" run --rm --no-deps probe restart
  "${recovery[@]}" run --rm --no-deps --entrypoint python probe /probe/verify_web.py ready
  test -z "$("${recovery[@]}" ps --status running -q postgres)"
  rm -f -- "$archive"
  printf '%s\n' 'Cross-instance restore verified: source stopped; distinct volume; app role recovered the marker; API and web ready without rerunning migrations.'

  "${recovery[@]}" stop postgres-recovery
  "${recovery[@]}" run --rm --no-deps probe db-down
  "${recovery[@]}" run --rm --no-deps --entrypoint python probe /probe/verify_web.py db-down
else
  "${compose[@]}" stop postgres
  "${compose[@]}" run --rm --no-deps probe db-down
fi
