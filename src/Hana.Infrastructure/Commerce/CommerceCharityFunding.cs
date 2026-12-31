using System.Text.Json;
using Microsoft.EntityFrameworkCore;

namespace Hana.Infrastructure.Commerce;

public sealed record HanaFeeRecognition(Guid SettlementId, Guid OrderId, string FeeVersion,
 long GrossFeeRial, long OperatingRial, long CharityRial);
public sealed record VerifiedHanaFeeCollection(Guid SettlementId, string FeeVersion, long CollectedRial,
 string BankReference, DateTimeOffset ConfirmedAtUtc);
public sealed record HanaCharityReservation(Guid ProgramId, long AmountRial);
public sealed record HanaCharityBalance(long CollectedRial, long ReservedRial, long AvailableRial);

public static class HanaFeeAllocation
{
 public const string Recognition = "HANA_FEE_SPLIT_RECOGNIZED";
 public const string Collection = "HANA_FEE_COLLECTED";
 public const string Reservation = "HANA_CHARITY_RESERVED";
 public static HanaFeeRecognition Split(Settlement s)
 {
  if(s.FixedFeeRial<0||s.NetRial<0||s.State!="READY_FOR_BANK_TRANSFER")throw new CommerceConflict("HANA_FEE_NOT_ELIGIBLE");
  // Odd rial: round the charitable share down, assign remainder to operations.
  var charity=s.FixedFeeRial/2;
  return new(s.Id,s.OrderId,s.FeeVersion,s.FixedFeeRial,s.FixedFeeRial-charity,charity);
 }
 public static HanaCharityBalance Balance(IEnumerable<HanaFeeRecognition> recognized,
  IEnumerable<VerifiedHanaFeeCollection> collected,IEnumerable<HanaCharityReservation> reserved)
 {
  var rr=recognized.ToArray();var cc=collected.ToArray();var rs=reserved.ToArray();
  if(rr.Select(x=>x.SettlementId).Distinct().Count()!=rr.Length||
     cc.Select(x=>x.SettlementId).Distinct().Count()!=cc.Length||
     cc.Select(x=>x.BankReference).Distinct(StringComparer.Ordinal).Count()!=cc.Length||
     rs.Select(x=>x.ProgramId).Distinct().Count()!=rs.Length)throw new CommerceConflict("HANA_CHARITY_DUPLICATE_EVIDENCE");
  var map=rr.ToDictionary(x=>x.SettlementId);long funded=0,committed=0;
  foreach(var r in rr)if(r.SettlementId==Guid.Empty||r.OrderId==Guid.Empty||string.IsNullOrWhiteSpace(r.FeeVersion)||r.GrossFeeRial<0||r.CharityRial!=r.GrossFeeRial/2||r.OperatingRial!=r.GrossFeeRial-r.CharityRial)throw new CommerceConflict("HANA_FEE_SPLIT_INVALID");
  foreach(var c in cc){
   if(!map.TryGetValue(c.SettlementId,out var r)||c.FeeVersion!=r.FeeVersion||c.CollectedRial!=r.GrossFeeRial||c.CollectedRial<=0||string.IsNullOrWhiteSpace(c.BankReference)||c.BankReference.Length>240||c.ConfirmedAtUtc==default||c.ConfirmedAtUtc.Offset!=TimeSpan.Zero)throw new CommerceConflict("HANA_FEE_COLLECTION_UNVERIFIED");
   funded=checked(funded+r.CharityRial);
  }
  foreach(var r in rs){if(r.ProgramId==Guid.Empty||r.AmountRial<=0)throw new CommerceConflict("HANA_CHARITY_RESERVATION_INVALID");committed=checked(committed+r.AmountRial);}
  if(committed>funded)throw new CommerceConflict("HANA_CHARITY_OVERCOMMITTED");
  return new(funded,committed,funded-committed);
 }
}

