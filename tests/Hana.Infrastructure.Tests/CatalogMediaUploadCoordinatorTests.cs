using Amazon.Runtime;
using Amazon.S3;
using Amazon.S3.Model;
using Hana.Infrastructure.Catalog;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using SkiaSharp;
using System.Collections.Concurrent;
using System.Net;

namespace Hana.Infrastructure.Tests;

[Collection("CatalogDatabase")]
public sealed class CatalogMediaUploadCoordinatorTests
{
    private static readonly CatalogImageDecodeLimits Limits = new(32, 32, 4096);

    private static byte[] Image(SKColor color)
    {
        using var surface = SKSurface.Create(new SKImageInfo(8, 6,
            SKColorType.Rgba8888, SKAlphaType.Premul));
        surface.Canvas.Clear(color);
        using var image = surface.Snapshot();
        using var data = image.Encode(SKEncodedImageFormat.Png, 90);
        return data.ToArray();
    }

    private static CatalogMediaStorageOptions Options() =>
        CatalogMediaStorageOptions.Load(new ConfigurationBuilder().AddInMemoryCollection(
            new Dictionary<string, string?>
            {
                ["CatalogMedia:Endpoint"] = "https://objects.example.invalid",
                ["CatalogMedia:Region"] = "test-region",
                ["CatalogMedia:Bucket"] = "catalog-test",
                ["CatalogMedia:AccessKeyId"] = "synthetic-access",
                ["CatalogMedia:SecretAccessKey"] = "synthetic-secret"
            }).Build(), false)!;

