using System.Net;
using System.Text.Json;
using Microsoft.Extensions.Logging;

namespace Hana.Infrastructure.Identity;

public sealed class KeycloakIdentityClient(KeycloakIdentityOptions options, ILogger<KeycloakIdentityClient>? logger = null)
{
    private static readonly HttpClient Http = new(new HttpClientHandler
    {
        AllowAutoRedirect = false,
        UseCookies = false
    }) { Timeout = TimeSpan.FromSeconds(6), MaxResponseContentBufferSize = 64 * 1024 };

    public bool Ready => options.Ready;

    /// <summary>
    /// A confidential, server-only custom direct-grant flow with a disposable
    /// local OTP proof, not a password grant exposed to a browser/native app.
    /// Keycloak consumes the proof through the private Hana callback.
    /// </summary>
    public async Task<KeycloakIssuedIdentity?> ExchangeOtpAsync(string client, Guid accountId,
        string otpProof, CancellationToken cancellationToken)
    {
        if (!Ready || options.ClientSecret(client) is not { } secret ||
            !SessionTokenCodec.TryComputeDigest(otpProof, out _) || accountId == Guid.Empty)
            return null;
        var form = new Dictionary<string, string>
        {
            ["grant_type"] = "password", ["client_id"] = client,
            ["client_secret"] = secret, ["username"] = accountId.ToString("D"),
            // A one-time proof; no user password is present.
            ["password"] = otpProof, ["scope"] = "openid"
        };
        using var tokenRequest = new FormUrlEncodedContent(form);
        using var token = await Http.PostAsync(options.Issuer + "/protocol/openid-connect/token",
            tokenRequest, cancellationToken);
        if (token.StatusCode == HttpStatusCode.BadRequest || token.StatusCode == HttpStatusCode.Unauthorized)
        {
            string error = "unknown";
            try {
                using var rejection = JsonDocument.Parse(await token.Content.ReadAsStringAsync(cancellationToken));
                if (TryString(rejection.RootElement, "error", out var returnedError) &&
                    returnedError is "invalid_grant" or "invalid_client" or "unauthorized_client" or "invalid_scope" or "invalid_request" or "access_denied")
                    error = returnedError;
            } catch (JsonException) {}
            logger?.LogWarning("Keycloak OTP exchange rejected with status {Status}, error {Code}.", (int)token.StatusCode, error);
            return null;
        }
        token.EnsureSuccessStatusCode();
        using var tokenJson = JsonDocument.Parse(await token.Content.ReadAsStringAsync(cancellationToken));
        if (!TryString(tokenJson.RootElement, "access_token", out var access) || access.Length > 16000 ||
            !TryString(tokenJson.RootElement, "token_type", out var type) ||
            !type.Equals("Bearer", StringComparison.OrdinalIgnoreCase)) return null;

        var proof = await IntrospectAsync(client, accountId, access, cancellationToken);
        return proof is null ? null : new KeycloakIssuedIdentity(proof, access);
    }

