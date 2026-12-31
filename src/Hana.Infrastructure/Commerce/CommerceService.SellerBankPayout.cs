using System.Text.Json;
using Microsoft.EntityFrameworkCore;

namespace Hana.Infrastructure.Commerce;

// Trusted server-side destination verification contract. No caller-supplied IBAN,
// activation, credentials, or implementation is registered in the shipping host.
public sealed record VerifiedSellerPayoutDestination(Guid SellerId,string Reference,DateTimeOffset VerifiedAtUtc,DateTimeOffset ExpiresAtUtc);
public interface ISellerPayoutDestinationResolver
{
 Task<VerifiedSellerPayoutDestination?> ResolveAsync(Guid sellerId,CancellationToken ct);
}
public sealed class DisabledSellerPayoutDestinationResolver:ISellerPayoutDestinationResolver
{
 public Task<VerifiedSellerPayoutDestination?> ResolveAsync(Guid sellerId,CancellationToken ct)=>Task.FromResult<VerifiedSellerPayoutDestination?>(null);
}

public sealed record SellerPayoutAttempt(Guid Id,Guid PayoutId,Guid SellerId,long AmountRial,string DestinationReference,DateTimeOffset ReservedAtUtc);
public sealed record SellerPayoutConfirmation(Guid Id,Guid PayoutId,Guid SellerId,long AmountRial,string DestinationReference,string BankReference,DateTimeOffset RecordedAtUtc);
public static class SellerPayoutAttemptPolicy
{
 public const string AttemptKind="SELLER_PAYOUT_ATTEMPT";
 public const string ConfirmationKind="SELLER_PAYOUT_CONFIRMATION";
 public static Guid AttemptId(Guid payout)=>SellerSettlementCycleEvidence.Id(AttemptKind,payout.ToString("D"));
 public static Guid ConfirmationId(Guid payout)=>SellerSettlementCycleEvidence.Id(ConfirmationKind,payout.ToString("D"));
 public static SellerBankPayoutRequest Request(SellerPayoutAttempt attempt)=>
  new(attempt.PayoutId,attempt.SellerId,attempt.AmountRial,attempt.DestinationReference);
 public static bool ValidDestination(VerifiedSellerPayoutDestination? d,Guid seller,DateTimeOffset now)=>
  d is not null&&d.SellerId==seller&&seller!=Guid.Empty&&!string.IsNullOrWhiteSpace(d.Reference)&&
  d.Reference.Length<=256&&!d.Reference.Any(char.IsControl)&&d.VerifiedAtUtc<=now&&now<d.ExpiresAtUtc;
 public static bool ExactAttempt(SellerPayoutAttempt attempt,SellerDailyPayout batch)=>
  attempt.Id==AttemptId(batch.Id)&&attempt.PayoutId==batch.Id&&attempt.SellerId==batch.SellerId&&
  attempt.AmountRial==batch.NetRial&&attempt.AmountRial>0&&!string.IsNullOrWhiteSpace(attempt.DestinationReference);
 public static bool Confirmed(SellerPayoutAttempt a,SellerBankPayoutEvidence evidence)=>
  !string.IsNullOrWhiteSpace(evidence.BankReference)&&evidence.BankReference.Length<=256&&!evidence.BankReference.Any(char.IsControl)&&SellerBankPayoutEvidenceBinding.IsConfirmed(Request(a),evidence);
}

