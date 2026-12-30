#!/usr/bin/env bash
set -euo pipefail
dir="${RUNNER_TEMP:?}/seller-fixture"
python3 tests/mobile-seller-live-android-smoke.py "$dir/state.json"
kill "$(cat "$dir/pid")"
for n in {1..20}; do
  if ! kill -0 "$(cat "$dir/pid")" 2>/dev/null; then break; fi
  sleep 1
done
python3 tests/seller-registration-android-fixture.py "$dir/server.crt" "$dir/server.key" "$dir/registration-state.json" >"$dir/registration-fixture.log" 2>&1 &
echo $! >"$dir/pid"
for n in {1..30}; do
  if test -s "$dir/registration-state.json" && curl -fsS --noproxy '*' --cacert "$dir/ca.crt" --connect-to 10.0.2.2:18443:127.0.0.1:18443 https://10.0.2.2:18443/health >/dev/null; then break; fi
  sleep 1
done
test -s "$dir/registration-state.json"
curl -fsS --noproxy '*' --cacert "$dir/ca.crt" --connect-to 10.0.2.2:18443:127.0.0.1:18443 https://10.0.2.2:18443/health >/dev/null
python3 tests/mobile-seller-registration-android-smoke.py "$dir/registration-state.json"
