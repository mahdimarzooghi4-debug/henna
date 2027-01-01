using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Hana.Domain.Credit;
using Hana.Infrastructure.Geography;
using Microsoft.EntityFrameworkCore;

namespace Hana.Infrastructure.Commerce;

public sealed record MonthlyNeedIndicators(string Health,string Hardship,string Age,string Size,string Care,string Education);
public sealed record MonthlySupportEvidence(Guid MembershipId,Guid AccountId,Guid HouseholdKey,Guid ProvinceId,Guid? CityId,string GeographicVersion,decimal GeographicFactor,int Health,int Hardship,int Age,int Size,int Care,int Education,string EvidenceReference,MonthlyNeedIndicators Indicators);
public sealed record MonthlySupportDraft(Guid Id,Guid OrganizationId,Guid MembershipId,int Year,int Month,MonthlySupportEvidence Evidence,Guid Author,DateTimeOffset RecordedAtUtc,int Version);
public sealed record MonthlySupportAttestation(Guid Id,Guid OrganizationId,int Year,int Month,string Digest,Guid ConfirmedBy,DateTimeOffset ConfirmedAtUtc,List<MonthlySupportEvidence> Rows,string? ConfirmedByName=null);

public sealed partial class CommerceService
{
 private const string MonthlyDraftKind="MONTHLY_SUPPORT_DRAFT",MonthlyAttestationKind="MONTHLY_SUPPORT_ATTESTATION";
 private (int Year,int Month) CurrentSupportMonth()
 {
  var calendar=new PersianCalendar();
  var local=TimeZoneInfo.ConvertTime(clock.UtcNow,TimeZoneInfo.FindSystemTimeZoneById("Asia/Tehran")).DateTime;
  return(calendar.GetYear(local),calendar.GetMonth(local));
 }
 private static string MonthlyDigest(object snapshot)=>Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(snapshot)))).ToLowerInvariant();
 private static Guid MonthlyId(string kind,Guid org,Guid member,int year,int month)=>SellerSettlementCycleEvidence.Id(kind,$"{org:D}:{member:D}:{year}:{month}");
 private async Task<List<OrganizationMembership>> CurrentSupportRoster(Guid org,CancellationToken ct)
 {
  var selector=JsonSerializer.Serialize(new{OrganizationId=org,Role="BENEFICIARY",MemberGroup="SUPPORT_RECIPIENT"});
  var docs=await db.Documents.AsNoTracking().Where(d=>d.Kind=="MEMBERSHIP"&&EF.Functions.JsonContains(d.Body,selector)).OrderBy(d=>d.Id).Take(10001).ToListAsync(ct);
  if(docs.Count>10000)throw new CommerceConflict("MONTHLY_ROSTER_LIMIT");
  var result=new List<OrganizationMembership>();
  foreach(var d in docs){
   var m=JsonSerializer.Deserialize<OrganizationMembership>(d.Body);
   if(m is null||m.Id!=d.Id||m.AccountId!=d.OwnerId||m.OrganizationId!=org||m.Role!="BENEFICIARY"||m.MemberGroup!="SUPPORT_RECIPIENT")throw new CommerceConflict("MONTHLY_ROSTER_CHANGED");
   result.Add(m);
  }
  return result;
 }
 private async Task<MonthlySupportEvidence> BuildMonthlyEvidence(Guid org,JsonElement input,CancellationToken ct)
 {
  ExactFields(input,"membershipId","provinceId","cityId","scores","indicators","evidenceReference","expectedVersion");
  var member=Id(input,"membershipId");
  var (m,organization,household)=await CreditMember(member,ct);
  if(m.OrganizationId!=org||organization.Id!=org||household is null||!(await VerifiedSupportIdentities(m.AccountId,ct)).Contains((org,household.HouseholdKey)))throw new CommerceForbidden();
  var provinceId=Id(input,"provinceId");
  var province=await geography.Provinces.AsNoTracking().SingleOrDefaultAsync(p=>p.Id==provinceId&&p.State==GeographyStates.Selectable,ct)??throw new CommerceMissing();
  Guid? cityId=input.GetProperty("cityId").ValueKind==JsonValueKind.Null?null:Id(input,"cityId");
  HouseholdGeographicFactorV1 geo;
  if(cityId is Guid cid){
   var city=await geography.Cities.AsNoTracking().SingleOrDefaultAsync(c=>c.Id==cid&&c.ProvinceId==provinceId&&c.State==GeographyStates.Selectable,ct)??throw new CommerceMissing();
   geo=GeographicAllocationDatasetV1.ForCity(province.Name,city.Name);
  }else geo=GeographicAllocationDatasetV1.ForNonCity(province.Name);
  var s=input.GetProperty("scores");ExactFields(s,"health","hardship","age","size","care","education");
  var raw=input.GetProperty("indicators");ExactFields(raw,"health","hardship","age","size","care","education");
  var indicators=new MonthlyNeedIndicators(Text(raw,"health",240),Text(raw,"hardship",240),Text(raw,"age",240),Text(raw,"size",240),Text(raw,"care",240),Text(raw,"education",240));
  return new(member,m.AccountId,household.HouseholdKey,provinceId,cityId,geo.DatasetVersion,geo.Factor,Count(s,"health",0,3),Count(s,"hardship",0,3),Count(s,"age",0,3),Count(s,"size",0,3),Count(s,"care",0,3),Count(s,"education",0,3),Text(input,"evidenceReference",240),indicators);
 }
 private async Task<object> SaveMonthlySupport(Guid actor,JsonElement x,CancellationToken ct)
 {
  ExactFields(x,"organizationId","year","month","rows");
  var org=Id(x,"organizationId");if((await RequireOrganizationRosterManager(actor,org,ct)).CooperationType is not("SUPPORTIVE" or "BOTH"))throw new CommerceForbidden();
  var (year,month)=CurrentSupportMonth();
  if(Count(x,"year",1300,1500)!=year||Count(x,"month",1,12)!=month)throw new CommerceConflict("MONTHLY_PERIOD_CHANGED");
  var rows=x.GetProperty("rows").EnumerateArray().ToArray();if(rows.Length is <1 or >100)throw new ArgumentException("Rows.");
  var seen=new HashSet<Guid>();
  foreach(var row in rows){
   var evidence=await BuildMonthlyEvidence(org,row,ct);if(!seen.Add(evidence.MembershipId))throw new ArgumentException("Duplicate member.");
   var id=MonthlyId(MonthlyDraftKind,org,evidence.MembershipId,year,month);
   var d=await db.Documents.AsNoTracking().SingleOrDefaultAsync(d=>d.Id==id&&d.Kind==MonthlyDraftKind&&d.OwnerId==org,ct);
   var old=d is null?null:JsonSerializer.Deserialize<MonthlySupportDraft>(d.Body);
   if((old?.Version??0)!=Count(row,"expectedVersion",0,int.MaxValue))throw new CommerceConflict("MONTHLY_DRAFT_CHANGED");
   await Put(id,org,MonthlyDraftKind,new MonthlySupportDraft(id,org,evidence.MembershipId,year,month,evidence,actor,clock.UtcNow,checked((old?.Version??0)+1)),ct);
  }
  return new{saved=rows.Length,year,month};
 }
 private async Task<(string Digest,List<MonthlySupportEvidence> Rows,List<MonthlySupportDraft> Drafts,List<OrganizationMembership> Roster)> MonthlySnapshot(Guid org,CancellationToken ct)
 {
  var (year,month)=CurrentSupportMonth();var roster=await CurrentSupportRoster(org,ct);
  var selector=JsonSerializer.Serialize(new{OrganizationId=org,Year=year,Month=month});
  var docs=await db.Documents.AsNoTracking().Where(d=>d.Kind==MonthlyDraftKind&&d.OwnerId==org&&EF.Functions.JsonContains(d.Body,selector)).Take(10001).ToListAsync(ct);
  if(docs.Count>10000)throw new CommerceConflict("MONTHLY_ROSTER_LIMIT");
  var drafts=docs.Select(d=>JsonSerializer.Deserialize<MonthlySupportDraft>(d.Body)??throw new CommerceConflict("MONTHLY_DRAFT_CHANGED")).Where(d=>roster.Any(m=>m.Id==d.MembershipId&&m.AccountId==d.Evidence.AccountId)).OrderBy(d=>d.MembershipId).ToList();
  if(drafts.Select(d=>d.MembershipId).Distinct().Count()!=drafts.Count)throw new CommerceConflict("MONTHLY_DRAFT_CHANGED");
  // Carry forward only the immediately preceding month's last explicit attestation.
  // This is a read-only draft, version zero until the organization edits it in
  // the current month. No prior attestation authorizes new credit this month.
  Guid? inheritedAttestationId=null;
  var priorYear=month==1?year-1:year;var priorMonth=month==1?12:month-1;
  if(drafts.Count<roster.Count){
   var previousSelector=JsonSerializer.Serialize(new{OrganizationId=org,Year=priorYear,Month=priorMonth});
   var previousDocs=await db.Documents.AsNoTracking().Where(d=>d.Kind==MonthlyAttestationKind&&d.OwnerId==org&&EF.Functions.JsonContains(d.Body,previousSelector)).Take(1001).ToListAsync(ct);
   if(previousDocs.Count>1000)throw new CommerceConflict("MONTHLY_ATTESTATION_LIMIT");
   var previous=previousDocs.Select(d=>JsonSerializer.Deserialize<MonthlySupportAttestation>(d.Body)??throw new CommerceConflict("MONTHLY_ATTESTATION_INCONSISTENT")).OrderByDescending(a=>a.ConfirmedAtUtc).ThenByDescending(a=>a.Id).FirstOrDefault();
   if(previous is not null){
    if(previous.Rows.Select(e=>e.MembershipId).Distinct().Count()!=previous.Rows.Count)throw new CommerceConflict("MONTHLY_ATTESTATION_INCONSISTENT");
    var previousRows=previous.Rows.ToDictionary(e=>e.MembershipId);var currentIds=drafts.Select(d=>d.MembershipId).ToHashSet();
    foreach(var m in roster){
     if(currentIds.Contains(m.Id)||!previousRows.TryGetValue(m.Id,out var prior)||prior.AccountId!=m.AccountId)continue;
     inheritedAttestationId=previous.Id;
     drafts.Add(new(MonthlyId(MonthlyDraftKind,org,m.Id,year,month),org,m.Id,year,month,prior,previous.ConfirmedBy,previous.ConfirmedAtUtc,0));
    }
    drafts=drafts.OrderBy(d=>d.MembershipId).ToList();
   }
  }
  // Verify each saved declaration against current identity linkage and canonical geography, so edits invalidate it.
  var valid=new List<MonthlySupportEvidence>();
  foreach(var draft in drafts){
   var e=draft.Evidence;if(e.Indicators is null)continue;
   var h=await Owned<CommerceHouseholdLink>(e.AccountId,"HOUSEHOLD",ct);
   if(h?.HouseholdKey!=e.HouseholdKey||!(await VerifiedSupportIdentities(e.AccountId,ct)).Contains((org,e.HouseholdKey)))continue;
   var province=await geography.Provinces.AsNoTracking().SingleOrDefaultAsync(p=>p.Id==e.ProvinceId&&p.State==GeographyStates.Selectable,ct);
   if(province is null)continue;
   var city=e.CityId is Guid cityId?await geography.Cities.AsNoTracking().SingleOrDefaultAsync(c=>c.Id==cityId&&c.ProvinceId==province.Id&&c.State==GeographyStates.Selectable,ct):null;
   if(e.CityId is not null&&city is null)continue;
   var geo=city is null?GeographicAllocationDatasetV1.ForNonCity(province.Name):GeographicAllocationDatasetV1.ForCity(province.Name,city.Name);
   if(geo.DatasetVersion!=e.GeographicVersion||geo.Factor!=e.GeographicFactor)continue;
   valid.Add(e);
  }
  var digest=MonthlyDigest(new{org,year,month,inheritedAttestationId,roster=roster.Select(m=>new{m.Id,m.AccountId}),drafts=drafts.Select(d=>new{d.MembershipId,d.Version}),rows=valid});
  return(digest,valid,drafts,roster);
 }
 public async Task<object> MonthlySupportAsync(Guid actor,Guid org,CancellationToken ct,bool summary=false)
 {
  if((await RequireOrganizationRosterManager(actor,org,ct)).CooperationType is not("SUPPORTIVE" or "BOTH"))throw new CommerceForbidden();
  var (year,month)=CurrentSupportMonth();var s=await MonthlySnapshot(org,ct);
  var attained=await CurrentMonthlyAttestation(org,s.Digest,ct);
  if(summary)return new{year,month,total=s.Roster.Count,ready=s.Rows.Count,confirmed=attained!=null};
  // Explicit projection: never expose account IDs or household pseudonyms to the organization.
  var enroll=await db.Documents.AsNoTracking().Where(d=>d.Kind==EnrollmentKind&&d.OwnerId==org).Take(10001).ToListAsync(ct);
  if(enroll.Count>10000)throw new CommerceConflict("MONTHLY_ROSTER_LIMIT");
  var names=enroll.Select(d=>JsonSerializer.Deserialize<OrganizationEnrollment>(d.Body)).Where(e=>e?.LinkedMembershipId!=null&&e.State=="LINKED").ToDictionary(e=>e!.LinkedMembershipId!.Value,e=>e!.DisplayName);
  return new{year,month,digest=s.Digest,total=s.Roster.Count,ready=s.Rows.Count,confirmed=attained!=null,confirmedAtUtc=attained?.ConfirmedAtUtc,confirmedByName=attained?.ConfirmedByName,rows=s.Roster.Select(m=>{
   var d=s.Drafts.FirstOrDefault(d=>d.MembershipId==m.Id);var e=d?.Evidence;
   return new{membershipId=m.Id,name=names.GetValueOrDefault(m.Id),version=d?.Version??0,ready=s.Rows.Any(e=>e.MembershipId==m.Id),provinceId=e?.ProvinceId,cityId=e?.CityId,scores=e is null?null:new{health=e.Health,hardship=e.Hardship,age=e.Age,size=e.Size,care=e.Care,education=e.Education},indicators=e?.Indicators is null?null:new{health=e.Indicators.Health,hardship=e.Indicators.Hardship,age=e.Indicators.Age,size=e.Indicators.Size,care=e.Indicators.Care,education=e.Indicators.Education},evidenceReference=e?.EvidenceReference};
  })};
 }
 private async Task<MonthlySupportAttestation?> CurrentMonthlyAttestation(Guid org,string digest,CancellationToken ct)
 {
  var (year,month)=CurrentSupportMonth();
  var selector=JsonSerializer.Serialize(new{OrganizationId=org,Year=year,Month=month,Digest=digest});
  var rows=await db.Documents.AsNoTracking().Where(d=>d.Kind==MonthlyAttestationKind&&d.OwnerId==org&&EF.Functions.JsonContains(d.Body,selector)).Take(2).ToListAsync(ct);
  if(rows.Count>1)throw new CommerceConflict("MONTHLY_ATTESTATION_INCONSISTENT");
  return rows.Count==0?null:JsonSerializer.Deserialize<MonthlySupportAttestation>(rows[0].Body);
 }
 private async Task<object> ConfirmMonthlySupport(Guid actor,JsonElement x,CancellationToken ct)
 {
  ExactFields(x,"organizationId","year","month","digest");var org=Id(x,"organizationId");
  if((await RequireOrganizationRosterManager(actor,org,ct)).CooperationType is not("SUPPORTIVE" or "BOTH"))throw new CommerceForbidden();
  var (year,month)=CurrentSupportMonth();if(Count(x,"year",1300,1500)!=year||Count(x,"month",1,12)!=month)throw new CommerceConflict("MONTHLY_PERIOD_CHANGED");
  var snapshot=await MonthlySnapshot(org,ct);
  if(Text(x,"digest",64)!=snapshot.Digest||snapshot.Rows.Count!=snapshot.Roster.Count||snapshot.Rows.Count==0||snapshot.Rows.Select(e=>e.HouseholdKey).Distinct().Count()!=snapshot.Rows.Count)throw new CommerceConflict("MONTHLY_EVIDENCE_INCOMPLETE_OR_CHANGED");
  var previous=await CurrentMonthlyAttestation(org,snapshot.Digest,ct);
  if(previous is not null)return new{confirmed=true,previous.ConfirmedAtUtc,year,month};
  var identityDetails=JsonSerializer.SerializeToElement(await OrganizationManagerIdentityAsync(actor,ct));
  var name=identityDetails.GetProperty("displayName").GetString();
  var a=new MonthlySupportAttestation(Guid.NewGuid(),org,year,month,snapshot.Digest,actor,clock.UtcNow,snapshot.Rows,name);
  await Put(a.Id,org,MonthlyAttestationKind,a,ct);
  return new{confirmed=true,a.ConfirmedAtUtc,year,month};
 }

 // New money decisions require a current, unchanged organization attestation.
 private async Task<(MonthlySupportEvidence Evidence,MonthlySupportAttestation Attestation)> RequireMonthlyMember(Guid account,Guid household,Guid? organization,CancellationToken ct)
 {
  var selector=JsonSerializer.Serialize(new{AccountId=account,Role="BENEFICIARY",MemberGroup="SUPPORT_RECIPIENT"});
  var docs=await db.Documents.AsNoTracking().Where(d=>d.Kind=="MEMBERSHIP"&&d.OwnerId==account&&EF.Functions.JsonContains(d.Body,selector)).Take(101).ToListAsync(ct);
  if(docs.Count>100)throw new CommerceConflict("MONTHLY_ROSTER_LIMIT");
  var found=new List<(MonthlySupportEvidence,MonthlySupportAttestation)>();
  foreach(var d in docs){
   var m=JsonSerializer.Deserialize<OrganizationMembership>(d.Body);
   if(m is null||m.Id!=d.Id||m.AccountId!=account||m.Role!="BENEFICIARY"||m.MemberGroup!="SUPPORT_RECIPIENT")throw new CommerceConflict("MONTHLY_ROSTER_CHANGED");
   if(organization is Guid org&&m.OrganizationId!=org)continue;
   if((await Get<CommerceOrganization>(m.OrganizationId,"ORGANIZATION",ct)).CooperationType is not("SUPPORTIVE" or "BOTH"))continue;
   var snapshot=await MonthlySnapshot(m.OrganizationId,ct);
   var attestation=await CurrentMonthlyAttestation(m.OrganizationId,snapshot.Digest,ct);
   var evidence=snapshot.Rows.SingleOrDefault(e=>e.MembershipId==m.Id&&e.AccountId==account&&e.HouseholdKey==household);
   if(attestation is null||evidence is null||snapshot.Roster.Count!=snapshot.Rows.Count||!attestation.Rows.Contains(evidence))continue;
   found.Add((evidence,attestation));
  }
  if(found.Count!=1)throw new CommerceConflict("MONTHLY_SUPPORT_ATTESTATION_REQUIRED");
  return found[0];
 }
 private async Task<(object Result,JsonElement Command,string Digest,string FormulaVersion,Guid? ProposalId,long Sequence)> AttestedAllocationPlan(Guid actor,Guid programId,long pool,Guid[] memberIds,CancellationToken ct,Guid? managerOrganization=null)
 {
  if(managerOrganization is Guid org)await RequireOrganizationRosterManager(actor,org,ct);else await Permission(actor,"FINANCE",ct);
  if(pool<=0||memberIds.Length is <1 or >500||memberIds.Distinct().Count()!=memberIds.Length)throw new ArgumentException("Allocation.");
  var p=await Get<CreditProgram>(programId,"PROGRAM",ct);
  if(managerOrganization is Guid scoped&&(p.OrganizationId!=scoped||p.FundingOrigin!="ORGANIZATION"))throw new CommerceForbidden();
  if(p.ProgramKind!="SUPPORTIVE"||p.AllocationMode!="HANA_MODEL"||p.FundingOrigin is not("HANA" or "ORGANIZATION")||p.ExpiresAtUtc<=clock.UtcNow||p.UnallocatedRial<pool)throw new CommerceConflict("PROGRAM_NOT_PREVIEWABLE");
  var runtime=await allocationRuntimeProfile.CurrentAsync(ct);
  var rows=new List<(MonthlySupportEvidence Evidence,MonthlySupportAttestation Attestation,decimal Weight)>();
  var households=new HashSet<Guid>();var accounts=new HashSet<Guid>();
  foreach(var id in memberIds.OrderBy(x=>x)){
   var m=await CreditMember(id,ct);
   if(m.Household is null||!households.Add(m.Household.HouseholdKey)||!accounts.Add(m.Member.AccountId)||await AlreadyAllocatedForPreview(programId,m.Member.AccountId,m.Household.HouseholdKey,ct))throw new CommerceConflict("PREVIEW_HOUSEHOLD_NOT_ELIGIBLE");
   var (e,a)=await RequireMonthlyMember(m.Member.AccountId,m.Household.HouseholdKey,p.OrganizationId,ct);
   if(e.MembershipId!=id)throw new CommerceForbidden();
   rows.Add((e,a,runtime.Profile.Factor(new HouseholdNeedScores(e.Health,e.Hardship,e.Age,e.Size,e.Care,e.Education))*e.GeographicFactor));
  }
  var sum=rows.Sum(r=>r.Weight);if(sum<=0)throw new CommerceConflict("PREVIEW_EVIDENCE_REQUIRED");
  var items=rows.Select(r=>new{membershipId=r.Evidence.MembershipId,amountRial=checked((long)decimal.Floor(pool*r.Weight/sum))}).ToArray();
  var total=items.Sum(x=>x.amountRial);
  var digest=MonthlyDigest(new{programId,pool,p.UnallocatedRial,runtime.Profile.Version,runtime.ProposalId,runtime.Sequence,attestations=rows.Select(r=>new{r.Attestation.Id,r.Attestation.Digest,r.Evidence}),items});
  var command=JsonSerializer.SerializeToElement(new{programId,poolRial=pool,beneficiaries=rows.Select(r=>new{accountId=r.Evidence.AccountId,householdKey=r.Evidence.HouseholdKey,geographicFactor=r.Evidence.GeographicFactor,scores=new{health=r.Evidence.Health,hardship=r.Evidence.Hardship,age=r.Evidence.Age,size=r.Evidence.Size,care=r.Evidence.Care,education=r.Evidence.Education}})});
  return(new{programId,poolRial=pool,allocatedRial=total,unallocatedRial=pool-total,formulaVersion=runtime.Profile.Version,items,digest},command,digest,runtime.Profile.Version,runtime.ProposalId,runtime.Sequence);
 }
 private async Task<object> PreviewAttestedAllocation(Guid actor,JsonElement x,CancellationToken ct)
 {
  ExactFields(x,"programId","poolRial","membershipIds");
  var plan=await AttestedAllocationPlan(actor,Id(x,"programId"),Money(x,"poolRial"),x.GetProperty("membershipIds").EnumerateArray().Select(v=>v.GetGuid()).ToArray(),ct);return plan.Result;
 }
 private async Task<object> CommitAttestedAllocation(Guid actor,JsonElement x,CancellationToken ct)
 {
  ExactFields(x,"programId","poolRial","membershipIds","digest");
  var plan=await AttestedAllocationPlan(actor,Id(x,"programId"),Money(x,"poolRial"),x.GetProperty("membershipIds").EnumerateArray().Select(v=>v.GetGuid()).ToArray(),ct);
  if(Text(x,"digest",64)!=plan.Digest)throw new CommerceConflict("ALLOCATION_PREVIEW_CHANGED");
  var result=await Allocate(actor,plan.Command,ct);
  // A concurrently approved coefficient profile must not change the reviewed grant.
  // Throw inside the commerce transaction before the journal/receipt is committed.
  var outcome=JsonSerializer.SerializeToElement(result);
  var actualProposal=outcome.GetProperty("runtimeProposalId");var actualProposalId=actualProposal.ValueKind==JsonValueKind.Null?(Guid?)null:actualProposal.GetGuid();
  var expectedAmounts=JsonSerializer.SerializeToElement(plan.Result).GetProperty("items").EnumerateArray().Select(x=>x.GetProperty("amountRial").GetInt64());
  var actualAmounts=outcome.GetProperty("grants").EnumerateArray().Select(x=>x.GetProperty("GrantedRial").GetInt64());
  if(outcome.GetProperty("formulaVersion").GetString()!=plan.FormulaVersion||actualProposalId!=plan.ProposalId||outcome.GetProperty("runtimeProfileSequence").GetInt64()!=plan.Sequence||!actualAmounts.SequenceEqual(expectedAmounts))throw new CommerceConflict("ALLOCATION_PREVIEW_CHANGED");
  // The learner consumes the established first-party allocation journal,
  // not caller-supplied scores or provisional preview evidence.
  db.Journal.Add(new(){Id=Guid.NewGuid(),ActorId=actor,CommandId=transactionCommand,ResourceId=transactionCommand,Event="ALLOCATE_CREDIT",Body=JsonSerializer.Serialize(new{input=plan.Command,result,attestationDigest=plan.Digest}),CreatedAtUtc=clock.UtcNow});
  return result;
 }

 private async Task<object> PreviewSponsoredBnplAllocation(Guid actor,JsonElement x,CancellationToken ct)
 {
  await Admin(actor,ct);ExactFields(x,"programId","poolRial","membershipIds","contractId");
  var programId=Id(x,"programId");var p=await Get<CreditProgram>(programId,"PROGRAM",ct);
  if(p.FundingOrigin!="HANA")throw new CommerceConflict("SPONSORED_BNPL_SOURCE_NOT_ALLOWED");
  var contract=await ReadySponsoredBnplContract(Id(x,"contractId"),ct);
  var plan=await AttestedAllocationPlan(actor,programId,Money(x,"poolRial"),x.GetProperty("membershipIds").EnumerateArray().Select(v=>v.GetGuid()).ToArray(),ct);
  var result=JsonSerializer.SerializeToElement(plan.Result);
  return new{programId,poolRial=result.GetProperty("poolRial").GetInt64(),allocatedRial=result.GetProperty("allocatedRial").GetInt64(),unallocatedRial=result.GetProperty("unallocatedRial").GetInt64(),formulaVersion=plan.FormulaVersion,items=result.GetProperty("items"),contractId=contract.Id,contractVersion=contract.Version,digest=SponsoredBnplPlanDigest(plan.Digest,contract),mode="SPONSORED_BNPL"};
 }
 private async Task<object> CommitSponsoredBnplAllocation(Guid actor,JsonElement x,CancellationToken ct)
 {
  await Admin(actor,ct);ExactFields(x,"programId","poolRial","membershipIds","contractId","digest");
  var programId=Id(x,"programId");var p=await Get<CreditProgram>(programId,"PROGRAM",ct);
  if(p.FundingOrigin!="HANA")throw new CommerceConflict("SPONSORED_BNPL_SOURCE_NOT_ALLOWED");
  var contract=await ReadySponsoredBnplContract(Id(x,"contractId"),ct);
  var plan=await AttestedAllocationPlan(actor,programId,Money(x,"poolRial"),x.GetProperty("membershipIds").EnumerateArray().Select(v=>v.GetGuid()).ToArray(),ct);
  if(Text(x,"digest",64)!=SponsoredBnplPlanDigest(plan.Digest,contract))throw new CommerceConflict("ALLOCATION_PREVIEW_CHANGED");
  return await ReserveSponsoredBnplFromAttestedPlan(actor,programId,contract.Id,JsonSerializer.SerializeToElement(plan.Result),plan.Command,plan.Digest,plan.FormulaVersion,ct);
 }

 public async Task<object> PreviewMonthlySupportImportAsync(Guid actor,Guid org,JsonElement[] input,CancellationToken ct)
 {
  if((await RequireOrganizationRosterManager(actor,org,ct)).CooperationType is not("SUPPORTIVE" or "BOTH"))throw new CommerceForbidden();
  var (year,month)=CurrentSupportMonth();var seen=new HashSet<Guid>();var rows=new List<JsonElement>();
  foreach(var row in input){
   var evidence=await BuildMonthlyEvidence(org,row,ct);
   if(!seen.Add(evidence.MembershipId))throw new ArgumentException("Duplicate member.");
   var id=MonthlyId(MonthlyDraftKind,org,evidence.MembershipId,year,month);
   var draft=await db.Documents.AsNoTracking().SingleOrDefaultAsync(d=>d.Id==id&&d.Kind==MonthlyDraftKind&&d.OwnerId==org,ct);
   var version=draft is null?0:JsonSerializer.Deserialize<MonthlySupportDraft>(draft.Body)?.Version??throw new CommerceConflict("MONTHLY_DRAFT_CHANGED");
   if(version!=Count(row,"expectedVersion",0,int.MaxValue))throw new CommerceConflict("MONTHLY_DRAFT_CHANGED");
   rows.Add(row);
  }
  return new{year,month,count=rows.Count,rows};
 }
}
