# HANA-LOGISTICS-001 — آمادگی یکپارچه اتصال سفارش حنا به مونو

Status: technical/backlog reconciliation, not operational approval. Reviewed 2026-12-11.
Henna main `ec465ed7104812c8909d569422bf0ea3d007719f`, CI [48762927467](https://github.com/mahdimarzooghi4-debug/henna/actions/runs/48762927467) SUCCESS.
Mono main `75029806adff2d6e9f3e20610b50056f1e777328` (push workflows successful). Historical Henna source [#126](https://github.com/mahdimarzooghi4-debug/henna/pull/126), tracker #168.

## Authoritative boundaries

ADR-004/005/006/007/044/046 remain authoritative. Henna owns the order, customer-facing commercial state and approved financial recording; Mono owns transport execution, mission, courier assignment and routing. A customer selects pickup or delivery only among genuinely available options; the courier/seller execution choice belongs to logistics. Current checkout remains PICKUP-only. No internal fleet implementation, direct database access, invented tariff, new financial policy or combined logistics/marketplace revenue. Seller delivery share follows ADR-007, subject to outstanding approved financial contracts. Do not equate provider RECEIVED with acceptance or delivery. No household support, credit or eligibility data may be transmitted to Mono. No credentials in source/browser.

## Provider contract evidence

Mono [#247](https://github.com/mahdimarzooghi4-debug/mono-logistic/pull/247) was merged; [versioned OpenAPI](https://github.com/mahdimarzooghi4-debug/mono-logistic/blob/75029806adff2d6e9f3e20610b50056f1e777328/docs/openapi/mono-b2b-v1.json) documents branches, delivery request create/detail/timeline, quote, promise, confirm, mission detail/timeline and cancel. Customer API key and scopes are server-side. Creation requires stable Idempotency-Key; a received request is not a mission. Quote/Promise must be valid and bound to the exact request, not inferred from readiness. The provider quote-evidence path must be proven in the actual authorized environment; no operational result is asserted here.

Mono [#256](https://github.com/mahdimarzooghi4-debug/mono-logistic/pull/256) was closed as already incorporated via #257 (see its reconciliation comment). Current Mono source [MonoCourierLocationEndpoints.cs](https://github.com/mahdimarzooghi4-debug/mono-logistic/blob/75029806adff2d6e9f3e20610b50056f1e777328/src/Mono.Api/Api/MonoCourierLocationEndpoints.cs), sprint-256 document and CourierCurrentLocationPersistenceTests provide evidence for GET /v1/missions/{missionId}/courier-location. Existing delivery-requests.read scope, customer-owned active assigned Mission, freshness strictly younger than 60 seconds and no future timestamp; missing/stale/foreign/terminal/unassigned point unavailable. Response only coordinates, accuracy, observed time; no courier identity or route history. The inspected B2B OpenAPI file does not list this route: machine-readable contract reconciliation is still needed. This is source/test evidence, not live verification. Historical webhook design (HMAC, at-least-once) requires current schema/security reconciliation; no inbound receiver or outbound configuration is certified.

## Reconciled technical backlog

| ID | Verified now | Remaining gate |
|---|---|---|
| LOG-01 provider contract | Mono #247 merged; B2B JSON exists; courier source/tests exist | Exact cross-repository contract including courier and webhook schemas; provision tenant/branch/key/sandbox; live evidence |
| LOG-02 trust/idempotency | HTTPS transport, bounded response/timeouts, no redirects/cookies, server-only credential; fixed key, exact-byte fingerprint, request intent | Read-only DI is intentional; future dispatcher must reproduce identical versioned inputs after timeout; no automatic retry or dispatch |
| LOG-03 order boundary | Commerce and durable unique order/request/mission correlation, current status read, mission linkage; migrations and tests | Quote/Promise commercial snapshot, approved state mapping, buyer confirmation, cancellation/failure/proof policy; no fabricated transitions |
| LOG-04 data minimization | Seller-owned versioned packaging, active branch mapping, pure shipment/request composition, no request body persistence | Exact end-to-end field/consent/security verification in authorized sandbox; no household or credit data |
| LOG-05 events | Admin reconciliation via read API | Signed webhook schema, receiver, replay-window policy, dedup and ordering contract, tests; no invented window; approved polling strategy if used |
| LOG-06 admin and seller UI | Admin branch/status API and seller packaging API | Approved designs and secure BFF projection; seller #186, admin #191, courier #193; no UI implied by APIs |
| LOG-07 finance | Separate business revenue and approved ADR boundaries | Authoritative charge/share/rounding/settlement, failed-delivery/refund and reconciliation contracts; no synthetic accounting or fee values |

The current correlation stores only identifiers/digest/revision/times; Quote and Promise are transient in the admin read path. Historical PR #126's proposal for persistent commercial Quote/Promise snapshot is a separate future requirement, not a feature already delivered. See LOGISTICS-002/003/004/005/006/010 and the legacy reconciliation record for implementation evidence.

## Design reconciliation (read-only Figma inspection)

Canonical file [henna-platform](https://www.figma.com/design/uREafnhmH5dDRwPraBOmuk/henna-platform), Seller Panel page 260:697 and Hana Admin page 302:2 inspected. Existing frame [307:8 ADMIN / 17 Logistics Providers](https://www.figma.com/design/uREafnhmH5dDRwPraBOmuk/henna-platform?node-id=307-8) shows generic providers, sample data and connection settings; this is not evidence of approval for the specific Mono order-status/quote/promise or live-point view. Seller shipping settings exist, but no approved Mono per-product packaging form was established. ADR-046 and HANA-FIGMA-CODE-RECONCILIATION remain controlling. No design edits, invented final frames or implicit approval. Before UI implementation, establish approved nodes and state/field contract for #186/#191/#193; map UI must not imply public tiles or provisioned self-hosted OSM. Current status contract excludes coordinates; any future authorized live-point projection needs explicit contract amendment, minimal fields, exact tenant/mission binding and no persistence, with regression tests.

## Legacy disposition

Ten historical Mono PRs (#181–185, #187–190, #192) were closed as superseded, not merged separately, on green main; their branches and evidence comments remain. #126 contains an unrelated historical Organization household-referral detail component, implementation document and browser smoke in its stacked diff; these paths are absent on inspected main. The residual is not superseded by this logistics document and requires separate organization contract/UI/consent reconciliation; do not copy it into logistics or infer eligibility/credit from qualitative categories. Keep #126 open until this separate residual is durably tracked and its disposition agreed. #186/#191/#193 remain open. No old stacked branch should be merged wholesale.

## Release gate

Before actual dispatch: authorized provider sandbox/key and matching tenant/branch, versioned contract and real quote evidence, approved checkout/order/payment and cancellation state contracts, exact request reconstruction/retry, secure webhook or approved read strategy, buyer confirmation and financial reconciliation, tenant isolation/privacy tests and operational evidence. Code Review and full exact-head CI precede explicit release gates; Stage/Production remain untouched. No live calls, deployment, actual shipment, provider account readiness or UI approval are claimed.


## Current checkpoint (2026-12-11)

The original inspection above is historical. At main `860d70372a4ed17cf5c82fd831c2b6c6d5316a52` with CI [48807306697](https://github.com/mahdimarzooghi4-debug/henna/actions/runs/48807306697) SUCCESS: #126 closed and its independent Organization residual is open #285; #286, #287 and #288 merged (unregistered courier reader, coordinate-free admin status BFF and full seller packaging BFF). Mono #259 documents the precise location route, but remains unmerged; source behavior and live evidence are distinct. Figma [seller draft 886:2](https://www.figma.com/design/uREafnhmH5dDRwPraBOmuk/henna-platform?node-id=886-2) and [admin draft 886:56](https://www.figma.com/design/uREafnhmH5dDRwPraBOmuk/henna-platform?node-id=886-56) exist, explicitly unapproved. No actual provider calls, dispatch, location exposure, payment/settlement changes or release. The seller pending-command foundation proposed in this package shares the existing tab-local seller lock, has its own area (never replayed by old business/order controls), requires complete valid payload, preserves exact key/body, and does not send automatically. Future approved UI must verify same authenticated seller context, explicitly initiate retry, validate acknowledgement and retain unresolved intent. It is not a cross-tab/cross-account durable guarantee.
