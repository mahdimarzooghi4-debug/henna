using Hana.Infrastructure.Catalog;
using Hana.Infrastructure.Commerce;
using Hana.Infrastructure.Identity;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.EntityFrameworkCore;
using Microsoft.Net.Http.Headers;
using System.Text.Json;

namespace Hana.Api;

/// <summary>Catalog 006 HTTP admission for private operations and controlled public reads.</summary>
internal static class CatalogMediaAdminEndpoints
{
    private const int MaxMultipartBytes = CatalogMediaIntegrity.MaxImageBytes + 64 * 1024;
    private const int MaxReviewBytes = 4096;

    internal static void MapCatalogMediaAdmin(this WebApplication app, bool hasDatabase)
    {
        app.MapPost("/api/v1/admin/catalog/products/{productId:guid}/media",
            (Guid productId, HttpContext context, CancellationToken ct) =>
                UploadAsync(productId, context, hasDatabase, ct))
            .WithName("UploadCatalogProductMedia").WithTags("Admin")
            .Accepts<IFormFile>("multipart/form-data");
        app.MapPost("/api/v1/admin/catalog/media/{assetId:guid}/review",
            (Guid assetId, HttpContext context, CancellationToken ct) =>
                ReviewAsync(assetId, context, hasDatabase, ct))
            .WithName("ReviewCatalogMedia").WithTags("Admin")
            .Accepts<ReviewInput>("application/json");
        app.MapGet("/api/v1/admin/catalog/media/{assetId:guid}/preview",
            (Guid assetId, HttpContext context, CancellationToken ct) =>
                PreviewAsync(assetId, context, hasDatabase, ct))
            .WithName("PreviewCatalogMedia").WithTags("Admin")
            .Produces(StatusCodes.Status200OK, contentType: "image/png",
                additionalContentTypes: ["image/jpeg", "image/webp"]);
        app.MapGet("/api/v1/catalog/media/{assetId:guid}",
            (Guid assetId, HttpContext context, CancellationToken ct) =>
                PublicReadAsync(assetId, context, hasDatabase, ct))
            .WithName("GetApprovedCatalogMedia").WithTags("Catalog")
            .Produces(StatusCodes.Status200OK, contentType: "image/png",
                additionalContentTypes: ["image/jpeg", "image/webp"]);
    }

    private static async Task<IResult> PreviewAsync(Guid assetId, HttpContext context,
        bool hasDatabase, CancellationToken ct)
    {
        try
        {
            var admission = await AdmitAsync(context, hasDatabase, ct);
            if (admission.Error is not null) return admission.Error;
            if (assetId == Guid.Empty) return Results.NotFound();
            var query = context.Request.Query;
            if (query.Count != 1 || !query.TryGetValue("revision", out var revisions) ||
                revisions.Count != 1 || !int.TryParse(revisions[0], out var revision) ||
                revision < 1)
                return Results.BadRequest();

            var configuration = context.RequestServices.GetRequiredService<IConfiguration>();
            var storage = LoadStorage(context, configuration);
            var limits = LoadLimits(configuration);
            if (storage is null || limits is null) return Unavailable();
            var db = context.RequestServices.GetRequiredService<HanaCatalogDbContext>();
            if (!await db.MediaAssets.AsNoTracking().AnyAsync(x => x.Id == assetId, ct))
                return Results.NotFound();
            using var client = storage.CreateClient();
            var service = new CatalogMediaAdminService(db, admission.Roles!, client, storage,admission.Sessions,admission.CatalogEditor);
            var result = await service.PreviewAsync(admission.Token, assetId, revision, limits, ct);
            return ImageResponse(context, result.Bytes, result.Image.Integrity.ContentType);
        }
        catch (UnauthorizedAccessException) { return Results.StatusCode(403); }
        catch (CatalogMediaReviewConflictException) { return Results.Conflict(); }
        catch (Exception) when (!ct.IsCancellationRequested) { return Unavailable(); }
    }