public sealed partial class CommerceService
{
 // Internal worker boundary: there is deliberately no HTTP command, DI worker,
 // default enabled provider or schedule. The future bank adapter must provide
 // authenticated exact evidence and a verified, immutable destination reference.
 // At most one submission invocation per business payout across restarts. A lost
 // response or crash even before submit is lookup-only and requires finance review
 // if the provider cannot establish the transfer. Never blind resubmit.
 public async Task<string> ProcessSellerBankPayoutAsync(Guid actor,Guid payoutId,ISellerBankPayoutProvider provider,
  ISellerPayoutDestinationResolver resolver,CancellationToken ct=default)
 {
  await Permission(actor,"FINANCE",ct);
  if(!provider.IsAvailable)return "BANK_PROVIDER_DISABLED";
  db.ChangeTracker.Clear();
  var batchRow=await db.Documents.AsNoTracking().SingleOrDefaultAsync(d=>d.Id==payoutId&&d.Kind==SellerDailyPayoutEngine.Kind,ct)??throw new CommerceMissing();
  var batch=JsonSerializer.Deserialize<SellerDailyPayout>(batchRow.Body)!;
  if(batchRow.OwnerId!=batch.SellerId||batch.Id!=payoutId)throw new CommerceConflict("PAYOUT_SNAPSHOT_INVALID");
  if(batch.NetRial==0&&batch.State==SellerDailyPayoutEngine.NoTransfer)return "NO_BANK_TRANSFER_REQUIRED";
  if(batch.NetRial<=0||batch.State!=SellerDailyPayoutEngine.AwaitingBank||
     batch.Id!=payoutId||batch.SellerId==Guid.Empty)throw new CommerceConflict("PAYOUT_SNAPSHOT_INVALID");
  var attemptKey=SellerPayoutAttemptPolicy.AttemptId(payoutId);
  var confirmationKey=SellerPayoutAttemptPolicy.ConfirmationId(payoutId);

  // The verifier runs before reservation, outside the DB lock. Re-check
  // expiry and exact seller identity while reserving, and only the transaction
  // that creates the immutable reservation can ever submit.
  var existing=await db.Documents.AsNoTracking().AnyAsync(d=>d.Id==attemptKey&&d.Kind==SellerPayoutAttemptPolicy.AttemptKind,ct);
  var destination=existing?null:await resolver.ResolveAsync(batch.SellerId,ct);
  SellerPayoutAttempt attempt;bool submittedByThisRun=false;
  db.ChangeTracker.Clear();
  await using(var tx=await db.Database.BeginTransactionAsync(ct))
  {
   await db.Database.ExecuteSqlRawAsync("SELECT pg_advisory_xact_lock(48710261004)",ct);
   await Permission(actor,"FINANCE",ct);
   var payout=await Get<SellerDailyPayout>(payoutId,SellerDailyPayoutEngine.Kind,ct);
   if(payout.Id!=batch.Id||payout.SellerId!=batch.SellerId||payout.NetRial!=batch.NetRial||
      payout.State!=batch.State)throw new CommerceConflict("PAYOUT_SNAPSHOT_INVALID");
   var prior=await db.Documents.AsNoTracking().SingleOrDefaultAsync(d=>d.Id==attemptKey,ct);
   if(prior is not null)
   {
    if(prior.Kind!=SellerPayoutAttemptPolicy.AttemptKind||prior.OwnerId!=batch.SellerId)throw new CommerceConflict("PAYOUT_ATTEMPT_COLLISION");
    attempt=JsonSerializer.Deserialize<SellerPayoutAttempt>(prior.Body)!;
    if(!SellerPayoutAttemptPolicy.ExactAttempt(attempt,batch))throw new CommerceConflict("PAYOUT_ATTEMPT_MISMATCH");
   }
   else
   {
    if(!provider.IsAvailable||!SellerPayoutAttemptPolicy.ValidDestination(destination,batch.SellerId,clock.UtcNow))
     return "AWAITING_VERIFIED_BANK_DESTINATION";
    attempt=new(attemptKey,payoutId,batch.SellerId,batch.NetRial,destination!.Reference,clock.UtcNow);
    await Put(attempt.Id,batch.SellerId,SellerPayoutAttemptPolicy.AttemptKind,attempt,ct);
    db.Journal.Add(new(){Id=Guid.NewGuid(),ActorId=actor,CommandId=attempt.Id,ResourceId=batch.Id,Event="SELLER_PAYOUT_RESERVED",Body=JsonSerializer.Serialize(new{attempt.Id,attempt.PayoutId,attempt.SellerId,attempt.AmountRial}),CreatedAtUtc=clock.UtcNow});
    await db.SaveChangesAsync(ct);
    submittedByThisRun=true;
   }
   var confirmed=await db.Documents.AsNoTracking().SingleOrDefaultAsync(d=>d.Id==confirmationKey,ct);
   if(confirmed is not null)
   {
    var proof=confirmed.Kind==SellerPayoutAttemptPolicy.ConfirmationKind&&confirmed.OwnerId==batch.SellerId?JsonSerializer.Deserialize<SellerPayoutConfirmation>(confirmed.Body):null;
    if(proof is null||proof.Id!=confirmationKey||proof.PayoutId!=batch.Id||proof.SellerId!=batch.SellerId||proof.AmountRial!=batch.NetRial||proof.DestinationReference!=attempt.DestinationReference||string.IsNullOrWhiteSpace(proof.BankReference))
     throw new CommerceConflict("PAYOUT_CONFIRMATION_MISMATCH");
    await tx.CommitAsync(ct);return "CONFIRMED_RECONCILED";
   }
   await tx.CommitAsync(ct);
  }
  // Reservation is durable before invoking any provider. A process could have
  // died at any instruction after commit; the next run always performs lookup.
  SellerBankPayoutEvidence? evidence;
  if(!provider.IsAvailable||submittedByThisRun&&!SellerPayoutAttemptPolicy.ValidDestination(destination,batch.SellerId,clock.UtcNow))return await RecordSellerPayoutReviewAsync(actor,attempt,ct);
  try
  {
   evidence=submittedByThisRun?await provider.SubmitAsync(SellerPayoutAttemptPolicy.Request(attempt),ct):await provider.LookupAsync(payoutId,ct);
  }
  catch(OperationCanceledException) when(ct.IsCancellationRequested){throw;}
  catch(Exception){return await RecordSellerPayoutReviewAsync(actor,attempt,ct);}
  if(evidence is null||!SellerPayoutAttemptPolicy.Confirmed(attempt,evidence))return await RecordSellerPayoutReviewAsync(actor,attempt,ct);

  db.ChangeTracker.Clear();
  await using(var tx=await db.Database.BeginTransactionAsync(ct))
  {
   await db.Database.ExecuteSqlRawAsync("SELECT pg_advisory_xact_lock(48710261004)",ct);
   await Permission(actor,"FINANCE",ct);
   var stored=await Get<SellerPayoutAttempt>(attemptKey,SellerPayoutAttemptPolicy.AttemptKind,ct);
   if(stored!=attempt)throw new CommerceConflict("PAYOUT_ATTEMPT_MISMATCH");
   var prior=await db.Documents.AsNoTracking().SingleOrDefaultAsync(d=>d.Id==confirmationKey,ct);
   if(prior is not null)
   {
    var p=JsonSerializer.Deserialize<SellerPayoutConfirmation>(prior.Body);
    if(prior.Kind!=SellerPayoutAttemptPolicy.ConfirmationKind||prior.OwnerId!=attempt.SellerId||p is null||
       p.Id!=confirmationKey||p.PayoutId!=payoutId||p.SellerId!=attempt.SellerId||p.AmountRial!=attempt.AmountRial||
       p.DestinationReference!=attempt.DestinationReference||p.BankReference!=evidence.BankReference)
     throw new CommerceConflict("PAYOUT_CONFIRMATION_MISMATCH");
    await tx.CommitAsync(ct);return "CONFIRMED_RECONCILED";
   }
   // A bank reference cannot confirm two different payouts. Exact comparison
   // of the provider's canonical reference is made inside the serialization boundary.
   var selector=JsonSerializer.Serialize(new{BankReference=evidence.BankReference});
   if(await db.Documents.AsNoTracking().AnyAsync(d=>d.Kind==SellerPayoutAttemptPolicy.ConfirmationKind&&EF.Functions.JsonContains(d.Body,selector),ct))
   {
    await AddPayoutReviewJournalAsync(actor,attempt,ct);await db.SaveChangesAsync(ct);await tx.CommitAsync(ct);return "FINANCE_REVIEW_REQUIRED";
   }
   var confirmation=new SellerPayoutConfirmation(confirmationKey,payoutId,attempt.SellerId,attempt.AmountRial,attempt.DestinationReference,evidence.BankReference,clock.UtcNow);
   await Put(confirmation.Id,attempt.SellerId,SellerPayoutAttemptPolicy.ConfirmationKind,confirmation,ct);
   db.Journal.Add(new(){Id=Guid.NewGuid(),ActorId=actor,CommandId=attempt.Id,ResourceId=payoutId,Event="SELLER_PAYOUT_BANK_RECONCILED",Body=JsonSerializer.Serialize(new{confirmation.Id,confirmation.PayoutId,confirmation.SellerId,confirmation.AmountRial}),CreatedAtUtc=clock.UtcNow});
   await db.SaveChangesAsync(ct);await tx.CommitAsync(ct);
   return "CONFIRMED_RECONCILED";
  }
 }

