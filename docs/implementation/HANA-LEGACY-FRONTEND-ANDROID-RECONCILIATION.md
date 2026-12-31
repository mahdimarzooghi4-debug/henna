# Legacy frontend and Android reconciliation — Integration 101–106

Baseline main: `ee772dd9f4981ece27e68c31889d4877493c43b7`; main CI 48348772961 SUCCESS. Refs #168, #158, #159, #195, #203, #208, #248, #277.

This is a scoped recovery, not an assertion of pixel-perfect Figma approval or production release readiness. The current source and current approved contracts outrank historical branch snapshots.

| Legacy PR | Evidence at main / replacement | Outstanding disposition |
|---|---|---|
| #158 | Homepage at `app/page.tsx`, `henna-homepage.tsx`, seven descriptive category routes, five explicitly sample offer cards, current public catalog browse/detail tests; recover homepage route/preview assertions in existing mandatory Chromium navigation suite. | 100 changed-file entries include adjacent journeys and historical assets. Full obligation-by-obligation audit of those remaining files, Figma asset provenance and operational marketing claims still required; do not close yet. |
| #159 | Current Expo uses Estedad, not the historical Vazirmatn implementation. Existing OTP validation/recovery and public category browse tests. Real detail still exposed categoryId: recover only published category label from existing browse category result; no raw UUID or invented name; existing detail test adds positive, absent and ambiguous cases. | Old mobile-to-web seller handoff helper/env absent. Native seller-registration frame 160:111 is out of scope; distinguish a web handoff from a new native flow. Confirm the current approved handoff requirement and OTP autofill/label coverage before closure. Do not overwrite organization dashboard Frontend 030 doc or switch fonts. Real SMS remains external. |
| #195 | Current `/download` serves distinct public debug previews, includes explicit no-production/payment warning; regression checks visible warning. Historical approved seller-only download endpoint, server-only approved URL settings and active-seller gating not present on main. | Public preview and authorized operational distribution are separate. Do not restore or bypass the old gate; owner decision on operational distribution policy and real release evidence needed. |
| #203 | Recovery #277 exact HEAD fd7af7a88ef8a08039b2eb8df0bfd32ecb521599, all four main CI jobs green in 48558628320; technical COMMENTED review 6281192297. | Owner merge authorization, main verification and separate closure. |
| #208 | Current `/buyer/tracking`, `FigmaOrderTracking` and CSS: existing responsive 400px desktop sidebar, RTL five stages, conditional legal note, no false shipment/payment, empty invalid state. Recover adapted browser checks in existing navigation suite. | Historical eight-link tracking chrome, unconditional invoice assertion, sample phone/distance and false progress are not recovered. Exact Figma parity not established; record product/design disposition before closure. |
| #248 | Current main and tests independently pin buyer #239 and seller preview #1783-1; no URL changes. Public disclaimer regression covers preview boundary. | Historical buyer artifact tag hana-buyer-figma-android-4655ad8 conflicts with main. No pointer switch, new publication or release claim without explicit owner approval and verified artifact identity. |

All new fixtures are CI-only. No API additions, real-order assertions, external credentials, iOS native, APK pointer or release changes. Keep new and existing integration PRs Draft/Open. Full exact-HEAD CI and COMMENTED review precede owner-authorized merge. Legacy closure only after verified replacement on main and recorded residual disposition.


### Operational order detail integrity

On the authenticated /orders/[id] route the buyer detects mismatched order identifiers before rendering or accepting a mutation result, rejects the payload without showing unrelated line items, and can retry the same read. A new read cancels an older one. This hardening is separate from the #208 preview and does not restore demo phone, distance, shipment, invoice, or precise Figma parity. #208 remains open pending design disposition. No eligibility or settlement rule changes.
