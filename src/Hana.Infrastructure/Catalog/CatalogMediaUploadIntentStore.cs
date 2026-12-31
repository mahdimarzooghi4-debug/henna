using Microsoft.EntityFrameworkCore;

namespace Hana.Infrastructure.Catalog;

/// <summary>Immutable reservation identity. It is not evidence that an object
/// has been stored, an asset registered, or an image approved.</summary>
public sealed class CatalogMediaUploadIntentRecord
{
    public Guid UploaderId { get; set; }
    public Guid UploadKey { get; set; }
    public Guid ProductId { get; set; }
    public string ObjectKey { get; set; } = null!;
    public string ContentType { get; set; } = null!;
    public string ContentSha256 { get; set; } = null!;
    public long LengthBytes { get; set; }
    public int Width { get; set; }
    public int Height { get; set; }
    public DateTimeOffset ReservedAtUtc { get; set; }
}

public sealed record CatalogMediaUploadIntent(
    Guid ProductId, Guid UploaderId, Guid UploadKey, string ObjectKey,
    CatalogDecodedImage Image, DateTimeOffset ReservedAtUtc);

public sealed class CatalogMediaUploadConflictException()
    : InvalidOperationException("Catalog media upload key is already bound to another request.");

/// <summary>Unwired persistence boundary. Use an independent context without
/// an ambient transaction; reserve before any object-store call. The caller
/// must separately authorize the actor and select the operational decode policy.
/// This service performs no S3 calls and creates no media asset.</summary>
public sealed class CatalogMediaUploadIntentStore(HanaCatalogDbContext db)
{
    public async Task<CatalogMediaUploadIntent> ReserveAsync(
        Guid productId, Guid uploaderId, Guid uploadKey, Stream source,
        long declaredLength, CatalogImageDecodeLimits limits,
        CancellationToken cancellationToken)
    {
        if (productId == Guid.Empty || uploaderId == Guid.Empty || uploadKey == Guid.Empty)
            throw new ArgumentException("Catalog media upload identity is required.");
        if (db.Database.CurrentTransaction is not null ||
            System.Transactions.Transaction.Current is not null)
            throw new InvalidOperationException("Upload intent requires an independent committed reservation.");

        var bytes = await CatalogMediaIntegrity.ReadBoundedAsync(
            source, declaredLength, cancellationToken);
        var image = CatalogImageDecodeValidator.Validate(bytes, limits);
        var metadata = image.Integrity;
        var objectKey = CatalogMediaObjectKey.Create(productId, uploaderId, uploadKey, metadata);

        // A single atomic insert binds the actor/key before storage I/O. Concurrent
        // contenders wait on the unique index, then read the committed winner.
        // Old assets without an intent are not silently adopted.
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO catalog.media_upload_intents
                (uploader_id, upload_key, product_id, object_key, content_type,
                 content_sha256, length_bytes, width, height, reserved_at_utc)
            SELECT {uploaderId}, {uploadKey}, {productId}, {objectKey},
                   {metadata.ContentType}, {metadata.ContentSha256},
                   {metadata.LengthBytes}, {image.Width}, {image.Height}, CURRENT_TIMESTAMP
            WHERE NOT EXISTS (
                SELECT 1 FROM catalog.media_assets
                WHERE uploaded_by_account_id = {uploaderId}
                  AND upload_idempotency_key = {uploadKey}
            )
            ON CONFLICT (uploader_id, upload_key) DO NOTHING
            """, cancellationToken);

        var existing = await db.MediaUploadIntents.AsNoTracking().SingleOrDefaultAsync(
            x => x.UploaderId == uploaderId && x.UploadKey == uploadKey,
            cancellationToken);

        if (existing is null || existing.ProductId != productId ||
            existing.ObjectKey != objectKey || existing.ContentType != metadata.ContentType ||
            existing.ContentSha256 != metadata.ContentSha256 ||
            existing.LengthBytes != metadata.LengthBytes ||
            existing.Width != image.Width || existing.Height != image.Height)
            throw new CatalogMediaUploadConflictException();

        return new(productId, uploaderId, uploadKey, objectKey, image,
            existing.ReservedAtUtc);
    }
}
