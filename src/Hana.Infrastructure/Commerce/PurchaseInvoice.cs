using System.Text.Json;
using Microsoft.EntityFrameworkCore;

namespace Hana.Infrastructure.Commerce;

// A purchase invoice is issued inside Hana at the same commit as the paid
// order. Tax-system registration is separate/manual and is not represented
// as complete without a separate verified record.
public sealed record PurchaseInvoiceSequence(Guid Id,long LastNumber);
public sealed record PurchaseInvoiceLine(Guid ProductId,string ProductName,int Quantity,long UnitPriceRial);
public sealed record PurchaseInvoice(Guid Id,Guid OrderId,Guid BuyerId,Guid SellerId,
 long Number,DateTimeOffset IssuedAtUtc,string BuyerName,string SellerName,
 string PurchaseType,BuyerCompany? Company,List<PurchaseInvoiceLine> Items,
 long TotalRial,long CashPaidRial,long CreditPaidRial);

public sealed partial class CommerceService
{
 private const string PurchaseInvoiceKind="PURCHASE_INVOICE";
 private async Task IssuePurchaseInvoice(Order order,BuyerName buyer,BuyerCompany? company,string? sellerName,CancellationToken ct)
 {
  if(order.State!="PAID"||buyer.AccountId!=order.BuyerId||string.IsNullOrWhiteSpace(sellerName)||
     order.PurchaseType is not("PERSONAL" or "LEGAL")||(order.PurchaseType=="LEGAL")!=(company!=null)||
     (company!=null&&company.AccountId!=order.BuyerId)||
     order.CashPaidRial<0||order.CreditPaidRial<0||checked(order.CashPaidRial+order.CreditPaidRial)!=order.TotalRial)
   throw new CommerceConflict("INVOICE_DATA_UNAVAILABLE");
  var lines=order.Items.Select(i=>new PurchaseInvoiceLine(i.ProductId,i.ProductName??"",i.Quantity,i.UnitPriceRial)).ToList();
  if(lines.Count==0||lines.Any(i=>string.IsNullOrWhiteSpace(i.ProductName)||i.Quantity<=0||i.UnitPriceRial<=0)||
     lines.Sum(i=>checked(i.UnitPriceRial*i.Quantity))!=order.TotalRial)
   throw new CommerceConflict("INVOICE_DATA_UNAVAILABLE");
  // ExecuteAsync already holds the database-wide transaction advisory lock.
  // An unsuccessful or replayed order does not consume another invoice number.
  var sequence=await Owned<PurchaseInvoiceSequence>(Guid.Empty,"PURCHASE_INVOICE_SEQUENCE",ct);
  var number=checked((sequence?.LastNumber??0)+1);
  var sequenceId=sequence?.Id??Guid.NewGuid();
  await Put(sequenceId,Guid.Empty,"PURCHASE_INVOICE_SEQUENCE",new PurchaseInvoiceSequence(sequenceId,number),ct);
  // Preserve the actual sequence resource identifier in its payload, too.
  var invoice=new PurchaseInvoice(Guid.NewGuid(),order.Id,order.BuyerId,order.SellerId,number,order.CreatedAtUtc,
    buyer.Name,sellerName.Trim(),order.PurchaseType,company,lines,order.TotalRial,order.CashPaidRial,order.CreditPaidRial);
  await Put(invoice.Id,order.BuyerId,PurchaseInvoiceKind,invoice,ct);
 }
 public async Task<object> PurchaseInvoiceAsync(Guid actor,Guid orderId,CancellationToken ct)
 {
  if(orderId==Guid.Empty)throw new CommerceMissing();
  var orderRow=await LocalCommerceDb.Documents.AsNoTracking().SingleOrDefaultAsync(d=>d.Id==orderId&&d.OwnerId==actor&&d.Kind=="ORDER",ct)??throw new CommerceMissing();
  var order=JsonSerializer.Deserialize<Order>(orderRow.Body)??throw new CommerceMissing();
  var selector=JsonSerializer.Serialize(new{OrderId=orderId});
  var row=await LocalCommerceDb.Documents.AsNoTracking().SingleOrDefaultAsync(d=>d.Kind==PurchaseInvoiceKind&&d.OwnerId==actor&&
   EF.Functions.JsonContains(d.Body,selector),ct)??throw new CommerceMissing();
  var invoice=JsonSerializer.Deserialize<PurchaseInvoice>(row.Body)??throw new CommerceMissing();
  if(order.Id!=orderId||order.BuyerId!=actor||invoice.Id!=row.Id||invoice.BuyerId!=actor||invoice.OrderId!=orderId||
    invoice.SellerId!=order.SellerId||invoice.PurchaseType!=order.PurchaseType||invoice.TotalRial!=order.TotalRial||
    invoice.CashPaidRial!=order.CashPaidRial||invoice.CreditPaidRial!=order.CreditPaidRial||
    (invoice.PurchaseType=="LEGAL")!=(invoice.Company!=null)||(invoice.Company!=null&&invoice.Company.AccountId!=actor))
   throw new CommerceMissing();
  // Never claim tax registration took place: it is done outside Hana.
  // Original values stay immutable; cancelled/refunded status is current.
  return new{orderId,invoiceId=invoice.Id,number=invoice.Number,issuedAtUtc=invoice.IssuedAtUtc,
   buyerName=invoice.BuyerName,sellerName=invoice.SellerName,purchaseType=invoice.PurchaseType,
   company=CompanyPublic(invoice.Company),items=invoice.Items.Select(i=>new{productName=i.ProductName,quantity=i.Quantity,unitPriceRial=i.UnitPriceRial}),
   totalRial=invoice.TotalRial,cashPaidRial=invoice.CashPaidRial,creditPaidRial=invoice.CreditPaidRial,
   state=order.State=="CANCELLED"?"CANCELLED":order.RefundState!="NONE"?"REFUND_REVIEW_REQUIRED":"ISSUED",
   taxRegistrationState="NOT_RECORDED"};
 }
}
