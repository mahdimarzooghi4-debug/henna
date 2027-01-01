using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;

namespace Hana.Infrastructure.Commerce;

// A checkpoint is a proof of unchanged financial state, not a reconstruction
// of history. If a financial write occurs between observation and recovery,
// no automatic cycle uses that state as a past midnight snapshot.
public sealed record SettlementCheckpoint(Guid Id,DateOnly BusinessDate,DateTimeOffset ObservedAtUtc,string Fingerprint);
public sealed record SellerSettlementCycle(Guid Id,DateOnly BusinessDate,DateTimeOffset CutoffUtc,DateTimeOffset RecordedAtUtc,
    string State,string? Reason,Guid? CheckpointId,string? Fingerprint,IReadOnlyList<Guid> SettlementIds);
public static class SellerSettlementCycleEvidence
{
 public const string CheckpointKind="SETTLEMENT_CHECKPOINT";
 public const string CycleKind="SETTLEMENT_CYCLE";
 public static Guid Id(string kind,string scope)
 {
  var hash=SHA256.HashData(Encoding.UTF8.GetBytes("settlement-cycle:"+kind+":"+scope));
  return new Guid(hash[..16]);
 }
 public static string DateKey(DateOnly date)=>date.ToString("yyyy-MM-dd",CultureInfo.InvariantCulture);
 public static DateTimeOffset Cutoff(DateOnly date)
 {
  var iran=TimeZoneInfo.FindSystemTimeZoneById("Asia/Tehran");
  return new DateTimeOffset(TimeZoneInfo.ConvertTimeToUtc(date.AddDays(1).ToDateTime(TimeOnly.MinValue),iran),TimeSpan.Zero);
 }
 public static DateOnly LocalDate(DateTimeOffset now)=>DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(now,TimeZoneInfo.FindSystemTimeZoneById("Asia/Tehran")).DateTime);
 public static bool IsCheckpointWindow(DateTimeOffset now)
 {
  var local=TimeZoneInfo.ConvertTime(now,TimeZoneInfo.FindSystemTimeZoneById("Asia/Tehran"));
  return local.Hour==23&&local.Minute>=55;
 }
 public static bool CanRecover(SettlementCheckpoint checkpoint,DateOnly date,DateTimeOffset now,string fingerprint)
 {
  var cutoff=Cutoff(date);
  return checkpoint.BusinessDate==date&&checkpoint.ObservedAtUtc<cutoff&&checkpoint.ObservedAtUtc>=cutoff.AddMinutes(-5)
   &&now>=cutoff&&string.Equals(checkpoint.Fingerprint,fingerprint,StringComparison.Ordinal);
 }
 // Include revision and exact persisted JSON to detect even a change reverted
 // to the same apparent business values. Include settlement records as well.
 public static string Fingerprint(IEnumerable<CommerceDocument> rows)
 {
  var snapshot=rows.OrderBy(r=>r.Id).Select(r=>new{r.Id,r.OwnerId,r.Kind,r.Revision,r.Body});
  return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(snapshot))));
 }
}
public sealed partial class CommerceService
{
 // Internal worker entry point only; no generic API command exposes this.
 // Use the same DB advisory lock as all commerce writes. A cycle record and
 // its preparation records commit together, or neither does.
 public async Task<IReadOnlyList<SellerSettlementCycle>> RunSettlementCyclesAsync(Guid actor,CancellationToken ct=default)
 {
  await Permission(actor,"FINANCE",ct);
  db.ChangeTracker.Clear();
  await using var tx=await db.Database.BeginTransactionAsync(ct);
  await db.Database.ExecuteSqlRawAsync("SELECT pg_advisory_xact_lock(48710261004)",ct);
  await Permission(actor,"FINANCE",ct);
  var now=clock.UtcNow;
  var today=SellerSettlementCycleEvidence.LocalDate(now);
  var completedDate=today.AddDays(-1);
  var cycles=await All<SellerSettlementCycle>(SellerSettlementCycleEvidence.CycleKind,ct);
  var checkpoints=await All<SettlementCheckpoint>(SellerSettlementCycleEvidence.CheckpointKind,ct);
  var existingDates=cycles.Select(c=>c.BusinessDate).ToHashSet();
  var firstDate=cycles.Select(c=>c.BusinessDate).Concat(checkpoints.Select(c=>c.BusinessDate))
   .DefaultIfEmpty(completedDate).Min();
  var results=new List<SellerSettlementCycle>();
  async Task<string> CurrentFingerprint() => SellerSettlementCycleEvidence.Fingerprint(
   await db.Documents.AsNoTracking().Where(d=>d.Kind=="ORDER"||d.Kind=="INCIDENT"||d.Kind=="FEE"||d.Kind=="SETTLEMENT"||d.Kind==HennaSpecialOfferContract.PlanKind||d.Kind==HennaSpecialOfferContract.ReservationKind||d.Kind==HennaSpecialOfferContract.PayableKind).ToListAsync(ct));

  // Bound catch-up work. Outstanding dates remain visible and are retried on
  // subsequent ticks. Before the first checkpoint, earlier history is unknown.
  foreach(var date in Enumerable.Range(0,Math.Max(0,completedDate.DayNumber-firstDate.DayNumber+1))
    .Select(firstDate.AddDays).Where(d=>!existingDates.Contains(d)).Take(31))
  {
   var id=SellerSettlementCycleEvidence.Id(SellerSettlementCycleEvidence.CycleKind,SellerSettlementCycleEvidence.DateKey(date));
   var cutoff=SellerSettlementCycleEvidence.Cutoff(date);
   var checkpoint=checkpoints.Where(c=>c.BusinessDate==date).OrderByDescending(c=>c.ObservedAtUtc).FirstOrDefault();
   string? reason=null,fingerprint=null;var settlementIds=Array.Empty<Guid>();
   if(checkpoint is null)reason="CUTOFF_CHECKPOINT_MISSING";
   else {
    fingerprint=await CurrentFingerprint();
    if(!SellerSettlementCycleEvidence.CanRecover(checkpoint,date,now,fingerprint))
     reason="CUTOFF_EVIDENCE_CHANGED_OR_INVALID";
    else if(await Owned<FeePolicy>(Guid.Empty,"FEE",ct) is null)reason="FEE_POLICY_UNCONFIGURED";
    else {
     transactionActor=actor;transactionCommand=id;
     var prepared=(List<Settlement>)await BuildSettlements(actor,ct,cutoff);
     settlementIds=prepared.Select(s=>s.Id).ToArray();
     var priorBatches=await All<SellerDailyPayout>(SellerDailyPayoutEngine.Kind,ct);
     var alreadyBatched=priorBatches.SelectMany(b=>b.Lines).Select(l=>l.SettlementId).ToArray();
     var batches=SellerDailyPayoutEngine.Prepare(date,id,cutoff,clock.UtcNow,prepared,alreadyBatched);
     foreach(var batch in batches){
      if(priorBatches.Any(b=>b.Id==batch.Id))throw new CommerceConflict("DAILY_PAYOUT_ALREADY_EXISTS");
      await Put(batch.Id,batch.SellerId,SellerDailyPayoutEngine.Kind,batch,ct);
      db.Journal.Add(new(){Id=Guid.NewGuid(),ActorId=actor,CommandId=id,ResourceId=batch.Id,Event="SELLER_DAILY_PAYOUT_PREPARED",Body=JsonSerializer.Serialize(batch),CreatedAtUtc=clock.UtcNow});
     }
    }
   }
   var cycle=new SellerSettlementCycle(id,date,cutoff,clock.UtcNow,reason is null?"PREPARED_INTERNAL":"FINANCE_REVIEW_REQUIRED",
    reason,checkpoint?.Id,fingerprint,settlementIds);
   transactionActor=actor;transactionCommand=id;
   await Put(id,Guid.Empty,SellerSettlementCycleEvidence.CycleKind,cycle,ct);
   db.Journal.Add(new(){Id=Guid.NewGuid(),ActorId=actor,CommandId=id,ResourceId=id,
    Event="SETTLEMENT_CYCLE_RECORDED",Body=JsonSerializer.Serialize(cycle),CreatedAtUtc=clock.UtcNow});
   // Save between dates to make newly prepared rows visible to the next date.
   // Commit is still atomic for the entire invocation.
   await db.SaveChangesAsync(ct);
   results.Add(cycle);
  }

  // Catch-up processing may cross midnight; never backdate a checkpoint
  // taken after its observation window or after our own settlement mutations.
  var observed=clock.UtcNow;
  if(SellerSettlementCycleEvidence.IsCheckpointWindow(observed))
  {
   var minute=observed.ToUniversalTime().ToString("yyyyMMddHHmm",CultureInfo.InvariantCulture);
   var id=SellerSettlementCycleEvidence.Id(SellerSettlementCycleEvidence.CheckpointKind,minute);
   if(!checkpoints.Any(c=>c.Id==id)) {
    var checkpoint=new SettlementCheckpoint(id,SellerSettlementCycleEvidence.LocalDate(observed),observed,await CurrentFingerprint());
    await Put(id,Guid.Empty,SellerSettlementCycleEvidence.CheckpointKind,checkpoint,ct);
    await db.SaveChangesAsync(ct);
   }
  }
  await tx.CommitAsync(ct);
  return results;
 }
}
