using System.Security.Cryptography;
using System.Text;

namespace Hana.Infrastructure.Catalog;

/// <summary>Private object names are derived from the recovered Catalog 006
/// contract. They are identifiers, not authorization tokens.</summary>
public static class CatalogMediaObjectKey
{
    public static string Create(Guid productId, Guid uploaderId, Guid uploadKey,
        CatalogMediaIntegrityMetadata metadata)
    {
        ArgumentNullException.ThrowIfNull(metadata);
        if (productId == Guid.Empty || uploaderId == Guid.Empty || uploadKey == Guid.Empty ||
            metadata.LengthBytes is < 1 or > CatalogMediaIntegrity.MaxImageBytes ||
            metadata.ContentSha256 is not { Length: 64 } ||
            !metadata.ContentSha256.All(c => c is >= '0' and <= '9' or >= 'a' and <= 'f') ||
            Extension(metadata.ContentType) != metadata.Extension)
            throw new InvalidDataException("Invalid catalog media identity.");

        var seed = $"{uploaderId:N}:{uploadKey:N}:{metadata.ContentSha256}";
        var token = Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(seed)));
        return $"catalog/{productId:N}/{token}.{metadata.Extension}";
    }

    internal static string Extension(string contentType) => contentType switch
    {
        "image/png" => "png",
        "image/jpeg" => "jpg",
        "image/webp" => "webp",
        _ => throw new InvalidDataException("Unsupported catalog media type.")
    };
}

/// <summary>Adapter-owned response; disposing it releases the stream.
/// An adapter must distinguish object absence from transport failures.</summary>
public sealed class CatalogMediaObjectRead(Stream stream, long lengthBytes,
    string contentType, IDisposable? responseOwner = null) : IAsyncDisposable
{
    public Stream Stream { get; } = stream ?? throw new ArgumentNullException(nameof(stream));
    public long LengthBytes { get; } = lengthBytes;
    public string ContentType { get; } = contentType;

    public ValueTask DisposeAsync()
    {
        // A provider response owns its stream; do not dispose both independently.
        if (responseOwner is null)
            return Stream.DisposeAsync();
        responseOwner.Dispose();
        return ValueTask.CompletedTask;
    }
}

public interface ICatalogMediaObjectReader
{
    Task<CatalogMediaObjectRead?> OpenReadAsync(string key,
        CancellationToken cancellationToken);
}

/// <summary>Internal read boundary only. The caller must independently enforce
/// authorization, approval, product publication and safe image decoding.</summary>
public sealed class CatalogMediaVerifiedReader(ICatalogMediaObjectReader objects)
{
    public async Task<byte[]?> ReadAsync(CatalogMediaAssetRecord asset,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(asset);
        cancellationToken.ThrowIfCancellationRequested();

        // Capture the supplied trusted persisted metadata before the first await.
        var metadata = new CatalogMediaIntegrityMetadata(asset.ContentType,
            CatalogMediaObjectKey.Extension(asset.ContentType), asset.LengthBytes,
            asset.ContentSha256);
        var key = CatalogMediaObjectKey.Create(asset.ProductId, asset.UploadedByAccountId,
            asset.UploadIdempotencyKey, metadata);
        if (!string.Equals(key, asset.ObjectKey, StringComparison.Ordinal))
            throw new InvalidDataException("Catalog media object identity mismatch.");

        await using var response = await objects.OpenReadAsync(key, cancellationToken);
        if (response is null)
            return null;
        if (response.LengthBytes != metadata.LengthBytes ||
            !string.Equals(response.ContentType, metadata.ContentType, StringComparison.Ordinal))
            throw new InvalidDataException("Catalog media object metadata mismatch.");

        var bytes = await CatalogMediaIntegrity.ReadBoundedAsync(response.Stream,
            metadata.LengthBytes, cancellationToken);
        if (!CatalogMediaIntegrity.Matches(bytes, metadata))
            throw new InvalidDataException("Catalog media object integrity mismatch.");
        return bytes;
    }
}
