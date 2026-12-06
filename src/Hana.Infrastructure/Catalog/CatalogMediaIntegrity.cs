using System.Security.Cryptography;

namespace Hana.Infrastructure.Catalog;

/// <summary>Transport-level metadata only. A matching signature is not proof of
/// a decodable, safe, reviewed or published image.</summary>
public sealed record CatalogMediaIntegrityMetadata(
    string ContentType, string Extension, long LengthBytes, string ContentSha256);

/// <summary>Recovered Catalog 006 byte limits, signature detection and content
/// digest checks. No storage, authorization, review or publication side effects.</summary>
public static class CatalogMediaIntegrity
{
    public const int MaxImageBytes = 5 * 1024 * 1024;

    public static CatalogMediaIntegrityMetadata Inspect(ReadOnlySpan<byte> bytes)
    {
        if (bytes.Length is < 1 or > MaxImageBytes)
            throw new InvalidDataException("Invalid catalog media length.");

        // Preserve the original format allowlist; do not trust filename or MIME.
        (string mime, string extension) = bytes switch
        {
            _ when bytes.Length >= 8 &&
                bytes[..8].SequenceEqual(new byte[] { 137, 80, 78, 71, 13, 10, 26, 10 })
                => ("image/png", "png"),
            _ when bytes.Length >= 3 && bytes[0] == 0xff &&
                bytes[1] == 0xd8 && bytes[2] == 0xff
                => ("image/jpeg", "jpg"),
            _ when bytes.Length >= 12 && bytes[..4].SequenceEqual("RIFF"u8) &&
                bytes.Slice(8, 4).SequenceEqual("WEBP"u8)
                => ("image/webp", "webp"),
            _ => throw new InvalidDataException("Unsupported catalog media signature.")
        };

        return new(mime, extension, bytes.Length,
            Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant());
    }

    /// <summary>Read exactly the declared length with a hard allocation bound.
    /// The caller retains stream ownership. Does not decode the image.</summary>
    public static async Task<byte[]> ReadBoundedAsync(Stream source,
        long declaredLength, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(source);
        if (declaredLength is < 1 or > MaxImageBytes)
            throw new InvalidDataException("Invalid declared catalog media length.");
        cancellationToken.ThrowIfCancellationRequested();

        var bytes = new byte[(int)declaredLength];
        var offset = 0;
        while (offset < bytes.Length)
        {
            var read = await source.ReadAsync(bytes.AsMemory(offset), cancellationToken);
            if (read == 0)
                throw new InvalidDataException("Catalog media length mismatch.");
            offset += read;
        }
        var extra = new byte[1];
        if (await source.ReadAsync(extra.AsMemory(), cancellationToken) != 0)
            throw new InvalidDataException("Catalog media length mismatch.");
        return bytes;
    }

    /// <summary>Verify bytes against trusted, previously recorded metadata.
    /// This does not authorize an asset or establish image safety.</summary>
    public static bool Matches(ReadOnlySpan<byte> bytes,
        CatalogMediaIntegrityMetadata expected)
    {
        ArgumentNullException.ThrowIfNull(expected);
        if (bytes.Length != expected.LengthBytes)
            return false;
        try
        {
            return Inspect(bytes) == expected;
        }
        catch (InvalidDataException)
        {
            return false;
        }
    }
}
