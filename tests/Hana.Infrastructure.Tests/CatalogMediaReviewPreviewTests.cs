using Hana.Infrastructure.Catalog;
using Microsoft.EntityFrameworkCore;
using SkiaSharp;

namespace Hana.Infrastructure.Tests;

[Collection("CatalogDatabase")]
public sealed class CatalogMediaReviewPreviewTests
{
    [Fact]
    public async Task PostgreSqlPreviewVerifiesLineageBytesAndCurrentPendingRevision()
    {
        var connection = Environment.GetEnvironmentVariable("ConnectionStrings__IdentityDb");
        if (string.IsNullOrWhiteSpace(connection)) return;
        var options = new DbContextOptionsBuilder<HanaCatalogDbContext>()
            .UseNpgsql(connection, pg =>
                pg.MigrationsHistoryTable("__EFMigrationsHistory", "catalog")).Options;
        await using var db = new HanaCatalogDbContext(options);
        Assert.Empty(await db.Database.GetPendingMigrationsAsync());
        var now = DateTimeOffset.UtcNow;
        var category = new CategoryRecord
        {
            Id = Guid.NewGuid(), Name = "CI preview",
            Slug = "ci-preview-" + Guid.NewGuid().ToString("N"), CreatedAtUtc = now
        };
        var product = new ProductRecord
        {
            Id = Guid.NewGuid(), CategoryId = category.Id,
            Name = "CI preview product", CreatedAtUtc = now
        };
        db.Categories.Add(category);
        db.Products.Add(product);
        await db.SaveChangesAsync();

        using var surface = SKSurface.Create(new SKImageInfo(8, 6,
            SKColorType.Rgba8888, SKAlphaType.Premul));
        surface.Canvas.Clear(SKColors.Coral);
        using var image = surface.Snapshot();
        using var encoded = image.Encode(SKEncodedImageFormat.Png, 90);
        var bytes = encoded.ToArray();
        var limits = new CatalogImageDecodeLimits(32, 32, 4096);
        var uploader = Guid.NewGuid();

        // Synthetic metadata fixtures and an in-memory reader, not S3 admission.
        async Task<CatalogMediaAssetRecord> Pending(bool incorrectDimensions = false)
        {
            using var input = new MemoryStream(bytes);
            var decoded = CatalogImageDecodeValidator.Validate(bytes, limits);
            var key = Guid.NewGuid();
            var m = decoded.Integrity;
            var objectKey = CatalogMediaObjectKey.Create(product.Id, uploader, key, m);
            if (incorrectDimensions)
            {
                db.MediaUploadIntents.Add(new CatalogMediaUploadIntentRecord
                {
                    UploaderId = uploader, UploadKey = key, ProductId = product.Id,
                    ObjectKey = objectKey, ContentType = m.ContentType,
                    ContentSha256 = m.ContentSha256, LengthBytes = m.LengthBytes,
                    Width = decoded.Width + 1, Height = decoded.Height, ReservedAtUtc = now
                });
                await db.SaveChangesAsync();
            }
            else
            {
                await new CatalogMediaUploadIntentStore(db).ReserveAsync(
                    product.Id, uploader, key, input, bytes.Length, limits, CancellationToken.None);
            }
            var asset = new CatalogMediaAssetRecord
            {
                Id = Guid.NewGuid(), ProductId = product.Id, ObjectKey = objectKey,
                ContentType = m.ContentType, ContentSha256 = m.ContentSha256,
                LengthBytes = m.LengthBytes, UploadedByAccountId = uploader,
                UploadIdempotencyKey = key, UploadedAtUtc = now
            };
            db.MediaAssets.Add(asset);
            await db.SaveChangesAsync();
            return asset;
        }

        var asset = await Pending();
        var storage = new Reader(bytes);
        var service = new CatalogMediaReviewPreviewService(db, storage);
        var result = await service.ReadAsync(asset.Id, 1, limits, CancellationToken.None);
        Assert.Equal(asset.Id, result.AssetId);
        Assert.Equal(product.Id, result.ProductId);
        Assert.Equal(1, result.Revision);
        Assert.Equal(bytes, result.Bytes);
        Assert.Equal(8, result.Image.Width);
        Assert.Equal(6, result.Image.Height);
        Assert.Equal(asset.ContentSha256, result.Image.Integrity.ContentSha256);
        Assert.Equal(asset.ObjectKey, storage.LastKey);
        Assert.Equal(1, storage.ReadCount);
        Assert.False(storage.LastStream!.CanRead);

        await Assert.ThrowsAsync<CatalogMediaReviewConflictException>(() =>
            service.ReadAsync(asset.Id, 2, limits, CancellationToken.None));
        await Assert.ThrowsAsync<CatalogMediaReviewConflictException>(() =>
            service.ReadAsync(Guid.NewGuid(), 1, limits, CancellationToken.None));
        await Assert.ThrowsAsync<InvalidDataException>(() =>
            service.ReadAsync(asset.Id, 1, new(7, 32, 4096), CancellationToken.None));
        await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() =>
            service.ReadAsync(asset.Id, 1, new(32, 32, 0), CancellationToken.None));
        Assert.Equal(1, storage.ReadCount);