    // Shared database visibility predicate; neither this query nor an image URL
    // is a guarantee of current storage availability or permission at delivery.
    internal static IQueryable<CatalogMediaAssetRecord> VisibleAssets(HanaCatalogDbContext db) =>
        db.MediaAssets.AsNoTracking().Where(a =>
            a.ReviewStatus == CatalogMediaReviewStates.Approved &&
            a.Product.PrimaryMediaAssetId == a.Id &&
            a.Product.State == PublicationStates.Published &&
            a.Product.Category.State == PublicationStates.Published &&
            db.MediaReviews.Any(r => r.AssetId == a.Id &&
                r.ExpectedRevision == a.Revision - 1 && r.Decision == a.ReviewStatus &&
                r.ReviewedByAccountId == a.ReviewedByAccountId &&
                r.ReviewedAtUtc == a.ReviewedAtUtc && r.Reason == a.ReviewReason));

    private static async Task<IResult> PublicReadAsync(Guid assetId, HttpContext context,
        bool hasDatabase, CancellationToken ct)
    {
        context.Response.Headers.CacheControl = "no-store";
        context.Response.Headers["X-Content-Type-Options"] = "nosniff";
        if (assetId == Guid.Empty) return Results.NotFound();
        if (context.Request.Query.Count != 0) return Results.BadRequest();
        if (!hasDatabase) return Unavailable();
        try
        {
            var db = context.RequestServices.GetRequiredService<HanaCatalogDbContext>();
            var asset = await VisibleAssets(db).SingleOrDefaultAsync(a => a.Id == assetId, ct);
            if (asset is null) return Results.NotFound();
            var configuration = context.RequestServices.GetRequiredService<IConfiguration>();
            var storage = LoadStorage(context, configuration);
            var limits = LoadLimits(configuration);
            if (storage is null || limits is null) return Unavailable();
            var intent = await db.MediaUploadIntents.AsNoTracking().SingleOrDefaultAsync(i =>
                i.UploaderId == asset.UploadedByAccountId &&
                i.UploadKey == asset.UploadIdempotencyKey, ct);
            if (intent is null || intent.ProductId != asset.ProductId ||
                intent.ObjectKey != asset.ObjectKey || intent.ContentType != asset.ContentType ||
                intent.ContentSha256 != asset.ContentSha256 || intent.LengthBytes != asset.LengthBytes ||
                intent.Width < 1 || intent.Height < 1 ||
                intent.Width > limits.MaxWidth || intent.Height > limits.MaxHeight ||
                (long)intent.Width * intent.Height > limits.MaxDecodedBytes / 4L)
                return Unavailable();

            using var client = storage.CreateClient();
            var bytes = await new CatalogMediaVerifiedReader(
                new S3CompatibleCatalogMediaReader(client, storage)).ReadAsync(asset, ct);
            if (bytes is null) return Unavailable();
            var image = CatalogImageDecodeValidator.Validate(bytes, limits);
            if (image.Width != intent.Width || image.Height != intent.Height)
                return Unavailable();

            // Do not deliver a stale image after an observed publication or
            // primary-selection change during storage I/O. This is a last
            // observation, not a lock held until the response is delivered.
            var stillVisible = await VisibleAssets(db).AnyAsync(a =>
                a.Id == asset.Id && a.ProductId == asset.ProductId &&
                a.Revision == asset.Revision && a.ObjectKey == asset.ObjectKey &&
                a.ContentSha256 == asset.ContentSha256 && a.ContentType == asset.ContentType &&
                a.LengthBytes == asset.LengthBytes && a.UploadedByAccountId == asset.UploadedByAccountId &&
                a.UploadIdempotencyKey == asset.UploadIdempotencyKey, ct);
            if (!stillVisible) return Results.NotFound();
            ct.ThrowIfCancellationRequested();
            return ImageResponse(context, bytes, image.Integrity.ContentType);
        }
        catch (Exception) when (!ct.IsCancellationRequested) { return Unavailable(); }
    }

    private static IResult ImageResponse(HttpContext context, byte[] bytes, string contentType)
    {
        context.Response.Headers["Content-Security-Policy"] = "default-src 'none'; sandbox";
        context.Response.Headers["X-Content-Type-Options"] = "nosniff";
        return Results.File(bytes, contentType, enableRangeProcessing: false);
    }

