using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Hana.Infrastructure.Identity;
namespace Hana.Infrastructure.Commerce;

public sealed partial class CommerceService
{
 private static readonly string[] AdminOrderStates=["PAID","PREPARING","READY_FOR_PICKUP","COLLECTED","CANCELLED"];
 private async Task<Order> AdminOrder(Guid id,CancellationToken ct)
 {
  if(id==Guid.Empty)throw new CommerceMissing();
  var row=await db.Documents.AsNoTracking().SingleOrDefaultAsync(d=>d.Kind=="ORDER"&&d.Id==id,ct)??throw new CommerceMissing();
  var order=JsonSerializer.Deserialize<Order>(row.Body);
  if(order is null||order.Id!=id||order.BuyerId!=row.OwnerId||order.Version<1||!AdminOrderStates.Contains(order.State)||order.FulfillmentMode is not("PICKUP" or "DELIVERY"))throw new CommerceConflict("ORDER_INCONSISTENT");
  return order;
 }
 private async Task<PurchaseInvoice?> AdminOrderInvoiceSnapshot(Order order,CancellationToken ct)
 {
  var selector=JsonSerializer.Serialize(new{OrderId=order.Id});
  var row=await db.Documents.AsNoTracking().SingleOrDefaultAsync(d=>d.Kind==PurchaseInvoiceKind&&d.OwnerId==order.BuyerId&&EF.Functions.JsonContains(d.Body,selector),ct);
  if(row is null)return null;
  var invoice=JsonSerializer.Deserialize<PurchaseInvoice>(row.Body);
  if(invoice is null||invoice.Id!=row.Id||invoice.OrderId!=order.Id||invoice.BuyerId!=order.BuyerId||invoice.SellerId!=order.SellerId||
     (order.InvoiceNumber is not null&&invoice.Number!=order.InvoiceNumber)||invoice.TotalRial!=order.TotalRial||invoice.CashPaidRial!=order.CashPaidRial||invoice.CreditPaidRial!=order.CreditPaidRial||invoice.PurchaseType!=order.PurchaseType)
   throw new CommerceConflict("INVOICE_INCONSISTENT");
  return invoice;
 }
 private async Task<object> AdminOrderSummary(Order o,CancellationToken ct)
 {
  var invoice=await AdminOrderInvoiceSnapshot(o,ct);
  var seller=await sellers.RegistrationDrafts.AsNoTracking().SingleOrDefaultAsync(s=>s.AccountId==o.SellerId,ct);
  // Existing invoice names are immutable; for historical orders without one,
  // only the currently registered names are displayed, not invented snapshots.
  var storeName=invoice?.Seller?.StoreName??seller?.StoreName??invoice?.SellerName??seller?.BusinessName;
  var buyerName=invoice?.BuyerName??await StaffAccountName(o.BuyerId,ct);
  return new{orderId=o.Id,orderReference=o.Id.ToString("N")[..8].ToUpperInvariant(),trackingCode=o.TrackingCode,sellerName=storeName,buyerName,invoiceNumber=invoice?.Number,
    orderState=o.State,fulfillmentMode=o.FulfillmentMode,totalRial=o.TotalRial,refundState=o.RefundState,createdAtUtc=o.CreatedAtUtc,handoffRecorded=o.HandoffAtUtc.HasValue};
 }
 public async Task<object> OperationsOrderListAsync(Guid actor,int page,string? search,string? sellerSearch,string state,string mode,CancellationToken ct)
 {
  await Permission(actor,"OPERATIONS",ct);
  if(page is <1 or >10000||!(state=="ALL"||AdminOrderStates.Contains(state))||mode is not("ALL" or "DELIVERY" or "PICKUP"))throw new ArgumentException("Filters.");
  var refText=RosterDigits(AdminOrgSearch(search)).ToLowerInvariant().Replace("-","");
  if(refText.Length>32||refText.Any(c=>!(c is >='0' and <='9' or >='a' and <='f')))throw new ArgumentException("Order reference.");
  var sellerTerm=AdminOrgSearch(sellerSearch);var sellerIds=Array.Empty<Guid>();
  if(sellerTerm.Length>0){
   var like="%"+sellerTerm.Replace("\\","\\\\").Replace("%","\\%").Replace("_","\\_")+"%";
   sellerIds=await sellers.RegistrationDrafts.AsNoTracking().Where(s=>EF.Functions.ILike(s.BusinessName??"",like,"\\")||EF.Functions.ILike(s.StoreName,like,"\\")).Select(s=>s.AccountId).Take(10001).ToArrayAsync(ct);
   if(sellerIds.Length>10000)throw new CommerceConflict("SELLER_FILTER_VOLUME_REQUIRES_AGGREGATION");
  }
  await using var snapshot=await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.RepeatableRead,ct);
  var noSeller=sellerTerm.Length==0;var pattern=refText+"%";
  // Id prefix is a displayed reference only; all actions use the exact order
  // identity. Ambiguous prefixes return all matching rows, never auto-select.
  var rows=await db.Documents.FromSqlInterpolated($"""
   SELECT d.* FROM commerce.documents d WHERE d."Kind"='ORDER'
    AND ({refText}='' OR replace(d."Id"::text,'-','') LIKE {pattern} OR d."Body"->>'TrackingCode'={refText})
    AND ({noSeller} OR (d."Body"->>'SellerId')::uuid=ANY({sellerIds}))
    AND ({state}='ALL' OR d."Body"->>'State'={state})
    AND ({mode}='ALL' OR d."Body"->>'FulfillmentMode'={mode})
   ORDER BY (d."Body"->>'CreatedAtUtc')::timestamptz DESC,d."Id" LIMIT 20 OFFSET {(page-1)*20}
   """).AsNoTracking().ToListAsync(ct);
  var items=new List<object>();foreach(var row in rows){
   var order=JsonSerializer.Deserialize<Order>(row.Body);
   if(order is null||order.Id!=row.Id||order.BuyerId!=row.OwnerId||!AdminOrderStates.Contains(order.State)||order.FulfillmentMode is not("PICKUP" or "DELIVERY"))throw new CommerceConflict("ORDER_INCONSISTENT");
   items.Add(await AdminOrderSummary(order,ct));
  }
  var all=db.Documents.AsNoTracking().Where(d=>d.Kind=="ORDER");
  var preparing=await all.CountAsync(d=>EF.Functions.JsonContains(d.Body,"{\"State\":\"PREPARING\"}"),ct);
  var collected=await all.CountAsync(d=>EF.Functions.JsonContains(d.Body,"{\"State\":\"COLLECTED\"}"),ct);
  var handedOff=await db.Documents.FromSqlRaw("""
   SELECT d.* FROM commerce.documents d WHERE d."Kind"='ORDER' AND d."Body"->>'FulfillmentMode'='DELIVERY'
    AND d."Body"->>'HandoffAtUtc' IS NOT NULL AND d."Body"->>'State' NOT IN ('COLLECTED','CANCELLED')
   """).AsNoTracking().CountAsync(ct);
  var attention=await db.Database.SqlQueryRaw<int>("""
   SELECT COUNT(DISTINCT d."Body"->>'OrderId')::int AS "Value" FROM commerce.documents d
    WHERE (d."Kind"='INCIDENT' AND d."Body"->>'State' IN ('UNDER_REVIEW','AWAITING_RETURN','AWAITING_REPLACEMENT'))
       OR (d."Kind"='TICKET' AND d."Body"->>'OrderId' IS NOT NULL AND d."Body"->>'State' IN ('OPEN','ANSWERED'))
   """).SingleAsync(ct);
  await snapshot.CommitAsync(ct);await Permission(actor,"OPERATIONS",ct);
  return new{items,page,pageSize=20,summary=new{preparing,handedOff,collected,attention}};
 }
 public async Task<object> OperationsOrderDetailAsync(Guid actor,Guid id,CancellationToken ct)
 {
  await Permission(actor,"OPERATIONS",ct);
  await using var snapshot=await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.RepeatableRead,ct);
  var order=await AdminOrder(id,ct);var summary=await AdminOrderSummary(order,ct);
  var history=new List<(string Code,DateTimeOffset AtUtc)>{("ORDER_CREATED",order.CreatedAtUtc)};
  var resultSelector=JsonSerializer.Serialize(new{result=new{Id=order.Id}});
  string[] eventNames=["SELLER_ORDER_STATE","CONFIRM_PICKUP","CANCEL_ORDER"];
  var events=await db.Journal.AsNoTracking().Where(j=>eventNames.Contains(j.Event)&&(j.ResourceId==id||EF.Functions.JsonContains(j.Body,resultSelector))).OrderBy(j=>j.CreatedAtUtc).ThenBy(j=>j.Id).Take(101).ToListAsync(ct);
  if(events.Count>100)throw new CommerceConflict("ORDER_HISTORY_VOLUME_REQUIRES_AGGREGATION");
  foreach(var e in events){
   var body=JsonSerializer.Deserialize<JsonElement>(e.Body);
   if(!body.TryGetProperty("result",out var result)||!result.TryGetProperty("Id",out var resultId)||resultId.GetGuid()!=id||!result.TryGetProperty("State",out var st))continue;
   var code=st.GetString() switch {"PREPARING"=>"PREPARING","READY_FOR_PICKUP"=>"READY_FOR_PICKUP","COLLECTED"=>"COLLECTED","CANCELLED"=>"CANCELLED",_=>null};
   if(code!=null)history.Add((code,e.CreatedAtUtc));
  }
  if(order.HandoffAtUtc is DateTimeOffset handed)history.Add(("HANDOFF_RECORDED",handed));
  if(order.ReceivedAtUtc is DateTimeOffset received&&!history.Any(x=>x.Code=="COLLECTED"))history.Add(("RECEIVED_RECORDED",received));
  var selector=JsonSerializer.Serialize(new{OrderId=id});
  var incidentRows=await db.Documents.AsNoTracking().Where(x=>x.Kind=="INCIDENT"&&EF.Functions.JsonContains(x.Body,selector)).OrderBy(x=>x.Id).Take(101).ToListAsync(ct);
  if(incidentRows.Count>100)throw new CommerceConflict("ORDER_INCIDENT_VOLUME_REQUIRES_AGGREGATION");
  var incidents=incidentRows.Select(r=>{var q=JsonSerializer.Deserialize<Incident>(r.Body);if(q is null||q.Id!=r.Id||q.OrderId!=id||q.BuyerId!=order.BuyerId||q.SellerId!=order.SellerId)throw new CommerceConflict("INCIDENT_INCONSISTENT");return new{incidentId=q.Id,type=q.Type,state=q.State,quantity=q.Quantity,refundRial=q.RefundRial};}).ToArray();
  var invoice=await AdminOrderInvoiceSnapshot(order,ct);await snapshot.CommitAsync(ct);await Permission(actor,"OPERATIONS",ct);
  return new{order=summary,items=order.Items.Select(x=>new{productName=x.ProductName,quantity=x.Quantity,unitPriceRial=x.UnitPriceRial,refundedQuantity=x.RefundedQuantity}),
    history=history.OrderBy(x=>x.AtUtc).Select(x=>new{code=x.Code,atUtc=x.AtUtc}),incidents,cancelledBy=order.CancelledBy,cancellationReason=order.CancellationReason,
    invoiceAvailable=invoice is not null&&invoice.Issuer is not null&&invoice.Seller is not null&&invoice.BuyerAddress is not null,deliveryResolution=order.DeliveryResolution};
 }
 private async Task RequireAdminInvoiceReader(Guid actor,CancellationToken ct)
 {
  if(await roles.HasRoleAsync(actor,HanaRoles.Admin,ct)||await IsExplicitOperationsManager(actor,ct)||await HasPermission(actor,"FINANCE",ct))return;
  throw new CommerceForbidden();
 }
 public async Task<object> OperationsPurchaseInvoiceAsync(Guid actor,Guid orderId,CancellationToken ct)
 {
  await RequireAdminInvoiceReader(actor,ct);
  await using var snapshot=await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.RepeatableRead,ct);
  var order=await AdminOrder(orderId,ct);var invoice=await ProjectPurchaseInvoiceAsync(order,ct);
  await snapshot.CommitAsync(ct);await RequireAdminInvoiceReader(actor,ct);return invoice;
 }
}
