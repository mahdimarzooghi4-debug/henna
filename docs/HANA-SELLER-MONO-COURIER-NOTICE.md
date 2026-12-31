# Seller pickup courier notice (web and native)
- The order panel for an active delivery automatically checks a seller-only API every 30 seconds while foregrounded and shows a highlighted, accessible notice when an assigned courier or arrival at pickup is **verified** by Mono. Pickup-only or closed orders do not need a courier notice. The display is scoped to the authenticated seller's exact order and does not change order state.
- The API revalidates seller access and order/correlation state before returning; provider data is projected onto an explicit stage allowlist. It returns no location, name, phone, vehicle or ETA. Those details are not part of the current Mono verified mission contract.
- The feature is default-off via `MonoLogistics:SellerCourierStatusEnabled`; no credentials, provider action or dispatch is activated by this work. Missing correlation, disabled service and unavailable verification have truthful states.
- The panel announcement is not a background push or SMS. A provider assignment webhook/outbox and explicit trusted courier identity/contact contract are further requirements for those features; never simulate an assignment.

## Durable announcement
Seller order polling now uses a bodyless authenticated POST to the exact same
courier resource (GET remains strictly read-only). When an assignment or
arrival stage is directly observed in a verified Mono read, the service
rechecks seller access and exact order and correlation revisions in a
transaction. A previously reconciled, linked mission is required for durable delivery; an unlinked mission yields NOT_CONFIRMED until reconciliation. It serializes concurrent observations and records one ordinary
seller-owned in-app notification per order, mission and observed stage.
Reading the notice remains read across retries; no duplicate is created.
Both notification views show the exact order reference in a seller-only chronological list. The timestamp is
Hana's observation time, not an asserted provider event time.

There is no verified Mono event/webhook delivery or independent background
worker in this contract. A seller can discover a new stage only while viewing
the order; the resulting notice is retained for later viewing. The system
cannot guarantee discovery of stages that pass while every seller is offline.

Courier identity is deliberately blocked: the verified provider response
contains mission ID, stage, delivery request ID and external order reference,
but no courier identity, assigned-courier version, verified contact or
privacy-safe seller contact route. Before announcing a specific person,
Mono must supply an authenticated, exact mission/request/order-bound courier
assignment (including a unique assignment revision or ID for reassignment,
authorized display name and permissible contact channel). Hana must reject
mismatched or terminal/obsolete assignments, restrict the data to the exact
active seller, use a short validity window, and avoid storing contact details
in persistent notifications. Do not infer identity or synthesize a webhook.
