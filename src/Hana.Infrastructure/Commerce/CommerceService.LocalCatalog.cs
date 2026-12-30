using System.Text.Json;
using Hana.Infrastructure.Catalog;
using Microsoft.EntityFrameworkCore;

namespace Hana.Infrastructure.Commerce;

public sealed partial class CommerceService
{
    // Private local catalog, not a public location/offer oracle. The address
    // must be a saved address owned by the authenticated buyer.
    public async Task<object> LocalCatalogAsync(Guid actor, Guid addressId, Guid? categoryId,
        string? search, long? minRial, long? maxRial, bool inStock, string? sort,
        int page, CancellationToken ct)
    {
        if (addressId == Guid.Empty || categoryId == Guid.Empty || page is < 1 or > 10000 ||
            search?.Trim().Length > 80 || search?.Any(char.IsControl) == true ||
            minRial is < 0 or > 9007199254740991L || maxRial is < 0 or > 9007199254740991L ||
            minRial > maxRial || sort is not (null or "name" or "cheapest" or "expensive"))
            throw new ArgumentException("Local catalog query.");
        var address = await ActiveOwnedAddress(actor, addressId, ct);
        var active = await AcceptingSellers(ct);
        var stores = await LocalSellerDb.RegistrationDrafts.AsNoTracking()
            .Where(s => active.Contains(s.AccountId) && s.ActivityCityId == address.CityId &&
                (s.OfferingType == "GOOD" || s.OfferingType == "BOTH"))
            .ToListAsync(ct);
        var local = stores.Where(s => NearbyDistance(address, s) != null)
            .Select(s => s.AccountId).ToArray();
        // Limit this near-term read model rather than silently truncating the
        // sorted/filter result. The indexed projection can replace it later.
        var rows = await LocalCommerceDb.Documents.AsNoTracking()
            .Where(d => d.Kind == "OFFER" && local.Contains(d.OwnerId) &&
                EF.Functions.JsonContains(d.Body, "{\"Published\":true}"))
            .OrderBy(d => d.Id).Take(20001).ToListAsync(ct);
        if (rows.Count > 20000) throw new CommerceConflict("LOCAL_CATALOG_CAPACITY");
        var offers = rows.Select(d => {
            var o = JsonSerializer.Deserialize<Offer>(d.Body);
            if (o is null || o.Id != d.Id || o.SellerId != d.OwnerId ||
                !o.Published || o.PriceRial <= 0 || o.PriceRial > 9007199254740991L || o.Stock < 0)
                throw new InvalidOperationException("Invalid local offer.");
            return o;
        }).Where(o => (!inStock || o.Stock > 0) &&
            (minRial == null || o.PriceRial >= minRial) &&
            (maxRial == null || o.PriceRial <= maxRial)).ToList();
        var ids = offers.Select(o => o.ProductId).Distinct().ToArray();
        var query = LocalCatalogDb.Products.AsNoTracking().Where(p => ids.Contains(p.Id) &&
            p.State == PublicationStates.Published && p.Kind == CatalogProductKinds.Good &&
            p.Category.State == PublicationStates.Published);
        if (categoryId is { } category) query = query.Where(p => p.CategoryId == category);
        var term = search?.Trim();
        if (!string.IsNullOrWhiteSpace(term)) {
            var pattern = "%" + term.Replace("\\", "\\\\").Replace("%", "\\%").Replace("_", "\\_") + "%";
            query = query.Where(p => EF.Functions.ILike(p.Name, pattern, "\\") || p.Brand != null && EF.Functions.ILike(p.Brand, pattern, "\\") || p.Barcode != null && EF.Functions.ILike(p.Barcode, pattern, "\\"));
        }
        var visibleAssets = LocalCatalogDb.MediaAssets.AsNoTracking().Where(a =>
            a.ReviewStatus == CatalogMediaReviewStates.Approved &&
            a.Product.PrimaryMediaAssetId == a.Id &&
            a.Product.State == PublicationStates.Published &&
            a.Product.Category.State == PublicationStates.Published &&
            LocalCatalogDb.MediaReviews.Any(r => r.AssetId == a.Id &&
                r.ExpectedRevision == a.Revision - 1 && r.Decision == a.ReviewStatus &&
                r.ReviewedByAccountId == a.ReviewedByAccountId &&
                r.ReviewedAtUtc == a.ReviewedAtUtc && r.Reason == a.ReviewReason));
        var published = await query.Select(p => new {p.Id,p.CategoryId,p.Name,p.Kind,p.Description,
            assetId = visibleAssets.Where(a => a.ProductId == p.Id).Select(a => (Guid?)a.Id).SingleOrDefault()})
            .ToListAsync(ct);
        var byProduct = offers.GroupBy(x => (x.ProductId, x.CategoryId))
            .ToDictionary(g => g.Key, g => g.OrderByDescending(o => o.Stock > 0)
                .ThenBy(o => o.PriceRial).ThenBy(o => o.Id).First());
        var results = published.Where(p => byProduct.ContainsKey((p.Id,p.CategoryId)))
            .Select(p => {
                var offer = byProduct[(p.Id,p.CategoryId)];
                return new { p.Id, p.CategoryId, p.Name, p.Kind, p.Description,
                    priceRial = offer.PriceRial, inStock = offer.Stock > 0,
                    imageUrl = p.assetId is { } asset ? $"/api/v1/catalog/media/{asset:D}" : null };
            }).ToArray();
        var sorted = sort switch {
            "cheapest" => results.OrderBy(p => p.priceRial).ThenBy(p => p.Id),
            "expensive" => results.OrderByDescending(p => p.priceRial).ThenBy(p => p.Id),
            _ => results.OrderBy(p => p.Name, StringComparer.Ordinal).ThenBy(p => p.Id)
        };
        // Reductions/coupons cannot be inferred from current price alone.
        // No verified offer-level discount provider exists in this release.
        return new { addressId, page, pageSize = 20, total = results.Length,
            discountAvailable = false, items = sorted.Skip((page - 1) * 20).Take(20) };
    }
}
