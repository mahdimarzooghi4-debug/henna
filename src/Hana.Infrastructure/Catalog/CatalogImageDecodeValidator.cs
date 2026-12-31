using SkiaSharp;

namespace Hana.Infrastructure.Catalog;

/// <summary>Explicit caller-supplied decode budgets; no operational defaults.</summary>
public sealed record CatalogImageDecodeLimits(int MaxWidth, int MaxHeight, int MaxDecodedBytes);

public sealed record CatalogDecodedImage(
    CatalogMediaIntegrityMetadata Integrity, int Width, int Height);

/// <summary>Isolated single-image decode gate, not a publication or malware
/// certification decision. Multi-frame images require a separately defined path.</summary>
public static class CatalogImageDecodeValidator
{
    public static CatalogDecodedImage Validate(ReadOnlySpan<byte> bytes,
        CatalogImageDecodeLimits limits)
    {
        ArgumentNullException.ThrowIfNull(limits);
        if (limits.MaxWidth < 1 || limits.MaxHeight < 1 ||
            limits.MaxDecodedBytes < 4 || limits.MaxDecodedBytes > Array.MaxLength)
            throw new ArgumentOutOfRangeException(nameof(limits));

        var integrity = CatalogMediaIntegrity.Inspect(bytes);
        using var data = SKData.CreateCopy(bytes.ToArray());
        using var codec = SKCodec.Create(data);
        if (codec is null)
            throw new InvalidDataException("Catalog image cannot be decoded.");

        var expectedFormat = integrity.ContentType switch
        {
            "image/png" => SKEncodedImageFormat.Png,
            "image/jpeg" => SKEncodedImageFormat.Jpeg,
            "image/webp" => SKEncodedImageFormat.Webp,
            _ => throw new InvalidDataException("Unsupported catalog image.")
        };
        if (codec.EncodedFormat != expectedFormat)
            throw new InvalidDataException("Catalog image format mismatch.");

        var width = codec.Info.Width;
        var height = codec.Info.Height;
        var pixelCount = (long)width * height;
        if (width < 1 || height < 1 || width > limits.MaxWidth ||
            height > limits.MaxHeight || pixelCount > limits.MaxDecodedBytes / 4L)
            throw new InvalidDataException("Catalog image exceeds decode budget.");

        // Do not approve only a first frame of an animated image.
        if (codec.FrameCount > 1)
            throw new InvalidDataException("Multi-frame catalog image decoding is not supported.");

        var info = new SKImageInfo(width, height, SKColorType.Rgba8888,
            SKAlphaType.Premul);
        var pixels = new byte[checked((int)(pixelCount * 4))];
        if (codec.GetPixels(info, pixels) != SKCodecResult.Success)
            throw new InvalidDataException("Catalog image pixel decode failed.");

        return new(integrity, width, height);
    }
}
