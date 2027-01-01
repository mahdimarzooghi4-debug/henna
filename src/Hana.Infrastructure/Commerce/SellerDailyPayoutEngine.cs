using System.Globalization;
using Microsoft.EntityFrameworkCore;
using System.Text.Json;

namespace Hana.Infrastructure.Commerce;

/// <summary>One immutable internal payout intent per seller and verified Iran business date.
/// This is not a bank instruction or proof of funds movement.</summary>
public static class SellerDailyPayoutEngine
{
 public const string Kind="SELLER_DAILY_PAYOUT";
 public const string AwaitingBank="AWAITING_VERIFIED_BANK_DESTINATION";
 public const string NoTransfer="NO_BANK_TRANSFER_REQUIRED";
 public static Guid BatchId(DateOnly date,Guid sellerId)=>
  SellerSettlementCycleEvidence.Id(Kind,SellerSettlementCycleEvidence.DateKey(date)+":"+sellerId.ToString("D"));
 public static IReadOnlyList<SellerDailyPayout> Prepare(DateOnly date,Guid cycleId,DateTimeOffset cutoff,DateTimeOffset preparedAt,
   IReadOnlyCollection<Settlement> settlements,IReadOnlyCollection<Guid> alreadyBatched)
 {
  if(cycleId!=SellerSettlementCycleEvidence.Id(SellerSettlementCycleEvidence.CycleKind,SellerSettlementCycleEvidence.DateKey(date))
    ||cutoff!=SellerSettlementCycleEvidence.Cutoff(date)||preparedAt<cutoff)
    throw new ArgumentException("Verified settlement cycle required.");
  if(settlements.Any(s=>s.Id==Guid.Empty||s.OrderId==Guid.Empty||s.SellerId==Guid.Empty||s.GrossRial<0||s.RefundRial<0||s.PenaltyRial<0||s.FixedFeeRial<0||s.HennaSpecialDifferenceRial<0||s.HennaSpecialDifferenceRial>s.GrossRial||
    checked(s.GrossRial-s.RefundRial-s.PenaltyRial-s.FixedFeeRial)!=s.NetRial||string.IsNullOrWhiteSpace(s.FeeVersion)||
    (s.NetRial<0||s.HennaSpecialDifferenceRial>0?s.State!="FINANCE_REVIEW_REQUIRED":s.State!="READY_FOR_BANK_TRANSFER")))
    throw new InvalidOperationException("Invalid immutable settlement evidence.");
  if(settlements.Select(s=>s.Id).Distinct().Count()!=settlements.Count||
    settlements.Select(s=>s.OrderId).Distinct().Count()!=settlements.Count||
    settlements.Any(s=>alreadyBatched.Contains(s.Id)))
    throw new InvalidOperationException("Settlement already batched or duplicate source.");
  var result=new List<SellerDailyPayout>();
  // Negative rows remain in finance review; they never reduce another valid
  // invoice or disappear from the original per-invoice settlement report.
  foreach(var g in settlements.Where(s=>s.State=="READY_FOR_BANK_TRANSFER"&&s.HennaSpecialDifferenceRial==0).GroupBy(s=>s.SellerId).OrderBy(g=>g.Key))
  {
   var lines=g.OrderBy(s=>s.Id).Select(s=>new SellerDailyPayoutLine(s.Id,s.OrderId,s.GrossRial,s.RefundRial,s.PenaltyRial,s.FixedFeeRial,s.NetRial,s.FeeVersion)).ToList();
   long gross=lines.Sum(s=>s.GrossRial),refund=lines.Sum(s=>s.RefundRial),penalty=lines.Sum(s=>s.PenaltyRial),fee=lines.Sum(s=>s.FixedFeeRial),net=lines.Sum(s=>s.NetRial);
   if(checked(gross-refund-penalty-fee)!=net)throw new InvalidOperationException("Batch totals inconsistent.");
   result.Add(new SellerDailyPayout(BatchId(date,g.Key),cycleId,g.Key,SellerSettlementCycleEvidence.DateKey(date),cutoff,preparedAt,gross,refund,penalty,fee,net,net==0?NoTransfer:AwaitingBank,lines));
  }
  return result;
 }
}

// Explicit future bank boundary. No registered implementation, credentials,
// external call, auto-submit or fictional receipt exists in this package.
// The verified destination identifier must come from an approved seller
// ownership verifier, never from a seller-submitted opaque string.
public sealed record SellerBankPayoutRequest(Guid PayoutId,Guid SellerId,long AmountRial,string VerifiedDestinationReference);
public sealed record SellerBankPayoutEvidence(Guid PayoutId,Guid SellerId,long AmountRial,string VerifiedDestinationReference,string BankReference,string State);
public interface ISellerBankPayoutProvider
{
 bool IsAvailable{get;}
 Task<SellerBankPayoutEvidence> SubmitAsync(SellerBankPayoutRequest request,CancellationToken ct);
 Task<SellerBankPayoutEvidence?> LookupAsync(Guid payoutId,CancellationToken ct);
}
public sealed class DisabledSellerBankPayoutProvider:ISellerBankPayoutProvider
{
 public bool IsAvailable=>false;
 public Task<SellerBankPayoutEvidence> SubmitAsync(SellerBankPayoutRequest request,CancellationToken ct)=>
  Task.FromException<SellerBankPayoutEvidence>(new InvalidOperationException("BANK_PAYOUT_PROVIDER_DISABLED"));
 public Task<SellerBankPayoutEvidence?> LookupAsync(Guid payoutId,CancellationToken ct)=>
  Task.FromException<SellerBankPayoutEvidence?>(new InvalidOperationException("BANK_PAYOUT_PROVIDER_DISABLED"));
}
public static class SellerBankPayoutEvidenceBinding
{
 // Provider evidence is valid only after trusted authentication and exact
 // binding; a successful transport or accepted response is never PAID.
 public static bool IsConfirmed(SellerBankPayoutRequest request,SellerBankPayoutEvidence evidence)=>
  request.PayoutId!=Guid.Empty&&request.SellerId!=Guid.Empty&&request.AmountRial>0&&
  !string.IsNullOrWhiteSpace(request.VerifiedDestinationReference)&&
  evidence.PayoutId==request.PayoutId&&evidence.SellerId==request.SellerId&&
  evidence.AmountRial==request.AmountRial&&string.Equals(evidence.VerifiedDestinationReference,request.VerifiedDestinationReference,StringComparison.Ordinal)&&
  !string.IsNullOrWhiteSpace(evidence.BankReference)&&evidence.State=="CONFIRMED_RECONCILED";
}