    private static async Task<IResult> UploadAsync(Guid productId, HttpContext context,
        bool hasDatabase, CancellationToken ct)
    {
        try
        {
            var admission = await AdmitAsync(context, hasDatabase, ct);
            if (admission.Error is not null) return admission.Error;
            var request = context.Request;
            if (productId == Guid.Empty) return Results.NotFound();
            if (request.Query.Count != 0 || !TryKey(request, out var key))
                return Results.BadRequest();
            if (!MediaTypeHeaderValue.TryParse(request.ContentType, out var type) ||
                !string.Equals(type.MediaType.Value, "multipart/form-data",
                    StringComparison.OrdinalIgnoreCase))
                return Results.StatusCode(415);
            var boundary = HeaderUtilities.RemoveQuotes(type.Boundary).Value;
            if (string.IsNullOrWhiteSpace(boundary) || boundary.Length > 128)
                return Results.BadRequest();

            var configuration = context.RequestServices.GetRequiredService<IConfiguration>();
            var storage = LoadStorage(context, configuration);
            var limits = LoadLimits(configuration);
            if (storage is null || limits is null) return Unavailable();
            var db = context.RequestServices.GetRequiredService<HanaCatalogDbContext>();
            if (!await db.Products.AsNoTracking().AnyAsync(x => x.Id == productId, ct))
                return Results.NotFound();

            byte[] bytes;
            try
            {
                var body = await ReadBoundedAsync(request, MaxMultipartBytes, ct);
                using var buffer = new MemoryStream(body, writable: false);
                var reader = new MultipartReader(boundary, buffer)
                {
                    HeadersCountLimit = 16, HeadersLengthLimit = 16 * 1024,
                    BodyLengthLimit = MaxMultipartBytes
                };
                var section = await reader.ReadNextSectionAsync(ct);
                if (section is null ||
                    !ContentDispositionHeaderValue.TryParse(section.ContentDisposition,
                        out var disposition) ||
                    !string.Equals(disposition.DispositionType.Value, "form-data",
                        StringComparison.OrdinalIgnoreCase) ||
                    HeaderUtilities.RemoveQuotes(disposition.Name).Value != "image" ||
                    (!disposition.FileName.HasValue && !disposition.FileNameStar.HasValue))
                    return Results.BadRequest();
                bytes = await ReadBoundedAsync(section.Body, CatalogMediaIntegrity.MaxImageBytes, ct);
                if (await reader.ReadNextSectionAsync(ct) is not null)
                    return Results.BadRequest();
                _ = CatalogImageDecodeValidator.Validate(bytes, limits);
            }
            catch (BodyTooLargeException) { return Results.StatusCode(413); }
            catch (InvalidDataException) { return Results.BadRequest(); }
            catch (IOException) when (!ct.IsCancellationRequested) { return Results.BadRequest(); }

            using var client = storage.CreateClient();
            var service = new CatalogMediaAdminService(db, admission.Roles!, client, storage,admission.Sessions,admission.CatalogEditor);
            using var input = new MemoryStream(bytes, writable: false);
            var receipt = await service.UploadAsync(admission.Token, productId, key,
                input, bytes.Length, limits, ct);
            var asset = await db.MediaAssets.AsNoTracking()
                .SingleAsync(x => x.Id == receipt.AssetId, ct);
            return Results.Ok(new
            {
                assetId = asset.Id, asset.ProductId, asset.Revision,
                reviewStatus = asset.ReviewStatus, sha256 = asset.ContentSha256,
                lengthBytes = asset.LengthBytes
            });
        }
        catch (UnauthorizedAccessException) { return Results.StatusCode(403); }
        catch (CatalogMediaUploadConflictException) { return Results.Conflict(); }
        catch (Exception) when (!ct.IsCancellationRequested) { return Unavailable(); }
    }

