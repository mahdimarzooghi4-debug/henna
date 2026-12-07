using Amazon.S3;
using Microsoft.EntityFrameworkCore;

namespace Hana.Infrastructure.Catalog;

public sealed record CatalogMediaFinalizedUpload(
    Guid AssetId, Guid ProductId, Guid UploaderId, Guid UploadKey,
    CatalogDecodedImage Image, DateTimeOffset UploadedAtUtc);

/// <summary>Internal composition only. Caller must authorize the actor and
/// provide approved decode limits. Use a dedicated context. No host wiring,
/// review, publication, or automatic object deletion.</summary>
public sealed class CatalogMediaUploadCoordinator(
    HanaCatalogDbContext db, IAmazonS3 client, CatalogMediaStorageOptions options)
{
    public async Task<CatalogMediaFinalizedUpload> UploadAsync(
        Guid productId, Guid uploaderId, Guid uploadKey, Stream source,
        long declaredLength, CatalogImageDecodeLimits limits,
        CancellationToken cancellationToken)
    {
        if (db.Database.CurrentTransaction is not null ||
            System.Transactions.Transaction.Current is not null)
            throw new InvalidOperationException("Upload requires independent committed database operations.");

        // One private bounded copy is used for both reservation and storage,
        // never a second read of a caller-controlled stream.
        var bytes = await CatalogMediaIntegrity.ReadBoundedAsync(
            source, declaredLength, cancellationToken);
        using var reservationInput = new MemoryStream(bytes, writable: false);
        var intent = await new CatalogMediaUploadIntentStore(db).ReserveAsync(
            productId, uploaderId, uploadKey, reservationInput, bytes.Length,
            limits, cancellationToken);

        var existing = await FindAssetAsync(uploaderId, uploadKey, cancellationToken);
        if (existing is not null)
        {
            EnsureMatches(existing, intent);
            // Finalized replays are read-only: never recreate an absent object
            // or reset a previous review decision.
            var stored = await new CatalogMediaVerifiedReader(
                new S3CompatibleCatalogMediaReader(client, options))
                .ReadAsync(existing, cancellationToken);
            if (stored is null || !stored.AsSpan().SequenceEqual(bytes))
                throw new InvalidDataException("Finalized catalog media is missing or inconsistent.");
            cancellationToken.ThrowIfCancellationRequested();
            return new(existing.Id, productId, uploaderId, uploadKey,
                intent.Image, existing.UploadedAtUtc);
        }

        // A pending reservation can be resumed with a conditional write and
        // exact readback, including after a lost storage acknowledgement.
        using var uploadInput = new MemoryStream(bytes, writable: false);
        var receipt = await new S3CompatibleCatalogMediaUploader(client, options)
            .UploadAsync(productId, uploaderId, uploadKey, uploadInput, bytes.Length,
                limits, cancellationToken);
        if (receipt.ProductId != intent.ProductId ||
            receipt.UploaderId != intent.UploaderId ||
            receipt.UploadKey != intent.UploadKey ||
            receipt.ObjectKey != intent.ObjectKey ||
            receipt.Image != intent.Image)
            throw new InvalidDataException("Verified upload does not match the durable reservation.");

        cancellationToken.ThrowIfCancellationRequested();
        var metadata = intent.Image.Integrity;
        // Finalize only from the matching persisted reservation, after readback.
        // Concurrent identical finalizers converge on one unique asset row.
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO catalog.media_assets
                (id, product_id, object_key, content_type, content_sha256,
                 length_bytes, uploaded_by_account_id, upload_idempotency_key,
                 uploaded_at_utc, review_status, revision)
            SELECT {Guid.NewGuid()}, product_id, object_key, content_type,
                   content_sha256, length_bytes, uploader_id, upload_key,
                   CURRENT_TIMESTAMP, 'PENDING_REVIEW', 1
            FROM catalog.media_upload_intents
            WHERE uploader_id = {uploaderId} AND upload_key = {uploadKey}
              AND product_id = {productId} AND object_key = {intent.ObjectKey}
              AND content_type = {metadata.ContentType}
              AND content_sha256 = {metadata.ContentSha256}
              AND length_bytes = {metadata.LengthBytes}
              AND width = {intent.Image.Width} AND height = {intent.Image.Height}
            ON CONFLICT (uploaded_by_account_id, upload_idempotency_key) DO NOTHING
            """, cancellationToken);

        var asset = await FindAssetAsync(uploaderId, uploadKey, cancellationToken);
        if (asset is null)
            throw new InvalidDataException("Catalog media finalization could not be confirmed.");
        EnsureMatches(asset, intent);
        return new(asset.Id, productId, uploaderId, uploadKey, intent.Image, asset.UploadedAtUtc);
    }

    private Task<CatalogMediaAssetRecord?> FindAssetAsync(Guid actor, Guid key,
        CancellationToken cancellationToken) =>
        db.MediaAssets.AsNoTracking().SingleOrDefaultAsync(
            x => x.UploadedByAccountId == actor && x.UploadIdempotencyKey == key,
            cancellationToken);

    private static void EnsureMatches(CatalogMediaAssetRecord asset, CatalogMediaUploadIntent intent)
    {
        var metadata = intent.Image.Integrity;
        if (asset.ProductId != intent.ProductId ||
            asset.UploadedByAccountId != intent.UploaderId ||
            asset.UploadIdempotencyKey != intent.UploadKey ||
            asset.ObjectKey != intent.ObjectKey ||
            asset.ContentType != metadata.ContentType ||
            asset.ContentSha256 != metadata.ContentSha256 ||
            asset.LengthBytes != metadata.LengthBytes)
            throw new CatalogMediaUploadConflictException();
    }
}
