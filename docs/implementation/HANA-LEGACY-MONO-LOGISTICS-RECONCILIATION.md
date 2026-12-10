# Mono logistics foundation recovery — Integration 180–193

Main baseline `ff2915448b748b435ac74fc86e14d182c449b92f`, CI 48597841923 SUCCESS. Historical source: #193 exact HEAD `cd4d91603789966fbe1d5f143f4c92249f541a72` (stack #181–193); audit tracker #168. Restore only compatible source and tests, not the historical stacked diff, migration snapshot, runtime wiring or operational claims.

Recovered: Mono B2B v1 HTTPS transport with explicit configuration, server-only API key, bounded JSON, stable idempotency key and RECEIVED-only creation response; tenant branch discovery; quote/promise request binding and fare-share equality; fresh courier point validation; pure seller-profile shipment and delivery-request composition; exact request-byte SHA-256. Profile record is a data contract only, not a stored profile or approved UI. All tests are isolated fixtures.

Hardening: production HttpClient disallows redirect and cookies, bounds full response buffering and timeout, rejects redirect/invalid content type/invalid UTF-8, requires explicit courier coordinates and quote shares, validates mission ID association. Shared serialization for fingerprint and transport, unknown optional aggregate values remain unknown, checked arithmetic, buyer address ownership check. No real provider credentials, URLs, operational calls, or location persistence.

| Legacy scope | Disposition in this package |
|---|---|
| #126 | Existing ADRs and audit preserved. Historical referral UI/docs and backlog remain separate residuals. |
| #181, #183, #189 | Transport and contract tests restored; provider contract/live credentials and authenticated sandbox evidence still required. |
| #185–186 | Profile data contract restored; seller-scoped persistence, mutations and approved UI absent. |
| #187–188 | Pure composition and regression tests restored. No dispatch. |
| #192 | Deterministic exact-byte fingerprint restored; durable request intent and correlation persistence not yet restored. |
| #182, #184, #190–191 | Correlation/store/migrations, branch assignment, authenticated reconciliation/read UI remain separate recovery. |
| #193 | Fresh coordinate DTO and client validation recovered; active mission authorization, status reader/BFF and polling still absent; self-hosted OSM and Mono #256 evidence required. |

The old config-only MonoExternalLogisticsProvider is intentionally not restored. IsAvailable on the transport means syntactically valid configuration only; it is not operational readiness. No DI registration, endpoint, checkout change, delivery enablement, automatic retry/dispatch, pricing, new policy or financial mutation. Current PICKUP-only Commerce and generic external readiness remain unchanged. No Stage/Production or release. Full exact-head CI and technical review before authorized merge. No legacy closure implied.
