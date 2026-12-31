using Hana.Infrastructure.Commerce;
using Xunit;
namespace Hana.Infrastructure.Tests;
public sealed class HanaFeeAllocationTests
{
 [Fact] public void FeeSplitAndVerifiedFundReservationAreExact()
 {
  var id=Guid.NewGuid();var order=Guid.NewGuid();var seller=Guid.NewGuid();
  var time=DateTimeOffset.UtcNow;
  var fee=HanaFeeAllocation.Split(new Settlement(id,order,seller,1000000,0,0,100001,"v1",899999,"READY_FOR_BANK_TRANSFER",time));
  Assert.Equal(50000L,fee.CharityRial);Assert.Equal(50001L,fee.OperatingRial);
  var noCash=HanaFeeAllocation.Balance(new[]{fee},Array.Empty<VerifiedHanaFeeCollection>(),Array.Empty<HanaCharityReservation>());
  Assert.Equal(0L,noCash.AvailableRial);
  var collection=new VerifiedHanaFeeCollection(id,"v1",100001,"test-bank",time);
  var reserved=new HanaCharityReservation(Guid.NewGuid(),20000);
  var balance=HanaFeeAllocation.Balance(new[]{fee},new[]{collection},new[]{reserved});
  Assert.Equal(30000L,balance.AvailableRial);Assert.Equal(50000L,balance.CollectedRial);
  Assert.Throws<CommerceConflict>(()=>HanaFeeAllocation.Balance(new[]{fee},new[]{collection,collection},new[]{reserved}));
  Assert.Throws<CommerceConflict>(()=>HanaFeeAllocation.Balance(new[]{fee},new[]{collection with{CollectedRial=100000}},new[]{reserved}));
  Assert.Throws<CommerceConflict>(()=>HanaFeeAllocation.Balance(new[]{fee},new[]{collection},new[]{reserved,reserved}));
  Assert.Throws<CommerceConflict>(()=>HanaFeeAllocation.Balance(new[]{fee},new[]{collection},new[]{reserved with{AmountRial=50001}}));
 }
}
