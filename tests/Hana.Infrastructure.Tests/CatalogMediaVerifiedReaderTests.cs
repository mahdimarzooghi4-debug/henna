using Hana.Infrastructure.Catalog;
using System.Security.Cryptography;
using System.Text;

namespace Hana.Infrastructure.Tests;

public sealed class CatalogMediaVerifiedReaderTests
{
    private static readonly byte[] Sample = Convert.FromHexString("89504E470D0A1A0A00");
    private static CatalogMediaAssetRecord Asset()
    {
        var metadata = CatalogMediaIntegrity.Inspect(Sample);
        var asset = new CatalogMediaAssetRecord
        {
            Id = Guid.NewGuid(), ProductId = Guid.NewGuid(),
            UploadedByAccountId = Guid.NewGuid(), UploadIdempotencyKey = Guid.NewGuid(),
            ContentType = metadata.ContentType, ContentSha256 = metadata.ContentSha256,
            LengthBytes = metadata.LengthBytes
        };
        asset.ObjectKey = CatalogMediaObjectKey.Create(asset.ProductId,
            asset.UploadedByAccountId, asset.UploadIdempotencyKey, metadata);
        return asset;
    }

    [Fact]
    public void KeyMatchesLegacyContractAndBindsAllIdentityFields()
    {
        var asset = Asset();
        var metadata = CatalogMediaIntegrity.Inspect(Sample);
        var token = Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(
            $"{asset.UploadedByAccountId:N}:{asset.UploadIdempotencyKey:N}:{metadata.ContentSha256}")));
        Assert.Equal($"catalog/{asset.ProductId:N}/{token}.png", asset.ObjectKey);
        Assert.NotEqual(asset.ObjectKey, CatalogMediaObjectKey.Create(Guid.NewGuid(),
            asset.UploadedByAccountId, asset.UploadIdempotencyKey, metadata));
        Assert.NotEqual(asset.ObjectKey, CatalogMediaObjectKey.Create(asset.ProductId,
            Guid.NewGuid(), asset.UploadIdempotencyKey, metadata));
        Assert.NotEqual(asset.ObjectKey, CatalogMediaObjectKey.Create(asset.ProductId,
            asset.UploadedByAccountId, Guid.NewGuid(), metadata));
        Assert.NotEqual(asset.ObjectKey, CatalogMediaObjectKey.Create(asset.ProductId,
            asset.UploadedByAccountId, asset.UploadIdempotencyKey,
            metadata with { ContentSha256 = new string('a', 64) }));
    }

    [Fact]
    public async Task VerifiedReadReturnsBytesAndDisposesStream()
    {
        var asset = Asset();
        using var stream = new MemoryStream(Sample);
        var storage = new Reader(new CatalogMediaObjectRead(stream, Sample.Length, asset.ContentType));
        var result = await new CatalogMediaVerifiedReader(storage).ReadAsync(asset, CancellationToken.None);
        Assert.Equal(Sample, result);
        Assert.Equal(asset.ObjectKey, storage.LastKey);
        Assert.False(stream.CanRead);
    }

    [Theory]
    [InlineData("other-product")]
    [InlineData("arbitrary-path")]
    [InlineData("invalid-hash")]
    [InlineData("oversized")]
    public async Task InvalidPersistedIdentityNeverAccessesStorage(string change)
    {
        var asset = Asset();
        switch (change)
        {
            case "other-product": asset.ProductId = Guid.NewGuid(); break;
            case "arbitrary-path": asset.ObjectKey = "catalog/../unexpected.png"; break;
            case "invalid-hash": asset.ContentSha256 = new string('X', 64); break;
            case "oversized": asset.LengthBytes = CatalogMediaIntegrity.MaxImageBytes + 1; break;
        }
        var storage = new Reader(null);
        await Assert.ThrowsAsync<InvalidDataException>(() =>
            new CatalogMediaVerifiedReader(storage).ReadAsync(asset, CancellationToken.None));
        Assert.Null(storage.LastKey);
    }

    [Theory]
    [InlineData("wrong-type")]
    [InlineData("wrong-length")]
    [InlineData("truncated")]
    [InlineData("extra-bytes")]
    [InlineData("altered")]
    public async Task InvalidStoredObjectsAreRejectedAndDisposed(string change)
    {
        var asset = Asset();
        var bytes = Sample.ToArray();
        long length = bytes.Length;
        var mime = asset.ContentType;
        switch (change)
        {
            case "wrong-type": mime = "image/jpeg"; break;
            case "wrong-length": length++; break;
            case "truncated": bytes = bytes[..^1]; break;
            case "extra-bytes": bytes = [..bytes, 0]; break;
            case "altered": bytes[^1] ^= 1; break;
        }
        using var stream = new MemoryStream(bytes);
        var storage = new Reader(new CatalogMediaObjectRead(stream, length, mime));
        await Assert.ThrowsAsync<InvalidDataException>(() =>
            new CatalogMediaVerifiedReader(storage).ReadAsync(asset, CancellationToken.None));
        Assert.False(stream.CanRead);
    }

    [Fact]
    public async Task AbsentObjectReturnsNull()
    {
        var asset = Asset();
        var storage = new Reader(null);
        Assert.Null(await new CatalogMediaVerifiedReader(storage).ReadAsync(asset, CancellationToken.None));
        Assert.Equal(asset.ObjectKey, storage.LastKey);
    }

    [Fact]
    public async Task TransportFailureIsNotTreatedAsAbsence()
    {
        var storage = new Reader(null) { Fail = true };
        await Assert.ThrowsAsync<IOException>(() =>
            new CatalogMediaVerifiedReader(storage).ReadAsync(Asset(), CancellationToken.None));
    }

    [Fact]
    public async Task CancellationPreventsStorageAccess()
    {
        var storage = new Reader(null);
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
            new CatalogMediaVerifiedReader(storage).ReadAsync(Asset(), new CancellationToken(true)));
        Assert.Null(storage.LastKey);
    }

    private sealed class Reader(CatalogMediaObjectRead? response) : ICatalogMediaObjectReader
    {
        public string? LastKey { get; private set; }
        public bool Fail { get; init; }

        public Task<CatalogMediaObjectRead?> OpenReadAsync(string key,
            CancellationToken cancellationToken)
        {
            cancellationToken.ThrowIfCancellationRequested();
            LastKey = key;
            if (Fail) throw new IOException("Synthetic transport failure.");
            return Task.FromResult(response);
        }
    }
}
