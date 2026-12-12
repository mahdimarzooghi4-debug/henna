# Seller / Catalog legacy reconciliation — Integration 115–121

Baseline main `b577138efacf0393699661c8de513f958ee77305`, combined CI 48570234250 SUCCESS. Refs #168, #89, #92, #93, #94, #131, #132, #133.

Current authoritative implementation: `CommerceService`, `CommerceEndpoints`, `HanaCommerceDbContext`, SellerAccess and SellerBusinessOperations, Catalog-owned ProductRecord/ImportService. No second Seller Offer ledger, obsolete migration, new external integration or invented commercial policy.

| Legacy PR | Current evidence and recovered scope | Residual obligation |
|---|---|---|
| #89 | Catalog identity and reviewed media separate from seller offers; current role/activation/suspension and catalog publication boundaries. | Historical DRAFT-only direction and design provenance require disposition, not inferred supersession. |
| #92 | Catalog unit metadata exists; current goods/service boundaries, public read and seller web management exist. | Stage/Production media readiness and service availability/quantity contract remain distinct. |
| #93 | Current account-scoped Commerce mutation and expected-version / receipt checks. | Historical DRAFT-only create is not equivalent to current SAVE_OFFER direct publication. |
| #94 | Existing Commerce store and HTTP endpoints instead of legacy 160-file stacked diff; new tests assert idempotency, stale version, stable catalog identity and no receipts/journal for failed mutations. | Do not resurrect obsolete SellerOfferDraft persistence or its unrelated organization/credit/iOS changes. DRAFT lifecycle decision unresolved. |
| #131 | CatalogProductUnits migration, ProductRecord UnitName/QuantityScale, CatalogImportApiTests and Seller025 documentation exist. | Current Commerce uses integer quantities; no implicit fractional conversion or guessed units; legacy exclusion of null metadata is not yet attested in Commerce. |
| #132 | Current SAVE_OFFER uses expectedVersion and atomic receipts/journal; this package prevents identity reassignment and rejects cached replay after offering-type authorization changes. Same guard for service listings. | Historical edit-to-DRAFT and separate publish differ from current direct publication; no policy decision invented. |
| #133 | SellerBusinessOperations and current dashboard capability flags expose goods management; current Catalog and Commerce APIs are connected. | Approved 708:2 / 708:31 design parity and old dedicated picker contract not independently attested. |

New defect recovery: an existing seller-owned offer/listing ID could be reused with a different published product and expectedVersion=0, because Put checked kind/owner but not the product association. That would rewrite an existing commercial identity referenced by quotes/orders. Reject RESOURCE_ID_COLLISION before writing. Current offering-type authorization now also applies before and after the transaction lock on cached replay. PostgreSQL CI tests cover these exact paths and no partial writes. Existing price, stock, publish state, integer quantity, catalog unit metadata and external integrations are unchanged. No claim that all seven legacy PRs are resolved.

Full exact-HEAD CI and technical review before authorized merge. No Stage/Production or release.
