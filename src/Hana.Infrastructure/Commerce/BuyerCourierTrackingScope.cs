using System.Text.Json;
using Microsoft.EntityFrameworkCore;

namespace Hana.Infrastructure.Commerce;

/// <summary>Exact buyer and immutable order lineage; no role or identifier supplied by a caller can broaden access.</summary>
public sealed record BuyerCourierTrackingScope(int DocumentRevision,int OrderVersion,bool Active)
{
    public static async Task<BuyerCourierTrackingScope> ReadAsync(
        HanaCommerceDbContext db,Guid actor,Guid orderId,CancellationToken ct)
    {
        if(actor==Guid.Empty||orderId==Guid.Empty)throw new CommerceMissing();
        var stored=await db.Documents.AsNoTracking().SingleOrDefaultAsync(d=>
            d.Id==orderId&&d.Kind=="ORDER"&&d.OwnerId==actor,ct)??throw new CommerceMissing();
        var order=JsonSerializer.Deserialize<Order>(stored.Body)??throw new CommerceMissing();
        if(order.Id!=orderId||order.BuyerId!=actor)throw new CommerceMissing();
        var active=order.FulfillmentMode=="DELIVERY"&&order.ReceivedAtUtc is null
            &&order.DeliveryResolution is null&&order.RefundState=="NONE"&&(order.State is "PAID" or "PREPARING" or "READY_FOR_PICKUP");
        return new(stored.Revision,order.Version,active);
    }
}