    private static async Task<IResult> ReviewAsync(Guid assetId, HttpContext context,
        bool hasDatabase, CancellationToken ct)
    {
        try
        {
            var admission = await AdmitAsync(context, hasDatabase, ct);
            if (admission.Error is not null) return admission.Error;
            var request = context.Request;
            if (assetId == Guid.Empty) return Results.NotFound();
            if (request.Query.Count != 0 || !TryKey(request, out var key))
                return Results.BadRequest();
            if (!MediaTypeHeaderValue.TryParse(request.ContentType, out var type) ||
                !string.Equals(type.MediaType.Value, "application/json",
                    StringComparison.OrdinalIgnoreCase))
                return Results.StatusCode(415);

            ReviewInput input;
            try
            {
                var bytes = await ReadBoundedAsync(request, MaxReviewBytes, ct);
                using var json = JsonDocument.Parse(bytes,
                    new JsonDocumentOptions { MaxDepth = 4 });
                if (json.RootElement.ValueKind != JsonValueKind.Object)
                    return Results.BadRequest();
                var seen = new HashSet<string>(StringComparer.Ordinal);
                foreach (var field in json.RootElement.EnumerateObject())
                    if (!seen.Add(field.Name) || field.Name is not ("revision" or "decision" or "reason"))
                        return Results.BadRequest();
                if (!json.RootElement.TryGetProperty("revision", out var revision) ||
                    revision.ValueKind != JsonValueKind.Number || !revision.TryGetInt32(out var rev) ||
                    !json.RootElement.TryGetProperty("decision", out var decision) ||
                    decision.ValueKind != JsonValueKind.String)
                    return Results.BadRequest();
                string? reason = null;
                if (json.RootElement.TryGetProperty("reason", out var value))
                {
                    if (value.ValueKind is not (JsonValueKind.String or JsonValueKind.Null))
                        return Results.BadRequest();
                    reason = value.GetString();
                }
                input = new(rev, decision.GetString()!, reason);
                if (rev < 1 || rev == int.MaxValue ||
                    input.Decision is not ("APPROVED" or "REJECTED") ||
                    reason?.Length > 1000 || reason?.Contains('\0') == true ||
                    (input.Decision == "REJECTED" && string.IsNullOrWhiteSpace(reason)))
                    return Results.BadRequest();
            }
            catch (BodyTooLargeException) { return Results.StatusCode(413); }
            catch (JsonException) { return Results.BadRequest(); }
            catch (InvalidDataException) { return Results.BadRequest(); }
            catch (IOException) when (!ct.IsCancellationRequested) { return Results.BadRequest(); }

            var configuration = context.RequestServices.GetRequiredService<IConfiguration>();
            var storage = LoadStorage(context, configuration);
            if (storage is null) return Unavailable();
            var db = context.RequestServices.GetRequiredService<HanaCatalogDbContext>();
            if (!await db.MediaAssets.AsNoTracking().AnyAsync(x => x.Id == assetId, ct))
                return Results.NotFound();
            using var client = storage.CreateClient();
            var service = new CatalogMediaAdminService(db, admission.Roles!, client, storage,admission.Sessions,admission.CatalogEditor);
            var result = await service.ReviewAsync(admission.Token, assetId, key,
                input.Revision, input.Decision, input.Reason, ct);
            var asset = await db.MediaAssets.AsNoTracking().SingleAsync(x => x.Id == assetId, ct);
            return Results.Ok(new
            {
                assetId = result.AssetId, asset.ProductId, result.Revision,
                reviewStatus = result.Decision, result.ReviewedAtUtc
            });
        }
        catch (UnauthorizedAccessException) { return Results.StatusCode(403); }
        catch (CatalogMediaReviewConflictException) { return Results.Conflict(); }
        catch (Exception) when (!ct.IsCancellationRequested) { return Unavailable(); }
    }

    private sealed record ReviewInput(int Revision, string Decision, string? Reason);

    private sealed record Admission(string? Token, RoleAuthorizationService? Roles, IResult? Error,AuthSessionService? Sessions=null,Func<Guid,CancellationToken,Task<bool>>? CatalogEditor=null);

