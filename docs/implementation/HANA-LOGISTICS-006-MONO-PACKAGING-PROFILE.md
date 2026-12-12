# HANA-LOGISTICS-006 — Seller-declared Mono packaging profile

An active Henna seller with a published Good offer can create or update one versioned packaging profile per product. The seller owns the profile; the command uses the Commerce idempotency receipt and an expected version. Reads are scoped to the current seller.

The profile contains only seller-declared package attributes consumed later by the pure shipment composer: bag-based model, bag count, load class, optional weight/volume, fragile/liquid/upright flags, package count and temperature class. Unknown values remain null. The command validates the profile against the Mono shipment contract and rejects unsupported or incomplete values.

The profile is metadata only. It does not quote shipping, choose a courier, create a delivery request, reserve stock, alter checkout, or make a delivery promise. The seller-facing UI remains deferred until the corresponding Figma frame is added and approved.
