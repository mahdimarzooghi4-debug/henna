using Amazon.S3;
using Amazon.S3.Model;
using Hana.Infrastructure.Catalog;
using Hana.Infrastructure.Identity;
using Hana.Infrastructure.Time;
using System.Security.Cryptography;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using SkiaSharp;
using System.Net;

namespace Hana.Infrastructure.Tests;

[Collection("CatalogDatabase")]
public sealed class CatalogMediaRealS3Tests
{
    [Fact]
    public async Task RealStorageAndPostgreSqlPreserveMediaIdentityAndReview()
    {
        // This fixture is deliberately opt-in outside the dedicated CI step.
        // Never accept a configurable remote endpoint or real credentials.
        if (Environment.GetEnvironmentVariable("HANA_CI_REAL_S3") != "1") return;
        var connection = Environment.GetEnvironmentVariable("ConnectionStrings__IdentityDb");
        Assert.False(string.IsNullOrWhiteSpace(connection));
        var connectionInfo = new Npgsql.NpgsqlConnectionStringBuilder(connection);
        Assert.Equal("hana_ci", connectionInfo.Database);
        Assert.Contains(connectionInfo.Host, new[] { "localhost", "127.0.0.1" });
        var options = new DbContextOptionsBuilder<HanaCatalogDbContext>()
            .UseNpgsql(connection, pg =>
                pg.MigrationsHistoryTable("__EFMigrationsHistory", "catalog")).Options;
        await using var db = new HanaCatalogDbContext(options);
        Assert.Empty(await db.Database.GetPendingMigrationsAsync());
        using var timeout = new CancellationTokenSource(TimeSpan.FromMinutes(2));
        var ct = timeout.Token;

        var bucket = "hana-ci-" + Guid.NewGuid().ToString("N");
        CatalogMediaStorageOptions StorageOptions(string secret) =>
            CatalogMediaStorageOptions.Load(new ConfigurationBuilder().AddInMemoryCollection(
                new Dictionary<string, string?>
                {
                    ["CatalogMedia:Endpoint"] = "http://127.0.0.1:19000",
                    ["CatalogMedia:Region"] = "us-east-1",
                    ["CatalogMedia:Bucket"] = bucket,
                    ["CatalogMedia:AccessKeyId"] = "hana-ci-root",
                    ["CatalogMedia:SecretAccessKey"] = secret
                }).Build(), allowHttp: true)!;

        var storage = StorageOptions("hana-ci-only-s3-secret");
        using var client = storage.CreateClient();
        await client.PutBucketAsync(new PutBucketRequest { BucketName = bucket }, ct);
        var reader = new S3CompatibleCatalogMediaReader(client, storage);
        var now = DateTimeOffset.UtcNow;
        var category = new CategoryRecord
        {
            Id = Guid.NewGuid(), Name = "CI real storage",
            Slug = "ci-real-s3-" + Guid.NewGuid().ToString("N"), CreatedAtUtc = now
        };
        var product = new ProductRecord
        {
            Id = Guid.NewGuid(), CategoryId = category.Id,
            Name = "CI real storage product", CreatedAtUtc = now
        };
        db.Categories.Add(category);
        db.Products.Add(product);
        await db.SaveChangesAsync(ct);

        static byte[] Image(SKColor color)
        {
            using var surface = SKSurface.Create(new SKImageInfo(8, 6,
                SKColorType.Rgba8888, SKAlphaType.Premul));
            surface.Canvas.Clear(color);
            using var image = surface.Snapshot();
            using var encoded = image.Encode(SKEncodedImageFormat.Png, 90);
            return encoded.ToArray();
        }

        var bytes = Image(SKColors.Coral);
        var other = Image(SKColors.Blue);
        var limits = new CatalogImageDecodeLimits(32, 32, 4096);
        var identityOptions = new DbContextOptionsBuilder<HanaIdentityDbContext>()
            .UseNpgsql(connection).Options;
        await using var identity = new HanaIdentityDbContext(identityOptions);
        var clock = new SystemClock();
        var roles = new RoleAuthorizationService(identity, new AuthSessionService(identity, clock));
        async Task<(Guid Id, string Token)> Session(string? role, bool expired = false,
            bool revoked = false)
        {
            var id = Guid.NewGuid();
            var token = SessionTokenCodec.Generate();
            Assert.True(SessionTokenCodec.TryComputeDigest(token, out var digest));
            identity.Accounts.Add(new AccountRecord
            {
                Id = id, NormalizedPhone = "09" +
                    RandomNumberGenerator.GetInt32(1_000_000_000).ToString("D9"),
                CreatedAtUtc = now
            });
            if (role is not null)
                identity.RoleAssignments.Add(new RoleAssignmentRecord
                {
                    AccountId = id, Role = role, GrantedAtUtc = now
                });
            identity.AuthSessions.Add(new AuthSessionRecord
            {
                Id = Guid.NewGuid(), AccountId = id, TokenDigest = digest,
                IssuedAtUtc = now.AddHours(-2),
                ExpiresAtUtc = expired ? now.AddHours(-1) : now.AddHours(1),
                RevokedAtUtc = revoked ? now.AddMinutes(-1) : null
            });
            await identity.SaveChangesAsync(ct);
            return (id, token);
        }
        var admin = await Session(HanaRoles.Admin);
        var secondAdmin = await Session(HanaRoles.Admin);
        var seller = await Session(HanaRoles.Seller);
        var ordinary = await Session(null);
        var expiredAdmin = await Session(HanaRoles.Admin, expired: true);
        var revokedAdmin = await Session(HanaRoles.Admin, revoked: true);
        var actor = admin.Id;
        var authorized = new CatalogMediaAdminService(db, roles, client, storage);
        var deniedTokens = new string?[] { null, "invalid", SessionTokenCodec.Generate(),
            seller.Token, ordinary.Token, expiredAdmin.Token, revokedAdmin.Token };
        foreach (var token in deniedTokens)
        {
            using var input = new MemoryStream(bytes);
            await Assert.ThrowsAsync<UnauthorizedAccessException>(() =>
                authorized.UploadAsync(token, product.Id, Guid.NewGuid(), input,
                    bytes.Length, limits, ct));
            Assert.Equal(0, input.Position);
        }
        Assert.False(await db.MediaUploadIntents.AnyAsync(x => x.ProductId == product.Id, ct));
        Assert.False(await db.MediaAssets.AnyAsync(x => x.ProductId == product.Id, ct));
        var key = Guid.NewGuid();
        var metadata = CatalogMediaIntegrity.Inspect(bytes);
        var objectKey = CatalogMediaObjectKey.Create(product.Id, actor, key, metadata);
        Assert.Null(await reader.OpenReadAsync(objectKey, ct));

        async Task<CatalogMediaFinalizedUpload> Upload(Guid uploadKey, byte[] payload)
        {
            await using var independent = new HanaCatalogDbContext(options);
            using var input = new MemoryStream(payload);
            return await new CatalogMediaAdminService(independent, roles, client, storage)
                .UploadAsync(admin.Token, product.Id, uploadKey, input, payload.Length, limits, ct);
        }

        var finalized = await Upload(key, bytes);
        var asset = await db.MediaAssets.AsNoTracking().SingleAsync(x => x.Id == finalized.AssetId, ct);
        Assert.Equal(objectKey, asset.ObjectKey);
        Assert.Equal(CatalogMediaReviewStates.Pending, asset.ReviewStatus);
        Assert.Equal(1, asset.Revision);
        Assert.Equal(bytes, await new CatalogMediaVerifiedReader(reader).ReadAsync(asset, ct));

        // Independently prove server conditional-write enforcement with DIFFERENT
        // bytes; identical replays alone cannot detect an overwrite.
        using (var input = new MemoryStream(other))
        {
            var conflict = await Assert.ThrowsAsync<AmazonS3Exception>(() =>
                client.PutObjectAsync(new PutObjectRequest
                {
                    BucketName = bucket, Key = objectKey, InputStream = input,
                    AutoCloseStream = false, ContentType = "image/png", IfNoneMatch = "*"
                }, ct));
            Assert.Equal(HttpStatusCode.PreconditionFailed, conflict.StatusCode);
            Assert.Equal("PreconditionFailed", conflict.ErrorCode);
        }
        Assert.Equal(bytes, await new CatalogMediaVerifiedReader(reader).ReadAsync(asset, ct));

        // Exercise the uploader's actual 412 -> verified read-back path.
        using (var input = new MemoryStream(bytes))
        {
            var receipt = await new S3CompatibleCatalogMediaUploader(client, storage)
                .UploadAsync(product.Id, actor, key, input, bytes.Length, limits, ct);
            Assert.Equal(objectKey, receipt.ObjectKey);
            Assert.Equal(metadata, receipt.Image.Integrity);
        }
        await Assert.ThrowsAsync<CatalogMediaUploadConflictException>(() => Upload(key, other));
        Assert.Equal(finalized, await Upload(key, bytes));

        // Wrong credentials must not be interpreted as object absence.
        var deniedStorage = StorageOptions("hana-ci-deliberately-wrong");
        using (var deniedClient = deniedStorage.CreateClient())
        {
            var denied = await Assert.ThrowsAsync<AmazonS3Exception>(() =>
                new S3CompatibleCatalogMediaReader(deniedClient, deniedStorage)
                    .OpenReadAsync(objectKey, ct));
            Assert.Equal(HttpStatusCode.Forbidden, denied.StatusCode);
        }

        var preview = authorized;
        foreach (var token in deniedTokens)
        {
            await Assert.ThrowsAsync<UnauthorizedAccessException>(() =>
                preview.PreviewAsync(token, asset.Id, 1, limits, ct));
            await Assert.ThrowsAsync<UnauthorizedAccessException>(() =>
                authorized.ReviewAsync(token, asset.Id, Guid.NewGuid(), 1,
                    CatalogMediaReviewStates.Approved, null, ct));
        }
        Assert.Equal(0, await db.MediaReviews.CountAsync(x => x.AssetId == asset.Id, ct));
        var shown = await preview.PreviewAsync(secondAdmin.Token, asset.Id, 1, limits, ct);
        Assert.Equal(bytes, shown.Bytes);
        Assert.Equal(metadata, shown.Image.Integrity);
        Assert.Equal(admin.Id, asset.UploadedByAccountId);
        var reviewer = secondAdmin.Id;
        var reviewKey = Guid.NewGuid();
        var reviews = authorized;
        var decision = await reviews.ReviewAsync(secondAdmin.Token, asset.Id, reviewKey, 1,
            CatalogMediaReviewStates.Approved, null, ct);
        Assert.Equal(2, decision.Revision);
        Assert.Equal(reviewer, decision.ReviewerId);
        Assert.Equal(finalized, await Upload(key, bytes));
        Assert.Equal(decision, await reviews.ReviewAsync(secondAdmin.Token, asset.Id, reviewKey, 1,
            CatalogMediaReviewStates.Approved, null, ct));
        await Assert.ThrowsAsync<CatalogMediaReviewConflictException>(() =>
            reviews.ReviewAsync(admin.Token, asset.Id, reviewKey, 1,
                CatalogMediaReviewStates.Approved, null, ct));

        // A role removal and a session revocation in independent Identity
        // contexts must take effect even for an exact previously valid retry.
        await using (var independentIdentity = new HanaIdentityDbContext(identityOptions))
        {
            Assert.Equal(1, await independentIdentity.RoleAssignments
                .Where(x => x.AccountId == secondAdmin.Id && x.Role == HanaRoles.Admin)
                .ExecuteDeleteAsync(ct));
            var sessions = new AuthSessionService(independentIdentity, clock);
            Assert.True(await sessions.RevokeAsync(secondAdmin.Token, ct));
        }
        await Assert.ThrowsAsync<UnauthorizedAccessException>(() =>
            reviews.ReviewAsync(secondAdmin.Token, asset.Id, reviewKey, 1,
                CatalogMediaReviewStates.Approved, null, ct));
        Assert.Equal(1, await db.MediaReviews.CountAsync(x => x.AssetId == asset.Id, ct));
        var approved = await db.MediaAssets.AsNoTracking().SingleAsync(x => x.Id == asset.Id, ct);
        Assert.Equal(CatalogMediaReviewStates.Approved, approved.ReviewStatus);
        var current = await db.Products.AsNoTracking().SingleAsync(x => x.Id == product.Id, ct);
        Assert.Equal(asset.Id, current.PrimaryMediaAssetId);
        Assert.Equal(PublicationStates.Draft, current.State);
        await Assert.ThrowsAsync<CatalogMediaReviewConflictException>(() =>
            preview.PreviewAsync(admin.Token, asset.Id, 1, limits, ct));

        // Simulate out-of-band corruption using the disposable test root ONLY.
        // Neither the runtime uploader nor the coordinator exposes overwrite/delete.
        var pending = await Upload(Guid.NewGuid(), bytes);
        var pendingAsset = await db.MediaAssets.AsNoTracking()
            .SingleAsync(x => x.Id == pending.AssetId, ct);
        using (var input = new MemoryStream(other))
            await client.PutObjectAsync(new PutObjectRequest
            {
                BucketName = bucket, Key = pendingAsset.ObjectKey, InputStream = input,
                AutoCloseStream = false, ContentType = "image/png"
            }, ct);
        await Assert.ThrowsAsync<InvalidDataException>(() =>
            preview.PreviewAsync(admin.Token, pending.AssetId, 1, limits, ct));
        await Assert.ThrowsAsync<InvalidDataException>(() => Upload(pending.UploadKey, bytes));
        Assert.Equal(0, await db.MediaReviews.CountAsync(x => x.AssetId == pending.AssetId, ct));

        await client.DeleteObjectAsync(new DeleteObjectRequest
        {
            BucketName = bucket, Key = pendingAsset.ObjectKey
        }, ct);
        Assert.Null(await reader.OpenReadAsync(pendingAsset.ObjectKey, ct));
        await Assert.ThrowsAsync<InvalidDataException>(() => Upload(pending.UploadKey, bytes));
        Assert.Null(await reader.OpenReadAsync(pendingAsset.ObjectKey, ct));
        // A separate active admin's role removal denies all three operations
        // without relying on revocation of the bearer itself.
        await using (var independentIdentity = new HanaIdentityDbContext(identityOptions))
        {
            Assert.Equal(1, await independentIdentity.RoleAssignments
                .Where(x => x.AccountId == admin.Id && x.Role == HanaRoles.Admin)
                .ExecuteDeleteAsync(ct));
        }
        await Assert.ThrowsAsync<UnauthorizedAccessException>(() => Upload(key, bytes));
        await Assert.ThrowsAsync<UnauthorizedAccessException>(() =>
            authorized.PreviewAsync(admin.Token, pending.AssetId, 1, limits, ct));
        await Assert.ThrowsAsync<UnauthorizedAccessException>(() =>
            authorized.ReviewAsync(admin.Token, pending.AssetId, Guid.NewGuid(), 1,
                CatalogMediaReviewStates.Approved, null, ct));
        Assert.Equal(0, await db.MediaReviews.CountAsync(x => x.AssetId == pending.AssetId, ct));
        // All synthetic objects and accounts are discarded at job end.
    }
}
