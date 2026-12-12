# Logistics 010 — Mono delivery status reconciliation

## Scope

The Admin-only endpoint GET /api/v1/admin/integrations/mono/orders/{orderId}/status reads the Henna correlation and, only when a provider delivery-request ID has been linked, fetches the corresponding Mono detail. A locally prepared correlation with no provider request ID is returned without a provider call.

The response is an allowlisted status view: local correlation state/revision, Mono request and mission identifiers, provider and mission statuses, committed delivery time, Quote and Promise. It never returns request payloads, pickup/dropoff, names, phone numbers, coordinates, or internal provider errors.

## Reconciliation rules

- Mono detail must refer to the request ID already linked to the Henna order and its external_reference must equal the compact Henna order UUID.
- A returned Mission is linked through the idempotent correlation store. Quote and Promise are returned for the current read and are not copied into Henna persistence.
- Mono transport or invalid-provider responses fail closed. No automatic retry, request creation, quote issuance, confirmation, or mission action is performed.
- The endpoint requires an authenticated Henna administrator, HTTPS outside development, and configured commerce storage.

## Verification boundary

Unit tests cover a locally prepared correlation, a successful detail read with Mission linking, and rejection of a detail belonging to another order. No live Mono call is made by the tests. The route is a read path, not an operational delivery capability.
