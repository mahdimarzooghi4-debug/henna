using Hana.Infrastructure.Commerce;
namespace Hana.Infrastructure.Tests;
public class SellerSettlementCycleEvidenceTests
{
 [Fact]
 public void IranCutoffAllowsDelayedRecoveryOnlyWithUnchangedRecentEvidence()
 {
  var day=new DateOnly(2026,12,24);
  var cutoff=SellerSettlementCycleEvidence.Cutoff(day);
  Assert.Equal(DateTimeOffset.Parse("2026-12-24T20:30:00Z"),cutoff);
  Assert.Equal(day.AddDays(1),SellerSettlementCycleEvidence.LocalDate(cutoff));
  var snapshot=new SettlementCheckpoint(Guid.NewGuid(),day,cutoff.AddMinutes(-1),"fingerprint");
  Assert.True(SellerSettlementCycleEvidence.IsCheckpointWindow(snapshot.ObservedAtUtc));
  Assert.False(SellerSettlementCycleEvidence.IsCheckpointWindow(cutoff));
  Assert.True(SellerSettlementCycleEvidence.CanRecover(snapshot,day,cutoff.AddHours(8),"fingerprint"));
  Assert.False(SellerSettlementCycleEvidence.CanRecover(snapshot,day,cutoff.AddHours(8),"changed"));
  Assert.False(SellerSettlementCycleEvidence.CanRecover(snapshot,day.AddDays(1),cutoff.AddDays(1),"fingerprint"));
  Assert.False(SellerSettlementCycleEvidence.CanRecover(snapshot with{ObservedAtUtc=cutoff},day,cutoff.AddHours(1),"fingerprint"));
  Assert.False(SellerSettlementCycleEvidence.CanRecover(snapshot with{ObservedAtUtc=cutoff.AddMinutes(-6)},day,cutoff.AddHours(1),"fingerprint"));
  Assert.False(SellerSettlementCycleEvidence.CanRecover(snapshot,day,cutoff.AddSeconds(-1),"fingerprint"));
 }
 [Fact]
 public void RevisionChangesInvalidateEvenRevertedValuesAndIdsAreStable()
 {
  var a=new CommerceDocument{Id=Guid.NewGuid(),OwnerId=Guid.NewGuid(),Kind="ORDER",Revision=1,Body="{\"State\":\"COLLECTED\"}"};
  var b=new CommerceDocument{Id=Guid.NewGuid(),Kind="FEE",Revision=1,Body="{}"};
  var fingerprint=SellerSettlementCycleEvidence.Fingerprint([a,b]);
  Assert.Equal(fingerprint,SellerSettlementCycleEvidence.Fingerprint([b,a]));
  a.Revision++;
  Assert.NotEqual(fingerprint,SellerSettlementCycleEvidence.Fingerprint([a,b]));
  Assert.Equal(SellerSettlementCycleEvidence.Id("cycle","2026-12-24"),SellerSettlementCycleEvidence.Id("cycle","2026-12-24"));
  Assert.NotEqual(SellerSettlementCycleEvidence.Id("cycle","2026-12-24"),SellerSettlementCycleEvidence.Id("cycle","2026-12-25"));
 }
}
