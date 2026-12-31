using System.Text.Json;
using Hana.Infrastructure.External;
using Microsoft.EntityFrameworkCore;

namespace Hana.Infrastructure.Commerce;

// The provider-side fare, completion and money evidence are internal-only
// records. No HTTP endpoint may create them. Until provider producers exist,
// checkout remains PICKUP-only and the actual transfer adapter is disabled.
public sealed record MonoPartnershipPolicy(Guid Id,int Version,int RateBasisPoints,string ApprovalReference,Guid ApprovedBy,DateTimeOffset ApprovedAtUtc);
public sealed record MonoPartnershipAmounts(long FareRial,long BuyerRial,long SellerRial,long HanaRevenueRial,long MonoPayableRial)
{
 public static MonoPartnershipAmounts Calculate(long fareRial,int rateBasisPoints){
  if(fareRial<=0||rateBasisPoints is <0 or >10000)throw new ArgumentException("Mono fare or rate.");
  // The odd rial goes to the seller, while all amounts reconcile exactly.
  var buyer=fareRial/2;var seller=fareRial-buyer;
  var revenue=(long)decimal.Floor((decimal)fareRial*rateBasisPoints/10000);
  return new(fareRial,buyer,seller,revenue,fareRial-revenue);
 }
}
internal sealed record MonoFareEvidence(Guid OrderId,Guid QuoteId,Guid SellerId,Guid BuyerId,string MonoOrderReference,long FareRial,int PolicyVersion,int RateBasisPoints,DateTimeOffset AcceptedAtUtc);
internal sealed record MonoDeliveryEvidence(Guid OrderId,string MonoOrderReference,string MissionReference,string DeliveryReference,DateTimeOffset DeliveredAtUtc);
internal sealed record MonoFundingEvidence(Guid OrderId,string MonoOrderReference,long BuyerCollectedRial,long SellerReservedRial,DateTimeOffset RecordedAtUtc);
internal sealed record MonoPartnershipIntent(Guid Id,Guid OrderId,Guid SellerId,string MonoOrderReference,int PolicyVersion,int RateBasisPoints,MonoPartnershipAmounts Amounts,DateTimeOffset DeliveredAtUtc,DateTimeOffset PreparedAtUtc);
public sealed partial class CommerceService
{
 private const string MonoPolicyKind="MONO_PARTNERSHIP_POLICY";
 private const string MonoPolicyHistoryKind="MONO_PARTNERSHIP_HISTORY";
 private async Task<object> SetMonoPartnershipPolicy(Guid actor,JsonElement input,CancellationToken ct)
 {
  await Admin(actor,ct);
  if(input.EnumerateObject().Count()!=3)throw new ArgumentException("Unknown policy field.");
  var expected=Count(input,"expectedVersion",0,int.MaxValue-1);
  var rate=Count(input,"rateBasisPoints",0,10000);
  var reference=Text(input,"approvalReference",240);
  var current=await Owned<MonoPartnershipPolicy>(Guid.Empty,MonoPolicyKind,ct);
  if((current?.Version??0)!=expected)throw new CommerceConflict("MONO_POLICY_VERSION_CHANGED");
  var next=new MonoPartnershipPolicy(Guid.NewGuid(),checked(expected+1),rate,reference,actor,clock.UtcNow);
  await Put(next.Id,Guid.Empty,MonoPolicyHistoryKind,next,ct);
  var projection=next with{Id=current?.Id??Guid.NewGuid()};
  await Put(projection.Id,Guid.Empty,MonoPolicyKind,projection,ct);
  return new{version=next.Version,rateBasisPoints=next.RateBasisPoints,approvalReference=next.ApprovalReference,approvedAtUtc=next.ApprovedAtUtc};
 }
 // Future trusted delivery finalizer invokes this after recording all three
 // independent proofs atomically. No public command, no network transfer.
 internal async Task<MonoPartnershipIntent> PrepareMonoPartnershipIntentAsync(Guid orderId,CancellationToken ct){
  db.ChangeTracker.Clear();
  await using var tx=await db.Database.BeginTransactionAsync(ct);
  await db.Database.ExecuteSqlRawAsync("SELECT pg_advisory_xact_lock(48710261004)",ct);
  var order=await Get<Order>(orderId,"ORDER",ct);
  if(order.FulfillmentMode!="DELIVERY"||order.State!="COLLECTED"||order.ReceivedAtUtc is null||order.DeliveryResolution is not null||order.RefundState!="NONE")throw new CommerceConflict("MONO_DELIVERY_NOT_VERIFIED");
  var fare=await Owned<MonoFareEvidence>(orderId,"MONO_FARE_EVIDENCE",ct)??throw new CommerceConflict("MONO_FARE_NOT_VERIFIED");
  var delivery=await Owned<MonoDeliveryEvidence>(orderId,"MONO_DELIVERY_EVIDENCE",ct)??throw new CommerceConflict("MONO_DELIVERY_NOT_VERIFIED");
  var funding=await Owned<MonoFundingEvidence>(orderId,"MONO_FUNDING_EVIDENCE",ct)??throw new CommerceConflict("MONO_FUNDING_NOT_VERIFIED");
  if(fare.OrderId!=orderId||delivery.OrderId!=orderId||funding.OrderId!=orderId||fare.QuoteId==Guid.Empty||fare.SellerId!=order.SellerId||fare.BuyerId!=order.BuyerId||
     string.IsNullOrWhiteSpace(fare.MonoOrderReference)||string.IsNullOrWhiteSpace(delivery.DeliveryReference)||fare.MonoOrderReference!=delivery.MonoOrderReference||fare.MonoOrderReference!=funding.MonoOrderReference||
     fare.AcceptedAtUtc>order.CreatedAtUtc||delivery.DeliveredAtUtc<order.CreatedAtUtc||delivery.DeliveredAtUtc!=order.ReceivedAtUtc||delivery.DeliveredAtUtc>clock.UtcNow||funding.RecordedAtUtc>clock.UtcNow)
   throw new CommerceConflict("MONO_EVIDENCE_INCONSISTENT");
  var correlation=await db.MonoDeliveryCorrelations.AsNoTracking().SingleOrDefaultAsync(c=>c.OrderId==orderId,ct);
  if(correlation is null||correlation.State!=MonoDeliveryCorrelationStates.MissionLinked||correlation.DeliveryRequestId!=fare.MonoOrderReference||correlation.MissionId!=delivery.MissionReference)throw new CommerceConflict("MONO_DELIVERY_CORRELATION_MISMATCH");
  var quote=await Get<Quote>(fare.QuoteId,"QUOTE",ct);
  if(!quote.Used||quote.FulfillmentMode!="DELIVERY"||quote.BuyerId!=order.BuyerId||quote.SellerId!=order.SellerId||quote.AddressId!=order.Address.Id||quote.ExpiresAtUtc<fare.AcceptedAtUtc)throw new CommerceConflict("MONO_QUOTE_CORRELATION_MISMATCH");
  var frozen=(await All<MonoPartnershipPolicy>(MonoPolicyHistoryKind,ct)).Where(p=>p.ApprovedAtUtc<=fare.AcceptedAtUtc).OrderByDescending(p=>p.Version).FirstOrDefault();
  if(frozen is null||frozen.Version!=fare.PolicyVersion||frozen.RateBasisPoints!=fare.RateBasisPoints||frozen.ApprovedAtUtc>fare.AcceptedAtUtc)
   throw new CommerceConflict("MONO_FROZEN_POLICY_MISSING");
  var amounts=MonoPartnershipAmounts.Calculate(fare.FareRial,fare.RateBasisPoints);
  if(funding.BuyerCollectedRial!=amounts.BuyerRial||funding.SellerReservedRial!=amounts.SellerRial)
   throw new CommerceConflict("MONO_FUNDING_NOT_VERIFIED");
  var prior=await Owned<MonoPartnershipIntent>(orderId,"MONO_PARTNERSHIP_INTENT",ct);
  if(prior is not null){
   if(prior.OrderId!=orderId||prior.SellerId!=order.SellerId||prior.MonoOrderReference!=fare.MonoOrderReference||prior.PolicyVersion!=fare.PolicyVersion||prior.RateBasisPoints!=fare.RateBasisPoints||prior.Amounts!=amounts||prior.DeliveredAtUtc!=delivery.DeliveredAtUtc)throw new CommerceConflict("MONO_INTENT_INCONSISTENT");
   await tx.CommitAsync(ct);return prior;
  }
  var result=new MonoPartnershipIntent(Guid.NewGuid(),orderId,order.SellerId,fare.MonoOrderReference,fare.PolicyVersion,fare.RateBasisPoints,amounts,delivery.DeliveredAtUtc,clock.UtcNow);
  await Put(result.Id,orderId,"MONO_PARTNERSHIP_INTENT",result,ct);
  await db.SaveChangesAsync(ct);await tx.CommitAsync(ct);return result;
 }
 public async Task<object> FinanceMonoPartnershipAsync(Guid actor,int page,CancellationToken ct){
  await Permission(actor,"FINANCE",ct);FinancePage(page);
  var policy=await Owned<MonoPartnershipPolicy>(Guid.Empty,MonoPolicyKind,ct);
  var records=await db.Documents.AsNoTracking().Where(x=>x.Kind=="MONO_PARTNERSHIP_INTENT").OrderBy(x=>x.Id).Skip((page-1)*20).Take(20).ToListAsync(ct);
  var intents=records.Select(FinanceDocument<MonoPartnershipIntent>).ToArray();
  var ids=intents.Select(i=>i.OrderId).ToArray();
  var orders=await db.Documents.AsNoTracking().Where(x=>x.Kind=="ORDER"&&ids.Contains(x.Id)).ToListAsync(ct);
  var orderById=orders.ToDictionary(x=>x.Id,x=>FinanceDocument<Order>(x));
  var items=records.Select(x=>{
    var item=FinanceDocument<MonoPartnershipIntent>(x);var a=item.Amounts;
    if(item.Id!=x.Id||item.OrderId!=x.OwnerId||a!=MonoPartnershipAmounts.Calculate(a.FareRial,item.RateBasisPoints))throw new CommerceConflict("MONO_INTENT_INCONSISTENT");
    var order=orderById.GetValueOrDefault(item.OrderId);
    var ready=order is not null&&order.Id==item.OrderId&&order.SellerId==item.SellerId&&order.FulfillmentMode=="DELIVERY"&&order.State=="COLLECTED"&&order.RefundState=="NONE"&&order.DeliveryResolution is null&&order.ReceivedAtUtc==item.DeliveredAtUtc;
    return new{orderId=item.OrderId,orderReference=FinanceReference(item.OrderId),item.PolicyVersion,item.RateBasisPoints,a.FareRial,a.BuyerRial,a.SellerRial,a.HanaRevenueRial,a.MonoPayableRial,item.DeliveredAtUtc,item.PreparedAtUtc,bankFeeRial=(long?)null,bankState=ready?"AWAITING_VERIFIED_BANK_DESTINATION":"FINANCE_REVIEW_REQUIRED"};
  }).ToArray();
  await Permission(actor,"FINANCE",ct);
  return new{page,pageSize=20,policy=policy is null?null:new{policy.Version,policy.RateBasisPoints,policy.ApprovalReference,policy.ApprovedAtUtc},suggestedRateBasisPoints=100,bankTransferAvailable=false,items};
 }
}