 private async Task<string> RecordSellerPayoutReviewAsync(Guid actor,SellerPayoutAttempt attempt,CancellationToken ct)
 {
  db.ChangeTracker.Clear();
  await using var tx=await db.Database.BeginTransactionAsync(ct);
  await db.Database.ExecuteSqlRawAsync("SELECT pg_advisory_xact_lock(48710261004)",ct);
  await Permission(actor,"FINANCE",ct);
  var stored=await Get<SellerPayoutAttempt>(attempt.Id,SellerPayoutAttemptPolicy.AttemptKind,ct);
  if(stored!=attempt)throw new CommerceConflict("PAYOUT_ATTEMPT_MISMATCH");
  await AddPayoutReviewJournalAsync(actor,attempt,ct);
  await db.SaveChangesAsync(ct);await tx.CommitAsync(ct);
  return "FINANCE_REVIEW_REQUIRED";
 }
 private async Task AddPayoutReviewJournalAsync(Guid actor,SellerPayoutAttempt attempt,CancellationToken ct)
 {
  if(await db.Documents.AsNoTracking().AnyAsync(d=>d.Id==SellerPayoutAttemptPolicy.ConfirmationId(attempt.PayoutId)&&d.Kind==SellerPayoutAttemptPolicy.ConfirmationKind,ct))return;
  if(!await db.Journal.AsNoTracking().AnyAsync(j=>j.ResourceId==attempt.PayoutId&&j.Event=="SELLER_PAYOUT_BANK_REVIEW_REQUIRED",ct))
   db.Journal.Add(new(){Id=Guid.NewGuid(),ActorId=actor,CommandId=attempt.Id,ResourceId=attempt.PayoutId,
    Event="SELLER_PAYOUT_BANK_REVIEW_REQUIRED",Body=JsonSerializer.Serialize(new{attempt.PayoutId,attempt.SellerId,attempt.AmountRial,reason="BANK_OUTCOME_UNCONFIRMED"}),CreatedAtUtc=clock.UtcNow});
 }