        var missing = new CatalogMediaReviewPreviewService(db, new Reader(null));
        await Assert.ThrowsAsync<InvalidDataException>(() =>
            missing.ReadAsync(asset.Id, 1, limits, CancellationToken.None));
        var corrupt = bytes.ToArray();
        corrupt[^1] ^= 1;
        await Assert.ThrowsAsync<InvalidDataException>(() =>
            new CatalogMediaReviewPreviewService(db, new Reader(corrupt))
                .ReadAsync(asset.Id, 1, limits, CancellationToken.None));
        await Assert.ThrowsAsync<IOException>(() =>
            new CatalogMediaReviewPreviewService(db, new Reader(bytes) { Fail = true })
                .ReadAsync(asset.Id, 1, limits, CancellationToken.None));

        var incorrect = await Pending(incorrectDimensions: true);
        await Assert.ThrowsAsync<InvalidDataException>(() =>
            service.ReadAsync(incorrect.Id, 1, limits, CancellationToken.None));

        var racing = await Pending();
        var raceStorage = new Reader(bytes)
        {
            BeforeRead = async () =>
            {
                await using var independent = new HanaCatalogDbContext(options);
                await new CatalogMediaReviewService(independent).ReviewAsync(racing.Id,
                    Guid.NewGuid(), Guid.NewGuid(), 1, CatalogMediaReviewStates.Approved,
                    null, CancellationToken.None);
            }
        };
        await Assert.ThrowsAsync<CatalogMediaReviewConflictException>(() =>
            new CatalogMediaReviewPreviewService(db, raceStorage)
                .ReadAsync(racing.Id, 1, limits, CancellationToken.None));
        Assert.False(raceStorage.LastStream!.CanRead);
        var before = raceStorage.ReadCount;
        await Assert.ThrowsAsync<CatalogMediaReviewConflictException>(() =>
            new CatalogMediaReviewPreviewService(db, raceStorage)
                .ReadAsync(racing.Id, 2, limits, CancellationToken.None));
        Assert.Equal(before, raceStorage.ReadCount);

        Assert.Equal(0, await db.MediaReviews.CountAsync(x => x.AssetId == asset.Id));
        Assert.Equal(CatalogMediaReviewStates.Pending, (await db.MediaAssets.AsNoTracking()
            .SingleAsync(x => x.Id == asset.Id)).ReviewStatus);
        Assert.Equal(PublicationStates.Draft, (await db.Products.AsNoTracking()
            .SingleAsync(x => x.Id == product.Id)).State);
    }

    private sealed class Reader(byte[]? bytes) : ICatalogMediaObjectReader
    {
        public int ReadCount { get; private set; }
        public string? LastKey { get; private set; }
        public MemoryStream? LastStream { get; private set; }
        public Func<Task>? BeforeRead { get; init; }
        public bool Fail { get; init; }

        public async Task<CatalogMediaObjectRead?> OpenReadAsync(string key,
            CancellationToken cancellationToken)
        {
            cancellationToken.ThrowIfCancellationRequested();
            ReadCount++;
            LastKey = key;
            if (Fail) throw new IOException("Synthetic transport failure.");
            if (BeforeRead is not null) await BeforeRead();
            if (bytes is null) return null;
            LastStream = new MemoryStream(bytes, writable: false);
            return new(LastStream, bytes.Length, "image/png");
        }
    }
}