public sealed partial class CommerceService
{
 private void AppendHanaFeeRecord(Guid resource,string action,object value)
 {
  db.Journal.Add(new(){Id=Guid.NewGuid(),ActorId=transactionActor,CommandId=transactionCommand,
   ResourceId=resource,Event=action,Body=JsonSerializer.Serialize(value),CreatedAtUtc=clock.UtcNow});
 }
 private async Task<(HanaFeeRecognition[] Recognitions,VerifiedHanaFeeCollection[] Collections,HanaCharityReservation[] Reservations)> HanaFeeRecords(CancellationToken ct)
 {
  var rows=await db.Journal.AsNoTracking().Where(j=>j.Event==HanaFeeAllocation.Recognition||j.Event==HanaFeeAllocation.Collection||j.Event==HanaFeeAllocation.Reservation).Take(100001).ToListAsync(ct);
  if(rows.Count>100000)throw new CommerceConflict("HANA_CHARITY_LEDGER_CAPACITY");
  T Parse<T>(CommerceJournal r) where T:class=>JsonSerializer.Deserialize<T>(r.Body)??throw new CommerceConflict("HANA_CHARITY_EVIDENCE_INVALID");
  var r=rows.Where(x=>x.Event==HanaFeeAllocation.Recognition).Select(x=>{var v=Parse<HanaFeeRecognition>(x);if(v.SettlementId!=x.ResourceId)throw new CommerceConflict("HANA_CHARITY_EVIDENCE_INVALID");return v;}).ToArray();
  var c=rows.Where(x=>x.Event==HanaFeeAllocation.Collection).Select(x=>{var v=Parse<VerifiedHanaFeeCollection>(x);if(v.SettlementId!=x.ResourceId)throw new CommerceConflict("HANA_CHARITY_EVIDENCE_INVALID");return v;}).ToArray();
  var s=rows.Where(x=>x.Event==HanaFeeAllocation.Reservation).Select(x=>{var v=Parse<HanaCharityReservation>(x);if(v.ProgramId!=x.ResourceId)throw new CommerceConflict("HANA_CHARITY_EVIDENCE_INVALID");return v;}).ToArray();
  return(r,c,s);
 }
 private async Task ReserveHanaCharity(CreditProgram program,CancellationToken ct)
 {
  var (r,c,s)=await HanaFeeRecords(ct);var balance=HanaFeeAllocation.Balance(r,c,s);
  if(program.FundedRial>balance.AvailableRial)throw new CommerceConflict("HANA_CHARITY_FUNDS_UNAVAILABLE");
  AppendHanaFeeRecord(program.Id,HanaFeeAllocation.Reservation,new HanaCharityReservation(program.Id,program.FundedRial));
 }
 // Provider-only seam. No generic commerce command, HTTP route or background
 // caller is wired to this method. A future trusted adapter must attest final
 // collected funds, not a seller-payout request, confirmation or fee estimate.
 internal async Task RecordVerifiedHanaFeeCollectionAsync(Guid actor,VerifiedHanaFeeCollection evidence,CancellationToken ct)
 {
  await Permission(actor,"FINANCE",ct);db.ChangeTracker.Clear();
  await using var tx=await db.Database.BeginTransactionAsync(ct);
  await db.Database.ExecuteSqlRawAsync("SELECT pg_advisory_xact_lock(48710261004)",ct);
  await Permission(actor,"FINANCE",ct);
  var (r,c,s)=await HanaFeeRecords(ct);
  var prior=c.SingleOrDefault(x=>x.SettlementId==evidence.SettlementId);
  if(prior!=null){if(prior!=evidence)throw new CommerceConflict("HANA_FEE_COLLECTION_CHANGED");return;}
  if(evidence.ConfirmedAtUtc>clock.UtcNow)throw new CommerceConflict("HANA_FEE_COLLECTION_UNVERIFIED");
  var settlement=await Get<Settlement>(evidence.SettlementId,"SETTLEMENT",ct);
  if(!r.Contains(HanaFeeAllocation.Split(settlement)))throw new CommerceConflict("HANA_FEE_COLLECTION_UNVERIFIED");
  _=HanaFeeAllocation.Balance(r,c.Append(evidence),s);
  transactionActor=actor;transactionCommand=Guid.NewGuid();
  AppendHanaFeeRecord(evidence.SettlementId,HanaFeeAllocation.Collection,evidence);
  await db.SaveChangesAsync(ct);await tx.CommitAsync(ct);
 }
}
