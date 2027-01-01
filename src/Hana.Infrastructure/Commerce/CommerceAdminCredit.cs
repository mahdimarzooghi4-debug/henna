using System.Text.Json;
using Hana.Domain.Credit;
using Hana.Infrastructure.CreditLearning;
using Microsoft.EntityFrameworkCore;
namespace Hana.Infrastructure.Commerce;

public sealed partial class CommerceService
{
 private const string OrgAssessmentPrefix="henna-org-assessment:";
 private static string OrgAssessmentSource(Guid membership)=>OrgAssessmentPrefix+membership.ToString("N")+":";
 private async Task<CreditProgram> CreditPreviewProgram(Guid id,CancellationToken ct){
  var program=await Get<CreditProgram>(id,"PROGRAM",ct);
  if(program.Id!=id||program.ExpiresAtUtc<=clock.UtcNow||program.UnallocatedRial<=0||program.ProgramKind!="SUPPORTIVE"||program.AllocationMode!="HANA_MODEL"||program.FundingOrigin is not("HANA" or "ORGANIZATION")||program.FundingOrigin=="ORGANIZATION"&&program.OrganizationId is null)throw new CommerceConflict("PROGRAM_NOT_PREVIEWABLE");
  if(program.OrganizationId is Guid org&&(await Get<CommerceOrganization>(org,"ORGANIZATION",ct)).CooperationType is not("SUPPORTIVE" or "BOTH"))throw new CommerceConflict("ORGANIZATION_SUPPORT_NOT_AUTHORIZED");
  return program;
 }
 public async Task<object> AdminCreditProgramsAsync(Guid actor,int page,string origin,string kind,string state,CancellationToken ct){
  await Admin(actor,ct);if(page is <1 or >10000||origin is not("ALL" or "HANA" or "ORGANIZATION" or "UNKNOWN")||kind is not("ALL" or "SUPPORTIVE" or "WELFARE")||state is not("ALL" or "PREVIEW" or "FINANCE" or "CLOSED" or "REVIEW"))throw new ArgumentException("Filters.");
  var now=clock.UtcNow;
  var rows=await db.Documents.FromSqlInterpolated($"""
   WITH classified AS (SELECT d.*, COALESCE(d."Body"->>'FundingOrigin','UNKNOWN') AS origin,
    COALESCE(d."Body"->>'ProgramKind','UNKNOWN') AS kind,
    CASE WHEN (d."Body"->>'ExpiresAtUtc')::timestamptz<={now} OR (d."Body"->>'UnallocatedRial')::bigint<=0 THEN 'CLOSED'
      WHEN d."Body"->>'FundingOrigin' NOT IN ('HANA','ORGANIZATION') OR d."Body"->>'FundingOrigin' IS NULL
        OR d."Body"->>'AllocationMode' IS NULL OR d."Body"->>'ProgramKind' IS NULL THEN 'REVIEW'
      WHEN d."Body"->>'ProgramKind'='SUPPORTIVE' AND d."Body"->>'AllocationMode'='HANA_MODEL' THEN 'PREVIEW'
      ELSE 'FINANCE' END AS status
   FROM commerce.documents d WHERE d."Kind"='PROGRAM')
   SELECT c."Id",c."OwnerId",c."Kind",c."Body",c."Revision" FROM classified c
   WHERE ({origin}='ALL' OR origin={origin}) AND ({kind}='ALL' OR kind={kind}) AND ({state}='ALL' OR status={state})
   ORDER BY (c."Body"->>'ExpiresAtUtc')::timestamptz DESC,c."Id" LIMIT 20 OFFSET {(page-1)*20}
  """).AsNoTracking().ToListAsync(ct);
  var items=new List<object>();
  foreach(var row in rows){
   var p=JsonSerializer.Deserialize<CreditProgram>(row.Body);if(p is null||p.Id!=row.Id||p.FundedRial<=0||p.UnallocatedRial<0||p.UnallocatedRial>p.FundedRial)throw new CommerceConflict("PROGRAM_INCONSISTENT");
   var org=p.OrganizationId is Guid orgId?await Get<CommerceOrganization>(orgId,"ORGANIZATION",ct):null;
   var status=p.ExpiresAtUtc<=now||p.UnallocatedRial<=0?"CLOSED":p.FundingOrigin is not("HANA" or "ORGANIZATION")||p.AllocationMode is null||p.ProgramKind is null?"REVIEW":p.ProgramKind=="SUPPORTIVE"&&p.AllocationMode=="HANA_MODEL"?"PREVIEW":"FINANCE";
   if(status=="PREVIEW"&&(p.FundingOrigin=="ORGANIZATION"&&org is null||org is not null&&org.CooperationType is not("SUPPORTIVE" or "BOTH")))status="REVIEW";
   items.Add(new{programId=p.Id,name=p.Name,organizationName=org?.Name,fundingOrigin=p.FundingOrigin??"UNKNOWN",programKind=p.ProgramKind??"UNKNOWN",allocationMode=p.AllocationMode,unallocatedRial=p.UnallocatedRial,fundedRial=p.FundedRial,expiresAtUtc=p.ExpiresAtUtc,state=status});
  }
  await Admin(actor,ct);return new{items,page,pageSize=20};
 }
 private async Task<(OrganizationMembership Member,CommerceOrganization Organization,CommerceHouseholdLink? Household)> CreditMember(Guid id,CancellationToken ct){
  var doc=await db.Documents.AsNoTracking().SingleOrDefaultAsync(x=>x.Kind=="MEMBERSHIP"&&x.Id==id,ct)??throw new CommerceMissing();
  var m=JsonSerializer.Deserialize<OrganizationMembership>(doc.Body);
  if(m is null||m.Id!=id||m.AccountId!=doc.OwnerId||m.Role!="BENEFICIARY"||m.MemberGroup!="SUPPORT_RECIPIENT")throw new CommerceForbidden();
  var org=await Get<CommerceOrganization>(m.OrganizationId,"ORGANIZATION",ct);
  if(org.CooperationType is not("SUPPORTIVE" or "BOTH"))throw new CommerceForbidden();
  if(!await identity.Accounts.AsNoTracking().AnyAsync(a=>a.Id==m.AccountId&&a.PhoneVerifiedAtUtc!=null,ct))return(m,org,null);
  var h=await Owned<CommerceHouseholdLink>(m.AccountId,"HOUSEHOLD",ct);
  if(h is not null&&(h.AccountId!=m.AccountId||h.HouseholdKey==Guid.Empty))throw new CommerceConflict("HOUSEHOLD_LINK_INCONSISTENT");
  return(m,org,h);
 }
 // The organization provenance is server-bound to an exact active membership.
 // The old free-form intake remains research-only and cannot spoof this prefix.
 public async Task<string> BindOrganizationResearchSourceAsync(Guid actor,Guid membershipId,Guid householdKey,string source,CancellationToken ct){
  await Admin(actor,ct);var m=await CreditMember(membershipId,ct);
  if(m.Household?.HouseholdKey!=householdKey||string.IsNullOrWhiteSpace(source)||source.Length>65||source.Any(char.IsControl)||source.StartsWith(OrgAssessmentPrefix,StringComparison.Ordinal))throw new ArgumentException("Documented organization reference.");
  return OrgAssessmentSource(membershipId)+source.Trim();
 }
 private async Task<AllocationAssessmentRecord?> MemberResearch(HanaAllocationLearningDbContext learning,Guid id,Guid household,CancellationToken ct){
  var prefix=OrgAssessmentSource(id);return await learning.Assessments.AsNoTracking().Where(a=>a.HouseholdKey==household&&a.RecordedByAccountId!=null&&a.EvidenceReference!=null&&a.SourceInstructionReference.StartsWith(prefix)&&a.FormulaVersion==AllocationWeightProfile.Baseline.Version&&a.AssessedAtUtc<=clock.UtcNow)
   .OrderByDescending(a=>a.AssessedAtUtc).ThenBy(a=>a.Id).FirstOrDefaultAsync(ct);
 }
 public async Task<object> AdminCreditCandidatesAsync(Guid actor,Guid? programId,int page,HanaAllocationLearningDbContext learning,CancellationToken ct){
  await Admin(actor,ct);if(page is <1 or >10000)throw new ArgumentException("Page.");
  var program=programId is Guid id?await CreditPreviewProgram(id,ct):null;var restrictedOrg=program?.OrganizationId??Guid.Empty;var allOrganizations=program?.OrganizationId is null;
  var rows=await db.Documents.FromSqlInterpolated($"""
   SELECT m.* FROM commerce.documents m JOIN commerce.documents o ON o."Kind"='ORGANIZATION' AND o."Id"=(m."Body"->>'OrganizationId')::uuid
   WHERE m."Kind"='MEMBERSHIP' AND m."Body"->>'Role'='BENEFICIARY' AND m."Body"->>'MemberGroup'='SUPPORT_RECIPIENT'
    AND o."Body"->>'CooperationType' IN ('SUPPORTIVE','BOTH') AND ({allOrganizations} OR o."Id"={restrictedOrg})
   ORDER BY o."Id",m."Id" LIMIT 20 OFFSET {(page-1)*20}
  """).AsNoTracking().ToListAsync(ct);
  var items=new List<object>();
  foreach(var row in rows){
   var m=await CreditMember(row.Id,ct);
   var research=m.Household is null?null:await MemberResearch(learning,m.Member.Id,m.Household.HouseholdKey,ct);
   bool monthlyReady=false;
   if(program is not null&&m.Household is not null){try{var evidence=await RequireMonthlyMember(m.Member.AccountId,m.Household.HouseholdKey,program.OrganizationId,ct);monthlyReady=evidence.Evidence.MembershipId==m.Member.Id;}catch(CommerceConflict){}}
   bool prior=program is not null&&m.Household is not null&&await AlreadyAllocatedForPreview(program.Id,m.Member.AccountId,m.Household.HouseholdKey,ct);
   items.Add(new{membershipId=m.Member.Id,householdKey=m.Household?.HouseholdKey,householdReference=SupportReference(m.Household?.HouseholdKey??m.Member.Id),organizationName=m.Organization.Name,
    state=prior?"ALREADY_ALLOCATED":m.Household is null?"IDENTITY_INCOMPLETE":research is null?"EVIDENCE_INCOMPLETE":"DOCUMENTED_RESEARCH",assessmentId=research?.Id,assessedAtUtc=research?.AssessedAtUtc,monthlyReady=monthlyReady&&!prior});
  }
  await Admin(actor,ct);return new{items,page,pageSize=20};
 }
 private async Task<bool> AlreadyAllocatedForPreview(Guid program,Guid account,Guid household,CancellationToken ct){
  var a=JsonSerializer.Serialize(new{ProgramId=program,AccountId=account});var h=JsonSerializer.Serialize(new{ProgramId=program,HouseholdKey=household});
  return await db.Documents.AnyAsync(d=>d.Kind=="CREDIT"&&(EF.Functions.JsonContains(d.Body,a)||EF.Functions.JsonContains(d.Body,h)),ct)||await SponsoredAlreadyAllocated(program,account,household,ct);
 }
 public async Task<object> AdminCreditPreviewAsync(Guid actor,Guid programId,long poolRial,Guid[] membershipIds,HanaAllocationLearningDbContext learning,CancellationToken ct){
  await Admin(actor,ct);
  if(poolRial<=0||membershipIds.Length is <1 or >20||membershipIds.Distinct().Count()!=membershipIds.Length||membershipIds.Any(x=>x==Guid.Empty))throw new ArgumentException("Preview inputs.");
  var program=await CreditPreviewProgram(programId,ct);if(poolRial>program.UnallocatedRial)throw new CommerceConflict("PROGRAM_FUNDS_INSUFFICIENT");
  var weights=new List<(Guid Member,string Reference,string Organization,Guid Assessment,decimal Weight)>();var households=new HashSet<Guid>();var accounts=new HashSet<Guid>();
  foreach(var id in membershipIds){
   var m=await CreditMember(id,ct);if(program.OrganizationId is Guid org&&m.Organization.Id!=org)throw new CommerceForbidden();
   if(m.Household is null||!households.Add(m.Household.HouseholdKey)||!accounts.Add(m.Member.AccountId)||await AlreadyAllocatedForPreview(programId,m.Member.AccountId,m.Household.HouseholdKey,ct))throw new CommerceConflict("PREVIEW_HOUSEHOLD_NOT_ELIGIBLE");
   var a=await MemberResearch(learning,id,m.Household.HouseholdKey,ct)??throw new CommerceConflict("PREVIEW_EVIDENCE_REQUIRED");
   var weight=AllocationWeightProfile.Baseline.Factor(new HouseholdNeedScores(a.Health,a.Hardship,a.Age,a.Size,a.Care,a.Education))*a.GeographicFactor;
   if(weight<=0)throw new CommerceConflict("PREVIEW_EVIDENCE_REQUIRED");
   weights.Add((id,SupportReference(m.Household.HouseholdKey),m.Organization.Name,a.Id,weight));
  }
  var denominator=weights.Sum(w=>w.Weight);long total=0;
  var items=weights.Select(w=>{var amount=checked((long)decimal.Floor(poolRial*w.Weight/denominator));total=checked(total+amount);return new{membershipId=w.Member,householdReference=w.Reference,organizationName=w.Organization,assessmentId=w.Assessment,amountRial=amount,state="RESEARCH_ONLY"};}).ToArray();
  await Admin(actor,ct);return new{programId,poolRial,allocatedRial=total,unallocatedRial=poolRial-total,formulaVersion=AllocationWeightProfile.Baseline.Version,items,active=false};
 }
}
