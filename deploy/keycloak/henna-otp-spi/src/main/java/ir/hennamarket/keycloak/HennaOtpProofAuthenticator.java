package ir.hennamarket.keycloak;

import com.fasterxml.jackson.databind.JsonNode;
import jakarta.ws.rs.core.Response;
import org.keycloak.authentication.AuthenticationFlowContext;
import org.keycloak.authentication.AuthenticationFlowError;
import org.keycloak.authentication.Authenticator;
import org.keycloak.models.*;
import org.jboss.logging.Logger;
import org.keycloak.util.JsonSerialization;

import java.io.InputStream;
import java.net.URI;
import java.net.http.*;
import java.time.Duration;
import java.util.*;
import java.util.regex.Pattern;

public final class HennaOtpProofAuthenticator implements Authenticator {
    private static final Logger LOG = Logger.getLogger(HennaOtpProofAuthenticator.class);
    private static final Set<String> CLIENTS = Set.of("hana-web", "hana-buyer", "hana-seller");
    private static final Set<String> ROLES = Set.of("hana-customer", "hana-seller",
        "hana-organization-manager", "hana-admin", "hana-support", "hana-operations", "hana-finance");
    private static final Pattern PROOF = Pattern.compile("^hn1_[A-Za-z0-9_-]{43}$");
    private static final HttpClient HTTP = HttpClient.newBuilder()
        .connectTimeout(Duration.ofSeconds(4)).followRedirects(HttpClient.Redirect.NEVER).build();

    @Override public void authenticate(AuthenticationFlowContext context) {
        try {
            var client = context.getAuthenticationSession().getClient();
            if (!"henna".equals(context.getRealm().getName()) ||
                client == null || client.isPublicClient() || !CLIENTS.contains(client.getClientId())) {
                LOG.warn("Henna OTP client gate denied"); deny(context); return;
            }
            var form = context.getHttpRequest().getDecodedFormParameters();
            String account = form.getFirst("username"), proof = form.getFirst("password");
            if (account == null || account.length() != 36 || proof == null ||
                !PROOF.matcher(proof).matches()) { LOG.warn("Henna OTP form rejected"); deny(context); return; }
            UUID accountId = UUID.fromString(account);
            if (!accountId.toString().equals(account)) { deny(context); return; }

            var mappedRoles = consumeProof(account, proof);
            if (mappedRoles == null) { LOG.warn("Henna OTP callback denied"); deny(context); return; }
            // Resolve role definitions before mutating a user. An incomplete
            // realm configuration cannot silently grant partial privileges.
            var roleModels = new HashMap<String,RoleModel>();
            for (String name : ROLES) {
                RoleModel role = context.getRealm().getRole(name);
                if (role == null) { deny(context); return; }
                roleModels.put(name, role);
            }

            String username = "hana-" + account;
            UserProvider users = context.getSession().users();
            UserModel user = users.getUserByUsername(context.getRealm(), username);
            if (user == null) {
                user = users.addUser(context.getRealm(), username);
                user.setSingleAttribute("hana_account_id", account);
                user.setEnabled(true);
            } else if (!user.isEnabled() || !username.equals(user.getUsername()) ||
                !account.equals(user.getFirstAttribute("hana_account_id"))) {
                // Refuse to re-enable or bind an existing account by name alone.
                deny(context); return;
            }
            // Reconcile exactly the managed role set only after proof is consumed.
            // Existing database checks remain authoritative for every business API.
            for (var entry : roleModels.entrySet()) {
                var role = entry.getValue();
                if (mappedRoles.contains(entry.getKey())) {
                    if (!user.hasRole(role)) user.grantRole(role);
                } else {
                    user.deleteRoleMapping(role);
                }
            }
            context.setUser(user);
            context.success();
        } catch (Exception ignored) {
            LOG.warn("Henna OTP internal error type: " + ignored.getClass().getSimpleName());
            // Deliberately never log an OTP proof, provider secret or response body.
            deny(context);
        }
    }

    private static Set<String> consumeProof(String account, String proof) throws Exception {
        String target = System.getenv("HANA_KEYCLOAK_OTP_PROOF_URL");
        String secret = System.getenv("HANA_KEYCLOAK_OTP_PROOF_SECRET");
        if (target == null || secret == null || secret.length() < 32 || secret.length() > 256)
            return null;
        URI uri = URI.create(target);
        boolean loopbackTest = "true".equals(System.getenv("HANA_KEYCLOAK_ALLOW_LOOPBACK_HTTP")) &&
            "http".equals(uri.getScheme()) && ("127.0.0.1".equals(uri.getHost()) || "[::1]".equals(uri.getHost()));
        if (!("https".equals(uri.getScheme()) || loopbackTest) ||
            uri.getUserInfo() != null || uri.getRawQuery() != null || uri.getRawFragment() != null ||
            !"/api/internal/keycloak/otp-proof".equals(uri.getPath()) || uri.getHost() == null)
            return null;
        HttpRequest request = HttpRequest.newBuilder(uri)
            .timeout(Duration.ofSeconds(6)).header("Content-Type","application/json")
            .header("X-Hana-Keycloak-Proof", secret)
            .POST(HttpRequest.BodyPublishers.ofString(JsonSerialization.writeValueAsString(
                Map.of("accountId", account, "proof", proof)))).build();
        var result = HTTP.send(request, HttpResponse.BodyHandlers.ofInputStream());
        try (InputStream stream = result.body()) {
            if (result.statusCode() != 200) { LOG.warn("Henna OTP callback HTTP " + result.statusCode()); return null; }
            byte[] data = stream.readNBytes(8193);
            if (data.length > 8192) return null;
            JsonNode body = JsonSerialization.readValue(data, JsonNode.class);
            if (body == null || !account.equals(body.path("accountId").asText()) ||
                !body.path("roles").isArray()) return null;
            Set<String> roles = new HashSet<>();
            for (JsonNode node : body.path("roles")) {
                if (!node.isTextual() || !ROLES.contains(node.asText()) || !roles.add(node.asText()))
                    return null;
            }
            return roles.contains("hana-customer") ? roles : null;
        }
    }

    private static void deny(AuthenticationFlowContext context) {
        context.failure(AuthenticationFlowError.INVALID_CREDENTIALS,
            Response.status(401).type("application/json")
                .entity(Map.of("error","invalid_grant","error_description","Invalid Henna OTP proof")).build());
    }
    @Override public void action(AuthenticationFlowContext context) { deny(context); }
    @Override public boolean requiresUser() { return false; }
    @Override public boolean configuredFor(KeycloakSession session, RealmModel realm, UserModel user) { return true; }
    @Override public void setRequiredActions(KeycloakSession session, RealmModel realm, UserModel user) {}
    @Override public void close() {}
}
