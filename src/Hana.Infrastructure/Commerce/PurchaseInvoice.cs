using System.Text.Json;
using System.Buffers.Binary;
using Microsoft.EntityFrameworkCore;
using Hana.Infrastructure.Seller;

namespace Hana.Infrastructure.Commerce;

// A purchase invoice is issued inside Hana at the same commit as the paid
// order. Tax-system registration is separate/manual and is not represented
// as complete without a separate verified record.
// Trusted server-side settings, never buyer-supplied. Actual stamp is optional.
public sealed record InvoiceIssuerOptions(string? LegalName,string? StampPngBase64=null);
public sealed record PurchaseInvoiceIssuer(string LegalName,string? StampPngBase64,string? NationalId=null,string? RegistrationNumber=null,string? Address=null,string? EconomicCode=null,string? Phone=null);
// Only invoice-relevant business details. Personal national codes, identity
// evidence and representative/private mobile numbers never leave seller records.
public sealed record PurchaseInvoiceSeller(string ApplicantType,string Name,string StoreName,
 string? LegalNationalId,string? RegistrationNumber,string? EconomicCode,string Address,string? PostalCode,string? BusinessPhone);
public sealed record PurchaseInvoiceSequence(Guid Id,long LastNumber);
public sealed record PurchaseInvoiceLine(Guid ProductId,string ProductName,int Quantity,long UnitPriceRial);
public sealed record PurchaseInvoice(Guid Id,Guid OrderId,Guid BuyerId,Guid SellerId,
 long Number,DateTimeOffset IssuedAtUtc,string BuyerName,string SellerName,
 string PurchaseType,BuyerCompany? Company,List<PurchaseInvoiceLine> Items,
 long TotalRial,long CashPaidRial,long CreditPaidRial,PurchaseInvoiceIssuer? Issuer=null,PurchaseInvoiceSeller? Seller=null,string? BuyerAddress=null,string? CreditFundKind=null);

public sealed partial class CommerceService
{
 private const string PurchaseInvoiceKind="PURCHASE_INVOICE";
 private PurchaseInvoiceIssuer RequireInvoiceIssuer()
 {
  var name=InvoiceIssuerProfile?.LegalName?.Trim();
  if(string.IsNullOrWhiteSpace(name)||name.Length>240||name.Any(char.IsControl))
   throw new CommerceConflict("INVOICE_ISSUER_UNCONFIGURED");
  var encoded=InvoiceIssuerProfile?.StampPngBase64;
  if(string.IsNullOrWhiteSpace(encoded))return new(name,null);
  // Only a bounded locally configured PNG, no external URL, SVG or arbitrary markup.
  try {
   if(encoded.Length>65536)throw new FormatException();
   var bytes=Convert.FromBase64String(encoded);
   if(bytes.Length<33||bytes.Length>49152||!bytes.AsSpan(0,8).SequenceEqual(new byte[]{137,80,78,71,13,10,26,10})||
      !bytes.AsSpan(12,4).SequenceEqual("IHDR"u8)||BinaryPrimitives.ReadUInt32BigEndian(bytes.AsSpan(8,4))!=13||
      BinaryPrimitives.ReadUInt32BigEndian(bytes.AsSpan(16,4)) is <1 or >1024||
      BinaryPrimitives.ReadUInt32BigEndian(bytes.AsSpan(20,4)) is <1 or >1024)throw new FormatException();
   return new(name,Convert.ToBase64String(bytes));
  }catch(FormatException){throw new CommerceConflict("INVOICE_STAMP_INVALID");}
 }

