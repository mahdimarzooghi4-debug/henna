# Henna admin — approved visual baseline (2026-12-30)

The owner reviewed the admin tab proposals in sequence and accepted dashboard, users/staff, sellers, organizations, goods/orders, finance, support, intelligence, content and settings. Approval of a static proposal does not certify an implemented or deployed screen. The exact approved source package is retained with the owner as `hana-admin-review-v8.zip` (SHA-256 `06e950a4b0b8157f9e2795757718d939988b4adbc38b3d3db9fb7ab8c1a6f27d`). The dashboard reference is the previously accepted implementation and must not be redesigned. Do not regenerate the approved PNGs as alternative designs. Verify actual browser renders through CI against these references.

## Required decisions

- Shared admin/seller/organization navigation: use original centered logo, actual full account name and job title, centered exit; all interface numerals Persian and RTL, navigation arrows left. No fictional identity fallback. A staff profile uses separate first and last names, job title, verified account and actual access; role title does not grant authority. Operations manager is explicit, separate from operations staff.
- Buyer restriction request and reversal: support proposes, different operations manager decides, CEO/admin-only oversight; block new purchases only, preserve existing orders, support and financial rights; record reason, expiry and audit; never replay under another actor.
- Seller quality: low rating prompts review; verified high-risk counterfeit/expired cases stop new sales pending operations review; restore based on evidence; preserve existing order aftercare. Replacement/collection, then refund and single settlement deduction if seller fails; unsafe product not recommended for consumption. Preserve previously approved damaged/missing goods rules.
- Organization: support intake without OTP; preliminary approval, verified representative completes own documents in restricted panel, final review and correction, full activation only after final approval. Staff and beneficiaries separate. Supportive organization may have both groups.
- Orders, catalogue and logistics: independent seller local stock/price, centralized reference media/categories, duplicate check for seller product requests; real status from Mono only, no fabricated driver/location. Keep logistics nested under orders.
- Finance: daily per-seller batch, exact line breakdown, never assert bank transfer without provider result. Cashback to original sources; verified IBAN withdrawals only for cash wallet. Coupon consumed on buyer cancellation, restored on store cancellation. Organization plan and funding separate from allocation. Legal name/seal setting; issue invoice in Henna then register externally in tax system.
- Credits: HENA funding uses approved allocation formula; organization-funded support may opt into HENA model or own amounts; welfare organization-defined. AI learning experimental/off for real decisions. Six-index existing operational formula/research vs seven-index research; do not activate or infer a housing voucher. Screen 54 is a discussion placeholder only, not an approved independent housing product.
- Content: drafts and publication separate. Integration statuses from verified data; real external services and deployment remain outside this approval.

## Reference hashes (PNG)

