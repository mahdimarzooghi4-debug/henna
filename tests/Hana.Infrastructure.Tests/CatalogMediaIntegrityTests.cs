using System.Security.Cryptography;
using Hana.Infrastructure.Catalog;

namespace Hana.Infrastructure.Tests;

public sealed class CatalogMediaIntegrityTests
{
    // Signature-only fixtures deliberately do not represent decoded images.
    [Theory]
    [InlineData("89504E470D0A1A0A", "image/png", "png")]
    [InlineData("FFD8FF", "image/jpeg", "jpg")]
    [InlineData("524946460000000057454250", "image/webp", "webp")]
    public void RecognizedSignaturesProduceExactIntegrityMetadata(
        string hex, string mime, string extension)
    {
        var bytes = Convert.FromHexString(hex);
        var metadata = CatalogMediaIntegrity.Inspect(bytes);
        Assert.Equal(mime, metadata.ContentType);
        Assert.Equal(extension, metadata.Extension);
        Assert.Equal((long)bytes.Length, metadata.LengthBytes);
        Assert.Equal(Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant(),
            metadata.ContentSha256);
        Assert.True(CatalogMediaIntegrity.Matches(bytes, metadata));
    }

    [Theory]
    [InlineData("")]
    [InlineData("89504E47")]
    [InlineData("FFD8")]
    [InlineData("524946460000000057415645")]
    [InlineData("3C7376673E")]
    public void MissingOrUnsupportedSignatureIsRejected(string hex)
    {
        var bytes = Convert.FromHexString(hex);
        Assert.Throws<InvalidDataException>(() => CatalogMediaIntegrity.Inspect(bytes));
    }

    [Fact]
    public void ExactMetadataAndDigestAreRequired()
    {
        var bytes = Convert.FromHexString("89504E470D0A1A0A00");
        var metadata = CatalogMediaIntegrity.Inspect(bytes);
        bytes[^1] = 1;
        Assert.False(CatalogMediaIntegrity.Matches(bytes, metadata));
        bytes[^1] = 0;
        Assert.False(CatalogMediaIntegrity.Matches(bytes,
            metadata with { LengthBytes = metadata.LengthBytes + 1 }));
        Assert.False(CatalogMediaIntegrity.Matches(bytes,
            metadata with { ContentType = "image/jpeg" }));
        Assert.False(CatalogMediaIntegrity.Matches(bytes,
            metadata with { Extension = "jpg" }));
        Assert.False(CatalogMediaIntegrity.Matches(bytes,
            metadata with { ContentSha256 = new string('0', 64) }));
    }

    [Fact]
    public void ByteLimitIsEnforced()
    {
        var bytes = new byte[CatalogMediaIntegrity.MaxImageBytes + 1];
        Convert.FromHexString("89504E470D0A1A0A").CopyTo(bytes, 0);
        Assert.Throws<InvalidDataException>(() => CatalogMediaIntegrity.Inspect(bytes));
        Assert.Equal((long)CatalogMediaIntegrity.MaxImageBytes,
            CatalogMediaIntegrity.Inspect(bytes.AsSpan(0, CatalogMediaIntegrity.MaxImageBytes)).LengthBytes);
    }

    [Fact]
    public async Task BoundedReadReturnsExactBytesAndRetainsStreamOwnership()
    {
        var bytes = Convert.FromHexString("89504E470D0A1A0A");
        using var source = new MemoryStream(bytes);
        Assert.Equal(bytes, await CatalogMediaIntegrity.ReadBoundedAsync(
            source, bytes.Length, CancellationToken.None));
        Assert.True(source.CanRead);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(-1)]
    [InlineData(1)]
    [InlineData(3)]
    [InlineData(CatalogMediaIntegrity.MaxImageBytes + 1)]
    public async Task InvalidOrMismatchedDeclaredLengthFailsClosed(int declared)
    {
        using var source = new MemoryStream(new byte[] { 1, 2 });
        await Assert.ThrowsAsync<InvalidDataException>(() =>
            CatalogMediaIntegrity.ReadBoundedAsync(source, declared, CancellationToken.None));
    }

    [Fact]
    public async Task CancelledReadDoesNotReturnBytes()
    {
        using var source = new MemoryStream(new byte[] { 1, 2 });
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
            CatalogMediaIntegrity.ReadBoundedAsync(source, 2, new CancellationToken(true)));
    }
}
