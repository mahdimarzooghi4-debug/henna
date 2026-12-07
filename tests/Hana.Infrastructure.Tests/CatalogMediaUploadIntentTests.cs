using Hana.Infrastructure.Catalog;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using SkiaSharp;

namespace Hana.Infrastructure.Tests;

[Collection("CatalogDatabase")]
public sealed class CatalogMediaUploadIntentTests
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

    [Fact]
    public async Task PostgreSqlReservationBindsIdentityAcrossContextsAndConcurrentRequests()
    {
        var connection = Environment.GetEnvironmentVariable("ConnectionStrings__IdentityDb");
        if (string.IsNullOrWhiteSpace(connection)) return;
        var options = new DbContextOptionsBuilder<HanaCatalogDbContext>()
            .UseNpgsql(connection, pg =>
                pg.MigrationsHistoryTable("__EFMigrationsHistory", "catalog")).Options;
        await using var db = new HanaCatalogDbContext(options);
        Assert.Empty(await db.Database.GetPendingMigrationsAsync());

        // Committed DRAFT fixtures are required for independent concurrent connections.
        // CI uses a disposable PostgreSQL database; the public catalog stays unchanged.
        var now = DateTimeOffset.UtcNow;
        var category = new CategoryRecord
        {
            Id = Guid.NewGuid(), Name = "CI upload intent",
            Slug = "ci-upload-intent-" + Guid.NewGuid().ToString("N"),
            CreatedAtUtc = now
        };
        var first = new ProductRecord
        {
            Id = Guid.NewGuid(), CategoryId = category.Id,
            Name = "CI intent first", CreatedAtUtc = now
        };
        var second = new ProductRecord
        {
            Id = Guid.NewGuid(), CategoryId = category.Id,
            Name = "CI intent second", CreatedAtUtc = now
        };
        db.Categories.Add(category);
        db.Products.AddRange(first, second);
        await db.SaveChangesAsync();

        var actor = Guid.NewGuid();
        var key = Guid.NewGuid();
        var bytes = Image(SKColors.Coral);
        var other = Image(SKColors.Blue);

        async Task<CatalogMediaUploadIntent> Reserve(Guid productId, Guid uploaderId,
            Guid uploadKey, byte[] payload)
        {
            await using var independent = new HanaCatalogDbContext(options);
            using var stream = new MemoryStream(payload);
            return await new CatalogMediaUploadIntentStore(independent).ReserveAsync(
                productId, uploaderId, uploadKey, stream, payload.Length,
                Limits, CancellationToken.None);
        }

        // Separate connections race the same key; both exact retries return the
        // same committed reservation, with no second row.
        var exact = await Task.WhenAll(
            Reserve(first.Id, actor, key, bytes),
            Reserve(first.Id, actor, key, bytes));
        Assert.Equal(exact[0], exact[1]);
        Assert.Equal(CatalogMediaIntegrity.Inspect(bytes), exact[0].Image.Integrity);
        Assert.Equal(CatalogMediaObjectKey.Create(first.Id, actor, key,
            exact[0].Image.Integrity), exact[0].ObjectKey);
        Assert.Equal(1, await db.MediaUploadIntents.CountAsync(
            x => x.UploaderId == actor && x.UploadKey == key));

        await Assert.ThrowsAsync<CatalogMediaUploadConflictException>(() =>
            Reserve(second.Id, actor, key, bytes));
        await Assert.ThrowsAsync<CatalogMediaUploadConflictException>(() =>
            Reserve(first.Id, actor, key, other));

        // A different actor has a distinct idempotency scope.
        var separate = await Reserve(first.Id, Guid.NewGuid(), key, bytes);
        Assert.NotEqual(exact[0].ObjectKey, separate.ObjectKey);

        var raceKey = Guid.NewGuid();
        async Task<CatalogMediaUploadIntent?> Contend(byte[] payload)
        {
            try { return await Reserve(first.Id, actor, raceKey, payload); }
            catch (CatalogMediaUploadConflictException) { return null; }
        }
        var contenders = await Task.WhenAll(Contend(bytes), Contend(other));
        var winner = Assert.Single(contenders.OfType<CatalogMediaUploadIntent>());
        var persisted = await db.MediaUploadIntents.AsNoTracking().SingleAsync(
            x => x.UploaderId == actor && x.UploadKey == raceKey);
        Assert.Equal(winner.ObjectKey, persisted.ObjectKey);
        Assert.Equal(winner.Image.Integrity.ContentSha256, persisted.ContentSha256);

        var invalidKey = Guid.NewGuid();
        await Assert.ThrowsAsync<InvalidDataException>(() =>
            Reserve(first.Id, actor, invalidKey, Convert.FromHexString("89504E470D0A1A0A")));
        Assert.False(await db.MediaUploadIntents.AnyAsync(
            x => x.UploaderId == actor && x.UploadKey == invalidKey));

        // New unreserved assets are now rejected at the DB boundary. Existing
        // pre-migration legacy records are not backfilled by the migration.
        var unreservedKey = Guid.NewGuid();
        var metadata = CatalogMediaIntegrity.Inspect(bytes);
        var unreservedObject = CatalogMediaObjectKey.Create(first.Id, actor,
            unreservedKey, metadata);
        var unreserved = await Assert.ThrowsAsync<PostgresException>(() =>
            db.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT INTO catalog.media_assets
                (id,product_id,object_key,content_type,content_sha256,length_bytes,
                 uploaded_by_account_id,upload_idempotency_key,uploaded_at_utc)
                VALUES ({Guid.NewGuid()},{first.Id},{unreservedObject},{metadata.ContentType},
                    {metadata.ContentSha256},{metadata.LengthBytes},{actor},{unreservedKey},{now})
                """));
        Assert.Equal("23514", unreserved.SqlState);
        Assert.False(await db.MediaAssets.AnyAsync(
            x => x.UploadedByAccountId == actor && x.UploadIdempotencyKey == unreservedKey));
        Assert.False(await db.MediaUploadIntents.AnyAsync(
            x => x.UploaderId == actor && x.UploadKey == unreservedKey));
        var admitted = await Reserve(first.Id, actor, unreservedKey, bytes);
        Assert.Equal(unreservedObject, admitted.ObjectKey);

        // Immutability is enforced by PostgreSQL even outside the service.
        var update = await Assert.ThrowsAsync<PostgresException>(() =>
            db.Database.ExecuteSqlInterpolatedAsync($"""
                UPDATE catalog.media_upload_intents SET width=9
                WHERE uploader_id={actor} AND upload_key={key}
                """));
        Assert.Equal("23514", update.SqlState);
        var delete = await Assert.ThrowsAsync<PostgresException>(() =>
            db.Database.ExecuteSqlInterpolatedAsync($"""
                DELETE FROM catalog.media_upload_intents
                WHERE uploader_id={actor} AND upload_key={key}
                """));
        Assert.Equal("23514", delete.SqlState);
        Assert.Equal(0, await db.MediaAssets.CountAsync(
            x => x.UploadedByAccountId == actor && x.UploadIdempotencyKey == key));
        Assert.Equal(PublicationStates.Draft,
            (await db.Products.AsNoTracking().SingleAsync(x => x.Id == first.Id)).State);

        await using var transaction = await db.Database.BeginTransactionAsync();
        using var input = new MemoryStream(bytes);
        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            new CatalogMediaUploadIntentStore(db).ReserveAsync(first.Id, actor,
                Guid.NewGuid(), input, bytes.Length, Limits, CancellationToken.None));
        await transaction.RollbackAsync();
    }
}
