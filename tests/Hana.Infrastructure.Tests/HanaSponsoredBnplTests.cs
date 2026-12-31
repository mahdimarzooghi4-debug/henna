using System.Text.Json;
using Hana.Infrastructure.Commerce;
using Xunit;
namespace Hana.Infrastructure.Tests;
public sealed class HanaSponsoredBnplTests
{
 [Fact] public void SponsoredReserveHasNoDebtUntilExactPurchaseAndPayment()
 {
  var now=DateTimeOffset.UtcNow;var r=new SponsoredBnplReservation(Guid.NewGuid(),Guid.NewGuid(),Guid.NewGuid(),Guid.NewGuid(),Guid.NewGuid(),Guid.NewGuid(),"v1","test-provider",new string('a',64),"v1",40000000,now.AddDays(-10),now.AddDays(10),new(){Guid.NewGuid()});
  SponsoredBnplEvent E(int sequence,string kind,object body)=>new(r.Id,sequence,kind,JsonSerializer.SerializeToElement(body));
  var zero=HanaSponsoredBnpl.Project(r,Array.Empty<SponsoredBnplEvent>(),now);
  Assert.Equal(40000000L,zero.UnusedRial);Assert.Equal(0L,zero.DueRial);
  var purchase=new SponsoredBnplPurchase("purchase-proof","order-provider-1",30000000,now.AddDays(-9),new(){new("installment-1",10000000,now.AddDays(-1)),new("installment-2",20000000,now.AddDays(20))},Guid.NewGuid(),r.AccountId,"authorized-checkout",false);
  var first=E(1,"PURCHASE",purchase);var paid=E(2,"PAYMENT",new SponsoredBnplPayment("paid-proof","order-provider-1","installment-1",10000000,now,"bank-confirmation"));
  var refund=E(3,"REFUND",new SponsoredBnplRefund("refund-proof","order-provider-1","installment-1",2000000,2000000,now,"bank-return"));
  var release=E(4,"RELEASE",new SponsoredBnplRelease("release-proof",12000000,now));
  var state=HanaSponsoredBnpl.Project(r,new[]{first,paid,refund,release},now);
  Assert.True(state.Closed);Assert.Equal(0L,state.UnusedRial);Assert.Equal(28000000L,state.ConsumedRial);Assert.Equal(20000000L,state.DueRial);Assert.Equal(8000000L,state.PaidRial);Assert.Equal(12000000L,state.ReleasedRial);
  Assert.Throws<CommerceConflict>(()=>HanaSponsoredBnpl.Project(r,new[]{E(1,"PURCHASE",purchase with{BeneficiaryPrincipalLiability=true})},now));
  Assert.Throws<CommerceConflict>(()=>HanaSponsoredBnpl.Project(r,new[]{first,E(2,"RELEASE",new SponsoredBnplRelease("bad-release",30000000,now))},now));
  Assert.Throws<CommerceConflict>(()=>HanaSponsoredBnpl.Project(r,new[]{first,E(2,"PAYMENT",new SponsoredBnplPayment("bad-paid","order-provider-1","installment-2",20000000,now,"bank-future"))},now));
  Assert.Throws<CommerceConflict>(()=>HanaSponsoredBnpl.Project(r,new[]{first,paid,E(3,"REFUND",new SponsoredBnplRefund("fake-cash","order-provider-1","installment-1",2000000,2000000,now,null))},now));
 }
}
