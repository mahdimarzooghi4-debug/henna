using Hana.Infrastructure.Commerce;
namespace Hana.Infrastructure.Tests;
public class SellerSettlementEligibilityTests
{
 private static Order Collected(DateTimeOffset received,string mode="PICKUP")=>new(Guid.NewGuid(),Guid.NewGuid(),Guid.NewGuid(),"GOOD",mode,
  new(Guid.NewGuid(),Guid.NewGuid(),Guid.NewGuid(),"Test",0,0),[],100,100,0,null,"COLLECTED","NONE",1,received.AddHours(-2),received,null);
 private static Incident IncidentFor(Order o,string state,bool penalty=false)=>new(Guid.NewGuid(),o.Id,Guid.NewGuid(),o.BuyerId,o.SellerId,"DAMAGED_ITEM",1,"reference",state,
  o.ReceivedAtUtc!.Value,null,null,null,null,null,penalty,0);
 [Fact]
 public void DeliveryWithoutChargeEvidenceCannotEnterSettlement()
 {
  var now=DateTimeOffset.Parse("2026-10-10T12:00:00Z");
  var o=Collected(now.AddDays(-1),"DELIVERY");
  Assert.Equal(SellerSettlementEligibility.DeliveryEvidenceMissing,SellerSettlementEligibility.Assess(o,[],true,now));
  Assert.Equal(SellerSettlementEligibility.ReceiptEvidenceMissing,SellerSettlementEligibility.Assess(o with{ReceivedAtUtc=null},[],true,now));
  Assert.Equal(SellerSettlementEligibility.Ineligible,SellerSettlementEligibility.Assess(o with{State="CANCELLED"},[],true,now));
 }
 [Fact]
 public void PickupUsesIssueHoldAndIranDayWithoutClaimingPayment()
 {
  var now=DateTimeOffset.Parse("2026-10-10T12:00:00Z");
  var o=Collected(now.AddDays(-1));
  Assert.Equal(SellerSettlementEligibility.AwaitingPreparation,SellerSettlementEligibility.Assess(o,[],true,now));
  Assert.Equal(SellerSettlementEligibility.FeeUnconfigured,SellerSettlementEligibility.Assess(o,[],false,now));
  Assert.Equal(SellerSettlementEligibility.IncidentHold,SellerSettlementEligibility.Assess(o,[IncidentFor(o,"UNDER_REVIEW")],true,now));
  Assert.Equal(SellerSettlementEligibility.IncidentHold,SellerSettlementEligibility.Assess(o,[IncidentFor(o,"AWAITING_RETURN")],true,now));
  Assert.Equal(SellerSettlementEligibility.IncidentHold,SellerSettlementEligibility.Assess(o,[IncidentFor(o,"AWAITING_REPLACEMENT",true) with{Type="EXPIRED_ITEM"}],true,now));
  Assert.Equal(SellerSettlementEligibility.AwaitingPreparation,SellerSettlementEligibility.Assess(o,[IncidentFor(o,"RESOLVED") with{Type="COUNTERFEIT_ITEM"}],true,now));
  Assert.Equal(SellerSettlementEligibility.AwaitingPreparation,SellerSettlementEligibility.Assess(o,[IncidentFor(o,"AWAITING_RETURN",true)],true,now));
  Assert.Equal(SellerSettlementEligibility.AwaitingIssueWindow,SellerSettlementEligibility.Assess(Collected(now.AddHours(-1)),[],true,now));
  Assert.Equal(SellerSettlementEligibility.AwaitingDailyCycle,SellerSettlementEligibility.Assess(Collected(now.AddHours(-2)),[],true,now));
 }
}
