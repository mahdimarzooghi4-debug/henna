# Henna API candidate release preflight

After the approved candidate API starts and its migrations have been applied, run from a machine that can reach the candidate:

```sh
python3 tools/ci/henna_release_preflight.py https://api.example.test
```

Supply the API **origin**, not the webshop, a path, credentials or a signed URL. For disposable local verification only, HTTP loopback is allowed. The command anonymously reads exactly `/health/live` and `/health/ready`. It refuses redirects, caps response reads, returns a nonzero exit code for a failed check, and does not print raw responses or send credentials. It does not import data, apply migrations, write anything or enable an integration.

Bare HTTP 200 is not enough: the process health check must report Healthy and the readiness document must report `ready=true` plus Identity, Seller, Catalog, Geography and Commerce. A candidate with the Commerce connection unset can otherwise return readiness HTTP 200. If the planned deployment requires the separate allocation-learning datastore, pass `--require-allocation-learning`; this only checks readiness and does not activate a model.

A green result confirms the candidate process and required database-module checks only. It does not prove that the correct artifact was deployed, that a user can sign in or make a transaction, that storage/OTP/delivery/payment providers are connected, or that the system meets production load. Use the actual host and authorised fixtures to verify these separately. CI runs both synthetic regressions and this same gate against the real loopback API after migrations to disposable PostgreSQL.
