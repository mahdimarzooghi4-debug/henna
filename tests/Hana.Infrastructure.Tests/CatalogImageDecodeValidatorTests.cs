using Hana.Infrastructure.Catalog;
using SkiaSharp;

namespace Hana.Infrastructure.Tests;

public sealed class CatalogImageDecodeValidatorTests
{
    // Test budgets only; no operational policy values.
    private static readonly CatalogImageDecodeLimits Limits = new(32, 32, 4096);

    private static byte[] Encode(SKEncodedImageFormat format, int width = 8, int height = 6)
    {
        using var surface = SKSurface.Create(new SKImageInfo(width, height,
            SKColorType.Rgba8888, SKAlphaType.Premul));
        surface.Canvas.Clear(SKColors.Coral);
        using var image = surface.Snapshot();
        using var data = image.Encode(format, 90);
        return data.ToArray();
    }

    [Theory]
    [InlineData(SKEncodedImageFormat.Png, "image/png")]
    [InlineData(SKEncodedImageFormat.Jpeg, "image/jpeg")]
    [InlineData(SKEncodedImageFormat.Webp, "image/webp")]
    public void ActualEncodedPixelsDecodeWithinBudget(SKEncodedImageFormat format, string mime)
    {
        var bytes = Encode(format);
        var decoded = CatalogImageDecodeValidator.Validate(bytes, Limits);
        Assert.Equal(8, decoded.Width);
        Assert.Equal(6, decoded.Height);
        Assert.Equal(mime, decoded.Integrity.ContentType);
        Assert.Equal(CatalogMediaIntegrity.Inspect(bytes), decoded.Integrity);
    }

    [Theory]
    [InlineData("89504E470D0A1A0A")]
    [InlineData("FFD8FF")]
    [InlineData("524946460000000057454250")]
    public void SignatureAloneIsNotADecodableImage(string hex)
    {
        var bytes = Convert.FromHexString(hex);
        _ = CatalogMediaIntegrity.Inspect(bytes);
        Assert.Throws<InvalidDataException>(() =>
            CatalogImageDecodeValidator.Validate(bytes, Limits));
    }

    [Theory]
    [InlineData(SKEncodedImageFormat.Png)]
    [InlineData(SKEncodedImageFormat.Jpeg)]
    [InlineData(SKEncodedImageFormat.Webp)]
    public void TruncatedEncodedImageIsRejected(SKEncodedImageFormat format)
    {
        var bytes = Encode(format, 16, 16);
        // Keep only the format signature; insufficient encoded image data.
        var prefix = bytes[..(format == SKEncodedImageFormat.Webp ? 12 : 8)];
        Assert.Throws<InvalidDataException>(() =>
            CatalogImageDecodeValidator.Validate(prefix, Limits));
    }

    [Theory]
    [InlineData(7, 6, 192)]
    [InlineData(8, 5, 192)]
    [InlineData(8, 6, 191)]
    public void ExplicitBudgetIsEnforced(int width, int height, int decodedBytes)
    {
        var bytes = Encode(SKEncodedImageFormat.Png);
        Assert.Throws<InvalidDataException>(() =>
            CatalogImageDecodeValidator.Validate(bytes, new(width, height, decodedBytes)));
    }

    [Fact]
    public void AnimatedWebpIsNotAcceptedAsOnlyItsFirstFrame()
    {
        // Independent Pillow-generated two-frame WebP fixture, no real data.
        var bytes = Convert.FromBase64String(
            "UklGRoQAAABXRUJQVlA4WAoAAAACAAAABwAABQAAQU5JTQYAAAAAAAAAAABBTk1GKAAAAAAAAAAAAAcAAAUAAGQAAAJWUDhMDwAAAC8HQAEABxD9j/4HIqL/AQBBTk1GKAAAAAAAAAAAAAcAAAUAAGQAAABWUDhMDwAAAC8HQAEABxDR//4HIqL/AQA=");
        Assert.Throws<InvalidDataException>(() =>
            CatalogImageDecodeValidator.Validate(bytes, Limits));
    }

    [Fact]
    public void ExactBudgetIsAccepted()
    {
        var decoded = CatalogImageDecodeValidator.Validate(
            Encode(SKEncodedImageFormat.Png), new(8, 6, 192));
        Assert.Equal(8, decoded.Width);
        Assert.Equal(6, decoded.Height);
    }

    [Theory]
    [InlineData(0, 6, 192)]
    [InlineData(8, 0, 192)]
    [InlineData(8, 6, 3)]
    public void InvalidBudgetsAreNotDefaults(int width, int height, int decodedBytes)
    {
        Assert.Throws<ArgumentOutOfRangeException>(() =>
            CatalogImageDecodeValidator.Validate(Encode(SKEncodedImageFormat.Png),
                new(width, height, decodedBytes)));
    }
}
