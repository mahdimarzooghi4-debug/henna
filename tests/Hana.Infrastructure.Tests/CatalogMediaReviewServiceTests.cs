using Hana.Infrastructure.Catalog;
using Microsoft.EntityFrameworkCore;
using SkiaSharp;

namespace Hana.Infrastructure.Tests;

[Collection("CatalogDatabase")]
public sealed class CatalogMediaReviewServiceTests
{
    [Fact]
    public async Task PostgreSqlReviewIsAtomicTerminalAndRaceSafe()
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
            Id = Guid.NewGuid(), Name = "CI media review",
            Slug = "ci-media-review-" + Guid.NewGuid().ToString("N"), CreatedAtUtc = now
        };
        var product = new ProductRecord
        {
            Id = Guid.NewGuid(), CategoryId = category.Id,
            Name = "CI review product", CreatedAtUtc = now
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
        var uploader = Guid.NewGuid();
        var reviewer = Guid.NewGuid();
        var approved = CatalogMediaReviewStates.Approved;
        var rejected = CatalogMediaReviewStates.Rejected;

        // Synthetic committed metadata fixtures exercise review only. They are
        // not actual uploaded objects or evidence of S3 admission.
        async Task<Guid> Pending()
        {
            using var input = new MemoryStream(bytes);
            var intent = await new CatalogMediaUploadIntentStore(db).ReserveAsync(
                product.Id, uploader, Guid.NewGuid(), input, bytes.Length,
                new(32, 32, 4096), CancellationToken.None);
            var m = intent.Image.Integrity;
            var id = Guid.NewGuid();
            db.MediaAssets.Add(new CatalogMediaAssetRecord
            {
                Id = id, ProductId = product.Id, ObjectKey = intent.ObjectKey,
                ContentType = m.ContentType, ContentSha256 = m.ContentSha256,
                LengthBytes = m.LengthBytes, UploadedByAccountId = uploader,
                UploadIdempotencyKey = intent.UploadKey, UploadedAtUtc = now
            });
            await db.SaveChangesAsync();
            return id;
        }

        async Task<CatalogMediaReviewDecision> Review(Guid asset, Guid actor, Guid key,
            int version, string decision, string? reason)
        {
            await using var independent = new HanaCatalogDbContext(options);
            return await new CatalogMediaReviewService(independent).ReviewAsync(
                asset, actor, key, version, decision, reason, CancellationToken.None);
        }

        var first = await Pending();
        var key = Guid.NewGuid();
        await Assert.ThrowsAsync<ArgumentException>(() =>
            Review(first, reviewer, key, 1, rejected, " "));
        await Assert.ThrowsAsync<CatalogMediaReviewConflictException>(() =>
            Review(first, reviewer, key, 2, approved, null));
        Assert.Equal(0, await db.MediaReviews.CountAsync(x => x.AssetId == first));

        var identical = await Task.WhenAll(
            Review(first, reviewer, key, 1, approved, null),
            Review(first, reviewer, key, 1, approved, null));
        Assert.Equal(identical[0], identical[1]);
        Assert.Equal(2, identical[0].Revision);
        Assert.Equal(reviewer, identical[0].ReviewerId);
        Assert.Equal(1, await db.MediaReviews.CountAsync(x => x.AssetId == first));
        var state = await db.MediaAssets.AsNoTracking().SingleAsync(x => x.Id == first);
        Assert.Equal(approved, state.ReviewStatus);
        Assert.Equal(identical[0].ReviewedAtUtc, state.ReviewedAtUtc);

        await Assert.ThrowsAsync<CatalogMediaReviewConflictException>(() =>
            Review(first, Guid.NewGuid(), key, 1, approved, null));
        await Assert.ThrowsAsync<CatalogMediaReviewConflictException>(() =>
            Review(first, reviewer, key, 1, rejected, "changed decision"));
        await Assert.ThrowsAsync<CatalogMediaReviewConflictException>(() =>
            Review(first, reviewer, key, 1, approved, "changed reason"));
        await Assert.ThrowsAsync<CatalogMediaReviewConflictException>(() =>
            Review(first, reviewer, Guid.NewGuid(), 2, rejected, "terminal"));

        var second = await Pending();
        await Assert.ThrowsAsync<CatalogMediaReviewConflictException>(() =>
            Review(second, reviewer, key, 1, approved, null));
        var rejectKey = Guid.NewGuid();
        var rejection = await Review(second, reviewer, rejectKey, 1, rejected, "  unreadable  ");
        Assert.Equal("unreadable", rejection.Reason);
        Assert.Equal(rejection, await Review(second, reviewer, rejectKey, 1, rejected, "unreadable"));
        Assert.Equal(rejected, (await db.MediaAssets.AsNoTracking()
            .SingleAsync(x => x.Id == second)).ReviewStatus);

        async Task<CatalogMediaReviewDecision?> Contend(Guid asset, Guid idempotencyKey, string decision)
        {
            try { return await Review(asset, reviewer, idempotencyKey, 1, decision, "race"); }
            catch (CatalogMediaReviewConflictException) { return null; }
        }

        var third = await Pending();
        var race = await Task.WhenAll(
            Contend(third, Guid.NewGuid(), approved),
            Contend(third, Guid.NewGuid(), rejected));
        var winner = Assert.Single(race.OfType<CatalogMediaReviewDecision>());
        Assert.Equal(winner.Decision, (await db.MediaAssets.AsNoTracking()
            .SingleAsync(x => x.Id == third)).ReviewStatus);
        Assert.Equal(1, await db.MediaReviews.CountAsync(x => x.AssetId == third));

        var left = await Pending();
        var right = await Pending();
        var shared = Guid.NewGuid();
        var cross = await Task.WhenAll(Contend(left, shared, approved), Contend(right, shared, rejected));
        var crossWinner = Assert.Single(cross.OfType<CatalogMediaReviewDecision>());
        var loser = crossWinner.AssetId == left ? right : left;
        Assert.Equal(CatalogMediaReviewStates.Pending, (await db.MediaAssets.AsNoTracking()
            .SingleAsync(x => x.Id == loser)).ReviewStatus);
        Assert.Equal(0, await db.MediaReviews.CountAsync(x => x.AssetId == loser));
        // New approvals attach the image, while exact replay of an older
        // approval must not restore a superseded primary reference.
        async Task<Guid?> Primary() => (await db.Products.AsNoTracking()
            .SingleAsync(x => x.Id == product.Id)).PrimaryMediaAssetId;

        var replacement = await Pending();
        var replacementKey = Guid.NewGuid();
        await Review(replacement, reviewer, replacementKey, 1, approved, null);
        Assert.Equal(replacement, await Primary());
        Assert.Equal(identical[0], await Review(first, reviewer, key, 1, approved, null));
        Assert.Equal(replacement, await Primary());
        var pending = await Pending();
        var rejectedAfterReplacement = await Pending();
        await Review(rejectedAfterReplacement, reviewer, Guid.NewGuid(), 1, rejected, "no");
        Assert.Equal(replacement, await Primary());

        async Task RejectReference(Guid targetProduct, Guid targetAsset)
        {
            var ex = await Assert.ThrowsAsync<Npgsql.PostgresException>(async () =>
                await db.Database.ExecuteSqlInterpolatedAsync($"""
                    UPDATE catalog.products SET primary_media_asset_id={targetAsset}
                    WHERE id={targetProduct}
                    """));
            Assert.Equal("23514", ex.SqlState);
        }
        await RejectReference(product.Id, pending);
        await RejectReference(product.Id, rejectedAfterReplacement);
        await RejectReference(product.Id, Guid.NewGuid());
        var otherProduct = new ProductRecord
        {
            Id = Guid.NewGuid(), CategoryId = category.Id,
            Name = "CI unrelated product", CreatedAtUtc = now
        };
        db.Products.Add(otherProduct);
        await db.SaveChangesAsync();
        await RejectReference(otherProduct.Id, replacement);

        // A rollback must undo both history/state and the attached reference.
        var rollbackAsset = await Pending();
        var rollbackReview = Guid.NewGuid();
        await using (var transaction = await db.Database.BeginTransactionAsync())
        {
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT INTO catalog.media_reviews
                    (id,asset_id,expected_revision,decision,reviewed_by_account_id,idempotency_key,reviewed_at_utc)
                VALUES ({rollbackReview},{rollbackAsset},1,'APPROVED',{reviewer},{Guid.NewGuid()},CURRENT_TIMESTAMP)
                """);
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                UPDATE catalog.media_assets SET review_status='APPROVED',revision=2,
                    reviewed_by_account_id={reviewer},reviewed_at_utc=CURRENT_TIMESTAMP
                WHERE id={rollbackAsset}
                """);
            Assert.Equal(rollbackAsset, await Primary());
            await transaction.RollbackAsync();
        }
        Assert.Equal(replacement, await Primary());
        Assert.Equal(0, await db.MediaReviews.CountAsync(x => x.AssetId == rollbackAsset));
        Assert.Equal(CatalogMediaReviewStates.Pending, (await db.MediaAssets.AsNoTracking()
            .SingleAsync(x => x.Id == rollbackAsset)).ReviewStatus);

        // Two independent approvals of different assets for the same
        // product serialize their pointer updates; both retain their history.
        var one = await Pending();
        var two = await Pending();
        var oneKey = Guid.NewGuid();
        var twoKey = Guid.NewGuid();
        var approvals = await Task.WhenAll(
            Review(one, reviewer, oneKey, 1, approved, null),
            Review(two, reviewer, twoKey, 1, approved, null));
        var selected = await Primary();
        Assert.True(selected == one || selected == two);
        Assert.Equal(2, await db.MediaReviews.CountAsync(x => x.AssetId == one || x.AssetId == two));
        Assert.Equal(approvals[0], await Review(one, reviewer, oneKey, 1, approved, null));
        Assert.Equal(approvals[1], await Review(two, reviewer, twoKey, 1, approved, null));
        Assert.Equal(selected, await Primary());
        Assert.Equal(PublicationStates.Draft,
            (await db.Products.AsNoTracking().SingleAsync(x => x.Id == product.Id)).State);
    }
}
