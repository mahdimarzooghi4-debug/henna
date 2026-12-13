# Organization portal legacy reconciliation — Integration 144–163

Baseline main `b682b3a8208325982fdaf8d7e02e5cca57b545d4`, CI 48585917522 SUCCESS. Refs #168 and #48–67. This is the first compatible implementation package after the 20-PR exact changed-path audit, not a claim that the entire historical portal is restored.

Current authority is CommerceOrganization, OrganizationMembership, CreditProgram and the current MANAGER/BENEFICIARY permission model. Do not silently restore a competing finance ledger or map a non-financial DRAFT registration to CREATE_PROGRAM/ALLOCATE_CREDIT.

| Legacy scope | Current recovery and remaining boundary |
|---|---|
| #48–50 | Existing dashboard, explicit current manager membership, no admin-alone or beneficiary-only access; recover snapshot-consistent SQL tenant scope, strict BFF rejection, tests for separate organizations and revocation. Full 15-screen shell, profile and historical role mapping remain unresolved. |
| #51–56 | Current finance-owned funded program summary remains read-only in portal; preserve program identity and tenant scope, show owning organization, reject duplicate IDs and imprecise totals. Historical non-financial draft, edit and register lifecycle and its permission model must be reconciled separately; do not treat as funding. |
| #57–62 | Existing independent HMAC and CSV/XLSX parsing foundation retained. Enrollment record, matching, manual and atomic bulk import persistence/UI remain absent. Membership count is not unique people or matching readiness. |
| #63–64 | No inference of readiness from active membership or funded program; historical eligible program-recipient read contract remains separate. |
| #65–67 | Funded/unallocated balances are not consumed/idle/active balances or external bank verification. No matching percentage or distribution trend invented. Explicit unavailable copy. Personal manager notifications/tickets are not tenant notification history. |

Recovery details: dashboard obtains one PostgreSQL REPEATABLE READ snapshot; membership checked on every new request. Query only managed organizations' program and membership rows with JSON containment in SQL. Validate document ID/owner and role consistency, reject duplicate active membership, validate program balance boundaries. Deterministic ordering. Snapshot does not promise that a response already in flight is revoked mid-request. BFF/parser canonicalize UUID case, reject duplicate organizations/programs and unsafe integer aggregate totals, preserve allowlisted data and bounded responses. PostgreSQL tests exercise two tenants, explicit multi-org grants, beneficiary-only/admin denial, membership revocation, and no leakage of source/member IDs; HTTPS gateway tests malformed, cross-tenant, duplicate, overflow, oversized and authorization responses. No new mutation/API, schema migration, policy, allocation, external integration or stage/production release.

Full exact-HEAD CI and technical review before authorized merge. Preserve all remaining obligations in tracker #168; do not close all 20 legacy PRs on the basis of this package alone.

### Compatible program detail recovery (#52)

The read-only per-program view is recovered from the same authorized dashboard snapshot. Each link selects an exact program and owning organization from the parsed server response; unknown and out-of-scope IDs produce identical unavailable copy. No new read authority, role, write action, funding lifecycle, recipient disclosure or deployment. The legacy draft/register flow in #53–56 and other unresolved effects above are not retired by this slice.

### Scoped organization directory and non-financial expiry status

The dashboard links to dedicated program and organization status views. They consume the same manager-scoped BFF snapshot and do not send selected organization or program IDs upstream. Program name, owning organization, recorded expiry, and expiry derived as of receiving the snapshot are searchable/filterable. The status view counts recorded plans and active member roles within that snapshot; no specific beneficiary is identified. The views do not infer payment, allocation readiness, consumption, matching or bank activity from an expiration date or a membership count. The browser test exercises the actual Next routes against bounded synthetic API data; existing isolated HTTPS gateway and disposable PostgreSQL backend tests cover the access boundary independently.

PR disposition: this package plus #292 covers the current-role read-only list and exact details portion of #51–52, and the manager snapshot status navigation portion of #48 and #65–67. These original PRs are not exact replacements: no closure authorization or equivalence claim. Historical profile/role mapping #48–50; write/draft/register lifecycle #53–56; beneficiary identity/enrollment/import persistence #57–62; eligibility/matching readiness #63–64; and consumption/audit/usage projections #65–67 remain backlog. Do not equate program expiry status to any of those historical capabilities.

### Authorized reports and usage capability surfaces

The dedicated read-only /organization/reports and /organization/usage pages reuse the manager-scoped dashboard contract. The first summarizes current recorded programs, expiry and active memberships per authorized organization. Neither view infers recipient matching from membership or claims financial utilization, distribution trend, balance, per-person usage, or sync evidence. Usage cards and all such indicators explicitly render unavailable, not zero. No new endpoint, upstream parameters, grant/financial amount, source reference, participant identity, role or write access. Revocation of the active role yields the shared denied UI after re-fetch.

This is compatible UI/capability recovery for parts of legacy #65–67, not legacy API/Figma equivalence. REGISTERED/ACTIVE enrollment matching, historical report endpoints and organization-level finance/usage semantics are not restored and #65–67 must not be closed on this basis.
