using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Hana.Domain.Credit;
using Hana.Infrastructure.Geography;
using Microsoft.EntityFrameworkCore;

namespace Hana.Infrastructure.Commerce;

public sealed record MonthlySupportEvidence(Guid MembershipId,Guid AccountId,Guid HouseholdKey,Guid ProvinceId,Guid? CityId,string GeographicVersion,decimal GeographicFactor,int Health,int Hardship,int Age,int Size,int Care,int Education,string EvidenceReference);
public sealed record MonthlySupportDraft(Guid Id,Guid OrganizationId,Guid MembershipId,int Year,int Month,MonthlySupportEvidence Evidence,Guid Author,DateTimeOffset RecordedAtUtc,int Version);
public sealed record MonthlySupportAttestation(Guid Id,Guid OrganizationId,int Year,int Month,string Digest,Guid ConfirmedBy,DateTimeOffset ConfirmedAtUtc,List<MonthlySupportEvidence> Rows);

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
  ExactFields(input,"membershipId","provinceId","cityId","scores","evidenceReference","expectedVersion");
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
  return new(member,m.AccountId,household.HouseholdKey,provinceId,cityId,geo.DatasetVersion,geo.Factor,Count(s,"health",0,3),Count(s,"hardship",0,3),Count(s,"age",0,3),Count(s,"size",0,3),Count(s,"care",0,3),Count(s,"education",0,3),Text(input,"evidenceReference",240));
 }
 private async Task<object> SaveMonthlySupport(Guid actor,JsonElement x,CancellationToken ct)
 {
  ExactFields(x,"organizationId","year","month","rows");
  var org=Id(x,"organizationId");if((await RequireOrganizationRosterManager(actor,org,ct)).CooperationType!="SUPPORTIVE")throw new CommerceForbidden();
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
  // Verify each saved declaration against current identity linkage and canonical geography, so edits invalidate it.
  var valid=new List<MonthlySupportEvidence>();
  foreach(var draft in drafts){
   var e=draft.Evidence;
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
  var digest=MonthlyDigest(new{org,year,month,roster=roster.Select(m=>new{m.Id,m.AccountId}),drafts=drafts.Select(d=>new{d.MembershipId,d.Version}),rows=valid});
  return(digest,valid,drafts,roster);
 }
 public async Task<object> MonthlySupportAsync(Guid actor,Guid org,CancellationToken ct)
 {
  if((await RequireOrganizationRosterManager(actor,org,ct)).CooperationType!="SUPPORTIVE")throw new CommerceForbidden();
  var (year,month)=CurrentSupportMonth();var s=await MonthlySnapshot(org,ct);
  var attained=await CurrentMonthlyAttestation(org,s.Digest,ct);
  // Explicit projection: never expose account IDs or household pseudonyms to the organization.
  var enroll=await db.Documents.AsNoTracking().Where(d=>d.Kind==EnrollmentKind&&d.OwnerId==org).Take(10001).ToListAsync(ct);
  if(enroll.Count>10000)throw new CommerceConflict("MONTHLY_ROSTER_LIMIT");
  var names=enroll.Select(d=>JsonSerializer.Deserialize<OrganizationEnrollment>(d.Body)).Where(e=>e?.LinkedMembershipId!=null&&e.State=="LINKED").ToDictionary(e=>e!.LinkedMembershipId!.Value,e=>e!.DisplayName);
  return new{year,month,digest=s.Digest,total=s.Roster.Count,ready=s.Rows.Count,confirmed=attained!=null,confirmedAtUtc=attained?.ConfirmedAtUtc,rows=s.Roster.Select(m=>{
   var d=s.Drafts.FirstOrDefault(d=>d.MembershipId==m.Id);var e=d?.Evidence;
   return new{membershipId=m.Id,name=names.GetValueOrDefault(m.Id),version=d?.Version??0,ready=s.Rows.Any(e=>e.MembershipId==m.Id),provinceId=e?.ProvinceId,cityId=e?.CityId,scores=e is null?null:new{health=e.Health,hardship=e.Hardship,age=e.Age,size=e.Size,care=e.Care,education=e.Education},evidenceReference=e?.EvidenceReference};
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
  if((await RequireOrganizationRosterManager(actor,org,ct)).CooperationType!="SUPPORTIVE")throw new CommerceForbidden();
  var (year,month)=CurrentSupportMonth();if(Count(x,"year",1300,1500)!=year||Count(x,"month",1,12)!=month)throw new CommerceConflict("MONTHLY_PERIOD_CHANGED");
  var snapshot=await MonthlySnapshot(org,ct);
  if(Text(x,"digest",64)!=snapshot.Digest||snapshot.Rows.Count!=snapshot.Roster.Count||snapshot.Rows.Count==0||snapshot.Rows.Select(e=>e.HouseholdKey).Distinct().Count()!=snapshot.Rows.Count)throw new CommerceConflict("MONTHLY_EVIDENCE_INCOMPLETE_OR_CHANGED");
  var previous=await CurrentMonthlyAttestation(org,snapshot.Digest,ct);
  if(previous is not null)return new{confirmed=true,previous.ConfirmedAtUtc,year,month};
  var a=new MonthlySupportAttestation(Guid.NewGuid(),org,year,month,snapshot.Digest,actor,clock.UtcNow,snapshot.Rows);
  await Put(a.Id,org,MonthlyAttestationKind,a,ct);
  return new{confirmed=true,a.ConfirmedAtUtc,year,month};
 }
}