    private static async Task<Admission> AdmitAsync(HttpContext context, bool hasDatabase,
        CancellationToken ct)
    {
        context.Response.Headers.CacheControl = "no-store";
        context.Response.Headers["X-Content-Type-Options"] = "nosniff";
        if (!context.Request.IsHttps &&
            !context.RequestServices.GetRequiredService<IWebHostEnvironment>().IsDevelopment())
            return new(null, null, Unavailable());
        var values = context.Request.Headers.Authorization;
        var header = values.Count == 1 ? values[0] : null;
        if (header is null || !header.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase) ||
            !SessionTokenCodec.TryComputeDigest(header[7..], out _))
            return new(null, null, Results.Unauthorized());
        if (!hasDatabase) return new(null, null, Unavailable());
        var token = header[7..];
        var services = context.RequestServices;
        var sessions = services.GetRequiredService<AuthSessionService>();
        var id = await sessions.ResolveAccountAsync(token, ct);
        if (id is null || id == Guid.Empty) return new(null, null, Results.Unauthorized());
        var expectedActor=context.Request.Headers["X-Hana-Expected-Actor"];
        if(expectedActor.Count>0&&(expectedActor.Count!=1||!Guid.TryParse(expectedActor[0],out var expected)||expected!=id.Value))
            return new(null,null,Results.StatusCode(403));
        var roles = services.GetRequiredService<RoleAuthorizationService>();
        var admin=await roles.HasRoleAsync(id.Value,HanaRoles.Admin,ct);
        // Only the explicitly appointed operations manager may additionally
        // review or upload reference media. No general support/operations grant.
        Func<Guid,CancellationToken,Task<bool>>? editor=null;
        if(!admin){
            var commerce=services.GetService<CommerceService>();
            if(commerce is null||!await commerce.MayManageReferenceCatalogAsync(id.Value,ct))return new(null,null,Results.StatusCode(403));
            editor=commerce.MayManageReferenceCatalogAsync;
        }
        return new(token,roles,null,sessions,editor);
    }

    private static CatalogMediaStorageOptions? LoadStorage(HttpContext context,
        IConfiguration configuration) => CatalogMediaStorageOptions.Load(configuration,
            allowHttp: context.RequestServices.GetRequiredService<IWebHostEnvironment>().IsDevelopment());

    private static CatalogImageDecodeLimits? LoadLimits(IConfiguration configuration)
    {
        if (!int.TryParse(configuration["CatalogMedia:MaxWidth"], out var w) ||
            !int.TryParse(configuration["CatalogMedia:MaxHeight"], out var h) ||
            !int.TryParse(configuration["CatalogMedia:MaxDecodedBytes"], out var b) ||
            w < 1 || h < 1 || b < 4 || b > Array.MaxLength)
            return null;
        return new(w, h, b);
    }

    private static bool TryKey(HttpRequest request, out Guid key)
    {
        key = Guid.Empty;
        var values = request.Headers["Idempotency-Key"];
        return values.Count == 1 && Guid.TryParse(values[0], out key) && key != Guid.Empty;
    }

    private sealed class BodyTooLargeException : Exception { }

    private static async Task<byte[]> ReadBoundedAsync(HttpRequest request, int max,
        CancellationToken ct)
    {
        if (request.ContentLength > max) throw new BodyTooLargeException();
        var bytes = await ReadBoundedAsync(request.Body, max, ct);
        if (request.ContentLength is long declared && declared != bytes.Length)
            throw new InvalidDataException("Body length mismatch.");
        return bytes;
    }

    private static async Task<byte[]> ReadBoundedAsync(Stream source, int max,
        CancellationToken ct)
    {
        using var buffer = new MemoryStream();
        var chunk = new byte[8192];
        while (true)
        {
            var count = await source.ReadAsync(chunk.AsMemory(0,
                Math.Min(chunk.Length, max - (int)buffer.Length + 1)), ct);
            if (count == 0) break;
            if (buffer.Length + count > max) throw new BodyTooLargeException();
            buffer.Write(chunk, 0, count);
        }
        if (buffer.Length == 0) throw new InvalidDataException("Empty body.");
        return buffer.ToArray();
    }

    private static IResult Unavailable() => Results.StatusCode(503);
}
