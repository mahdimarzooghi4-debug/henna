# Customer journey acceptance, 28 December 2026

This draft keeps each real external provider unavailable by default. It does not claim production checkout, real courier, SMS or money movement. All preview data is separate from operational records.

## Internal split and external contracts

All amounts are integer IRR. Applied order: confirmed discount, Kalabarg, restricted support, separate personal wallet, BNPL, gateway residual. The current transactional command permits only funded support and personal wallet allocations and checks supported categories per line. It rejects a remaining external amount, claimed discount, or requested Kalabarg/BNPL amount. Exact reconciliation before mutation is required. Existing cash/support reversals restore only their actual sources; no credit is cashified.

**Discount contract not yet approved:** ADR-028 explicitly leaves basket-wide coupon allocation to a future pricing contract. ADR-014/022 leave coupon restoration/expiry to its policy. There is no funded discount campaign/redemption ledger in the repository. Required before enabling: sponsor of discount (seller, Henna, or dedicated funded campaign) and seller settlement treatment; eligible items/account/period; redemption limit/reuse; deterministic per-item allocation including indivisible rial remainder; refund and damaged-item treatment; expiry and reuse on cancellation; immutable quote/order and journal snapshots. No caller-supplied discount is accepted.

**External adapters:** Kalabarg and BNPL disabled readiness interfaces are registered alongside the existing disabled payment, OTP SMS and dispatch boundaries. Actual contracts/credentials must define exact idempotent authorization/reservation and reversal, signed webhook verification or authoritative status read, retry/timeout ambiguity, reconciliation and provider-to-order identity. Do not equate provider readiness or a successful HTTP response with payment evidence.

## Order status and support

The buyer may read exact linked Mono mission status via `GET /api/v1/orders/{id}/shipping` under buyer ownership. `MonoLogistics:BuyerOrderStatusEnabled` defaults false, and provider IO uses read-only InspectAsync. The web/mobile display refreshes while the exact delivery order is visible; no mission or order writes occur. Pickup remains separate and internal cancellation/refund is atomic. Delivery cancellation must remain blocked until a provider-confirmed atomic cancel/handoff contract is implemented; an unverified read never proves a valid cancellation or refund, even before a courier is assigned. Support tickets can reference an exact buyer-owned order; scoped support can use the existing exact order shipping panel. No address, courier identity or provider payload is added to the customer DTO.

Remaining external work: actual route quote and fee split, payment reservation/settlement, real Mono submission/event authentication and handoff/cancel race, delivery receipt, actual SMS provider and template registration/verified destination. The read-only status adapter, not dispatch or payment, is what this draft prepares.

## Monthly reports and SMS intents
A FINANCE or ADMIN command publishes at most one immutable report per closed Persian calendar month under the existing transaction advisory lock. It derives actual net purchases and support spent from COLLECTED order snapshots and cumulative source refunds. Distinct household count is based on the verified household identifier captured in the original credit allocation, not a later mutable account-household linkage. The report is explicitly as-of publication; late adjustments need an approved correction flow, not silent rewriting. No province attribution or personal donation is claimed.

The purchase thank-you and explicit incident or ticket outcome intent is written transactionally once. Ordinary ticket replies create in-app notification only. A ticket outcome requires explicit support authority and confirmation; ordinary replies cannot trigger SMS, and repeated confirmed outcomes are rejected. Published monthly report creates one pending publication notice intent, not a batch send. The external non-OTP SMS provider is disabled; verified recipients, template registration, consent, idempotent delivery/readbacks and an approved worker remain necessary before actual delivery.
