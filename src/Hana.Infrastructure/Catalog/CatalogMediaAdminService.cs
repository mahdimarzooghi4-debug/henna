using Amazon.S3;
using Hana.Infrastructure.Identity;
using Microsoft.EntityFrameworkCore;

namespace Hana.Infrastructure.Catalog;

/// <summary>
/// Authenticated entry point for private Catalog 006 media operations.
/// Uses current Identity session and ADMIN assignment on every invocation,
/// including retries. Actor IDs are never accepted from the caller.
/// HTTP transport, storage configuration and decode budgets are separate
/// admission concerns. No public media access or product publication.
/// </summary>
public sealed class CatalogMediaAdminService(
    HanaCatalogDbContext db, RoleAuthorizationService roles,
    IAmazonS3 client, CatalogMediaStorageOptions storage,
    AuthSessionService? sessions=null, Func<Guid,CancellationToken,Task<bool>>? explicitCatalogEditor=null)
{
    public async Task<CatalogMediaFinalizedUpload> UploadAsync(
        string? bearerToken, Guid productId, Guid uploadKey, Stream source,
        long declaredLength, CatalogImageDecodeLimits limits,
        CancellationToken cancellationToken)
    {
        var actor = await RequireAdminAsync(bearerToken, cancellationToken);
        return await new CatalogMediaUploadCoordinator(db, client, storage)
            .UploadAsync(productId, actor, uploadKey, source, declaredLength,
                limits, cancellationToken);
    }

    public async Task<CatalogMediaReviewPreview> PreviewAsync(
        string? bearerToken, Guid assetId, int expectedRevision,
        CatalogImageDecodeLimits limits, CancellationToken cancellationToken)
    {
        var actor = await RequireAdminAsync(bearerToken, cancellationToken);
        var preview = await new CatalogMediaReviewPreviewService(db,
            new S3CompatibleCatalogMediaReader(client, storage))
            .ReadAsync(assetId, expectedRevision, limits, cancellationToken);
        // Long storage reads must not return bytes if the session or role
        // is no longer admitted at the end of the read.
        if (await RequireAdminAsync(bearerToken, cancellationToken) != actor)
            throw new UnauthorizedAccessException("Catalog media administrator required.");
        cancellationToken.ThrowIfCancellationRequested();
        return preview;
    }

    public async Task<CatalogMediaReviewDecision> ReviewAsync(
        string? bearerToken, Guid assetId, Guid reviewKey, int expectedRevision,
        string decision, string? reason, CancellationToken cancellationToken)
    {
        var actor = await RequireAdminAsync(bearerToken, cancellationToken);
        return await new CatalogMediaReviewService(db)
            .ReviewAsync(assetId, actor, reviewKey, expectedRevision, decision,
                reason, cancellationToken);
    }

    private async Task<Guid> RequireAdminAsync(string? bearerToken,
        CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        if (System.Transactions.Transaction.Current is not null ||
            db.Database.CurrentTransaction is not null)
            throw new InvalidOperationException("Catalog media requires independent admission.");
        var actor = await roles.ResolveAccountInRoleAsync(
            bearerToken, HanaRoles.Admin, cancellationToken);
        if(actor is null&&sessions is not null&&explicitCatalogEditor is not null)
        {
            var candidate=await sessions.ResolveAccountAsync(bearerToken,cancellationToken);
            if(candidate.HasValue&&await explicitCatalogEditor(candidate.Value,cancellationToken))actor=candidate;
        }
        if (actor is null || actor == Guid.Empty)
            throw new UnauthorizedAccessException("Catalog media administrator required.");
        cancellationToken.ThrowIfCancellationRequested();
        return actor.Value;
    }
}
