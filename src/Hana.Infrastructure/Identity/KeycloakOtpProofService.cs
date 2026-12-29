using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Hana.Application.Time;
using Hana.Infrastructure.Seller;
using Hana.Infrastructure.Commerce;
using Microsoft.EntityFrameworkCore;

namespace Hana.Infrastructure.Identity;

/// <summary>Private callback for the Henna Keycloak authenticator. Consumes an
/// opaque OTP proof exactly once, then projects only current local authority.</summary>
public sealed class KeycloakOtpProofService(HanaIdentityDbContext identity,
    HanaSellerDbContext sellers, IServiceProvider services, IClock clock,
    KeycloakIdentityOptions options)
{
    public bool AllowsSecret(string? secret) =>
        options.Ready && secret is not null && secret.Length <= 256 &&
        CryptographicOperations.FixedTimeEquals(
            Encoding.UTF8.GetBytes(secret), Encoding.UTF8.GetBytes(options.OtpProofSecret!));

    public async Task<KeycloakOtpIdentity?> ConsumeAsync(string proof, Guid expectedAccount,
        CancellationToken ct)
    {
        if (!options.Ready || expectedAccount == Guid.Empty ||
            !SessionTokenCodec.TryComputeDigest(proof, out var digest)) return null;
        var now = clock.UtcNow.ToUniversalTime();
        await using var tx = await identity.Database.BeginTransactionAsync(ct);
        var row = await identity.AuthSessions.FromSqlInterpolated($"""
            SELECT * FROM identity.auth_sessions
            WHERE token_digest = {digest} AND auth_source = 'OTP_PROOF'
              AND revoked_at_utc IS NULL AND issued_at_utc <= {now}
              AND issued_at_utc >= {now.AddMinutes(-2)} AND expires_at_utc > {now}
            FOR UPDATE
            """).SingleOrDefaultAsync(ct);
        if (row is null || row.AccountId != expectedAccount ||
            !await identity.Accounts.AnyAsync(x => x.Id == expectedAccount &&
                x.PhoneVerifiedAtUtc != null, ct)) return null;

        var roles = new List<string> { "hana-customer" };
        if (await identity.RoleAssignments.AnyAsync(x => x.AccountId == expectedAccount &&
            x.Role == HanaRoles.Admin, ct)) roles.Add("hana-admin");
        if (await identity.RoleAssignments.AnyAsync(x => x.AccountId == expectedAccount &&
            x.Role == HanaRoles.Seller, ct) &&
            await sellers.SellerActivations.AnyAsync(x => x.ApplicationAccountId == expectedAccount, ct) &&
            !await sellers.SellerSuspensions.AnyAsync(x => x.ApplicationAccountId == expectedAccount &&
                x.RestoredAtUtc == null, ct)) roles.Add("hana-seller");

        if (services.GetService(typeof(HanaCommerceDbContext)) is HanaCommerceDbContext commerce)
        {
            foreach (var permission in new[] { "SUPPORT", "OPERATIONS", "FINANCE" })
            {
                var selector = JsonSerializer.Serialize(new { Permission = permission, Active = true });
                if (await commerce.Documents.AsNoTracking().AnyAsync(d => d.Kind == "PERMISSION" &&
                    d.OwnerId == expectedAccount && EF.Functions.JsonContains(d.Body, selector), ct))
                    roles.Add("hana-" + permission.ToLowerInvariant());
            }
            var member = JsonSerializer.Serialize(new { AccountId = expectedAccount, Role = "MANAGER" });
            if (await commerce.Documents.AsNoTracking().AnyAsync(d => d.Kind == "MEMBERSHIP" &&
                d.OwnerId == expectedAccount && EF.Functions.JsonContains(d.Body, member), ct))
                roles.Add("hana-organization-manager");
        }

        row.RevokedAtUtc = now;
        await identity.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        return new KeycloakOtpIdentity(expectedAccount, roles.ToArray());
    }
}
public sealed record KeycloakOtpIdentity(Guid AccountId, string[] Roles);