 private async Task IssuePurchaseInvoice(Order order,BuyerName buyer,BuyerCompany? company,SellerRegistrationDraft store,PurchaseInvoiceIssuer issuer,CancellationToken ct)
 {
  var sellerName=store.BusinessName??store.StoreName;
  var legal=store.ApplicantType=="LEGAL";
  var sellerParty=new PurchaseInvoiceSeller(legal?"LEGAL":"NATURAL",legal?store.LegalName??"":store.OwnerName,
     sellerName,legal?store.LegalNationalId:null,legal?store.LegalRegistrationNumber:null,legal?store.LegalEconomicCode:null,store.Address,store.PostalCode,store.BusinessPhone);
  if(store.AccountId!=order.SellerId||store.ApplicantType is not("NATURAL" or "LEGAL")||
     string.IsNullOrWhiteSpace(sellerParty.Name)||string.IsNullOrWhiteSpace(sellerParty.Address)||
     legal&&(string.IsNullOrWhiteSpace(sellerParty.LegalNationalId)||sellerParty.LegalNationalId.Length!=11||
       sellerParty.LegalNationalId.Any(c=>c<'0'||c>'9')))
   throw new CommerceConflict("INVOICE_DATA_UNAVAILABLE");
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
    buyer.Name,sellerName.Trim(),order.PurchaseType,company,lines,order.TotalRial,order.CashPaidRial,order.CreditPaidRial,issuer,sellerParty,order.Address.Text,order.CreditFundKind);
  await Put(invoice.Id,order.BuyerId,PurchaseInvoiceKind,invoice,ct);
 }
 public Task<object> PurchaseInvoiceAsync(Guid actor,Guid orderId,CancellationToken ct)
  => PurchaseInvoiceForPartyAsync(actor,orderId,false,ct);
 public Task<object> SellerPurchaseInvoiceAsync(Guid actor,Guid orderId,CancellationToken ct)
  => PurchaseInvoiceForPartyAsync(actor,orderId,true,ct);
 private async Task<object> PurchaseInvoiceForPartyAsync(Guid actor,Guid orderId,bool sellerView,CancellationToken ct)
 {
  if(orderId==Guid.Empty)throw new CommerceMissing();
  if(sellerView)await Seller(actor,ct);
  var orderQuery=LocalCommerceDb.Documents.AsNoTracking().Where(d=>d.Id==orderId&&d.Kind=="ORDER");
  if(sellerView){var sellerSelector=JsonSerializer.Serialize(new{SellerId=actor});orderQuery=orderQuery.Where(d=>EF.Functions.JsonContains(d.Body,sellerSelector));}
  else orderQuery=orderQuery.Where(d=>d.OwnerId==actor);
  var orderRow=await orderQuery.SingleOrDefaultAsync(ct)??throw new CommerceMissing();
  var order=JsonSerializer.Deserialize<Order>(orderRow.Body)??throw new CommerceMissing();
  if(order.Id!=orderId||orderRow.OwnerId!=order.BuyerId||(sellerView?order.SellerId!=actor:order.BuyerId!=actor))throw new CommerceMissing();
  return await ProjectPurchaseInvoiceAsync(order,ct);
 }
 private async Task<object> ProjectPurchaseInvoiceAsync(Order order,CancellationToken ct)
 {
  var orderId=order.Id;
  var selector=JsonSerializer.Serialize(new{OrderId=orderId});
  var row=await LocalCommerceDb.Documents.AsNoTracking().SingleOrDefaultAsync(d=>d.Kind==PurchaseInvoiceKind&&d.OwnerId==order.BuyerId&&
   EF.Functions.JsonContains(d.Body,selector),ct)??throw new CommerceMissing();
  var invoice=JsonSerializer.Deserialize<PurchaseInvoice>(row.Body)??throw new CommerceMissing();
  if(invoice.Id!=row.Id||invoice.BuyerId!=order.BuyerId||invoice.OrderId!=orderId||
    invoice.SellerId!=order.SellerId||invoice.PurchaseType!=order.PurchaseType||invoice.TotalRial!=order.TotalRial||
    invoice.CashPaidRial!=order.CashPaidRial||invoice.CreditPaidRial!=order.CreditPaidRial||CreditLedgerAccounts.Kind(invoice.CreditFundKind)!=CreditLedgerAccounts.Kind(order.CreditFundKind)||
    (invoice.PurchaseType=="LEGAL")!=(invoice.Company!=null)||(invoice.Company!=null&&invoice.Company.AccountId!=order.BuyerId))
   throw new CommerceMissing();
  if(invoice.Issuer is null||string.IsNullOrWhiteSpace(invoice.Issuer.LegalName)||invoice.Seller is null||string.IsNullOrWhiteSpace(invoice.BuyerAddress))throw new CommerceConflict("INVOICE_ISSUER_UNCONFIGURED");
  // Never claim tax registration took place: it is done outside Hana.
  // Original values stay immutable; cancelled/refunded status is current.
  return new{orderId,invoiceId=invoice.Id,number=invoice.Number,issuedAtUtc=invoice.IssuedAtUtc,
   buyerName=invoice.BuyerName,sellerName=invoice.SellerName,purchaseType=invoice.PurchaseType,
   issuer=new{legalName=invoice.Issuer.LegalName,stampPngBase64=invoice.Issuer.StampPngBase64,nationalId=invoice.Issuer.NationalId,registrationNumber=invoice.Issuer.RegistrationNumber,address=invoice.Issuer.Address,economicCode=invoice.Issuer.EconomicCode,phone=invoice.Issuer.Phone},
   seller=new{applicantType=invoice.Seller.ApplicantType,name=invoice.Seller.Name,storeName=invoice.Seller.StoreName,
    legalNationalId=invoice.Seller.LegalNationalId,registrationNumber=invoice.Seller.RegistrationNumber,economicCode=invoice.Seller.EconomicCode,
    address=invoice.Seller.Address,postalCode=invoice.Seller.PostalCode,businessPhone=invoice.Seller.BusinessPhone},
   buyerAddress=invoice.BuyerAddress,
   company=CompanyPublic(invoice.Company),items=invoice.Items.Select(i=>new{productName=i.ProductName,quantity=i.Quantity,unitPriceRial=i.UnitPriceRial}),
   totalRial=invoice.TotalRial,cashPaidRial=invoice.CashPaidRial,creditPaidRial=invoice.CreditPaidRial,creditFundKind=invoice.CreditFundKind,
   state=order.State=="CANCELLED"?"CANCELLED":order.RefundState!="NONE"?"REFUND_REVIEW_REQUIRED":"ISSUED",
   taxRegistrationState="NOT_RECORDED"};
 }
}
