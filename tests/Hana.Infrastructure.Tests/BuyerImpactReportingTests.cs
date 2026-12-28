using Hana.Infrastructure.Commerce;
using Xunit;
namespace Hana.Infrastructure.Tests;
public sealed class BuyerImpactReportingTests
{
 [Fact] public void ClosedMonthUsesActualCollectedRecordsAndNetCreditNeverAttributesDonation()
 {
  var (start,end)=BuyerImpactReporting.Period(1405,8);
  var buyer=Guid.NewGuid();var seller=Guid.NewGuid();var grant=Guid.NewGuid();var household=Guid.NewGuid();
  var id=Guid.NewGuid();var address=new BuyerAddress(Guid.NewGuid(),buyer,Guid.NewGuid(),"test",35m,51m);
  var received=start.AddHours(1);
  var paid=new Order(id,buyer,seller,"PERSONAL","PICKUP",address,
   [new(Guid.NewGuid(),Guid.NewGuid(),Guid.NewGuid(),2,100,50,150,1),new(Guid.NewGuid(),Guid.NewGuid(),Guid.NewGuid(),1,100,100,0,0)],
   300,150,150,grant,"COLLECTED","PARTIAL",4,start,received,null);
  var other=paid with{Id=Guid.NewGuid(),Items=[new(Guid.NewGuid(),Guid.NewGuid(),Guid.NewGuid(),1,50,0,50,0)],TotalRial=50,CashPaidRial=0,CreditPaidRial=50,RefundState="NONE"};
  var cancelled=other with{Id=Guid.NewGuid(),State="CANCELLED"};var nextMonth=other with{Id=Guid.NewGuid(),ReceivedAtUtc=end};
  var grants=new Dictionary<Guid,CreditGrant>{{grant,new(grant,buyer,Guid.NewGuid(),500,300,end.AddDays(1),[],household)}};
  var r=BuyerImpactReporting.Build(Guid.NewGuid(),1405,8,end.AddHours(1),[paid,other,cancelled,nextMonth],grants,Guid.NewGuid());
  Assert.Equal(2,r.CompletedOrders);Assert.Equal(250,r.NetPurchasesRial);Assert.Equal(2,r.SupportFundedOrders);Assert.Equal(125,r.SupportSpentRial);Assert.Equal(1,r.VerifiedHouseholds);
  Assert.Throws<CommerceConflict>(()=>BuyerImpactReporting.Build(Guid.NewGuid(),1405,8,end.AddSeconds(-1),[paid],grants,Guid.NewGuid()));
  Assert.Throws<CommerceConflict>(()=>BuyerImpactReporting.Build(Guid.NewGuid(),1405,8,end,[paid],new Dictionary<Guid,CreditGrant>(),Guid.NewGuid()));
  var empty=BuyerImpactReporting.Build(Guid.NewGuid(),1405,8,end,[],grants,Guid.NewGuid());
  Assert.Equal(0,empty.CompletedOrders);Assert.Equal(0,empty.SupportSpentRial);
 }
}
