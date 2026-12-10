# HANA-LOGISTICS-002 — Mono B2B transport adapter

## Security and transport boundary

The server-side Mono B2B client is configured independently through the MonoLogistics configuration section. It requires an HTTPS base URL and a non-empty credential, disables redirects and cookies, uses a bounded timeout/response size, validates JSON and provider identifiers, and never logs or returns credential values.

The client supports the provider contract operations already modelled by the transport types. Runtime DI exposes only IMonoLogisticsReadClient; the create-capable IMonoLogisticsClient is not registered. Runtime API routes in this package expose only administrator branch discovery and read-only delivery status reconciliation. No public checkout, seller action, background worker, or production workflow invokes delivery-request creation. The existing IExternalLogisticsProvider remains UnconfiguredExternalLogisticsProvider and isAvailable remains false.

## Failure behavior

Missing configuration fails closed. Redirects, malformed JSON, invalid identifiers, wrong content type, oversized payloads and transport failures are rejected. POST requests have no automatic retry; any future dispatch workflow must persist a stable idempotency key and the exact request fingerprint before the provider call.

## Explicit non-goals

This adapter does not prove a provider account, sandbox, contract, API key, pricing, SLA, branch coverage, or production readiness. It does not create internal fleet operations, courier assignments, or customer-facing delivery promises.
