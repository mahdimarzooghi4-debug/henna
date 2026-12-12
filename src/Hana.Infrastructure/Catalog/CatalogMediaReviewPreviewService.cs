using Microsoft.EntityFrameworkCore;

namespace Hana.Infrastructure.Catalog;

public sealed record CatalogMediaReviewPreview(
    Guid AssetId, Guid ProductId, int Revision, CatalogDecodedImage Image, byte[] Bytes);

/// <summary>Internal review-only read boundary. The caller must enforce
/// authenticated ADMIN authority and supply approved decode budgets.
/// Returns verified original bytes, not a public URL, browser sanitization
/// certificate, authorization token, or evidence of a human viewing them.</summary>
public sealed class CatalogMediaReviewPreviewService(
    HanaCatalogDbContext db, ICatalogMediaObjectReader objects)
{
    public async Task<CatalogMediaReviewPreview> ReadAsync(
        Guid assetId, int expectedRevision, CatalogImageDecodeLimits limits,
        CancellationToken cancellationToken)
    {
        if (assetId == Guid.Empty || expectedRevision < 1)
            throw new ArgumentException("Invalid media preview identity or revision.");
        if (db.Database.CurrentTransaction is not null ||
            System.Transactions.Transaction.Current is not null)
            throw new InvalidOperationException("Preview requires independent current database reads.");

        var asset = await FindPendingAsync(assetId, expectedRevision, cancellationToken);
        var intent = await db.MediaUploadIntents.AsNoTracking().SingleOrDefaultAsync(
            x => x.UploaderId == asset.UploadedByAccountId &&
                 x.UploadKey == asset.UploadIdempotencyKey, cancellationToken);
        if (intent is null || intent.ProductId != asset.ProductId ||
            intent.ObjectKey != asset.ObjectKey ||
            intent.ContentType != asset.ContentType ||
            intent.ContentSha256 != asset.ContentSha256 ||
            intent.LengthBytes != asset.LengthBytes ||
            intent.Width < 1 || intent.Height < 1)
            throw new InvalidDataException("Media preview lacks matching upload lineage.");

        // Do not open storage when the immutable dimensions already exceed
        // the explicit caller budget.
        ArgumentNullException.ThrowIfNull(limits);
        if (limits.MaxWidth < 1 || limits.MaxHeight < 1 ||
            limits.MaxDecodedBytes < 4 || limits.MaxDecodedBytes > Array.MaxLength)
            throw new ArgumentOutOfRangeException(nameof(limits));
        if (intent.Width > limits.MaxWidth || intent.Height > limits.MaxHeight ||
            (long)intent.Width * intent.Height > limits.MaxDecodedBytes / 4L)
            throw new InvalidDataException("Media preview exceeds decode budget.");

        var bytes = await new CatalogMediaVerifiedReader(objects)
            .ReadAsync(asset, cancellationToken);
        if (bytes is null)
            throw new InvalidDataException("Media preview object is absent.");
        var decoded = CatalogImageDecodeValidator.Validate(bytes, limits);
        if (decoded.Width != intent.Width || decoded.Height != intent.Height ||
            decoded.Integrity.ContentSha256 != intent.ContentSha256 ||
            decoded.Integrity.ContentType != intent.ContentType ||
            decoded.Integrity.LengthBytes != intent.LengthBytes)
            throw new InvalidDataException("Media preview does not match the reserved image.");

        // Detect a review that completed while storage was being read.
        // This is a last-observed revision check, not a lock lasting until
        // delivery; any later decision must independently recheck revision.
        await FindPendingAsync(assetId, expectedRevision, cancellationToken);
        cancellationToken.ThrowIfCancellationRequested();
        return new(asset.Id, asset.ProductId, asset.Revision, decoded, bytes);
    }

    private async Task<CatalogMediaAssetRecord> FindPendingAsync(
        Guid assetId, int expectedRevision, CancellationToken cancellationToken)
    {
        var asset = await db.MediaAssets.AsNoTracking().SingleOrDefaultAsync(
            x => x.Id == assetId && x.Revision == expectedRevision &&
                 x.ReviewStatus == CatalogMediaReviewStates.Pending, cancellationToken);
        return asset ?? throw new CatalogMediaReviewConflictException();
    }
}
