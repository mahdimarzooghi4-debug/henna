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


## Current reconciliation checkpoint (2026-12-11)

The preceding section is historical evidence of the original recovery, not current status. Exact main `860d70372a4ed17cf5c82fd831c2b6c6d5316a52`, post-merge CI [48807306697](https://github.com/mahdimarzooghi4-debug/henna/actions/runs/48807306697) SUCCESS. #282 restored durable correlation, seller branch mapping, versioned packaging persistence and admin status read; #283 fixed shared-database test isolation. #284 restored the consolidated logistics readiness contract. #126 closed superseded, its unrelated Organization 006 residual separately tracked in open #285. Ten superseded historical transport/correlation PRs closed without merging the old stack (#181–185, #187–190, #192). Three historical logistics PRs remain open (#186, #191, #193). #286 merged isolated, unregistered active-mission courier reader; #287 merged coordinate-free admin status BFF; #288 merged seller packaging BFF with complete explicit nullable fields. Read-only Mono transport is registered; create-capable dispatch is not registered, and IExternalLogisticsProvider remains unconfigured. Mono #259 strict younger-than-60-seconds courier-location OpenAPI amendment remains Draft/Open, reviewed and CI green; no live provider evidence. Canonical Figma draft panels 886:2 and 886:56 (saved file version 2431733066764564361) are not approved or operational screens. Precise location authorization/audit, approved UI, request reconstruction and dispatch, commercial/event/financial contracts, sandbox and release remain gates. No Stage/Production or actual shipment.