 // Seller/finance read model only. The immutable payout evidence is never
 // overwritten; the bank state is derived from exact durable records in the
 // same read snapshot. No bank or ownership reference escapes the boundary.
 private async Task<SellerDailyPayout> ProjectSellerPayoutAsync(CommerceDocument row,CancellationToken ct)
 {
  var batch=JsonSerializer.Deserialize<SellerDailyPayout>(row.Body)??throw new CommerceConflict("PAYOUT_SNAPSHOT_INVALID");
  if(batch.Id!=row.Id||batch.SellerId!=row.OwnerId||batch.BankStatus!=null||batch.BankConfirmedAtUtc!=null)throw new CommerceConflict("PAYOUT_SNAPSHOT_INVALID");
  var attemptKey=SellerPayoutAttemptPolicy.AttemptId(batch.Id);
  var proofKey=SellerPayoutAttemptPolicy.ConfirmationId(batch.Id);
  var reserve=await db.Documents.AsNoTracking().SingleOrDefaultAsync(d=>d.Id==attemptKey,ct);
  var proofRow=await db.Documents.AsNoTracking().SingleOrDefaultAsync(d=>d.Id==proofKey,ct);
  if(batch.State==SellerDailyPayoutEngine.NoTransfer&&batch.NetRial==0&&reserve is null&&proofRow is null)
   return batch with{BankStatus="NO_BANK_TRANSFER_REQUIRED"};
  if(batch.State!=SellerDailyPayoutEngine.AwaitingBank||batch.NetRial<=0)
   throw new CommerceConflict("PAYOUT_SNAPSHOT_INVALID");
  if(reserve is null)
  {
   if(proofRow is not null)return batch with{BankStatus="FINANCE_REVIEW_REQUIRED"};
   return batch with{BankStatus="AWAITING_VERIFIED_BANK_DESTINATION"};
  }
  var attempt=reserve.Kind==SellerPayoutAttemptPolicy.AttemptKind&&reserve.OwnerId==batch.SellerId?JsonSerializer.Deserialize<SellerPayoutAttempt>(reserve.Body):null;
  if(attempt is null||!SellerPayoutAttemptPolicy.ExactAttempt(attempt,batch)||attempt.ReservedAtUtc<batch.PreparedAtUtc)
   return batch with{BankStatus="FINANCE_REVIEW_REQUIRED"};
  if(proofRow is not null)
  {
   var proof=proofRow.Kind==SellerPayoutAttemptPolicy.ConfirmationKind&&proofRow.OwnerId==batch.SellerId?JsonSerializer.Deserialize<SellerPayoutConfirmation>(proofRow.Body):null;
   if(proof is null||proof.Id!=proofKey||proof.PayoutId!=batch.Id||proof.SellerId!=batch.SellerId||proof.AmountRial!=batch.NetRial||
      proof.DestinationReference!=attempt.DestinationReference||string.IsNullOrWhiteSpace(proof.BankReference)||proof.RecordedAtUtc<attempt.ReservedAtUtc)
    return batch with{BankStatus="FINANCE_REVIEW_REQUIRED"};
   return batch with{BankStatus="CONFIRMED_RECONCILED",BankConfirmedAtUtc=proof.RecordedAtUtc};
  }
  var review=await db.Journal.AsNoTracking().AnyAsync(j=>j.ResourceId==batch.Id&&j.Event=="SELLER_PAYOUT_BANK_REVIEW_REQUIRED",ct);
  return batch with{BankStatus=review?"FINANCE_REVIEW_REQUIRED":"AWAITING_BANK_RECONCILIATION"};
 }
}
