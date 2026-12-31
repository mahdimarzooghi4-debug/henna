# Seller mobile live commerce candidate — 2026-12-29

Based on the approved buyer draft #364 (4aa180e), with a separate seller draft.
The original native demo remains clearly isolated, and the activated seller app
now reads real seller data and uses the same REST commands and strict DTO
validation as the web panel.

- Verified seller session and activation before every private endpoint; scope
  passed from an authenticated account ID, never demo data. HTTPS only outside
  local development.
- Native order/return list, order lines, preparing/ready, seller pickup
  cancellation with reason and confirmation; return contact/visit commands.
- Goods and service listing search, create, and versioned price/stock or
  availability change; public published catalog identities are not seller
  offers. Prices in Toman, exact API Rials; no fabricated discounts.
- Reports/dashboard counters, read-only prepared settlements (never paid),
  notifications and mark-read, ticket open/read with reply.
- Pending command is stored in the separate seller SecureStore before sending,
  bound to the account, exact canonical body and idempotency key. Acknowledge
  exact output; 401/429/5xx or malformed acknowledgement does not clear
  uncertain commands. A different account must not replay it.
- Shared seller command validator includes the approved seller cancellation
  reason enum and packaging contract. All activation, payment, bank and Mono
  provider boundaries stay unchanged.

- Seller invoice: exact activated seller and immutable sale ownership checked before document read; buyer endpoint remains buyer-only. Both platforms reuse the approved invoice template and export. Local shared-contract and OpenAPI checks passed; C# CI still pending.

- Native Mono packaging editor loads the complete seller profile history by stable product, uses the web complete versioned command shape. Same-ticket messages and explicit follow-up use owner-scoped cursor and account-bound persisted commands in both web and native. No dispatch.

- Optional legal registration number and economic code added to seller onboarding, admin review projection, database migration, and order-time invoice snapshot. Existing legal sellers without submitted values remain unrecorded; no invented identity or fiscal registration. New prices entered in Toman across web/mobile; odd legacy Rial values preserved exactly.

- Web seller pending operations now capture a verified account, include identity on requests, retain ambiguous results and never replay under a different account. Browser scenario tested account switch and original intent retry. Native and web profile reads use the existing seller registration projection. Plain Persian copy, grouped actions, existing logo, logout and native tabs.

Remaining QA and scope: exact-head CI and installed authenticated Android
scenario, actual Figma/visual capture, real
bank/Mono/SMS provider credentials. Seller registration workflow remains web
with OTP and pending review/activation. Never mark the seller journey complete
until these internal gaps are closed and tested; provider features remain gated.
No merge/deploy or actual financial transactions.
