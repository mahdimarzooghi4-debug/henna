#!/usr/bin/env python3
"""Render an independent Henna realm from operator-supplied secrets, stdout only."""
import json, os, re, sys

roles = ["hana-customer", "hana-seller", "hana-organization-manager", "hana-admin",
         "hana-support", "hana-operations", "hana-finance"]
clients = {"hana-web": "HANA_KC_WEB_SECRET", "hana-buyer": "HANA_KC_BUYER_SECRET",
           "hana-seller": "HANA_KC_SELLER_SECRET", "hana-introspection": "HANA_KC_INTROSPECTION_SECRET"}

def secret(name):
    value = os.environ.get(name, "")
    if not re.fullmatch(r"[^\s]{32,256}", value):
        raise SystemExit("Missing or invalid secret: " + name)
    return value

secrets = {client: secret(env) for client, env in clients.items()}
if len(set(secrets.values()) | {secret("HANA_KEYCLOAK_OTP_PROOF_SECRET")}) != 5:
    raise SystemExit("Secrets must be independent")

mappers = [
    dict(name="Henna API audience", protocol="openid-connect", protocolMapper="oidc-audience-mapper",
        config={"included.custom.audience": "hana-api", "access.token.claim": "true", "introspection.token.claim":"true"}),
    dict(name="Henna introspection audience", protocol="openid-connect", protocolMapper="oidc-audience-mapper",
        config={"included.client.audience": "hana-introspection", "access.token.claim": "true", "introspection.token.claim":"true"}),
    dict(name="Henna immutable account", protocol="openid-connect", protocolMapper="oidc-usermodel-attribute-mapper",
        config={"user.attribute": "hana_account_id", "claim.name":"hana_account_id",
                "jsonType.label":"String", "access.token.claim":"true", "introspection.token.claim":"true",
                "id.token.claim":"false", "userinfo.token.claim":"false"}),
    dict(name="Henna realm roles", protocol="openid-connect", protocolMapper="oidc-usermodel-realm-role-mapper",
        config={"claim.name":"realm_access.roles","jsonType.label":"String","multivalued":"true",
                "access.token.claim":"true","introspection.token.claim":"true","id.token.claim":"false"})
]
config = {
    "realm": "henna", "displayName": "حنا", "enabled": True,
    "sslRequired": "all", "registrationAllowed": False, "resetPasswordAllowed": False,
    "loginWithEmailAllowed": False, "duplicateEmailsAllowed": False, "rememberMe": False,
    "accessTokenLifespan": 86400, "ssoSessionIdleTimeout": 86400, "ssoSessionMaxLifespan": 86400,
    "bruteForceProtected": False, # OTP limits are durably enforced in Henna before proof issuance
    "roles": {"realm": [{"name": role} for role in roles]},
    "authenticationFlows": [{
        "id":"bd3c7c34-5ecc-4bfd-ab73-5f0d7b6f0920", "alias":"henna-otp-proof-flow", "description":"Single-use server proof after verified Henna OTP",
        "providerId":"basic-flow", "topLevel":True, "builtIn":False,
        "authenticationExecutions":[{"authenticator":"henna-otp-proof","authenticatorFlow":False,
                                    "requirement":"REQUIRED","priority":0,"userSetupAllowed":False}]
    }],
    "directGrantFlow": "henna-otp-proof-flow",
    "requiredActions": [{"alias": name, "name": name, "providerId": name, "enabled": False,
                         "defaultAction": False, "priority": index * 10}
                        for index, name in enumerate(["VERIFY_PROFILE", "UPDATE_PROFILE", "VERIFY_EMAIL", "UPDATE_PASSWORD"])],
    "clients": []
}
for client, value in secrets.items():
    config["clients"].append({
        "clientId":client, "enabled":True, "protocol":"openid-connect", "publicClient":False,
        "clientAuthenticatorType":"client-secret", "secret":value,
        "authenticationFlowBindingOverrides": {"direct_grant":"bd3c7c34-5ecc-4bfd-ab73-5f0d7b6f0920"} if client != "hana-introspection" else {},
        "standardFlowEnabled":False, "implicitFlowEnabled":False,
        "directAccessGrantsEnabled":client != "hana-introspection",
        "serviceAccountsEnabled":False, "fullScopeAllowed":True, "redirectUris":[], "webOrigins":[],
        "protocolMappers": mappers if client != "hana-introspection" else [],
        # Keycloak 25+ maps stable `sub` via the built-in basic scope.
        "defaultClientScopes": ["basic"] if client != "hana-introspection" else [], "optionalClientScopes": [],
        "attributes": {"use.refresh.tokens":"false"}
    })
if os.environ.get("HANA_KC_TEST_LOOPBACK") == "true":
    config["sslRequired"] = "none"
json.dump(config, sys.stdout, ensure_ascii=False, indent=2)
