using System.Text.Json;
using Microsoft.EntityFrameworkCore;

namespace Hana.Infrastructure.Commerce;

// These are internal proof contracts, not client inputs. No live provider or
// bank adapter is installed, and no public route creates provider evidence.
// Implemented only by an approved server-side provider adapter. This
// configuration readiness check must not make a remote financial request.
public interface ISponsoredBnplProviderReadiness
{
 bool IsReady(SponsoredBnplContract contract);
}
public sealed record SponsoredBnplContract(Guid Id,string ProviderName,string Version,string AgreementReference,
 DateTimeOffset ValidUntilUtc,bool BeneficiaryPrincipalLiability,bool DirectProviderSettlement);
public sealed record SponsoredBnplReservation(Guid Id,Guid ProgramId,Guid MembershipId,Guid AccountId,
 Guid HouseholdKey,Guid ContractId,string ContractVersion,string ProviderName,string ApprovalDigest,
 string FormulaVersion,long MaximumRial,DateTimeOffset ReservedAtUtc,DateTimeOffset ExpiresAtUtc,List<Guid> Categories);
public sealed record SponsoredBnplInstallment(string Reference,long PrincipalRial,DateTimeOffset DueAtUtc);
public sealed record SponsoredBnplPurchase(string EvidenceReference,string ProviderPurchaseReference,
 long PrincipalRial,DateTimeOffset PurchasedAtUtc,List<SponsoredBnplInstallment> Installments,Guid OrderId,Guid AccountId,string CheckoutAuthorizationReference,bool BeneficiaryPrincipalLiability);
public sealed record SponsoredBnplCheckoutAuthorization(Guid ReservationId,Guid ContractId,Guid OrderId,Guid AccountId,long PrincipalRial,List<Guid> CategoryIds,string AuthorizationReference,string ProviderPurchaseReference,DateTimeOffset AuthorizedAtUtc,bool BeneficiaryPrincipalLiability);
public sealed record SponsoredBnplPayment(string EvidenceReference,string ProviderPurchaseReference,string InstallmentReference,
 long PrincipalRial,DateTimeOffset PaidAtUtc,string BankReference);
public sealed record SponsoredBnplRefund(string EvidenceReference,string ProviderPurchaseReference,
 string InstallmentReference,long PrincipalRial,long ReturnedPaidRial,DateTimeOffset RefundedAtUtc,string? BankReturnReference);
public sealed record SponsoredBnplRelease(string EvidenceReference,long AmountRial,DateTimeOffset ReleasedAtUtc);
public sealed record SponsoredBnplEvent(Guid ReservationId,int Sequence,string Kind,JsonElement Body);
public sealed record SponsoredBnplState(long MaximumRial,long UnusedRial,long ConsumedRial,long DueRial,long PaidRial,long ReleasedRial,
 long OverdueRial,int Version,bool Closed,IReadOnlyList<SponsoredBnplScheduleRow> Schedule);
public sealed record SponsoredBnplScheduleRow(DateTimeOffset DueAtUtc,long PrincipalRial,long PaidRial,long RemainingRial);