    public async Task<KeycloakIdentityProof?> IntrospectAsync(string client, Guid accountId,
        string access, CancellationToken cancellationToken)
    {
        if (!Ready || options.ClientSecret(client) is null || string.IsNullOrWhiteSpace(access) ||
            access.Length > 16000) return null;
        using var introspection = new FormUrlEncodedContent(new Dictionary<string, string>
        {
            ["client_id"] = KeycloakIdentityOptions.IntrospectionClient,
            ["client_secret"] = options.IntrospectionClientSecret!,
            ["token"] = access, ["token_type_hint"] = "access_token"
        });
        using var response = await Http.PostAsync(
            options.Issuer + "/protocol/openid-connect/token/introspect", introspection,
            cancellationToken);
        response.EnsureSuccessStatusCode();
        using var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync(cancellationToken));
        var validated = ValidateProof(body.RootElement, options.Issuer!, client, accountId, DateTimeOffset.UtcNow);
        if (validated is null)
            {
            // Log only a boolean validity matrix; never log claims, token or account identifiers.
            var value = body.RootElement;
            if (value.ValueKind == JsonValueKind.Object)
                logger?.LogWarning("Keycloak introspection rejected: active={Active} issuer={Issuer} client={Client} subject={Subject} account={Account} apiAudience={ApiAudience} introspectionAudience={IntrospectionAudience} expiry={Expiry} customer={Customer}",
                    value.TryGetProperty("active", out var a) && a.ValueKind == JsonValueKind.True,
                    TryString(value,"iss",out var iss) && iss == options.Issuer,
                    TryString(value,"azp",out var azp) && azp == client,
                    TryString(value,"sub",out var sub) && sub.Length <= 255,
                    TryString(value,"hana_account_id",out var acc) && acc == accountId.ToString("D"),
                    value.TryGetProperty("aud",out var aud) && ContainsAudience(aud,KeycloakIdentityOptions.ApiAudience),
                    value.TryGetProperty("aud",out aud) && ContainsAudience(aud,KeycloakIdentityOptions.IntrospectionClient),
                    value.TryGetProperty("exp",out var exp) && exp.TryGetInt64(out var ex) && ex > DateTimeOffset.UtcNow.ToUnixTimeSeconds() && ex <= DateTimeOffset.UtcNow.Add(KeycloakIdentityOptions.SessionLifetime).ToUnixTimeSeconds(),
                    value.TryGetProperty("realm_access",out var realm) && realm.ValueKind == JsonValueKind.Object &&
                    realm.TryGetProperty("roles",out var roles) && roles.ValueKind == JsonValueKind.Array &&
                    roles.EnumerateArray().Any(role => role.ValueKind == JsonValueKind.String && role.GetString() == "hana-customer"));
        }
        return validated;
    }

    public async Task RevokeTokenAsync(string client, string raw, CancellationToken cancellationToken)
    {
        if (!Ready || options.ClientSecret(client) is not { } secret ||
            string.IsNullOrWhiteSpace(raw) || raw.Length > 16000) return;
        using var form = new FormUrlEncodedContent(new Dictionary<string, string>
        {
            ["client_id"] = client, ["client_secret"] = secret,
            ["token"] = raw, ["token_type_hint"] = "access_token"
        });
        using var response = await Http.PostAsync(
            options.Issuer + "/protocol/openid-connect/revoke", form, cancellationToken);
        response.EnsureSuccessStatusCode();
    }

    public static KeycloakIdentityProof? ValidateProof(JsonElement value, string issuer,
        string client, Guid accountId, DateTimeOffset now)
    {
        if (value.ValueKind != JsonValueKind.Object ||
            !value.TryGetProperty("active", out var active) || active.ValueKind != JsonValueKind.True ||
            !TryString(value, "iss", out var iss) || iss != issuer ||
            !TryString(value, "azp", out var azp) || azp != client ||
            !TryString(value, "sub", out var subject) || subject.Length > 255 ||
            !TryString(value, "hana_account_id", out var account) ||
            account != accountId.ToString("D") ||
            !value.TryGetProperty("aud", out var aud) || !ContainsAudience(aud, KeycloakIdentityOptions.ApiAudience) ||
            !ContainsAudience(aud, KeycloakIdentityOptions.IntrospectionClient) ||
            !value.TryGetProperty("exp", out var exp) || !exp.TryGetInt64(out var expiry) ||
            expiry <= now.ToUnixTimeSeconds() || expiry > now.Add(KeycloakIdentityOptions.SessionLifetime).ToUnixTimeSeconds())
            return null;
        // Only allow explicitly assigned realm roles. They are an admission
        // restriction, NEVER a permission grant in the marketplace database.
        if (!value.TryGetProperty("realm_access", out var realm) || realm.ValueKind != JsonValueKind.Object ||
            !realm.TryGetProperty("roles", out var roles) || roles.ValueKind != JsonValueKind.Array ||
            !roles.EnumerateArray().Any(role => role.ValueKind == JsonValueKind.String &&
                role.GetString() == "hana-customer"))
            return null;
        return new KeycloakIdentityProof(iss, subject, accountId, DateTimeOffset.FromUnixTimeSeconds(expiry));
    }

    private static bool ContainsAudience(JsonElement aud, string audience) => aud.ValueKind switch
    {
        JsonValueKind.String => aud.GetString() == audience,
        JsonValueKind.Array => aud.EnumerateArray().Any(a => a.ValueKind == JsonValueKind.String &&
            a.GetString() == audience),
        _ => false
    };

    private static bool TryString(JsonElement obj, string name, out string value)
    {
        value = "";
        if (obj.ValueKind != JsonValueKind.Object || !obj.TryGetProperty(name, out var prop) ||
            prop.ValueKind != JsonValueKind.String) return false;
        value = prop.GetString() ?? "";
        return value.Length > 0;
    }
}

public sealed record KeycloakIdentityProof(string Issuer, string Subject, Guid AccountId, DateTimeOffset ExpiresAtUtc);

// Provider access token stays inside the API and is encrypted for session rechecks.
public sealed class KeycloakIssuedIdentity(KeycloakIdentityProof proof, string accessToken)
{
    public KeycloakIdentityProof Proof { get; } = proof;
    internal string AccessToken { get; } = accessToken;
    public override string ToString() => "[redacted Keycloak issued identity]";
}