    [Fact]
    public async Task PostgreSqlFinalizationRecoversLostAckAndConvergesAcrossContexts()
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
            Id = Guid.NewGuid(), Name = "CI media finalization",
            Slug = "ci-media-final-" + Guid.NewGuid().ToString("N"), CreatedAtUtc = now
        };
        var product = new ProductRecord
        {
            Id = Guid.NewGuid(), CategoryId = category.Id,
            Name = "CI finalization product", CreatedAtUtc = now
        };
        db.Categories.Add(category);
        db.Products.Add(product);
        await db.SaveChangesAsync();

        using var storage = new StubClient();
        var actor = Guid.NewGuid();
        var key = Guid.NewGuid();
        var bytes = Image(SKColors.Coral);
        var other = Image(SKColors.Blue);

        async Task<CatalogMediaFinalizedUpload> Upload(Guid uploadKey, byte[] payload)
        {
            await using var independent = new HanaCatalogDbContext(options);
            using var input = new MemoryStream(payload);
            return await new CatalogMediaUploadCoordinator(independent, storage, Options())
                .UploadAsync(product.Id, actor, uploadKey, input, payload.Length,
                    Limits, CancellationToken.None);
        }

        // Storage accepts bytes but the acknowledgement is lost. No asset may
        // exist until a retry successfully verifies the stored object.
        storage.LoseNextAck = true;
        await Assert.ThrowsAsync<IOException>(() => Upload(key, bytes));
        var reservation = await db.MediaUploadIntents.AsNoTracking().SingleAsync(
            x => x.UploaderId == actor && x.UploadKey == key);
        Assert.True(storage.Objects.ContainsKey(reservation.ObjectKey));
        Assert.False(await db.MediaAssets.AnyAsync(
            x => x.UploadedByAccountId == actor && x.UploadIdempotencyKey == key));

        var puts = storage.PutCount;
        await Assert.ThrowsAsync<CatalogMediaUploadConflictException>(() => Upload(key, other));
        Assert.Equal(puts, storage.PutCount);

        var recovered = await Upload(key, bytes);
        var row = await db.MediaAssets.AsNoTracking().SingleAsync(x => x.Id == recovered.AssetId);
        Assert.Equal(reservation.ObjectKey, row.ObjectKey);
        Assert.Equal(reservation.ContentSha256, row.ContentSha256);
        Assert.Equal(CatalogMediaReviewStates.Pending, row.ReviewStatus);
        Assert.Equal(1, row.Revision);
        Assert.Equal(0, await db.MediaReviews.CountAsync(x => x.AssetId == row.Id));

        puts = storage.PutCount;
        Assert.Equal(recovered, await Upload(key, bytes));
        Assert.Equal(puts, storage.PutCount); // finalized replay is read-only
        Assert.True(storage.Objects.TryRemove(reservation.ObjectKey, out _));
        await Assert.ThrowsAsync<InvalidDataException>(() => Upload(key, bytes));
        Assert.Equal(puts, storage.PutCount);
        Assert.False(storage.Objects.ContainsKey(reservation.ObjectKey));

        var raceKey = Guid.NewGuid();
        var exact = await Task.WhenAll(Upload(raceKey, bytes), Upload(raceKey, bytes));
        Assert.Equal(exact[0], exact[1]);
        Assert.Equal(1, await db.MediaAssets.CountAsync(
            x => x.UploadedByAccountId == actor && x.UploadIdempotencyKey == raceKey));

        var corruptKey = Guid.NewGuid();
        storage.CorruptNextRead = true;
        await Assert.ThrowsAsync<InvalidDataException>(() => Upload(corruptKey, bytes));
        Assert.True(await db.MediaUploadIntents.AnyAsync(
            x => x.UploaderId == actor && x.UploadKey == corruptKey));
        Assert.False(await db.MediaAssets.AnyAsync(
            x => x.UploadedByAccountId == actor && x.UploadIdempotencyKey == corruptKey));
        Assert.Equal(PublicationStates.Draft,
            (await db.Products.AsNoTracking().SingleAsync(x => x.Id == product.Id)).State);
    }

    private sealed class StubClient() : AmazonS3Client(
        new BasicAWSCredentials("synthetic-access", "synthetic-secret"),
        new AmazonS3Config { ServiceURL = "https://objects.example.invalid", ForcePathStyle = true })
    {
        public ConcurrentDictionary<string, byte[]> Objects { get; } = new();
        private int putCount;
        public int PutCount => Volatile.Read(ref putCount);
        public bool LoseNextAck { get; set; }
        public bool CorruptNextRead { get; set; }

        public override async Task<PutObjectResponse> PutObjectAsync(
            PutObjectRequest request, CancellationToken cancellationToken = default)
        {
            Interlocked.Increment(ref putCount);
            Assert.Equal("*", request.IfNoneMatch);
            using var copy = new MemoryStream();
            await request.InputStream.CopyToAsync(copy, cancellationToken);
            if (!Objects.TryAdd(request.Key, copy.ToArray()))
                throw new AmazonS3Exception("Existing object")
                { StatusCode = HttpStatusCode.PreconditionFailed, ErrorCode = "PreconditionFailed" };
            if (LoseNextAck)
            {
                LoseNextAck = false;
                throw new IOException("Synthetic lost acknowledgement");
            }
            return new PutObjectResponse { HttpStatusCode = HttpStatusCode.OK };
        }

        public override Task<GetObjectResponse> GetObjectAsync(
            GetObjectRequest request, CancellationToken cancellationToken = default)
        {
            cancellationToken.ThrowIfCancellationRequested();
            if (!Objects.TryGetValue(request.Key, out var stored))
                throw new AmazonS3Exception("Missing object")
                { StatusCode = HttpStatusCode.NotFound, ErrorCode = "NoSuchKey" };
            var bytes = stored.ToArray();
            if (CorruptNextRead)
            {
                CorruptNextRead = false;
                bytes[^1] ^= 1;
            }
            var response = new GetObjectResponse
            {
                ResponseStream = new MemoryStream(bytes), ContentLength = bytes.Length
            };
            response.Headers.ContentType = "image/png";
            return Task.FromResult(response);
        }
    }
}
