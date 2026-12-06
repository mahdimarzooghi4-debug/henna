using Hana.Infrastructure.Catalog;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace Hana.Infrastructure.Tests;

[Collection("CatalogDatabase")]
public sealed class CatalogMediaMetadataTests
{
    [Fact]
    public async Task RecoveredSchemaEnforcesIntegrityAndAppendOnlyReviewHistory()
    {
        var connection = Environment.GetEnvironmentVariable("ConnectionStrings__IdentityDb");
        if (string.IsNullOrWhiteSpace(connection)) return;

        var options = new DbContextOptionsBuilder<HanaCatalogDbContext>()
            .UseNpgsql(connection, pg =>
                pg.MigrationsHistoryTable("__EFMigrationsHistory", "catalog")).Options;
        await using var db = new HanaCatalogDbContext(options);
        Assert.Empty(await db.Database.GetPendingMigrationsAsync());
        await using var transaction = await db.Database.BeginTransactionAsync();

        var now = DateTimeOffset.UtcNow;
        var category = new CategoryRecord
        {
            Id = Guid.NewGuid(), Name = "CI media category",
            Slug = "ci-media-" + Guid.NewGuid().ToString("N"), CreatedAtUtc = now
        };
        var product = new ProductRecord
        {
            Id = Guid.NewGuid(), CategoryId = category.Id, Name = "CI media product",
            CreatedAtUtc = now
        };
        var actor = Guid.NewGuid();
        var key = Guid.NewGuid();
        var metadata = CatalogMediaIntegrity.Inspect(Convert.FromHexString("89504E470D0A1A0A"));
        var asset = new CatalogMediaAssetRecord
        {
            Id = Guid.NewGuid(), ProductId = product.Id,
            ObjectKey = "catalog/" + product.Id.ToString("N") + "/ci.png",
            ContentType = metadata.ContentType, ContentSha256 = metadata.ContentSha256,
            LengthBytes = metadata.LengthBytes, UploadedByAccountId = actor,
            UploadIdempotencyKey = key, UploadedAtUtc = now
        };
        db.Categories.Add(category);
        db.Products.Add(product);
        db.MediaAssets.Add(asset);
        await db.SaveChangesAsync();

        var persisted = await db.MediaAssets.AsNoTracking().SingleAsync(x => x.Id == asset.Id);
        Assert.Equal(CatalogMediaReviewStates.Pending, persisted.ReviewStatus);
        Assert.Equal(1, persisted.Revision);
        Assert.Null(persisted.ReviewedByAccountId);

        async Task Reject(FormattableString command, string sqlState)
        {
            await transaction.CreateSavepointAsync("before_invalid");
            var error = await Assert.ThrowsAsync<PostgresException>(() =>
                db.Database.ExecuteSqlInterpolatedAsync(command));
            Assert.Equal(sqlState, error.SqlState);
            await transaction.RollbackToSavepointAsync("before_invalid");
            await transaction.ReleaseSavepointAsync("before_invalid");
        }

        await Reject($"UPDATE catalog.media_assets SET length_bytes=5242881 WHERE id={asset.Id}", "23514");
        await Reject($"UPDATE catalog.media_assets SET content_sha256='bad' WHERE id={asset.Id}", "23514");
        await Reject($"UPDATE catalog.media_assets SET review_status='APPROVED' WHERE id={asset.Id}", "23514");
        await Reject($"UPDATE catalog.media_assets SET product_id={Guid.NewGuid()} WHERE id={asset.Id}", "23503");

        // A second metadata row with the same actor/upload key is not a new upload.
        await Reject($"""
            INSERT INTO catalog.media_assets
            (id,product_id,object_key,content_type,content_sha256,length_bytes,
             uploaded_by_account_id,upload_idempotency_key,uploaded_at_utc)
            VALUES ({Guid.NewGuid()},{product.Id},{"catalog/ci/duplicate.png"},
                {metadata.ContentType},{metadata.ContentSha256},{metadata.LengthBytes},
                {actor},{key},{now})
            """, "23505");

        var reviewer = Guid.NewGuid();
        var reviewId = Guid.NewGuid();
        var reviewKey = Guid.NewGuid();
        // Direct SQL is a disposable DB fixture, not an operational review command.
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            UPDATE catalog.media_assets
            SET review_status='APPROVED',revision=2,reviewed_by_account_id={reviewer},
                reviewed_at_utc={now}
            WHERE id={asset.Id}
            """);
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO catalog.media_reviews
            (id,asset_id,expected_revision,decision,reviewed_by_account_id,idempotency_key,reviewed_at_utc)
            VALUES ({reviewId},{asset.Id},1,'APPROVED',{reviewer},{reviewKey},{now})
            """);
        await Reject($"UPDATE catalog.media_reviews SET reason='rewritten' WHERE id={reviewId}", "23514");
        await Reject($"DELETE FROM catalog.media_reviews WHERE id={reviewId}", "23514");
        await Reject($"""
            INSERT INTO catalog.media_reviews
            (id,asset_id,expected_revision,decision,reviewed_by_account_id,idempotency_key,reviewed_at_utc)
            VALUES ({Guid.NewGuid()},{asset.Id},1,'APPROVED',{reviewer},{Guid.NewGuid()},{now})
            """, "23505");

        Assert.Equal(1, await db.MediaReviews.AsNoTracking().CountAsync(x => x.AssetId == asset.Id));
        Assert.Equal(PublicationStates.Draft,
            (await db.Products.AsNoTracking().SingleAsync(x => x.Id == product.Id)).State);
        await transaction.RollbackAsync();
    }
}
