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
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;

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

        // Exercise the shipping HTTP routes against the same disposable real
        // server, not a mocked storage adapter. No operational configuration.
        using var factory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Development");
            builder.ConfigureAppConfiguration((_, configuration) =>
                configuration.AddInMemoryCollection(new Dictionary<string, string?>
                {
                    ["CatalogMedia:Endpoint"] = "http://127.0.0.1:19000",
                    ["CatalogMedia:Region"] = "us-east-1",
                    ["CatalogMedia:Bucket"] = bucket,
                    ["CatalogMedia:AccessKeyId"] = "hana-ci-root",
                    ["CatalogMedia:SecretAccessKey"] = "hana-ci-only-s3-secret",
                    ["CatalogMedia:MaxWidth"] = "32",
                    ["CatalogMedia:MaxHeight"] = "32",
                    ["CatalogMedia:MaxDecodedBytes"] = "4096"
                }));
        });
        using var http = factory.CreateClient();
        var uploadPath = $"/api/v1/admin/catalog/products/{product.Id:D}/media";
        var httpKey = Guid.NewGuid();
        async Task<HttpResponseMessage> Post(HttpClient target, string path,
            string? token, Guid requestKey, HttpContent body)
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, path) { Content = body };
            if (token is not null)
                request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
            request.Headers.Add("Idempotency-Key", requestKey.ToString("D"));
            return await target.SendAsync(request, ct);
        }

        MultipartFormDataContent Form(byte[] payload, bool extra = false)
        {
            var form = new MultipartFormDataContent();
            var file = new ByteArrayContent(payload);
            file.Headers.ContentType = new MediaTypeHeaderValue("image/png");
            form.Add(file, "image", "synthetic.png");
            if (extra) form.Add(new StringContent("unexpected"), "actor");
            return form;
        }
        static StringContent Json(string body) => new(body, Encoding.UTF8, "application/json");
        async Task Expect(HttpStatusCode status, HttpClient target, string path,
            string? token, Guid requestKey, HttpContent body)
        {
            using var response = await Post(target, path, token, requestKey, body);
            Assert.Equal(status, response.StatusCode);
        }

        await Expect(HttpStatusCode.Unauthorized, http, uploadPath, null, httpKey, Form(bytes));
        await Expect(HttpStatusCode.Forbidden, http, uploadPath, seller.Token, httpKey, Form(bytes));
        await Expect(HttpStatusCode.BadRequest, http, uploadPath, admin.Token, httpKey, Form(bytes, true));
        await Expect(HttpStatusCode.BadRequest, http, uploadPath, admin.Token, httpKey, Form([1, 2, 3]));
        await Expect(HttpStatusCode.RequestEntityTooLarge, http, uploadPath, admin.Token,
            httpKey, Form(new byte[CatalogMediaIntegrity.MaxImageBytes + 1]));
        Assert.False(await db.MediaUploadIntents.AnyAsync(x => x.UploaderId == admin.Id &&
            x.UploadKey == httpKey, ct));

        using var unconfigured = factory.WithWebHostBuilder(builder =>
            builder.ConfigureAppConfiguration((_, configuration) =>
                configuration.AddInMemoryCollection(new Dictionary<string, string?>
                { ["CatalogMedia:MaxWidth"] = "" })));
        using var unavailable = unconfigured.CreateClient();
        await Expect(HttpStatusCode.ServiceUnavailable, unavailable, uploadPath,
            admin.Token, httpKey, Form(bytes));
        using var uploadResponse = await Post(http, uploadPath, admin.Token, httpKey, Form(bytes));
        Assert.Equal(HttpStatusCode.OK, uploadResponse.StatusCode);
        Assert.True(uploadResponse.Headers.CacheControl?.NoStore == true);
        using var uploadedJson = JsonDocument.Parse(await uploadResponse.Content.ReadAsStringAsync(ct));
        var uploaded = uploadedJson.RootElement;
        var httpAsset = uploaded.GetProperty("assetId").GetGuid();
        Assert.Equal(product.Id, uploaded.GetProperty("productId").GetGuid());
        Assert.Equal("PENDING_REVIEW", uploaded.GetProperty("reviewStatus").GetString());
        Assert.Equal(1, uploaded.GetProperty("revision").GetInt32());
        Assert.False(uploaded.TryGetProperty("objectKey", out _));
        Assert.False(uploaded.TryGetProperty("uploaderId", out _));
        using var replayResponse = await Post(http, uploadPath, admin.Token, httpKey, Form(bytes));
        Assert.Equal(HttpStatusCode.OK, replayResponse.StatusCode);
        using var replayJson = JsonDocument.Parse(await replayResponse.Content.ReadAsStringAsync(ct));
        Assert.Equal(httpAsset, replayJson.RootElement.GetProperty("assetId").GetGuid());
        await Expect(HttpStatusCode.Conflict, http, uploadPath, admin.Token, httpKey, Form(other));
        var previewPath = $"/api/v1/admin/catalog/media/{httpAsset:D}/preview";
        var imagePath = $"/api/v1/catalog/media/{httpAsset:D}";
        async Task<HttpResponseMessage> Get(string path, string? token = null,
            HttpClient? target = null)
        {
            using var request = new HttpRequestMessage(HttpMethod.Get, path);
            if (token is not null)
                request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
            return await (target ?? http).SendAsync(request, ct);
        }

        async Task ExpectGet(HttpStatusCode status, string path, string? token = null,
            HttpClient? target = null)
        {
            using var response = await Get(path, token, target);
            Assert.Equal(status, response.StatusCode);
        }

        async Task ExpectImage(string path, byte[] expected, string? token = null)
        {
            using var response = await Get(path, token);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            Assert.True(response.Headers.CacheControl?.NoStore == true);
            Assert.Equal("image/png", response.Content.Headers.ContentType?.MediaType);
            Assert.Equal("nosniff", Assert.Single(response.Headers.GetValues("X-Content-Type-Options")));
            Assert.Equal(expected, await response.Content.ReadAsByteArrayAsync(ct));
        }

        await ExpectGet(HttpStatusCode.Unauthorized, previewPath + "?revision=1");
        await ExpectGet(HttpStatusCode.Unauthorized, previewPath + "?revision=1", revokedAdmin.Token);
        await ExpectGet(HttpStatusCode.Forbidden, previewPath + "?revision=1", seller.Token);
        await ExpectGet(HttpStatusCode.BadRequest, previewPath, admin.Token);
        await ExpectGet(HttpStatusCode.BadRequest, previewPath + "?revision=1&revision=2", admin.Token);
        await ExpectGet(HttpStatusCode.Conflict, previewPath + "?revision=2", admin.Token);
        await ExpectGet(HttpStatusCode.ServiceUnavailable, previewPath + "?revision=1", admin.Token, unavailable);
        await ExpectGet(HttpStatusCode.NotFound, imagePath);
        await ExpectImage(previewPath + "?revision=1", bytes, admin.Token);
        Assert.False(await db.MediaReviews.AnyAsync(x => x.AssetId == httpAsset, ct));
        var httpReviewPath = $"/api/v1/admin/catalog/media/{httpAsset:D}/review";
        var httpReviewKey = Guid.NewGuid();
        const string approveBody = """{"revision":1,"decision":"APPROVED"}""";
        await Expect(HttpStatusCode.Unauthorized, http, httpReviewPath, revokedAdmin.Token,
            httpReviewKey, Json(approveBody));
        await Expect(HttpStatusCode.Forbidden, http, httpReviewPath, seller.Token,
            httpReviewKey, Json(approveBody));
        await Expect(HttpStatusCode.BadRequest, http, httpReviewPath, admin.Token,
            httpReviewKey, Json("""{"revision":1,"revision":2,"decision":"APPROVED"}"""));
        await Expect(HttpStatusCode.BadRequest, http, httpReviewPath, admin.Token,
            httpReviewKey, Json("""{"revision":1,"decision":"APPROVED","reviewerId":"fake"}"""));
        await Expect(HttpStatusCode.BadRequest, http, httpReviewPath, admin.Token,
            httpReviewKey, Json("""{"revision":1,"decision":"REJECTED"}"""));
        await Expect(HttpStatusCode.RequestEntityTooLarge, http, httpReviewPath, admin.Token,
            httpReviewKey, Json(new string(' ', 4097)));
        Assert.False(await db.MediaReviews.AnyAsync(x => x.AssetId == httpAsset, ct));
        await Expect(HttpStatusCode.Conflict, http, httpReviewPath, admin.Token,
            httpReviewKey, Json("""{"revision":2,"decision":"APPROVED"}"""));
        using var reviewed = await Post(http, httpReviewPath, admin.Token, httpReviewKey, Json(approveBody));
        Assert.Equal(HttpStatusCode.OK, reviewed.StatusCode);
        using var reviewJson = JsonDocument.Parse(await reviewed.Content.ReadAsStringAsync(ct));
        Assert.Equal(2, reviewJson.RootElement.GetProperty("revision").GetInt32());
        Assert.Equal("APPROVED", reviewJson.RootElement.GetProperty("reviewStatus").GetString());
        Assert.False(reviewJson.RootElement.TryGetProperty("imageUrl", out _));
        await Expect(HttpStatusCode.OK, http, httpReviewPath, admin.Token, httpReviewKey, Json(approveBody));
        Assert.Equal(1, await db.MediaReviews.CountAsync(x => x.AssetId == httpAsset, ct));
        Assert.Equal(admin.Id, (await db.MediaReviews.AsNoTracking()
            .SingleAsync(x => x.AssetId == httpAsset, ct)).ReviewedByAccountId);
        var httpCurrent = await db.Products.AsNoTracking().SingleAsync(x => x.Id == product.Id, ct);
        Assert.Equal(httpAsset, httpCurrent.PrimaryMediaAssetId);
        Assert.Equal(PublicationStates.Draft, httpCurrent.State);
        using var publicImage = await http.GetAsync($"/api/v1/catalog/media/{httpAsset:D}", ct);
        Assert.Equal(HttpStatusCode.NotFound, publicImage.StatusCode);

        var catalogDetailPath = $"/api/v1/catalog/products/{product.Id:D}";
        var catalogListPath = $"/api/v1/catalog/products?categoryId={category.Id:D}";
        async Task ExpectCatalogImage(string? expected, HttpClient? target = null)
        {
            using var detail = await Get(catalogDetailPath, target: target);
            Assert.Equal(HttpStatusCode.OK, detail.StatusCode);
            using var detailJson = JsonDocument.Parse(await detail.Content.ReadAsStringAsync(ct));
            using var listing = await Get(catalogListPath, target: target);
            Assert.Equal(HttpStatusCode.OK, listing.StatusCode);
            using var listJson = JsonDocument.Parse(await listing.Content.ReadAsStringAsync(ct));
            var items = listJson.RootElement.GetProperty("items").EnumerateArray();
            var listed = Assert.Single(items, x => x.GetProperty("id").GetGuid() == product.Id);
            foreach (var item in new[] { detailJson.RootElement, listed })
            {
                Assert.Equal(expected, item.GetProperty("imageUrl").GetString());
                Assert.False(item.TryGetProperty("objectKey", out _));
                Assert.False(item.TryGetProperty("primaryMediaAssetId", out _));
                Assert.False(item.TryGetProperty("imageAssetId", out _));
                Assert.False(item.TryGetProperty("contentSha256", out _));
                Assert.False(item.TryGetProperty("uploaderId", out _));
            }
        }

        await ExpectGet(HttpStatusCode.NotFound, catalogDetailPath);
        await ExpectGet(HttpStatusCode.Conflict, previewPath + "?revision=1", admin.Token);

        // Explicit synthetic operator publication fixtures. Media review itself
        // does not change publication. Both product AND category must be public.
        await db.Products.Where(x => x.Id == product.Id).ExecuteUpdateAsync(
            s => s.SetProperty(x => x.State, PublicationStates.Published), ct);
        await ExpectGet(HttpStatusCode.NotFound, imagePath);
        await db.Categories.Where(x => x.Id == category.Id).ExecuteUpdateAsync(
            s => s.SetProperty(x => x.State, PublicationStates.Published), ct);
        await ExpectCatalogImage(imagePath);
        // Catalog projection is database metadata, independent of storage readiness.
        await ExpectCatalogImage(imagePath, unavailable);
        await ExpectImage(imagePath, bytes);
        await ExpectGet(HttpStatusCode.ServiceUnavailable, imagePath, target: unavailable);
        await ExpectGet(HttpStatusCode.NotFound, $"/api/v1/catalog/media/{asset.Id:D}");

        // A new pending or rejected image cannot be served even for a
        // published product. Approving a new image changes only the primary.
        var replacement = await Upload(Guid.NewGuid(), other);
        var replacementPath = $"/api/v1/catalog/media/{replacement.AssetId:D}";
        await ExpectGet(HttpStatusCode.NotFound, replacementPath);
        var rejected = await Upload(Guid.NewGuid(), bytes);
        await authorized.ReviewAsync(admin.Token, rejected.AssetId, Guid.NewGuid(), 1,
            CatalogMediaReviewStates.Rejected, "synthetic rejection", ct);
        await ExpectGet(HttpStatusCode.NotFound, $"/api/v1/catalog/media/{rejected.AssetId:D}");
        await ExpectImage(imagePath, bytes);
        await ExpectCatalogImage(imagePath);
        await authorized.ReviewAsync(admin.Token, replacement.AssetId, Guid.NewGuid(), 1,
            CatalogMediaReviewStates.Approved, null, ct);
        await ExpectGet(HttpStatusCode.NotFound, imagePath);
        await ExpectImage(replacementPath, other);

        await ExpectCatalogImage(replacementPath);
        // A published product without a selected image remains visible.
        await db.Products.Where(x => x.Id == product.Id).ExecuteUpdateAsync(
            s => s.SetProperty(x => x.PrimaryMediaAssetId, (Guid?)null), ct);
        await ExpectCatalogImage(null);
        await ExpectGet(HttpStatusCode.NotFound, replacementPath);
        await db.Products.Where(x => x.Id == product.Id).ExecuteUpdateAsync(
            s => s.SetProperty(x => x.PrimaryMediaAssetId, replacement.AssetId), ct);
        await ExpectCatalogImage(replacementPath);

        // Tampering with the selected public object must fail closed rather
        // than leak altered bytes or silently select another image.
        var replacementAsset = await db.MediaAssets.AsNoTracking()
            .SingleAsync(x => x.Id == replacement.AssetId, ct);
        using (var input = new MemoryStream(bytes))
            await client.PutObjectAsync(new PutObjectRequest
            {
                BucketName = bucket, Key = replacementAsset.ObjectKey, InputStream = input,
                AutoCloseStream = false, ContentType = "image/png"
            }, ct);
        await ExpectGet(HttpStatusCode.ServiceUnavailable, replacementPath);
        await client.DeleteObjectAsync(new DeleteObjectRequest
        {
            BucketName = bucket, Key = replacementAsset.ObjectKey
        }, ct);
        await ExpectGet(HttpStatusCode.ServiceUnavailable, replacementPath);
        await db.Products.Where(x => x.Id == product.Id).ExecuteUpdateAsync(
            s => s.SetProperty(x => x.State, PublicationStates.Draft), ct);
        await ExpectGet(HttpStatusCode.NotFound, replacementPath);
        await ExpectGet(HttpStatusCode.NotFound, catalogDetailPath);
        using (var listing = await Get(catalogListPath))
        {
            Assert.Equal(HttpStatusCode.OK, listing.StatusCode);
            using var listJson = JsonDocument.Parse(await listing.Content.ReadAsStringAsync(ct));
            Assert.DoesNotContain(listJson.RootElement.GetProperty("items").EnumerateArray(),
                x => x.GetProperty("id").GetGuid() == product.Id);
        }
        await db.Categories.Where(x => x.Id == category.Id).ExecuteUpdateAsync(
            s => s.SetProperty(x => x.State, PublicationStates.Draft), ct);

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
        await Expect(HttpStatusCode.Forbidden, http, uploadPath, admin.Token, httpKey, Form(bytes));
        await Expect(HttpStatusCode.Forbidden, http, httpReviewPath, admin.Token,
            httpReviewKey, Json(approveBody));
        await ExpectGet(HttpStatusCode.Forbidden,
            $"/api/v1/admin/catalog/media/{pending.AssetId:D}/preview?revision=1", admin.Token);
        // All synthetic objects and accounts are discarded at job end.
    }
}