```text
8cd3a6d3c5ccec7e2c716f6a08a462f69ce50ab069275167ec4fe95bd735808b  01-sidebar.png
8cfbeaebf0e641ec8c7525040f797c72b3ba70f0992f74ceb4793d79d98d92d8  02-users.png
7226cd594f05ca1acda58ef94a3aad21eac271343870f7994dbd847858d36eb5  03-staff.png
9ebf9a195fff915c905985641e77776a059b96ed899fc933aaa6ec8e7b38d425  04-support-request.png
32994bb2a1f46651d135bb4dd164044fcbcbfa69ffce458dc1d560219e319c83  05-ops-approval.png
2db88b2ee9cdc804ba9aa53f772bd966aac3a64402da8373eb750e3663bcd5f8  06-seller-requests.png
23076715d8798a38765a5303da7af10b358af6d4de486772622640a160e2ea62  07-seller-application.png
9da05571c32268a47443a74079be708dc5ae221b3f00705be8133258b6fc6d44  08-seller-stores.png
b7589430ed7d902407350f2731c72a68cfdac5beca147aaee457c712d0dd208f  09-seller-violations.png
d473417cc94064b9743a49a02e63547fd75718ff7a8dd953eccae81d756cbbae  10-seller-remedy.png
41938fdf7ac8932e0bcb92cf99c8c1e03d360d24237ed2eaa63a35f587b07071  11-seller-suspension.png
e02b89912b794361f6b95eeca04a300dc412b3181eb940e36d830ea6f05c5594  12-org-requests.png
c0307ef264303f1e8dc63459ddd508bdc1bd1452139320ba735082c705da87af  13-org-request-detail.png
244445559e812c99fa542bc1cf6d581df37d84adf6425127943dcdb6c5eb8cae  14-org-directory.png
7a3609de73b3e75e1c3b49c9c56c7331fe1c4f571033b47acd57afdb30c33f14  15-org-register-manager.png
55f722decd8a86746f2a1913c5e77b145ddff1e3f6d9844b10e88a86832fe027  16-org-members.png
620b7f197beafe62d53c23c4089aebb26c3136ad25138a7b1a6e81a77c2e8527  17-org-membership-review.png
b864cd56d07f887d5a53deb9bdf31e7104039be1e380163fc719e7f23629f041  18-org-programs.png
934916ffcd5c1113a7fe185c7e880a20028855ba93566594691d7dedf089e898  19-org-onboarding-documents.png
e980c8dda6f5a699a529dd9f658a993d475985112742e9233a0ce62c846b50d7  20-org-final-review.png
2ff242753d39deda2b4d70df11364768315b5661ff9ded6547a14b8e02f83361  21-org-correction.png
10a38bc7edeade544eb92208c799ec9d935334b4b3d9d38e93edd4f49e378bf7  22-admin-orders.png
806a021d5f11568be16bda312ed64365b9190ec3425b0591c27368481cfa2ae7  23-admin-order-detail.png
2c8514be3b978cd3a770564a96adacfea95fcbe2c41324cee3024b1d650bf953  24-admin-logistics.png
77c286bef85843b4037b89f9b39527faae4c3066a728a61832844c1a474430f8  25-admin-shipment-detail.png
cf67a1748f4ad5030913e2ac96d2e0a8b1b03a43fa10ac765b381be41468a10d  26-admin-product-library.png
a04182fe07651a8c3c21b01839b2b225261f302f2737767b4baec9c0d690d603  27-admin-product-edit.png
95d1f15f6d5908270009fe5a27c0ac9dc26dbbf1036c2a27a539b856a065e783  28-admin-categories.png
d33173cbc48079cc9f78e5db5f1bcbaba47146d2563227d3af18b52ceaf53439  29-admin-product-requests.png
db99299d182d40900fedeca71e97f08d78756bfef2b5e62363031dd266e12d66  30-finance-overview.png
21d2858b1bfca55a6f6af17889ddbcb4f3cbc2508edf15d67ae61a3ae5251155  31-finance-daily-settlements.png
dd61679d448b3e86ce1da7ea4cc6b29a8054f575645624af532f199de58d38dd  32-finance-settlement-detail.png
ac64e569fe6e0662d9c2c8579bbcdf257a3aaee2a61f4fc9335b680a20405119  33-finance-withdrawals.png
d119d03ac79ada157ac517faa44024f6188b76e1feb0940dd2300441d2579013  34-finance-refund-detail.png
9a9696f8c28224cf0c3b5f5f5aefd4fc3a7e9963adef343cb9039d82b02118b2  35-finance-org-requests.png
4cfddc0c6ab4436dd6f75f612774965eab9e33094041a8fad63ac9db1a300e8c  36-finance-org-funding.png
95287f80eac1047e317e2b05eac4b44a7cdbcf5c1eb232077e8ad1ebdebdb02e  37-finance-org-allocation.png
b1bfd831cd81f5e69c0dcfa980b33fdb5331b8b1d3356d50fe56976298c89981  38-finance-policy-invoice.png
454cec8a4b90018b32681c368499426df2536201cc4fbf2b1ee22ce93dfb8ed3  39-finance-withdrawal-detail.png
b9f0e22caae07311b42253a5cfea3d3c34575dc7f13077e4599b8b2cbf9bfd01  40-finance-org-plan-review.png
cc6b5caea05f3ba35ab27d3b74fac305b74d0830fc075793048f50691950123c  41-support-tickets.png
5870615f553fd8b21f095572bb9e8d394bf2a0d050f34225bce3c18946232a1c  42-support-ticket-detail.png
74535e420745140b5f7af0921f00f1bfad1c2fc6a0a463eafdc52c5628928b4c  43-support-incidents.png
c5b17a0c0e223035f75474ba0d903a16176690834d3ebe23352f4f50e85cafc3  44-support-incident-review.png
06b1f64c79f9293ca05f77c48810ade9ba07f0f95a8300aaa1b70186a58a5de1  45-support-returns.png
4fed8d46600b7c4324e85850ad34d64192554a6158c34038ea8c3e2f351a34b4  46-support-shipping.png
a9325e5e98ff06e0b2c629399c028a183507dbe223be219c704d10bb36c18804  47-support-nondelivery.png
ed715899aca92d31b193e1b9e9cfb5b6f43333606f6bf290503a97cb7d40c42b  48-ai-overview.png
bad741f2139a028e12e8e179da9221c919df18f79859e40cfdfad9ad8e85939a  49-ai-evidence.png
b4c667017d85f64112ac12b4f10182649d713b7a13f1fe5433551fa28af11bb5  50-ai-outcomes.png
15f18ba227b065e832a8fe65a061b9abd6e4d931c8673c39e11d93fd30a27565  51-ai-training.png
3ed1f250519c300c22819e27d240c21ba3031a398402eff1567b00bb59773de7  52-ai-comparison.png
d580b8db5bad8983878dfec423efb63d37a39d2678ac215720a99182d31dcde8  53-ai-proposals.png
cfe16f168df0ab431d9dc3c83c4fe0283fb3965288171136501db2f35f91aa56  54-ai-housing-discussion.png
ad3ac55970f74af416d1cacee8ca89dde3886f1a36fc2fa1bb2525940c7d713b  55-ai-retention.png
81916113d78a3d2dbff1deeaa541dd49364d00c740821fcd8d0f07b5938fa6ff  56-ai-credit-programs.png
06d22955342abad6edb66e3ab17d2a5ddf13cbb974fbf9166ef41b4f0bf1d781  57-ai-credit-preview.png
764e51432a82c4282264dad7d4df01c5479454c0c53ab7a378411688759f7b89  58-content-list.png
814c12ffc90d0c8f70b9bf5b3289d54f3f3a0f725a962ec91bf24aab279e262c  59-content-editor.png
16e215e1f5457915e03da5a18c85a33a4033612057c444e8676601588ea12d55  60-settings-invoice.png
a17d0d96c6e3c25b7b0336abbaf36e4364990101dace0968cd00c89ed6f4e04e  61-settings-integrations.png
22d950bf722a9ed111bf98802ef021f47757736cf37d454efd8edccaf3e93e0b  62-settings-audit.png
```
