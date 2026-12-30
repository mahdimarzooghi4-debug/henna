# Henna customer integration candidate — 2026-12-28

Draft only. Exact inputs:
- Customer journey / asset-approved base: #355, 32e82c2550fd16f9b08d7f5eaba6a11eaae97848.
- Customer exceptions and exact coupon consumption evidence: #356, 57b5af1bc64ff9f4fdde3b9f59a36b75b3cd0a13.
- Buyer live courier tracking: #357, f43975e56ff6ae3f0ce3700badc4a6609e8e407b.
- Workforce and cooperation: #358, 5f97151aaf049797b2a959b0f87199efb0d6c01a.

Integrate both buyer order view conflicts, preserving seller cancellation reason,
confirmed nondelivery distinct from pre-handoff cancellation, source-aware refund state,
existing pickup consent and the verified active-only tracking widget. Active order detail
background refreshes exact owner status at 15-second intervals without replacing an in-flight
mutation; inactive/refunded/resolved orders stop shipping lookups. Backend tracking rejects
terminal or explicitly resolved orders, even if a historical state still says PAID, and the
buyer shipping read rechecks the terminal flag before/after provider I/O. No location or
provider identifiers are exposed after confirmed nondelivery. Add existing server-backed
logout to the common workforce screen. Verified role grants, organization request intake,
admin-only organization creation, and exact organization membership scope remain independent
of financial execution.

The contract generator is regenerated from the reconciled model and command/route source;
43 commands / 98 routes. The consumer web order detail uses the original shared landing
header/footer. There are no new production images, external contacts, real payments, SMS
send, or real delivery dispatch. The existing native verified-phone OTP/session architecture
is intact; Keycloak migration is not claimed.

Remaining provider boundaries: live courier locations (and safe first-party map tiles),
real customer courier identity/contact and ETA, actual delivery/cancellation and PSP
reconciliation, SMS, Kalabarg and BNPL. Internal coupon ledger consumption identity is
implemented/tested but actual nonzero coupon checkout remains fail-closed until authorized
issuer funding and real product-line allocation policy are established; a cancelled paid order
does not restore a consumed coupon. Real device and provider/mobile network evidence remain
separate. No model or allocation approval is changed. This candidate is not a production
release and must not be merged/deployed without owner authorization.
