# Seller finance scope audit and read UX

## Existing implemented contracts

- Authenticated active seller only: GET /api/v1/seller/report and seller/settlements; server scopes by seller account. No other seller's data.
- Settlement prep is authorized FINANCE only, one immutable settlement per collected order after the one-hour issue window and prior Tehran day. Open issue or awaiting-return without penalty blocks preparation. Snapshot gross less accepted incident refunds, penalties and fixed marketplace fee yields net.
- READY_FOR_BANK_TRANSFER denotes internal preparation, not a transfer; FINANCE_REVIEW_REQUIRED denotes negative net. Seller has no payout or fee-setting write action. Negative net is not a collected debt or a paid balance.
- Existing report aggregates all prepared rows including review-required rows. It cannot provide a bank-payable sum or prove actual bank remittance. Existing seller order cancellation returns the eligible order's actual cash/credit; cancelled orders are excluded from the gross order report and from settlement preparation.
- Existing midnight worker is opt-in. The minute-specific deterministic key deduplicates preparation; missed midnight cutoffs aren't fabricated. There is no snapshot recovery from a missed midnight (ADR-042 open production gate).
- ADR-007 requires actual seller delivery share, separately displayed/deducted just once. Existing Settlement record has no such field, and current delivery provider is not active. Do not invent a delivery fee or imply it is included. Resolve when verified Mono quote, settlement and the outstanding business decisions arrive.
- ADR-044 fixed invoice fee exists as configured finance policy; do not turn it into a commission. No bank provider evidence exists for actual payment status, transfer ID, reconciliation, bank-cycle timings, or seller account verification; no seller payout button or placeholder balance.

## UI completion with existing data

Shared finance.ts validates exact gross-refund-penalty-fee=net using safe integer/BigInt arithmetic, distinguishes negative review status, separates aggregate net from transfer count, labels sales as noncancelled gross, and formats Persian numbers / exact Toman or Rial. Web and Android reports have the same complete order/refund/fee/penalty/deduction fields. Both settlement rows show existing internal status and link to seller-scoped invoice (native PDF). No payment is claimed. Contradictory finance data yields an error, never a fake confirmed balance.

Further work if desired: add an explicit backend read-only per-order eligibility reason projection for orders not yet prepared (current API lacks reliable eligibility/detail snapshot fields, so no client inference). Actual bank integration, delivery share, recovery of missed immutable midnight cutoff, and verified device/real provider tests remain release gates. This change is read-only and does not change calculation policy or enable any provider.
