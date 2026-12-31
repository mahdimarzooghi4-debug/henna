# Seller web and app acceptance — phase one

This checklist is a shipping candidate contract. A code change or fixture is not production evidence. Both channels must use the same authenticated server state and the same monetary/order rules. No provider is activated by these checks.

| Scenario | Web | Native | Acceptance evidence |
|---|---|---|---|
| OTP, fresh registration, resumed draft, personal/legal applicant | eight-stage registration | native stages and status | server revision checks, actual browser flow, installed fixture registration gate |
| Categories, address, city, hours, pickup/service mode, optional map | server reference selections | same reference endpoints and map | invalid/foreign reference rejected; no fake coordinates |
| Final submission and review/needs-information/amendment/activation | same registration API | same API and durable submit intent | retry exact key/revision, account switch denied, approved active role only |
| Dashboard, navigation and active tab | approved terracotta sidebar, responsive | native focused tabs | real browser geometry, native screen capture, every visible route works |
| Catalog, photo, inventory and price | published catalog + versioned seller offers | same contract | no invented/unreviewed public media; private bounded photo request; stock/price stale write denied |
| Service listing and availability | separate published service offer | same | capability and ownership enforced |
| Temporary store pause and resume | confirmed, versioned own-store control | same | excluded from new orders and local offers, stale pre-pause quote denied even after reopening; existing orders unaffected |
| New order through preparing/ready and invoice | seller-owned live order | same | versioned command, safe pending retry, exact PDF snapshot; buyer confirms pickup |
| Seller cancellation, closed or unavailable | reason + cutoff | same | full authorized internal refund for pickup; real delivery cancellation remains gated by Mono evidence |
| Courier assignment/arrival | exact active seller order, durable verified alert | same | synthetic Mono correlation tests; no fabricated name/phone/ETA or dispatch |
| Damaged/missing goods, return contact/visit | own incident | same | verified support decision, actual collection by buyer, SLA/penalty, no hold bypass |
| Notifications, tickets and replies | owner-scoped list and thread | same | same order reference, chronological seller alerts, no cross-account read or retry |
| Settlement and reports | prepared vs bank-confirmed separate | same shared finance view | gross, refund, penalties, fee, net, holds, noon/date boundaries, recoverable cycle audit; no false bank transfer |
| Profile, activity and logout | scoped read and support | same | session/account revalidation, no private cached state after logout |

## Release gates

- Exact candidate Git head: all relevant GitHub Actions backend, web, native, disposable PostgreSQL/BFF, Keycloak, Android packaging and installed-APK fixture gates must pass. Test environment OTP is synthetic and approved role activation is simulated only for test; do not infer real vendor delivery.
- Browser screenshots must match the owner-approved navigation and Hena identity. Native fixture screenshots must come from the installed application, not just static mockups. Test file chooser / photo review and PDF sharing.
- External boundaries: genuine Hena SMS/identity lookup, payment gateway, bank payout/reconciliation, verified Mono identity/contact/location/dispatch, approved delivery share and invoice issuer/stamp. No actual provider, fund transfer or fiscal registration during acceptance. Explicitly distinguish code-ready, fixture-verified, and real-environment validated.
- Merchant discount promotion policy beyond editing effective sale price is not established by the current Offer contract. Do not display a nonfunctional promotion switch in the live product. Production review is required before merge/deploy. Render remains owner-managed.
