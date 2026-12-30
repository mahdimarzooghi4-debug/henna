# Henna identity: independent Keycloak realm (candidate)
This change is **off by default**. It contains no production secrets, accounts, provider
credentials or operational activation. First-party web and both native apps retain
the existing one-phone-OTP form, BFF HttpOnly cookie and OS SecureStore storage.
No extra user password, Keycloak browser redirect, callback URI or public client
secret is introduced.

## Flow and authority
1. Existing SMS sender and PostgreSQL challenge verify exactly one OTP. When the
   gate is enabled the result is a two-minute **OTP_PROOF**, never an ordinary
   application session. API denies when the Keycloak configuration is incomplete.
2. Hana server chooses one of three independent confidential clients (`hana-web`,
   `hana-buyer`, `hana-seller`) and calls the token endpoint with the disposable
   proof. This uses a purpose-specific custom direct-grant authenticator, **not**
   the normal password authenticator. The parameter named password carries the
   opaque one-time proof, not a customer's password. There is no public OAuth
   grant or browser redirect; PKCE/redirect allowlists are not applicable here.
3. Authenticator calls the fixed private Hana proof endpoint over TLS with an
   independent shared secret. PostgreSQL atomically consumes proof, validates
   exact account, verified phone and unexpired OTP, and projects current DB roles.
   User is keyed by immutable Hana account GUID (never phone or self-supplied
   username). Realm roles cannot grant marketplace permissions: existing DB
   authorization checks organization scope and revocation on every privileged request.
4. Server introspects the issuer token via the dedicated confidential client,
   verifies exact issuer, azp, both API and dedicated introspection audiences, active status, expiry, subject, and
   immutable account claim; PostgreSQL binds the exact issuer/subject once and
   exchanges the consumed proof into a normal opaque Hana session. Provider access token is AES-256-GCM encrypted with session/account/client-bound associated data;
   no provider token is delivered to web/native client. Each local session validation uses Keycloak
   live introspection and exact binding; logout clears the ciphertext and attempts upstream token revocation.
   Failure has no fallback to bypass the gate; request a fresh OTP if outcome unknown.

Realm name: `henna` (never shared with another product). Seven role names:
`hana-customer`, `hana-seller`, `hana-organization-manager`, `hana-admin`,
`hana-support`, `hana-operations`, `hana-finance`. Only a freshly verified
local phone grants the baseline customer role. Existing approval/suspension,
membership and explicit role grants remain source of truth. Realm synchronization
occurs on sign-in; local permission revocation applies immediately independent of
the role token. Realm self-registration/password reset and public grants are off.

## Prepare and test
Build the pinned SPI image from this directory: `docker build -t henna-keycloak-candidate .`.
Create independent >=32-character secrets using a protected operator secret store:
`HANA_KC_WEB_SECRET`, `HANA_KC_BUYER_SECRET`, `HANA_KC_SELLER_SECRET`,
`HANA_KC_INTROSPECTION_SECRET`, `HANA_KEYCLOAK_OTP_PROOF_SECRET`. Generate the
realm import with `python3 henna-realm.py > <protected-directory>/henna-realm.json`
and restrict the output because it contains secrets. Import only into isolated
Keycloak with its own PostgreSQL. Set HTTPS hostname and restrict token endpoint
and private proof callback ingress to authorized service networks. For the
authenticator configure exact HTTPS callback path:
`HANA_KEYCLOAK_OTP_PROOF_URL=https://<hana-api>/api/internal/keycloak/otp-proof`.
No external SMS technology or prior product's credentials may be reused.
Keycloak 26.6.2+ requires the authenticated introspection client in the access-token audience;
the realm config includes that dedicated audience without disabling the upstream validation.

API environment: `Keycloak__Enabled=false` initially; exact issuer
`https://<henna-identity-host>/realms/henna`; `Keycloak__WebClientSecret`,
`Keycloak__BuyerClientSecret`, `Keycloak__SellerClientSecret`,
`Keycloak__IntrospectionClientSecret`, `Keycloak__OtpProofSecret` matching the
independent realm. Set `Keycloak__TokenEncryptionKeyBase64` to an independent base64-encoded random 32-byte key. Apply DB migrations explicitly as before; no migration on
startup. CI starts a disposable actual Keycloak and PostgreSQL; a bound loopback HTTP bridge forwards the private callback unchanged to the actual Hana API test host. The test SMS sender exists only in the test process; no live SMS. The real gate checks one OTP across buyer/seller/web, exact immutable subject, baseline customer and all six additional database-issued role mappings, then removes the DB grants and verifies baseline-only. It checks encrypted credential persistence, the 24-hour bound, local logout clears ciphertext, disabled provider user denies local access, and a transient provider outage is recoverable without invalidating the local session. The expanded real test additionally verifies eight distinct synthetic accounts with distinct subjects (seven approved role types plus one unapproved seller), exact realm roles, and actual protected API allow/deny decisions for seller report, support tickets, operations orders, finance household mutation, admin-only staff grant and organization scope/roster. It verifies immediate business grant and revoke on the already-existing customer session. Direct introspection of the isolated upstream token after local logout confirms that actual Keycloak revocation also succeeded. Physical handset/production SMS provider activation and production load testing remain release prerequisites.

## Release boundaries
Activation needs accepted real Henna SMS provider, private service network/TLS,
secrets and a reviewed realm import, valid health/readiness and real device test.
No real provider configured here. Gate on rejects existing ordinary OTP sessions;
gate off rejects delegated Keycloak sessions and retains database bindings.
Plan cutover with existing-session revocation and user communication. Rollback
does not drop the durable linkage or infer a new subject. Delegated sessions are
capped at the existing 24-hour session lifetime; no refresh grant or user password flow is enabled.
Provider user/session revocation is checked on every business session resolution. Transient provider network failure is an unavailable response, not a local logout or session deletion. Load testing of the live introspection path is required for the destination. Rotate the token encryption key only with a session revocation
plan. A successful CI gate is
not proof of real external SMS or deployment.
