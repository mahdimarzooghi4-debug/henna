using System.Text.Json;
using Microsoft.EntityFrameworkCore;
namespace Hana.Infrastructure.Commerce;

// A provider agreement applies only to confirmed external BNPL principal,
// regardless of buyer identity. Internal wallets/support/welfare are excluded.
public sealed record BnplSellerFeeAmounts(long PrincipalRial,long CommissionRial)
{
 public static BnplSellerFeeAmounts Calculate(long principalRial,int rateBasisPoints){
  if(principalRial<0||rateBasisPoints is <0 or >10000)throw new ArgumentException("Invalid BNPL amount or rate.");
  return new(principalRial,(long)decimal.Floor((decimal)principalRial*rateBasisPoints/10000));
 }
 public static long SellerNet(long grossRial,long refundRial,long otherDeductionRial,long fixedInvoiceFeeRial,long sellerCourierRial,long bnplCommissionRial){
  if(grossRial<0||refundRial<0||refundRial>grossRial||otherDeductionRial<0||fixedInvoiceFeeRial<0||sellerCourierRial<0||bnplCommissionRial<0)throw new ArgumentException("Negative settlement input.");
  return checked(grossRial-refundRial-otherDeductionRial-fixedInvoiceFeeRial-sellerCourierRial-bnplCommissionRial);
 }
}
internal sealed record BnplPolicyVersion(Guid Id,string ProviderCode,string ProviderName,int Version,int RateBasisPoints,string ApprovalReference,Guid ApprovedBy,DateTimeOffset ApprovedAtUtc);
internal sealed record BnplSellerAcceptance(Guid Id,Guid SellerId,Guid PolicyId,string ProviderCode,int PolicyVersion,int RateBasisPoints,DateTimeOffset AcceptedAtUtc);
internal sealed record BnplPaymentEvidence(Guid Id,Guid OrderId,Guid QuoteId,Guid SellerId,Guid BuyerId,Guid PolicyId,string ProviderCode,string ProviderPaymentReference,long PrincipalRial,long ActualCommissionRial,DateTimeOffset ConfirmedAtUtc);
internal sealed record BnplRefundEvidence(Guid Id,Guid OrderId,Guid PaymentEvidenceId,string ProviderRefundReference,long CumulativeRefundedPrincipalRial,long CumulativeReturnedCommissionRial,DateTimeOffset ConfirmedAtUtc);
internal sealed record BnplFeeAssessment(Guid Id,Guid OrderId,Guid SellerId,Guid PaymentEvidenceId,Guid PolicyId,string ProviderCode,int PolicyVersion,int RateBasisPoints,long PrincipalRial,long CommissionRial,DateTimeOffset AssessedAtUtc);
internal sealed record BnplFeeReversal(Guid Id,Guid AssessmentId,Guid OrderId,Guid SellerId,Guid RefundEvidenceId,long RefundedPrincipalRial,long ReturnedCommissionRial,DateTimeOffset RecordedAtUtc);
public sealed partial class CommerceService
{
 private static string BnplProviderCode(JsonElement x){var code=Text(x,"providerCode",40);if(!System.Text.RegularExpressions.Regex.IsMatch(code,"^[a-z0-9][a-z0-9_-]{0,39}$"))throw new ArgumentException("Provider code.");return code;}
 private async Task<object> SetBnplSellerPolicy(Guid actor,JsonElement x,CancellationToken ct){
  await Admin(actor,ct);if(x.EnumerateObject().Count()!=5)throw new ArgumentException("Unknown policy field.");
  var code=BnplProviderCode(x);var expected=Count(x,"expectedVersion",0,int.MaxValue-1);var rate=Count(x,"rateBasisPoints",0,10000);
  var name=Text(x,"providerName",120);var reference=Text(x,"approvalReference",240);
  var versions=await BoundedBnplPolicies(ct);
  var current=versions.Where(p=>p.ProviderCode==code).OrderByDescending(p=>p.Version).FirstOrDefault();
  if((current?.Version??0)!=expected)throw new CommerceConflict("BNPL_POLICY_VERSION_CHANGED");
  var next=new BnplPolicyVersion(Guid.NewGuid(),code,name,checked(expected+1),rate,reference,actor,clock.UtcNow);
  await Put(next.Id,Guid.Empty,"BNPL_POLICY_VERSION",next,ct);return BnplPolicyProjection(next,false);
 }
 private async Task<List<BnplPolicyVersion>> BoundedBnplPolicies(CancellationToken ct){
  var rows=await db.Documents.AsNoTracking().Where(d=>d.Kind=="BNPL_POLICY_VERSION").OrderBy(d=>d.Id).Take(20001).ToListAsync(ct);
  FinanceLimit(rows.Count);return rows.Select(FinanceDocument<BnplPolicyVersion>).ToList();
 }
 private static object BnplPolicyProjection(BnplPolicyVersion p,bool accepted)=>new{policyId=p.Id,p.ProviderCode,p.ProviderName,p.Version,p.RateBasisPoints,p.ApprovalReference,p.ApprovedAtUtc,accepted};
 private async Task<object> AcceptBnplSellerPolicy(Guid actor,JsonElement x,CancellationToken ct){
  await Seller(actor,ct);if(x.EnumerateObject().Count()!=3||!x.TryGetProperty("accepted",out var yes)||yes.ValueKind!=JsonValueKind.True)throw new ArgumentException("Explicit acceptance required.");
  var id=Id(x,"policyId");var version=Count(x,"expectedVersion",1,int.MaxValue);
  var policy=await Get<BnplPolicyVersion>(id,"BNPL_POLICY_VERSION",ct);
  var current=(await BoundedBnplPolicies(ct)).Where(p=>p.ProviderCode==policy.ProviderCode).OrderByDescending(p=>p.Version).FirstOrDefault();
  if(current?.Id!=policy.Id||policy.Version!=version)throw new CommerceConflict("BNPL_POLICY_VERSION_CHANGED");
  var prior=(await db.Documents.AsNoTracking().Where(d=>d.Kind=="BNPL_SELLER_ACCEPTANCE"&&d.OwnerId==actor).ToListAsync(ct)).Select(FinanceDocument<BnplSellerAcceptance>).SingleOrDefault(a=>a.PolicyId==id);
  if(prior is null){var acceptance=new BnplSellerAcceptance(Guid.NewGuid(),actor,id,policy.ProviderCode,version,policy.RateBasisPoints,clock.UtcNow);await Put(acceptance.Id,actor,"BNPL_SELLER_ACCEPTANCE",acceptance,ct);}
  return new{sellerId=actor,policyId=id,version,accepted=true};
 }
 // Invoked only by future authenticated provider reconciliation. No route
 // exposes evidence creation or fee posting. Existing checkout stays blocked.
 internal async Task<BnplFeeAssessment> AssessBnplSellerFeeAsync(Guid orderId,CancellationToken ct){
  db.ChangeTracker.Clear();await using var tx=await db.Database.BeginTransactionAsync(ct);await db.Database.ExecuteSqlRawAsync("SELECT pg_advisory_xact_lock(48710261004)",ct);
  var order=await Get<Order>(orderId,"ORDER",ct);
  if(order.State=="CANCELLED"||order.RefundState!="NONE"||order.DeliveryResolution is not null)throw new CommerceConflict("BNPL_ORDER_NOT_ELIGIBLE");
  var proof=await Owned<BnplPaymentEvidence>(orderId,"BNPL_PAYMENT_EVIDENCE",ct)??throw new CommerceConflict("BNPL_PAYMENT_NOT_VERIFIED");
  if(proof.OrderId!=orderId||proof.SellerId!=order.SellerId||proof.BuyerId!=order.BuyerId||proof.PrincipalRial<=0||proof.ConfirmedAtUtc<order.CreatedAtUtc||proof.ConfirmedAtUtc>clock.UtcNow||string.IsNullOrWhiteSpace(proof.ProviderPaymentReference)||order.CashPaidRial<0||order.CreditPaidRial<0||
    (decimal)order.CashPaidRial+order.CreditPaidRial+proof.PrincipalRial!=order.TotalRial)throw new CommerceConflict("BNPL_PAYMENT_EVIDENCE_MISMATCH");
  var quote=await Get<Quote>(proof.QuoteId,"QUOTE",ct);
  if(!quote.Used||quote.BuyerId!=order.BuyerId||quote.SellerId!=order.SellerId||quote.FulfillmentMode!=order.FulfillmentMode||quote.ItemsTotalRial!=order.TotalRial||quote.ExpiresAtUtc<order.CreatedAtUtc)throw new CommerceConflict("BNPL_QUOTE_MISMATCH");
  var policy=await Get<BnplPolicyVersion>(proof.PolicyId,"BNPL_POLICY_VERSION",ct);
  var approved=(await BoundedBnplPolicies(ct)).Where(p=>p.ProviderCode==proof.ProviderCode&&p.ApprovedAtUtc<=order.CreatedAtUtc).OrderByDescending(p=>p.Version).FirstOrDefault();
  if(approved?.Id!=policy.Id||policy.ProviderCode!=proof.ProviderCode)throw new CommerceConflict("BNPL_FROZEN_POLICY_MISMATCH");
  var acceptance=(await db.Documents.AsNoTracking().Where(d=>d.Kind=="BNPL_SELLER_ACCEPTANCE"&&d.OwnerId==order.SellerId).ToListAsync(ct)).Select(FinanceDocument<BnplSellerAcceptance>).SingleOrDefault(a=>a.PolicyId==policy.Id);
  if(acceptance is null||acceptance.SellerId!=order.SellerId||acceptance.ProviderCode!=policy.ProviderCode||acceptance.PolicyVersion!=policy.Version||acceptance.RateBasisPoints!=policy.RateBasisPoints||acceptance.AcceptedAtUtc<policy.ApprovedAtUtc||acceptance.AcceptedAtUtc>order.CreatedAtUtc)throw new CommerceConflict("BNPL_SELLER_ACCEPTANCE_REQUIRED");
  var fee=BnplSellerFeeAmounts.Calculate(proof.PrincipalRial,policy.RateBasisPoints);
  if(proof.ActualCommissionRial!=fee.CommissionRial)throw new CommerceConflict("BNPL_COMMISSION_RECONCILIATION_REQUIRED");
  var prior=await Owned<BnplFeeAssessment>(orderId,"BNPL_FEE_ASSESSMENT",ct);
  if(prior is not null){
   if(prior.PaymentEvidenceId!=proof.Id||prior.OrderId!=orderId||prior.SellerId!=order.SellerId||prior.PolicyId!=policy.Id||prior.PrincipalRial!=fee.PrincipalRial||prior.CommissionRial!=fee.CommissionRial)throw new CommerceConflict("BNPL_FEE_ALREADY_ASSESSED");
   await tx.CommitAsync(ct);return prior;
  }
  var result=new BnplFeeAssessment(Guid.NewGuid(),orderId,order.SellerId,proof.Id,policy.Id,policy.ProviderCode,policy.Version,policy.RateBasisPoints,fee.PrincipalRial,fee.CommissionRial,clock.UtcNow);
  await Put(result.Id,orderId,"BNPL_FEE_ASSESSMENT",result,ct);await db.SaveChangesAsync(ct);await tx.CommitAsync(ct);return result;
 }
 // A refund does not imply that a provider returned its commission.
 // Record ONLY verified cumulative returned commission and never reverse twice.
 internal async Task<BnplFeeReversal> RecordBnplFeeReversalAsync(Guid orderId,Guid refundEvidenceId,CancellationToken ct){
  db.ChangeTracker.Clear();await using var tx=await db.Database.BeginTransactionAsync(ct);await db.Database.ExecuteSqlRawAsync("SELECT pg_advisory_xact_lock(48710261004)",ct);
  var fee=await Owned<BnplFeeAssessment>(orderId,"BNPL_FEE_ASSESSMENT",ct)??throw new CommerceConflict("BNPL_FEE_NOT_ASSESSED");
  var proof=await Get<BnplRefundEvidence>(refundEvidenceId,"BNPL_REFUND_EVIDENCE",ct);
  if(proof.Id!=refundEvidenceId||proof.OrderId!=orderId||proof.PaymentEvidenceId!=fee.PaymentEvidenceId||proof.ConfirmedAtUtc<fee.AssessedAtUtc||proof.ConfirmedAtUtc>clock.UtcNow||string.IsNullOrWhiteSpace(proof.ProviderRefundReference)||proof.CumulativeRefundedPrincipalRial<=0||proof.CumulativeRefundedPrincipalRial>fee.PrincipalRial||proof.CumulativeReturnedCommissionRial<0||proof.CumulativeReturnedCommissionRial>fee.CommissionRial)throw new CommerceConflict("BNPL_REFUND_EVIDENCE_MISMATCH");
  var previous=(await db.Documents.AsNoTracking().Where(d=>d.OwnerId==orderId&&d.Kind=="BNPL_FEE_REVERSAL").ToListAsync(ct)).Select(FinanceDocument<BnplFeeReversal>).ToList();
  var same=previous.SingleOrDefault(x=>x.RefundEvidenceId==refundEvidenceId);if(same is not null){await tx.CommitAsync(ct);return same;}
  var principal=previous.Sum(x=>x.RefundedPrincipalRial);var commission=previous.Sum(x=>x.ReturnedCommissionRial);
  if(proof.CumulativeRefundedPrincipalRial<principal||proof.CumulativeReturnedCommissionRial<commission||proof.CumulativeRefundedPrincipalRial==principal&&proof.CumulativeReturnedCommissionRial==commission)throw new CommerceConflict("BNPL_REFUND_DUPLICATE_OR_STALE");
  var result=new BnplFeeReversal(Guid.NewGuid(),fee.Id,orderId,fee.SellerId,proof.Id,proof.CumulativeRefundedPrincipalRial-principal,proof.CumulativeReturnedCommissionRial-commission,clock.UtcNow);
  await Put(result.Id,orderId,"BNPL_FEE_REVERSAL",result,ct);await db.SaveChangesAsync(ct);await tx.CommitAsync(ct);return result;
 }
 public async Task<object> SellerBnplContractsAsync(Guid actor,int page,CancellationToken ct){await Seller(actor,ct);return await BnplContractsRead(actor,page,false,ct);}
 public async Task<object> FinanceBnplContractsAsync(Guid actor,int page,CancellationToken ct){await Permission(actor,"FINANCE",ct);return await BnplContractsRead(actor,page,true,ct);}
 private async Task<object> BnplContractsRead(Guid actor,int page,bool finance,CancellationToken ct){
  FinancePage(page);
  var policies=(await BoundedBnplPolicies(ct)).GroupBy(p=>p.ProviderCode).Select(g=>g.OrderByDescending(p=>p.Version).First()).OrderBy(p=>p.ProviderCode).ToList();
  if(policies.Count>100)throw new CommerceConflict("BNPL_PROVIDER_CAPACITY");
  var accepts=finance?new HashSet<Guid>():(await db.Documents.AsNoTracking().Where(d=>d.Kind=="BNPL_SELLER_ACCEPTANCE"&&d.OwnerId==actor).ToListAsync(ct)).Select(FinanceDocument<BnplSellerAcceptance>).Select(a=>a.PolicyId).ToHashSet();
  var query=db.Documents.AsNoTracking().Where(x=>x.Kind=="BNPL_FEE_ASSESSMENT");
  if(!finance)query=query.Where(x=>EF.Functions.JsonContains(x.Body,JsonSerializer.Serialize(new{SellerId=actor})));
  var fees=(await query.OrderBy(x=>x.Id).Skip((page-1)*20).Take(20).ToListAsync(ct)).Select(FinanceDocument<BnplFeeAssessment>).ToArray();
  var ids=fees.Select(x=>x.OrderId).ToArray();var reversals=(await db.Documents.AsNoTracking().Where(d=>d.Kind=="BNPL_FEE_REVERSAL"&&ids.Contains(d.OwnerId)).ToListAsync(ct)).Select(FinanceDocument<BnplFeeReversal>).ToArray();
  var items=fees.Select(x=>{
   if(!finance&&x.SellerId!=actor||x.CommissionRial!=BnplSellerFeeAmounts.Calculate(x.PrincipalRial,x.RateBasisPoints).CommissionRial)throw new CommerceConflict("BNPL_ASSESSMENT_INCONSISTENT");
   var related=reversals.Where(y=>y.AssessmentId==x.Id&&y.OrderId==x.OrderId&&y.SellerId==x.SellerId).ToArray();var refunded=related.Sum(y=>y.RefundedPrincipalRial);var reversed=related.Sum(y=>y.ReturnedCommissionRial);
   if(refunded>x.PrincipalRial||reversed>x.CommissionRial)throw new CommerceConflict("BNPL_REVERSAL_INCONSISTENT");
   return new{orderId=x.OrderId,orderReference=FinanceReference(x.OrderId),sellerId=x.SellerId,x.ProviderCode,x.PolicyVersion,x.RateBasisPoints,x.PrincipalRial,x.CommissionRial,refundedPrincipalRial=refunded,returnedCommissionRial=reversed,netCommissionRial=x.CommissionRial-reversed,state="AWAITING_EXTERNAL_SETTLEMENT",x.AssessedAtUtc};
  }).ToArray();
  if(finance)await Permission(actor,"FINANCE",ct);else await Seller(actor,ct);
  return new{sellerId=finance?(Guid?)null:actor,page,pageSize=20,providerAvailable=false,policies=policies.Select(p=>BnplPolicyProjection(p,accepts.Contains(p.Id))).ToArray(),items};
 }
}