public static class HanaSponsoredBnpl
{
 public const string ReservationKind="HANA_BNPL_RESERVED";
 public const string EventKind="HANA_BNPL_EVENT";
 public const string ContractKind="HANA_BNPL_CONTRACT";
 public const string CheckoutAuthorizationKind="HANA_BNPL_CHECKOUT_AUTHORIZED";
 private static bool Ref(string? s)=>!string.IsNullOrWhiteSpace(s)&&s.Length<=240&&!s.Any(char.IsControl);
 private static bool Utc(DateTimeOffset t)=>t!=default&&t.Offset==TimeSpan.Zero;
 public static bool ValidContract(SponsoredBnplContract c,DateTimeOffset now)=>c.Id!=Guid.Empty&&Ref(c.ProviderName)&&Ref(c.Version)&&Ref(c.AgreementReference)&&Utc(c.ValidUntilUtc)&&c.ValidUntilUtc>now&&!c.BeneficiaryPrincipalLiability&&c.DirectProviderSettlement;
 private sealed class Line(SponsoredBnplInstallment item,DateTimeOffset purchased){public long Principal=item.PrincipalRial;public long Paid;public DateTimeOffset Due=item.DueAtUtc;public DateTimeOffset Purchased=purchased;}
 private static T Parse<T>(JsonElement x) where T:class=>x.Deserialize<T>()??throw new CommerceConflict("SPONSORED_BNPL_EVIDENCE_INVALID");
 private static void Need(bool valid){if(!valid)throw new CommerceConflict("SPONSORED_BNPL_EVIDENCE_INVALID");}
 public static SponsoredBnplState Project(SponsoredBnplReservation r,IEnumerable<SponsoredBnplEvent> events,DateTimeOffset now)
 {
  Need(r.Id!=Guid.Empty&&r.ProgramId!=Guid.Empty&&r.MembershipId!=Guid.Empty&&r.AccountId!=Guid.Empty&&r.HouseholdKey!=Guid.Empty&&r.ContractId!=Guid.Empty&&Ref(r.ContractVersion)&&Ref(r.ProviderName)&&Ref(r.FormulaVersion)&&r.ApprovalDigest.Length==64&&r.ApprovalDigest.All(char.IsAsciiHexDigit)&&r.MaximumRial>0&&Utc(r.ReservedAtUtc)&&Utc(r.ExpiresAtUtc)&&r.ExpiresAtUtc>r.ReservedAtUtc&&r.Categories.Count>0&&r.Categories.Distinct().Count()==r.Categories.Count);
  var lines=new Dictionary<(string Purchase,string Installment),Line>();var purchases=new HashSet<string>(StringComparer.Ordinal);
  var proofs=new HashSet<string>(StringComparer.Ordinal);var bankProofs=new HashSet<string>(StringComparer.Ordinal);
  var released=0L;var version=0;bool closed=false;
  long Consumed()=>lines.Values.Sum(x=>x.Principal);long Paid()=>lines.Values.Sum(x=>x.Paid);
  foreach(var e in events.OrderBy(e=>e.Sequence)){
   Need(e.ReservationId==r.Id&&e.Sequence==version+1);version++;
   if(e.Kind=="PURCHASE"){
    var p=Parse<SponsoredBnplPurchase>(e.Body);
    Need(!closed&&p.OrderId!=Guid.Empty&&p.AccountId==r.AccountId&&!p.BeneficiaryPrincipalLiability&&Ref(p.CheckoutAuthorizationReference)&&Ref(p.EvidenceReference)&&proofs.Add(p.EvidenceReference)&&Ref(p.ProviderPurchaseReference)&&purchases.Add(p.ProviderPurchaseReference)&&Utc(p.PurchasedAtUtc)&&p.PurchasedAtUtc>=r.ReservedAtUtc&&p.PurchasedAtUtc<=now&&p.PurchasedAtUtc<r.ExpiresAtUtc&&p.PrincipalRial>0&&p.Installments.Count is >=1 and <=60&&p.Installments.Sum(x=>x.PrincipalRial)==p.PrincipalRial&&checked(Consumed()+released+p.PrincipalRial)<=r.MaximumRial);
    Need(lines.Count+p.Installments.Count<=120);
    foreach(var item in p.Installments){Need(Ref(item.Reference)&&item.PrincipalRial>0&&Utc(item.DueAtUtc)&&item.DueAtUtc>=p.PurchasedAtUtc&&lines.TryAdd((p.ProviderPurchaseReference,item.Reference),new Line(item,p.PurchasedAtUtc)));}
   }else if(e.Kind=="PAYMENT"){
    var p=Parse<SponsoredBnplPayment>(e.Body);
    Need(Ref(p.EvidenceReference)&&proofs.Add(p.EvidenceReference)&&Ref(p.BankReference)&&bankProofs.Add(p.BankReference)&&p.PrincipalRial>0&&Utc(p.PaidAtUtc)&&p.PaidAtUtc<=now);
    if(!lines.TryGetValue((p.ProviderPurchaseReference,p.InstallmentReference),out var item))throw new CommerceConflict("SPONSORED_BNPL_INSTALLMENT_UNKNOWN");
    Need(p.PaidAtUtc>=item.Due&&p.PrincipalRial==item.Principal-item.Paid);item.Paid=checked(item.Paid+p.PrincipalRial);
   }else if(e.Kind=="REFUND"){
    var p=Parse<SponsoredBnplRefund>(e.Body);
    Need(Ref(p.EvidenceReference)&&proofs.Add(p.EvidenceReference)&&p.PrincipalRial>0&&p.ReturnedPaidRial>=0&&p.ReturnedPaidRial<=p.PrincipalRial&&Utc(p.RefundedAtUtc)&&p.RefundedAtUtc>=r.ReservedAtUtc&&p.RefundedAtUtc<=now);
    if(!lines.TryGetValue((p.ProviderPurchaseReference,p.InstallmentReference),out var item))throw new CommerceConflict("SPONSORED_BNPL_INSTALLMENT_UNKNOWN");
    Need(p.RefundedAtUtc>=item.Purchased&&p.PrincipalRial<=item.Principal&&p.ReturnedPaidRial<=item.Paid&&item.Paid-p.ReturnedPaidRial<=item.Principal-p.PrincipalRial);
    if(p.ReturnedPaidRial>0)Need(Ref(p.BankReturnReference)&&bankProofs.Add(p.BankReturnReference!));else Need(p.BankReturnReference is null);
    item.Principal-=p.PrincipalRial;item.Paid-=p.ReturnedPaidRial;
    // Refund after closing is supported, but released only by another exact
    // provider cancellation/release proof, never by inferred refund alone.
   }else if(e.Kind=="RELEASE"){
    var p=Parse<SponsoredBnplRelease>(e.Body);
    Need(Ref(p.EvidenceReference)&&proofs.Add(p.EvidenceReference)&&Utc(p.ReleasedAtUtc)&&p.ReleasedAtUtc>=r.ReservedAtUtc&&p.ReleasedAtUtc<=now&&p.AmountRial>0&&p.AmountRial==r.MaximumRial-Consumed()-released);
    released=checked(released+p.AmountRial);closed=true;
   }else throw new CommerceConflict("SPONSORED_BNPL_EVIDENCE_INVALID");
  }
  var consumed=Consumed();var paid=Paid();var unused=checked(r.MaximumRial-consumed-released);
  Need(unused>=0&&paid>=0&&paid<=consumed);
  return new(r.MaximumRial,unused,consumed,consumed-paid,paid,released,lines.Values.Where(x=>x.Due<=now).Sum(x=>x.Principal-x.Paid),version,closed,lines.OrderBy(x=>x.Value.Due).ThenBy(x=>x.Key.Purchase,StringComparer.Ordinal).ThenBy(x=>x.Key.Installment,StringComparer.Ordinal).Select(x=>new SponsoredBnplScheduleRow(x.Value.Due,x.Value.Principal,x.Value.Paid,x.Value.Principal-x.Value.Paid)).ToArray());
 }
}

