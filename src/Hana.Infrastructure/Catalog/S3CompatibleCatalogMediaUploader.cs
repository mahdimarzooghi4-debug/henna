using Amazon.S3;
using Amazon.S3.Model;
using System.Net;

namespace Hana.Infrastructure.Catalog;

/// <summary>A verified object receipt, not a persisted asset or review decision.</summary>
public sealed record CatalogMediaUploadReceipt(
    Guid ProductId, Guid UploaderId, Guid UploadKey, string ObjectKey,
    CatalogDecodedImage Image);

/// <summary>Internal, unwired upload boundary. Callers must separately enforce
/// product existence, actor authorization, durable upload intent, idempotency
/// across different payloads, and database reconciliation.</summary>
public sealed class S3CompatibleCatalogMediaUploader(
    IAmazonS3 client, CatalogMediaStorageOptions options)
{
    public async Task<CatalogMediaUploadReceipt> UploadAsync(
        Guid productId, Guid uploaderId, Guid uploadKey, Stream source,
        long declaredLength, CatalogImageDecodeLimits limits,
        CancellationToken cancellationToken)
    {
        if (productId == Guid.Empty || uploaderId == Guid.Empty || uploadKey == Guid.Empty)
            throw new ArgumentException("Catalog media upload identity is required.");
        cancellationToken.ThrowIfCancellationRequested();

        // Own a bounded copy; caller retains ownership of source.
        var bytes = await CatalogMediaIntegrity.ReadBoundedAsync(
            source, declaredLength, cancellationToken);
        var image = CatalogImageDecodeValidator.Validate(bytes, limits);
        var metadata = image.Integrity;
        var key = CatalogMediaObjectKey.Create(productId, uploaderId, uploadKey, metadata);
        cancellationToken.ThrowIfCancellationRequested();

        // Never overwrite an existing object. A compatible provider must support
        // conditional writes and SHA-256 checksums before operational admission.
        using var stream = new MemoryStream(bytes, writable: false);
        try
        {
            var response = await client.PutObjectAsync(new PutObjectRequest
            {
                BucketName = options.Bucket,
                Key = key,
                InputStream = stream,
                AutoCloseStream = false,
                ContentType = metadata.ContentType,
                IfNoneMatch = "*",
                ChecksumSHA256 = Convert.ToBase64String(
                    Convert.FromHexString(metadata.ContentSha256))
            }, cancellationToken);
            if (response.HttpStatusCode != HttpStatusCode.OK)
                throw new IOException("Catalog media write acknowledgement is invalid.");
        }
        catch (AmazonS3Exception ex) when (
            ex.StatusCode == HttpStatusCode.PreconditionFailed &&
            ex.ErrorCode == "PreconditionFailed")
        {
            // A prior object may be an exact retry; never accept it on status alone.
            // Verify its bytes below. Other errors, including 409, propagate.
        }

        cancellationToken.ThrowIfCancellationRequested();
        var expected = new CatalogMediaAssetRecord
        {
            ProductId = productId,
            UploadedByAccountId = uploaderId,
            UploadIdempotencyKey = uploadKey,
            ObjectKey = key,
            ContentType = metadata.ContentType,
            ContentSha256 = metadata.ContentSha256,
            LengthBytes = metadata.LengthBytes
        };
        var verified = await new CatalogMediaVerifiedReader(
            new S3CompatibleCatalogMediaReader(client, options))
            .ReadAsync(expected, cancellationToken);
        if (verified is null || !verified.AsSpan().SequenceEqual(bytes))
            throw new InvalidDataException("Catalog media write could not be verified.");

        cancellationToken.ThrowIfCancellationRequested();
        return new(productId, uploaderId, uploadKey, key, image);
    }
}
