using Hana.Infrastructure.Commerce;
namespace Hana.Infrastructure.Tests;
public class SellerDailyPayoutEngineTests
{
 private static Settlement Row(Guid seller,long gross,long refund=0,long penalty=0,long fee=100)
 {
  var net=gross-refund-penalty-fee;
  return new(Guid.NewGuid(),Guid.NewGuid(),seller,gross,refund,penalty,fee,"fee-ci",net,net<0?"FINANCE_REVIEW_REQUIRED":"READY_FOR_BANK_TRANSFER",DateTimeOffset.Parse("2026-12-29T21:00:00Z"));
 }
 private static readonly DateOnly Day=new(2026,12,29);
 private static readonly Guid Cycle=SellerSettlementCycleEvidence.Id(SellerSettlementCycleEvidence.CycleKind,SellerSettlementCycleEvidence.DateKey(Day));
 private static readonly DateTimeOffset Cutoff=SellerSettlementCycleEvidence.Cutoff(Day);
 [Fact]
 public void DailyBatchAggregatesOwnInvoicesAndDoesNotOffsetReviewRows()
 {
  var seller=Guid.NewGuid();var other=Guid.NewGuid();var a=Row(seller,1000,100,20);var b=Row(seller,2000,200,30);var review=Row(seller,10);var foreign=Row(other,4000);
  var result=SellerDailyPayoutEngine.Prepare(Day,Cycle,Cutoff,Cutoff.AddMinutes(1),[a,b,review,foreign],[]);
  Assert.Equal(2,result.Count);
  var own=Assert.Single(result.Where(p=>p.SellerId==seller));
  Assert.Equal(2450L,own.NetRial);Assert.Equal(3000L,own.GrossRial);Assert.Equal(300L,own.RefundRial);Assert.Equal(50L,own.PenaltyRial);Assert.Equal(200L,own.FixedFeeRial);
  Assert.Equal(2,own.Lines.Count);Assert.Contains(own.Lines,l=>l.SettlementId==a.Id&&l.OrderId==a.OrderId);
  Assert.DoesNotContain(own.Lines,l=>l.SettlementId==review.Id||l.SettlementId==foreign.Id);
  Assert.Equal(SellerDailyPayoutEngine.AwaitingBank,own.State);
  Assert.Equal(own.Id,SellerDailyPayoutEngine.BatchId(Day,seller));
  Assert.NotEqual(own.Id,SellerDailyPayoutEngine.BatchId(Day.AddDays(1),seller));
 }
 [Fact]
 public void DuplicateSourcesInvalidCutoffsAndContradictoryAmountsFailClosed()
 {
  var a=Row(Guid.NewGuid(),1000);
  Assert.Throws<InvalidOperationException>(()=>SellerDailyPayoutEngine.Prepare(Day,Cycle,Cutoff,Cutoff,[a,a],[]));
  Assert.Throws<InvalidOperationException>(()=>SellerDailyPayoutEngine.Prepare(Day,Cycle,Cutoff,Cutoff,[a],[a.Id]));
  Assert.Throws<InvalidOperationException>(()=>SellerDailyPayoutEngine.Prepare(Day,Cycle,Cutoff,Cutoff,[a with{NetRial=1}],[]));
  Assert.Throws<ArgumentException>(()=>SellerDailyPayoutEngine.Prepare(Day,Cycle,Cutoff,Cutoff.AddSeconds(-1),[a],[]));
  var zero=Assert.Single(SellerDailyPayoutEngine.Prepare(Day,Cycle,Cutoff,Cutoff,[Row(a.SellerId,100)],[]));
  Assert.Equal(0L,zero.NetRial);Assert.Equal(SellerDailyPayoutEngine.NoTransfer,zero.State);
 }
 [Fact]
 public async Task DisabledProviderAndEvidenceValidationNeverInventPayment()
 {
  var request=new SellerBankPayoutRequest(Guid.NewGuid(),Guid.NewGuid(),1000,"verified-destination-ci");
  var evidence=new SellerBankPayoutEvidence(request.PayoutId,request.SellerId,request.AmountRial,request.VerifiedDestinationReference,"ci-receipt","ACCEPTED");
  Assert.False(SellerBankPayoutEvidenceBinding.IsConfirmed(request,evidence));
  Assert.False(SellerBankPayoutEvidenceBinding.IsConfirmed(request,evidence with{State="CONFIRMED_RECONCILED",AmountRial=1001}));
  Assert.False(SellerBankPayoutEvidenceBinding.IsConfirmed(request,evidence with{State="CONFIRMED_RECONCILED",SellerId=Guid.NewGuid()}));
  Assert.True(SellerBankPayoutEvidenceBinding.IsConfirmed(request,evidence with{State="CONFIRMED_RECONCILED"}));
  var disabled=new DisabledSellerBankPayoutProvider();
  Assert.False(disabled.IsAvailable);
  await Assert.ThrowsAsync<InvalidOperationException>(()=>disabled.SubmitAsync(request,CancellationToken.None));
  await Assert.ThrowsAsync<InvalidOperationException>(()=>disabled.LookupAsync(request.PayoutId,CancellationToken.None));
 }
}
