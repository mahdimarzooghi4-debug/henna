using System.Text.Json;
using Microsoft.EntityFrameworkCore;

namespace Hana.Infrastructure.Commerce;

public sealed partial class CommerceService
{
    private const string SellerAvailabilityKind = "SELLER_AVAILABILITY";

    // This is independently authorized against the approved seller record; it
    // must not change seller roles, activation, suspension, or any order.
    private async Task EnsureApprovedSeller(Guid actor, CancellationToken ct)
    {
        await Seller(actor, ct);
        if (!await sellers.RegistrationDrafts.AsNoTracking().AnyAsync(s =>
            s.AccountId == actor && s.Status == "SUBMITTED" &&
            s.ReviewStatus == "APPROVED" && s.ActivatedAtUtc != null, ct))
            throw new CommerceForbidden();
    }

    private async Task<(CommerceDocument? Row, SellerAvailability Value)> SellerAvailabilityState(Guid seller, CancellationToken ct)
    {
        var row = await db.Documents.AsNoTracking().SingleOrDefaultAsync(d =>
            d.OwnerId == seller && d.Kind == SellerAvailabilityKind, ct);
        if (row is null) return (null, new(seller, true, 0, null));
        var state = JsonSerializer.Deserialize<SellerAvailability>(row.Body);
        if (state is null || state.SellerId != seller || state.Version <= 0 ||
            state.Version != row.Revision || state.UpdatedAtUtc is null)
            throw new InvalidOperationException("Invalid seller availability.");
        return (row, state);
    }

    public async Task<SellerAvailability> SellerAvailabilityAsync(Guid actor, CancellationToken ct = default)
    {
        await EnsureApprovedSeller(actor, ct);
        var state=(await SellerAvailabilityState(actor,ct)).Value;
        return state with{QualityHoldState=(await ReadSellerQualityHold(actor,ct))?.State};
    }

    private async Task<object> SetSellerAvailability(Guid actor, JsonElement input, CancellationToken ct)
    {
        await EnsureApprovedSeller(actor, ct);
        if (input.EnumerateObject().Count() != 2 ||
            !input.TryGetProperty("acceptingOrders", out var accepting) ||
            accepting.ValueKind is not (JsonValueKind.True or JsonValueKind.False))
            throw new ArgumentException("Seller availability input.");
        var expected = Count(input, "expectedVersion", 0, int.MaxValue - 1);
        var (row, current) = await SellerAvailabilityState(actor, ct);
        if (expected != current.Version)
            throw new CommerceConflict("SELLER_AVAILABILITY_VERSION_CHANGED");
        if (accepting.GetBoolean() == current.AcceptingOrders)
            throw new CommerceConflict("SELLER_AVAILABILITY_UNCHANGED");
        var state = new SellerAvailability(actor, accepting.GetBoolean(),
            checked(expected + 1), clock.UtcNow);
        // ExecuteAsync serializes this command with quote and order mutations;
        // it writes the receipt and journal atomically with this document.
        await Put(row?.Id ?? Guid.NewGuid(), actor, SellerAvailabilityKind, state, ct);
        return state with{QualityHoldState=(await ReadSellerQualityHold(actor,ct))?.State};
    }

    private async Task<SellerAvailability> RequireAcceptingOrders(Guid seller, CancellationToken ct)
    {
        var state = (await SellerAvailabilityState(seller, ct)).Value;
        if (!state.AcceptingOrders||(await ReadSellerQualityHold(seller,ct)) is {State: not "CLEAR"}) throw new CommerceConflict("SELLER_NOT_ACCEPTING_ORDERS");
        return state;
    }

    private async Task<Guid[]> AcceptingSellers(CancellationToken ct)
    {
        var active = await ActiveSellers(ct);
        var paused = await db.Documents.AsNoTracking()
            .Where(d => d.Kind == SellerAvailabilityKind && active.Contains(d.OwnerId) &&
                EF.Functions.JsonContains(d.Body, "{\"AcceptingOrders\":false}"))
            .Select(d => d.OwnerId).ToArrayAsync(ct);
        var qualityStopped=await db.Documents.AsNoTracking().Where(d=>d.Kind==SellerQualityHoldKind&&active.Contains(d.OwnerId)&&!EF.Functions.JsonContains(d.Body,"{\"State\":\"CLEAR\"}")).Select(d=>d.OwnerId).ToArrayAsync(ct);
        return active.Except(paused).Except(qualityStopped).ToArray();
    }
}
