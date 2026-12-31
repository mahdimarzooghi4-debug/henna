using Hana.Infrastructure.Identity;
using Hana.Infrastructure.Seller;
using Microsoft.EntityFrameworkCore;

namespace Hana.Api;

internal static class SellerAccessEndpoints
{
    internal static void MapSellerAccess(
        this WebApplication app,
        bool hasDatabase,
        bool commerceConfigured)
    {
        app.MapGet("/api/v1/seller/access", async (
            HttpContext context,
            IServiceProvider services,
            CancellationToken cancellationToken) =>
        {
            context.Response.Headers.CacheControl = "no-store";
            if (!context.Request.IsHttps && !app.Environment.IsDevelopment())
                return Results.StatusCode(
                    StatusCodes.Status503ServiceUnavailable);

            var token = BearerToken(context);
            if (token is null) return Results.Unauthorized();
            if (!hasDatabase)
                return Results.StatusCode(
                    StatusCodes.Status503ServiceUnavailable);

            try
            {
                var sessions =
                    services.GetRequiredService<AuthSessionService>();
                var accountId = await sessions.ResolveAccountAsync(
                    token, cancellationToken);
                if (accountId is null) return Results.Unauthorized();

                var roles =
                    services.GetRequiredService<RoleAuthorizationService>();
                if (!await roles.HasRoleAsync(
                    accountId.Value, HanaRoles.Seller,
                    cancellationToken))
                    return Results.StatusCode(
                        StatusCodes.Status403Forbidden);

                var db =
                    services.GetRequiredService<HanaSellerDbContext>();
                if (await db.SellerSuspensions.AsNoTracking().AnyAsync(
                    x => x.ApplicationAccountId == accountId.Value &&
                        x.RestoredAtUtc == null,
                    cancellationToken))
                    return Results.StatusCode(
                        StatusCodes.Status403Forbidden);
                var activation = await db.RegistrationDrafts
                    .AsNoTracking()
                    .Where(x =>
                        x.AccountId == accountId.Value &&
                        x.Status == "SUBMITTED" &&
                        x.ReviewStatus == "APPROVED" &&
                        x.ActivatedAtUtc != null)
                    .Select(x => new
                    {
                        x.TrackingCode,
                        x.ActivatedAtUtc,
                        x.StoreName,
                        x.BusinessName,
                        x.OwnerName,
                        x.ApplicantType,
                        x.LegalRepresentativeName,
                        x.OfferingType,
                        x.ActivityProvinceId,
                        x.ActivityCityId
                    })
                    .SingleOrDefaultAsync(cancellationToken);

                if (activation is null)
                    return Results.StatusCode(
                        StatusCodes.Status403Forbidden);

                // Identity comes from the reviewed registration owned by this
                // authenticated seller. Never use a sample account name.
                var person=activation.ApplicantType=="LEGAL"?activation.LegalRepresentativeName:activation.OwnerName;
                var displayName=string.IsNullOrWhiteSpace(person)||person.Length>120||person.Any(char.IsControl)?null:person.Trim();
                var jobTitle=activation.ApplicantType=="LEGAL"?"نماینده فروشگاه":"مدیر فروشگاه";
                return Results.Ok(new
                {
                    displayName,
                    jobTitle,
                    sellerAccess = true,
                    sellerPanelEnabled = true,
                    activation.TrackingCode,
                    activation.ActivatedAtUtc,
                    activation.StoreName,
                    activation.BusinessName,
                    activation.OfferingType,
                    activation.ActivityProvinceId,
                    activation.ActivityCityId,
                    capabilities = new
                    {
                        dashboard = true,
                        orders = commerceConfigured,
                        listings = commerceConfigured,
                        serviceListings = commerceConfigured &&
                            activation.OfferingType is "SERVICE" or "BOTH",
                        inventory = commerceConfigured &&
                            activation.OfferingType is "GOOD" or "BOTH",
                        pricing = commerceConfigured,
                        settlements = commerceConfigured,
                        reports = commerceConfigured
                    }
                });
            }
            catch (Exception) when (
                !cancellationToken.IsCancellationRequested)
            {
                return Results.StatusCode(
                    StatusCodes.Status503ServiceUnavailable);
            }
        })
        .WithName("GetSellerAccess")
        .WithTags("Seller");
    }

    private static string? BearerToken(HttpContext context)
    {
        var header = context.Request.Headers.Authorization.ToString();
        if (!header.StartsWith("Bearer ",
            StringComparison.OrdinalIgnoreCase))
            return null;
        var token = header[7..];
        return SessionTokenCodec.TryComputeDigest(token, out _)
            ? token
            : null;
    }
}
