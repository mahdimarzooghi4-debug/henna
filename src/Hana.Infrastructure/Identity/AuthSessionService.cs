using Hana.Application.Time;
using Microsoft.EntityFrameworkCore;

namespace Hana.Infrastructure.Identity;

/// <summary>
/// Stateful session lookup/revocation; bearer values are never persisted.
/// Account access is checked against the database on each lookup here.
/// </summary>
public sealed class AuthSessionService(
    HanaIdentityDbContext db,
    IClock clock,
    KeycloakIdentityOptions? keycloak = null,
    KeycloakIdentityClient? keycloakClient = null,
    KeycloakTokenProtector? protector = null)
{
    public async Task<Guid?> ResolveAccountAsync(
        string? bearerToken, CancellationToken cancellationToken = default)
    {
        if (!SessionTokenCodec.TryComputeDigest(bearerToken, out var digest))
            return null;
        if (keycloak?.Enabled == true && !keycloak.Ready)
            throw new InvalidOperationException("Keycloak identity service unavailable.");

        var now = clock.UtcNow.ToUniversalTime();
        var active = await db.AuthSessions
            .FromSqlInterpolated($"""
                SELECT * FROM identity.auth_sessions
                WHERE token_digest = {digest}
                  AND auth_source IN ('OTP', 'KEYCLOAK')
                  AND revoked_at_utc IS NULL
                  AND issued_at_utc <= {now} AND expires_at_utc > {now}
                """)
            .AsNoTracking()
            .SingleOrDefaultAsync(cancellationToken);
        if (active is null || (active.AuthSource == "KEYCLOAK" && keycloak?.Ready != true) ||
            (keycloak?.Enabled == true && active.AuthSource != "KEYCLOAK"))
            return null;
        if (active.AuthSource == "KEYCLOAK")
        {
            if (keycloakClient is null || protector is null || active.KeycloakClientId is null)
                return null;
            var raw = protector.Unprotect(active.Id, active.AccountId,
                active.KeycloakClientId, active.KeycloakTokenCiphertext);
            if (raw is null) return null;
            var proof = await keycloakClient.IntrospectAsync(active.KeycloakClientId, active.AccountId, raw,
                cancellationToken);
            if (proof is null || !await db.KeycloakSubjects.AsNoTracking().AnyAsync(
                x => x.Issuer == proof.Issuer && x.Subject == proof.Subject &&
                     x.AccountId == active.AccountId, cancellationToken))
                return null;
            // Logout may have raced the back-channel check; re-read state.
            if (!await db.AuthSessions.AsNoTracking().AnyAsync(
                x => x.Id == active.Id && x.RevokedAtUtc == null &&
                     x.ExpiresAtUtc > clock.UtcNow, cancellationToken)) return null;
        }
        return active.AccountId;
    }

    public async Task<bool> RevokeAsync(
        string? bearerToken, CancellationToken cancellationToken = default)
    {
        if (!SessionTokenCodec.TryComputeDigest(bearerToken, out var digest))
            return false;

        var now = clock.UtcNow.ToUniversalTime();
        var existing = await db.AuthSessions.AsNoTracking().SingleOrDefaultAsync(
            x => x.TokenDigest == digest && x.RevokedAtUtc == null, cancellationToken);
        var updated = await db.Database.ExecuteSqlInterpolatedAsync($"""
            UPDATE identity.auth_sessions SET revoked_at_utc = {now},
                keycloak_client_id = NULL, keycloak_token_ciphertext = NULL
            WHERE token_digest = {digest}
              AND revoked_at_utc IS NULL
              AND issued_at_utc <= {now} AND expires_at_utc > {now}
            """, cancellationToken);
        if (updated == 1 && existing?.AuthSource == "KEYCLOAK" &&
            existing.KeycloakClientId is { } client && keycloakClient is not null && protector is not null)
        {
            var raw = protector.Unprotect(existing.Id, existing.AccountId, client, existing.KeycloakTokenCiphertext);
            if (raw is not null)
            {
                try
                {
                    // Local logout is already durable and the encrypted
                    // credential cleared. Provider outage must not undo that.
                    using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(3));
                    await keycloakClient.RevokeTokenAsync(client, raw, timeout.Token);
                }
                catch (Exception) { /* No credentials or response body are logged. */ }
            }
        }
        return updated == 1;
    }
}
