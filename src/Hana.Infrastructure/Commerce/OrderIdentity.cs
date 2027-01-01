using System.Globalization;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;

namespace Hana.Infrastructure.Commerce;

/// <summary>Public references are numbers for people, not authorization or aggregate keys.</summary>
public static class OrderTrackingReference
{
 public static bool IsValid(string? value)=>value is {Length:12}&&value[0] is >='1' and <='9'&&value.All(c=>c is >='0' and <='9');

 // Independent uniform six-digit draws, first chunk nonzero. No PII/time
 // dependence, modulo bias or predictable counter.
 public static string Create()=>RandomNumberGenerator.GetInt32(100000,1000000).ToString(CultureInfo.InvariantCulture)+
   RandomNumberGenerator.GetInt32(1000000).ToString("D6",CultureInfo.InvariantCulture);

 // An unnumbered historical provider request retains its UUID reference.
 public static string ForProvider(Order order)=>IsValid(order.TrackingCode)?order.TrackingCode!:order.Id.ToString("N");
}

public sealed partial class CommerceService
{
 private async Task<string> AllocateOrderTrackingCodeAsync(CancellationToken ct)
 {
  // ExecuteAsync holds commerce-wide pg_advisory_xact_lock. The database
  // unique expression index independently prevents duplicate persisted codes.
  for(var attempt=0;attempt<64;attempt++){
   var code=OrderTrackingReference.Create();
   // This predicate matches the durable expression index, rather than scanning all order JSON.
   if(!await db.Documents.FromSqlInterpolated($"""
     SELECT * FROM commerce.documents WHERE "Kind"='ORDER' AND "Body"->>'TrackingCode'={code}
     """).AsNoTracking().AnyAsync(ct))return code;
  }
  throw new CommerceConflict("ORDER_TRACKING_CODE_UNAVAILABLE");
 }

 private async Task<long> AllocatePurchaseInvoiceNumberAsync(CancellationToken ct)
 {
  // One sequence for every purchase type; never rewrite earlier invoice numbers.
  var sequence=await Owned<PurchaseInvoiceSequence>(Guid.Empty,"PURCHASE_INVOICE_SEQUENCE",ct);
  var number=checked(Math.Max(999L,sequence?.LastNumber??0L)+1L);
  var sequenceId=sequence?.Id??Guid.NewGuid();
  await Put(sequenceId,Guid.Empty,"PURCHASE_INVOICE_SEQUENCE",new PurchaseInvoiceSequence(sequenceId,number),ct);
  return number;
 }

 // Old immutable command receipts predate this schema. Enrich only their newly
 // introduced identity fields from the same order; never replace receipt state,
 // price or historical contents with current data.
 private async Task<JsonElement> ReplayOrderIdentityAsync(string action,string json,CancellationToken ct)
 {
  var original=JsonSerializer.Deserialize<JsonElement>(json);
  if(action is not("PLACE_ORDER" or "CANCEL_ORDER" or "SELLER_ORDER_STATE" or "CONFIRM_PICKUP")||
    original.ValueKind!=JsonValueKind.Object||
    (original.TryGetProperty("TrackingCode",out var code)&&code.ValueKind==JsonValueKind.String&&OrderTrackingReference.IsValid(code.GetString()))||
    !original.TryGetProperty("Id",out var id)||!id.TryGetGuid(out var orderId)||
    !original.TryGetProperty("BuyerId",out var buyer)||!buyer.TryGetGuid(out var buyerId)||
    !original.TryGetProperty("SellerId",out var seller)||!seller.TryGetGuid(out var sellerId))return original;
  var document=await db.Documents.AsNoTracking().SingleOrDefaultAsync(d=>d.Id==orderId&&d.Kind=="ORDER"&&d.OwnerId==buyerId,ct);
  var order=document is null?null:JsonSerializer.Deserialize<Order>(document.Body);
  if(order is null||order.Id!=orderId||order.BuyerId!=buyerId||order.SellerId!=sellerId||!OrderTrackingReference.IsValid(order.TrackingCode))return original;
  var enriched=JsonNode.Parse(json)!.AsObject();
  enriched["TrackingCode"]=order.TrackingCode;
  enriched["InvoiceNumber"]=order.InvoiceNumber is long invoiceNumber?JsonValue.Create(invoiceNumber):null;
  return JsonSerializer.SerializeToElement(enriched);
 }
}