public sealed partial class CommerceService
{
 private async Task<(SponsoredBnplReservation[] Reservations,SponsoredBnplEvent[] Events)> SponsoredBnplRecords(CancellationToken ct)
 {
  var rows=await db.Journal.AsNoTracking().Where(j=>j.Event==HanaSponsoredBnpl.ReservationKind||j.Event==HanaSponsoredBnpl.EventKind).Take(100001).ToListAsync(ct);
  if(rows.Count>100000)throw new CommerceConflict("SPONSORED_BNPL_LEDGER_CAPACITY");
  var reservations=rows.Where(x=>x.Event==HanaSponsoredBnpl.ReservationKind).Select(x=>{var r=JsonSerializer.Deserialize<SponsoredBnplReservation>(x.Body);if(r is null||r.Id!=x.ResourceId)throw new CommerceConflict("SPONSORED_BNPL_EVIDENCE_INVALID");return r;}).ToArray();
  var events=rows.Where(x=>x.Event==HanaSponsoredBnpl.EventKind).Select(x=>{var e=JsonSerializer.Deserialize<SponsoredBnplEvent>(x.Body);if(e is null||e.ReservationId!=x.ResourceId)throw new CommerceConflict("SPONSORED_BNPL_EVIDENCE_INVALID");return e;}).ToArray();
  if(reservations.Select(x=>x.Id).Distinct().Count()!=reservations.Length||events.Any(x=>!reservations.Any(r=>r.Id==x.ReservationId)))throw new CommerceConflict("SPONSORED_BNPL_EVIDENCE_INVALID");
  return(reservations,events);
 }
 private async Task<(SponsoredBnplContract Contract,bool Available)[]> SponsoredContracts(CancellationToken ct)
 {
  var rows=await db.Documents.AsNoTracking().Where(x=>x.Kind==HanaSponsoredBnpl.ContractKind&&x.OwnerId==Guid.Empty).OrderBy(x=>x.Id).Take(101).ToListAsync(ct);
  if(rows.Count>100)throw new CommerceConflict("SPONSORED_BNPL_CONTRACT_CAPACITY");
  var output=new List<(SponsoredBnplContract Contract,bool Available)>();
  foreach(var row in rows){
   var c=JsonSerializer.Deserialize<SponsoredBnplContract>(row.Body);
   if(c is null||c.Id!=row.Id)throw new CommerceConflict("SPONSORED_BNPL_PROVIDER_UNAVAILABLE");
   if(!HanaSponsoredBnpl.ValidContract(c,clock.UtcNow))continue;
   bool ready=false;try{ready=sponsoredBnplReadiness?.IsReady(c)==true;}catch{ready=false;}
   output.Add((c,ready));
  }
  return output.ToArray();
 }
 private async Task<SponsoredBnplContract> ReadySponsoredBnplContract(Guid contractId,CancellationToken ct)
 {
  var contract=(await SponsoredContracts(ct)).SingleOrDefault(x=>x.Contract.Id==contractId&&x.Available).Contract;
  return contract??throw new CommerceConflict("SPONSORED_BNPL_PROVIDER_UNAVAILABLE");
 }
 private static string SponsoredBnplPlanDigest(string attestedDigest,SponsoredBnplContract contract)
 {
  if(attestedDigest.Length!=64||!attestedDigest.All(char.IsAsciiHexDigit))throw new CommerceConflict("SPONSORED_BNPL_PREVIEW_INVALID");
  return Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(new{mode="SPONSORED_BNPL",contractId=contract.Id,contractVersion=contract.Version,attestedDigest}))).ToLowerInvariant();
 }
 public async Task<object> AdminSponsoredBnplContractsAsync(Guid actor,CancellationToken ct)
 {
  await Admin(actor,ct);
  var contracts=await SponsoredContracts(ct);
  await Admin(actor,ct);
  return new{providerAvailable=contracts.Any(x=>x.Available),items=contracts.Select(x=>new{contractId=x.Contract.Id,providerName=x.Contract.ProviderName,version=x.Contract.Version,available=x.Available}).ToArray()};
 }
 private async Task<bool> SponsoredAlreadyAllocated(Guid program,Guid account,Guid household,CancellationToken ct)
 {
  var (r,_)=await SponsoredBnplRecords(ct);
  return r.Any(x=>x.ProgramId==program&&(x.AccountId==account||x.HouseholdKey==household));
 }
 // Called only inside the existing commerce lock, after recomputing and
 // comparing #370's exact attested allocation preview digest. No customer
 // or browser-provided plan amounts reach this seam.
 private async Task<object> ReserveSponsoredBnplFromAttestedPlan(Guid actor,Guid programId,Guid contractId,JsonElement planResult,JsonElement command,string digest,string formulaVersion,CancellationToken ct)
 {
  await Admin(actor,ct);
  var program=await Get<CreditProgram>(programId,"PROGRAM",ct);
  if(program.FundingOrigin!="HANA"||program.AllocationMode!="HANA_MODEL"||program.ProgramKind!="SUPPORTIVE"||program.ExpiresAtUtc<=clock.UtcNow)throw new CommerceConflict("SPONSORED_BNPL_SOURCE_NOT_ALLOWED");
  var contract=await ReadySponsoredBnplContract(contractId,ct);
  var approvedContractDigest=SponsoredBnplPlanDigest(digest,contract);
  // Pre-#371 HANA programs never obtain the new verified funding reservation.
  var (recognized,collected,programReservations)=await HanaFeeRecords(ct);
  _=HanaFeeAllocation.Balance(recognized,collected,programReservations);
  if(!programReservations.Any(x=>x.ProgramId==program.Id&&x.AmountRial==program.FundedRial))throw new CommerceConflict("HANA_CHARITY_FUNDS_UNAVAILABLE");
  var items=planResult.GetProperty("items").EnumerateArray().ToArray();
  var beneficiaries=command.GetProperty("beneficiaries").EnumerateArray().ToArray();
  if(items.Length!=beneficiaries.Length||items.Length is <1 or >500||planResult.GetProperty("programId").GetGuid()!=programId||command.GetProperty("programId").GetGuid()!=programId||planResult.GetProperty("digest").GetString()!=digest)throw new CommerceConflict("SPONSORED_BNPL_PREVIEW_INVALID");
  var accounts=new HashSet<Guid>();var households=new HashSet<Guid>();var result=new List<SponsoredBnplReservation>();long amount=0;
  var existing=await All<CreditGrant>("CREDIT",ct);var (old,_)=await SponsoredBnplRecords(ct);
  for(int i=0;i<items.Length;i++){
   var row=items[i];var b=beneficiaries[i];var account=Id(b,"accountId");var household=Id(b,"householdKey");var membership=Id(row,"membershipId");
   var max=Money(row,"amountRial",true);if(max==0)continue;
   if(!accounts.Add(account)||!households.Add(household)||existing.Any(g=>g.ProgramId==programId&&(g.AccountId==account||g.HouseholdKey==household))||old.Any(g=>g.ProgramId==programId&&(g.AccountId==account||g.HouseholdKey==household)))throw new CommerceConflict("HOUSEHOLD_ALREADY_ALLOCATED");
   amount=checked(amount+max);
   var expiry=program.ExpiresAtUtc<contract.ValidUntilUtc?program.ExpiresAtUtc:contract.ValidUntilUtc;
   result.Add(new(Guid.NewGuid(),programId,membership,account,household,contract.Id,contract.Version,contract.ProviderName,approvedContractDigest,formulaVersion,max,clock.UtcNow,expiry,program.CategoryIds));
  }
  if(amount<=0||amount>program.UnallocatedRial||amount!=planResult.GetProperty("allocatedRial").GetInt64())throw new CommerceConflict("PROGRAM_FUNDS_INSUFFICIENT");
  foreach(var r in result){_=HanaSponsoredBnpl.Project(r,Array.Empty<SponsoredBnplEvent>(),clock.UtcNow);AppendHanaFeeRecord(r.Id,HanaSponsoredBnpl.ReservationKind,r);Transfer(r.Id,CreditLedgerAccounts.Program(program.Id,"SUPPORT"),"HANA_BNPL_RESERVED:"+r.Id,r.MaximumRial,"SUPPORT");}
  var owner=(await db.Documents.SingleAsync(d=>d.Id==program.Id,ct)).OwnerId;await Put(program.Id,owner,"PROGRAM",program with{UnallocatedRial=program.UnallocatedRial-amount},ct);
  // No provider offer or debt yet. A future contract-specific adapter uses the
  // stable reservation identifier as its outbound idempotency key.
  return new{reservedRial=amount,items=result.Select(r=>new{reservationId=r.Id,r.MembershipId,r.MaximumRial}),providerOfferSubmitted=false};
 }
 // Internal adapter seam. No route or provider implementation is wired.
 // The adapter must authenticate every proof and exact reservation/contract,
 // verify Hena order and eligible category, and confirm no beneficiary debt.
 internal async Task RecordSponsoredBnplProofAsync(Guid actor,Guid contractId,SponsoredBnplEvent evidence,CancellationToken ct)
 {
  await Permission(actor,"FINANCE",ct);db.ChangeTracker.Clear();
  await using var tx=await db.Database.BeginTransactionAsync(ct);await db.Database.ExecuteSqlRawAsync("SELECT pg_advisory_xact_lock(48710261004)",ct);
  await Permission(actor,"FINANCE",ct);
  var (reservations,events)=await SponsoredBnplRecords(ct);
  var reservation=reservations.SingleOrDefault(x=>x.Id==evidence.ReservationId)??throw new CommerceMissing();
  if(reservation.ContractId!=contractId)throw new CommerceForbidden();
  var prior=events.Where(x=>x.ReservationId==reservation.Id).ToArray();
  var replay=prior.SingleOrDefault(x=>x.Sequence==evidence.Sequence);
  if(replay!=null){if(replay.Kind!=evidence.Kind||Canonical(replay.Body)!=Canonical(evidence.Body))throw new CommerceConflict("SPONSORED_BNPL_REPLAY_CHANGED");return;}
  var contract=await Get<SponsoredBnplContract>(contractId,HanaSponsoredBnpl.ContractKind,ct);
  if(contract.Id!=reservation.ContractId||contract.Version!=reservation.ContractVersion||contract.BeneficiaryPrincipalLiability||!contract.DirectProviderSettlement)throw new CommerceConflict("SPONSORED_BNPL_PROVIDER_UNAVAILABLE");
  var before=HanaSponsoredBnpl.Project(reservation,prior,clock.UtcNow);
  var after=HanaSponsoredBnpl.Project(reservation,prior.Append(evidence),clock.UtcNow);
  transactionActor=actor;transactionCommand=Guid.NewGuid();
  // Provider proof references must also be unique across reservations, not
  // merely unique within one family.
  var proof=evidence.Body.GetProperty("EvidenceReference").GetString();
  if(events.Any(e=>e.Body.TryGetProperty("EvidenceReference",out var p)&&p.GetString()==proof))throw new CommerceConflict("SPONSORED_BNPL_DUPLICATE_PROOF");
  if(evidence.Kind=="PURCHASE"){
   var purchase=evidence.Body.Deserialize<SponsoredBnplPurchase>()!;
   var proofRows=await db.Journal.AsNoTracking().Where(j=>j.Event==HanaSponsoredBnpl.CheckoutAuthorizationKind&&j.ResourceId==purchase.OrderId).Take(2).ToListAsync(ct);
   if(proofRows.Count!=1)throw new CommerceConflict("SPONSORED_BNPL_CHECKOUT_UNVERIFIED");
   var authorized=JsonSerializer.Deserialize<SponsoredBnplCheckoutAuthorization>(proofRows[0].Body);
   var order=await Get<Order>(purchase.OrderId,"ORDER",ct);
   if(authorized is null||authorized.ReservationId!=reservation.Id||authorized.ContractId!=contractId||authorized.OrderId!=purchase.OrderId||authorized.AccountId!=reservation.AccountId||order.BuyerId!=reservation.AccountId||order.State=="CANCELLED"||order.TotalRial<purchase.PrincipalRial||authorized.PrincipalRial!=purchase.PrincipalRial||authorized.ProviderPurchaseReference!=purchase.ProviderPurchaseReference||authorized.AuthorizationReference!=purchase.CheckoutAuthorizationReference||authorized.BeneficiaryPrincipalLiability||authorized.AuthorizedAtUtc<reservation.ReservedAtUtc||authorized.AuthorizedAtUtc>purchase.PurchasedAtUtc||authorized.CategoryIds.Count==0||authorized.CategoryIds.Except(reservation.Categories).Any())throw new CommerceConflict("SPONSORED_BNPL_CHECKOUT_UNVERIFIED");
   if(events.Any(e=>e.Kind=="PURCHASE"&&e.Body.GetProperty("OrderId").GetGuid()==purchase.OrderId))throw new CommerceConflict("SPONSORED_BNPL_DUPLICATE_PURCHASE");
   if(events.Any(e=>e.Kind=="PURCHASE"&&e.Body.GetProperty("ProviderPurchaseReference").GetString()==purchase.ProviderPurchaseReference))throw new CommerceConflict("SPONSORED_BNPL_DUPLICATE_PURCHASE");
   Transfer(reservation.Id,"HANA_BNPL_RESERVED:"+reservation.Id,"HANA_BNPL_DUE:"+reservation.Id,after.ConsumedRial-before.ConsumedRial,"SUPPORT");
  }else if(evidence.Kind=="PAYMENT"){
   var payment=evidence.Body.Deserialize<SponsoredBnplPayment>()!;
   if(events.Any(e=>e.Body.TryGetProperty("BankReference",out var p)&&p.GetString()==payment.BankReference||e.Body.TryGetProperty("BankReturnReference",out var q)&&q.GetString()==payment.BankReference))throw new CommerceConflict("SPONSORED_BNPL_DUPLICATE_BANK_PROOF");
   Transfer(reservation.Id,"HANA_BNPL_DUE:"+reservation.Id,"HANA_BNPL_PAID:"+reservation.Id,after.PaidRial-before.PaidRial,"SUPPORT");
  }else if(evidence.Kind=="REFUND"){
   var refund=evidence.Body.Deserialize<SponsoredBnplRefund>()!;
   if(refund.BankReturnReference!=null&&events.Any(e=>e.Body.TryGetProperty("BankReference",out var p)&&p.GetString()==refund.BankReturnReference||e.Body.TryGetProperty("BankReturnReference",out var q)&&q.GetString()==refund.BankReturnReference))throw new CommerceConflict("SPONSORED_BNPL_DUPLICATE_BANK_PROOF");
   Transfer(reservation.Id,"HANA_BNPL_PAID:"+reservation.Id,"HANA_BNPL_RESERVED:"+reservation.Id,before.PaidRial-after.PaidRial,"SUPPORT");
   Transfer(reservation.Id,"HANA_BNPL_DUE:"+reservation.Id,"HANA_BNPL_RESERVED:"+reservation.Id,before.DueRial-after.DueRial,"SUPPORT");
  }else if(evidence.Kind=="RELEASE"){
   var released=after.ReleasedRial-before.ReleasedRial;
   var program=await Get<CreditProgram>(reservation.ProgramId,"PROGRAM",ct);
   var newBalance=checked(program.UnallocatedRial+released);if(newBalance>program.FundedRial)throw new CommerceConflict("PROGRAM_BALANCE_INVALID");
   var owner=(await db.Documents.SingleAsync(d=>d.Id==program.Id,ct)).OwnerId;
   await Put(program.Id,owner,"PROGRAM",program with{UnallocatedRial=newBalance},ct);
   Transfer(reservation.Id,"HANA_BNPL_RESERVED:"+reservation.Id,CreditLedgerAccounts.Program(program.Id,"SUPPORT"),released,"SUPPORT");
  }
  AppendHanaFeeRecord(reservation.Id,HanaSponsoredBnpl.EventKind,evidence);
  await db.SaveChangesAsync(ct);await tx.CommitAsync(ct);
 }
 public async Task<object> FinanceSponsoredBnplAsync(Guid actor,int page,CancellationToken ct)
 {
  await Permission(actor,"FINANCE",ct);FinancePage(page);
  var (records,events)=await SponsoredBnplRecords(ct);var now=clock.UtcNow;
  var rows=records.OrderByDescending(x=>x.ReservedAtUtc).ThenBy(x=>x.Id).Skip((page-1)*20).Take(20).Select(r=>{
   var v=HanaSponsoredBnpl.Project(r,events.Where(e=>e.ReservationId==r.Id),now);
   return new{reservationId=r.Id,reference=FinanceReference(r.Id),householdReference=FinanceReference(r.HouseholdKey),providerName=r.ProviderName,r.ReservedAtUtc,r.ExpiresAtUtc,maximumRial=v.MaximumRial,unusedRial=v.UnusedRial,consumedRial=v.ConsumedRial,dueRial=v.DueRial,paidRial=v.PaidRial,releasedRial=v.ReleasedRial,overdueRial=v.OverdueRial,state=v.Closed?"OFFER_CLOSED":v.ConsumedRial>0?"PURCHASE_CONFIRMED":"RESERVED_ONLY",installments=v.Schedule.Select(x=>new{x.DueAtUtc,x.PrincipalRial,x.PaidRial,x.RemainingRial}).Select(x=>new{dueAtUtc=x.DueAtUtc,principalRial=x.PrincipalRial,paidRial=x.PaidRial,remainingRial=x.RemainingRial}).ToArray()};
  }).ToArray();
  var contracts=await SponsoredContracts(ct);await Permission(actor,"FINANCE",ct);return new{page,pageSize=20,providerAvailable=contracts.Any(x=>x.Available),items=rows};
 }
}
