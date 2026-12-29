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
   verifies exact issuer, azp, audience, active status, expiry, subject, and
   immutable account claim; PostgreSQL binds the exact issuer/subject once and
   exchanges the consumed proof into a normal opaque Hana session. Nothing from
   Keycloak's token response is persisted or delivered to web/native client.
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

API environment: `Keycloak__Enabled=false` initially; exact issuer
`https://<henna-identity-host>/realms/henna`; `Keycloak__WebClientSecret`,
`Keycloak__BuyerClientSecret`, `Keycloak__SellerClientSecret`,
`Keycloak__IntrospectionClientSecret`, `Keycloak__OtpProofSecret` matching the
independent realm. Apply DB migrations explicitly as before; no migration on
startup. CI starts a disposable actual Keycloak and Hana HTTP host + PostgreSQL;
test SMS sender exists only in test process, no live SMS.

## Release boundaries
Activation needs accepted real Henna SMS provider, private service network/TLS,
secrets and a reviewed realm import, valid health/readiness and real device test.
No real provider configured here. Gate on rejects existing ordinary OTP sessions;
gate off rejects delegated Keycloak sessions and retains database bindings.
Plan cutover with existing-session revocation and user communication. Rollback
does not drop the durable linkage or infer a new subject. Delegated sessions are
currently capped at validated Keycloak access-token expiry (15 minutes in the
candidate); no refresh grant or password flow is enabled, upstream session
revocation is bounded by expiry. Before an always-on production launch, decide
the desired long session/refresh and logout semantics. A successful CI gate is
not proof of real external SMS or deployment.
