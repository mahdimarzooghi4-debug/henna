using Hana.Application.Time;
using Microsoft.EntityFrameworkCore;

namespace Hana.Infrastructure.Identity;

public sealed class KeycloakSessionService(HanaIdentityDbContext db, IClock clock,
    KeycloakIdentityOptions options, KeycloakTokenProtector protector)
{
    public async Task<SignInResult> CompleteAsync(KeycloakIssuedIdentity issued, string client, string originalOtpProof,
        CancellationToken cancellationToken = default)
    {
        var proof = issued.Proof;
        var now = clock.UtcNow.ToUniversalTime();
        if (!options.Ready || proof.Issuer != options.Issuer ||
            proof.ExpiresAtUtc <= now || proof.ExpiresAtUtc > now.Add(KeycloakIdentityOptions.SessionLifetime) || options.ClientSecret(client) is null ||
            !SessionTokenCodec.TryComputeDigest(originalOtpProof, out var digest))
            return SignInResult.Denied();

        await using var tx = await db.Database.BeginTransactionAsync(cancellationToken);
        await db.Database.ExecuteSqlRawAsync(
            "SELECT pg_advisory_xact_lock(3430667391189034091)", cancellationToken);
        // Original one-time OTP proof must have been consumed by the private
        // callback and not already finalized. A local token cannot be minted
        // with merely a provider claim.
        var consumed = await db.AuthSessions.FromSqlInterpolated($"""
            SELECT * FROM identity.auth_sessions
            WHERE token_digest = {digest} AND auth_source = 'OTP_PROOF'
              AND revoked_at_utc IS NOT NULL AND issued_at_utc <= {now}
              AND revoked_at_utc <= {now} AND expires_at_utc > {now}
            FOR UPDATE
            """).SingleOrDefaultAsync(cancellationToken);
        if (consumed is null || consumed.AccountId != proof.AccountId)
            return SignInResult.Denied();
        var accountId = proof.AccountId;
        if (!await db.Accounts.AnyAsync(x => x.Id == accountId &&
            x.PhoneVerifiedAtUtc != null, cancellationToken))
            return SignInResult.Denied();
        var prior = await db.KeycloakSubjects.SingleOrDefaultAsync(
            x => x.Issuer == proof.Issuer && x.Subject == proof.Subject, cancellationToken);
        if (prior is not null && prior.AccountId != accountId)
            return SignInResult.Denied();
        if (prior is null)
        {
            if (await db.KeycloakSubjects.AnyAsync(x => x.AccountId == accountId, cancellationToken))
                return SignInResult.Denied();
            db.KeycloakSubjects.Add(new KeycloakSubjectRecord
            {
                Issuer = proof.Issuer, Subject = proof.Subject,
                AccountId = accountId, LinkedAtUtc = now
            });
        }

        var token = SessionTokenCodec.Generate();
        if (!SessionTokenCodec.TryComputeDigest(token, out var tokenDigest))
            throw new InvalidOperationException("Failed to create a session.");
        consumed.AuthSource = "OTP_EXCHANGED";
        var localId = Guid.NewGuid();
        // Persist only authenticated ciphertext bound to this session, enabling
        // upstream revocation/disabled-user checks without changing the existing
        // device cookie or SecureStore contract.
        db.AuthSessions.Add(new AuthSessionRecord
        {
            Id = localId, AccountId = accountId, TokenDigest = tokenDigest,
            IssuedAtUtc = now, ExpiresAtUtc = proof.ExpiresAtUtc, AuthSource = "KEYCLOAK",
            KeycloakClientId = client, KeycloakTokenCiphertext = protector.Protect(localId, accountId, client, issued.AccessToken)
        });
        await db.SaveChangesAsync(cancellationToken);
        await tx.CommitAsync(cancellationToken);
        return SignInResult.Granted(accountId, token, proof.ExpiresAtUtc);
    }
}
