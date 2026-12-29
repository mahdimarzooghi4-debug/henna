using System.Text.Json;
using Microsoft.EntityFrameworkCore;

namespace Hana.Infrastructure.Commerce;

// Exact order and active seller. Never infer provider details from an order's
// local state. A revision and version are captured for reauthorization after IO.
public sealed record SellerCourierScope(int DocumentRevision,int OrderVersion,bool Pickup,bool Active);
public sealed partial class CommerceService
{
 public async Task<SellerCourierScope> SellerCourierScopeAsync(Guid actor,Guid orderId,CancellationToken ct)
 {
  await Seller(actor,ct);
  var selector=JsonSerializer.Serialize(new{SellerId=actor});
  var stored=await db.Documents.AsNoTracking().SingleOrDefaultAsync(d=>d.Id==orderId&&d.Kind=="ORDER"&&EF.Functions.JsonContains(d.Body,selector),ct)??throw new CommerceMissing();
  var order=JsonSerializer.Deserialize<Order>(stored.Body)??throw new CommerceMissing();
  if(order.Id!=orderId||order.SellerId!=actor||stored.OwnerId!=order.BuyerId)throw new CommerceMissing();
  var active=order.FulfillmentMode=="DELIVERY"&&order.ReceivedAtUtc is null&&order.DeliveryResolution is null&&order.RefundState=="NONE"&&(order.State is "PAID" or "PREPARING" or "READY_FOR_PICKUP");
  return new(stored.Revision,order.Version,order.FulfillmentMode=="PICKUP",active);
 }
}
