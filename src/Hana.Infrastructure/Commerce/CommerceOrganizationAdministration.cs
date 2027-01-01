using System.Text.Json;
using Microsoft.EntityFrameworkCore;

namespace Hana.Infrastructure.Commerce;
public sealed partial class CommerceService
{
 private static string AdminOrgSearch(string? search){var value=(search??"").Trim();if(value.Length>200||value.Any(char.IsControl))throw new ArgumentException("Search.");return value;}
 private async Task<string?> AdminOrgMemberName(Guid org,Guid account,Guid membership,CancellationToken ct)
 {
  var selector=JsonSerializer.Serialize(new{LinkedMembershipId=membership});
  var declaration=await db.Documents.AsNoTracking().SingleOrDefaultAsync(d=>d.Kind==EnrollmentKind&&d.OwnerId==org&&EF.Functions.JsonContains(d.Body,selector),ct);
  if(declaration is not null){var e=JsonSerializer.Deserialize<OrganizationEnrollment>(declaration.Body);if(e is null||e.Id!=declaration.Id||e.OrganizationId!=org||e.LinkedMembershipId!=membership)throw new CommerceConflict("ORGANIZATION_ENROLLMENT_INCONSISTENT");return e.DisplayName;}
  var name=await StaffAccountName(account,ct);if(name is not null)return name;
  var organizationSelector=JsonSerializer.Serialize(new{OrganizationId=org,State="APPROVED"});
  var onboarding=await db.Documents.AsNoTracking().SingleOrDefaultAsync(d=>d.Kind==OrgOnboardingKind&&d.OwnerId==account&&EF.Functions.JsonContains(d.Body,organizationSelector),ct);
  return onboarding is null?null:ParseOrganizationOnboarding(onboarding).RepresentativeName;
 }
 public async Task<object> OrganizationAdminDirectoryAsync(Guid actor,int page,string? search,string type,string managerState,CancellationToken ct)
 {
  await Admin(actor,ct);
  if(page is <1 or >10000||type is not("ALL" or "COMMERCIAL" or "SUPPORTIVE" or "BOTH" or "UNCLASSIFIED")||managerState is not("ALL" or "MANAGED" or "UNMANAGED"))throw new ArgumentException("Filters.");
  await using var snapshot=await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.RepeatableRead,ct);
  var term=AdminOrgSearch(search);var pattern="%"+term+"%";
  var rows=await db.Documents.FromSqlInterpolated($"""
    SELECT d.* FROM commerce.documents d WHERE d."Kind"='ORGANIZATION'
     AND ({term}='' OR d."Body"->>'Name' ILIKE {pattern})
     AND ({type}='ALL' OR ({type}='UNCLASSIFIED' AND d."Body"->>'CooperationType' IS NULL) OR d."Body"->>'CooperationType'={type})
     AND ({managerState}='ALL' OR ({managerState}='MANAGED')=EXISTS(
       SELECT 1 FROM commerce.documents m WHERE m."Kind"='MEMBERSHIP' AND m."Body"->>'OrganizationId'=d."Id"::text AND m."Body"->>'Role'='MANAGER'))
    ORDER BY d."Body"->>'Name',d."Id" LIMIT 20 OFFSET {(page-1)*20}
    """).AsNoTracking().ToListAsync(ct);
  var result=new List<object>();
  foreach(var row in rows){
   var org=JsonSerializer.Deserialize<CommerceOrganization>(row.Body);
   if(org is null||org.Id!=row.Id)throw new CommerceConflict("ORGANIZATION_INCONSISTENT");
   var selector=JsonSerializer.Serialize(new{OrganizationId=org.Id});
   var membership=db.Documents.AsNoTracking().Where(d=>d.Kind=="MEMBERSHIP"&&EF.Functions.JsonContains(d.Body,selector));
   var managers=await membership.Where(d=>EF.Functions.JsonContains(d.Body,"{\"Role\":\"MANAGER\"}")).OrderBy(d=>d.Id).Take(5).ToListAsync(ct);
   var managerNames=new List<object>();
   foreach(var m in managers){
    var member=JsonSerializer.Deserialize<OrganizationMembership>(m.Body);
    if(member is null||member.Id!=m.Id||member.AccountId!=m.OwnerId||member.OrganizationId!=org.Id||member.Role!="MANAGER")throw new CommerceConflict("MEMBERSHIP_INCONSISTENT");
    var account=await identity.Accounts.AsNoTracking().SingleOrDefaultAsync(a=>a.Id==member.AccountId,ct);
    var name=await AdminOrgMemberName(org.Id,member.AccountId,member.Id,ct);
    managerNames.Add(new{name,verified=account?.PhoneVerifiedAtUtc!=null,mobileMasked=account is null?null:account.NormalizedPhone[..3]+"••••"+account.NormalizedPhone[^4..]});
   }
   var employees=await membership.CountAsync(d=>EF.Functions.JsonContains(d.Body,"{\"Role\":\"BENEFICIARY\",\"MemberGroup\":\"EMPLOYEE\"}"),ct);
   var beneficiaries=await membership.CountAsync(d=>EF.Functions.JsonContains(d.Body,"{\"Role\":\"BENEFICIARY\",\"MemberGroup\":\"SUPPORT_RECIPIENT\"}"),ct);
   var managerCount=await membership.CountAsync(d=>EF.Functions.JsonContains(d.Body,"{\"Role\":\"MANAGER\"}"),ct);
   var pending=await db.Documents.AsNoTracking().CountAsync(d=>d.Kind==EnrollmentKind&&d.OwnerId==org.Id&&EF.Functions.JsonContains(d.Body,"{\"State\":\"PENDING_VERIFICATION\"}"),ct);
   result.Add(new{organizationId=org.Id,name=org.Name,cooperationType=org.CooperationType,managerCount,managers=managerNames,employeeCount=employees,supportRecipientCount=beneficiaries,pendingCount=pending});
  }
  var all=db.Documents.AsNoTracking().Where(d=>d.Kind=="ORGANIZATION");
  var supportive=await all.CountAsync(d=>EF.Functions.JsonContains(d.Body,"{\"CooperationType\":\"SUPPORTIVE\"}"),ct);
  var commercial=await all.CountAsync(d=>EF.Functions.JsonContains(d.Body,"{\"CooperationType\":\"COMMERCIAL\"}"),ct);
  var both=await all.CountAsync(d=>EF.Functions.JsonContains(d.Body,"{\"CooperationType\":\"BOTH\"}"),ct);
  var unmanaged=await db.Documents.FromSqlRaw("""
   SELECT d.* FROM commerce.documents d WHERE d."Kind"='ORGANIZATION' AND NOT EXISTS(
    SELECT 1 FROM commerce.documents m WHERE m."Kind"='MEMBERSHIP' AND m."Body"->>'OrganizationId'=d."Id"::text AND m."Body"->>'Role'='MANAGER')
   """).AsNoTracking().CountAsync(ct);
  await snapshot.CommitAsync(ct);await Admin(actor,ct);return new{items=result,page,pageSize=20,summary=new{supportive,commercial,both,unmanaged}};
 }
 public async Task<object> OrganizationAdminMembersAsync(Guid actor,Guid organizationId,int page,string group,string state,string? search,CancellationToken ct)
 {
  await Admin(actor,ct);if(page is <1 or >10000||group is not("ALL" or "MANAGER" or "EMPLOYEE" or "SUPPORT_RECIPIENT")||state is not("ALL" or "ACTIVE" or "PENDING" or "REVOKED"))throw new ArgumentException("Filters.");
  await using var snapshot=await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.RepeatableRead,ct);_=await Get<CommerceOrganization>(organizationId,"ORGANIZATION",ct);var term=AdminOrgSearch(search);var pattern="%"+term+"%";
  var normalized=RosterDigits(term);
  var phoneIds=Array.Empty<Guid>();string? phoneFingerprint=null;
  if(normalized.Length==11&&normalized.StartsWith("09")&&normalized.All(c=>c is >='0' and <='9'))
   {phoneIds=await identity.Accounts.AsNoTracking().Where(a=>a.NormalizedPhone==normalized).Select(a=>a.Id).ToArrayAsync(ct);phoneFingerprint=recipientCrypto?.RosterFingerprint(organizationId,"PHONE",normalized);}
  var organizationText=organizationId.ToString();
  var rows=await db.Documents.FromSqlInterpolated($"""
    SELECT d.* FROM commerce.documents d WHERE
    (d."Kind"='MEMBERSHIP' AND d."Body"->>'OrganizationId'={organizationText}
      AND ({group}='ALL' OR ({group}='MANAGER' AND (d."Body"->>'Role'='MANAGER' OR d."Body"->>'Role'='REVOKED' AND d."Body"->>'MemberGroup' IS NULL)) OR d."Body"->>'MemberGroup'={group})
      AND ({state}='ALL' OR ({state}='REVOKED' AND d."Body"->>'Role'='REVOKED') OR ({state}='ACTIVE' AND d."Body"->>'Role' IN ('MANAGER','BENEFICIARY')))
      AND ({term}='' OR d."OwnerId"=ANY({phoneIds}) OR EXISTS(SELECT 1 FROM commerce.documents p WHERE p."Kind"='BUYER_NAME' AND p."OwnerId"=d."OwnerId" AND p."Body"->>'Name' ILIKE {pattern})
       OR EXISTS(SELECT 1 FROM commerce.documents e WHERE e."Kind"={EnrollmentKind} AND e."OwnerId"={organizationId} AND e."Body"->>'LinkedMembershipId'=d."Id"::text AND e."Body"->>'DisplayName' ILIKE {pattern})
       OR EXISTS(SELECT 1 FROM commerce.documents o WHERE o."Kind"={OrgOnboardingKind} AND o."OwnerId"=d."OwnerId" AND o."Body"->>'OrganizationId'={organizationText} AND o."Body"->>'RepresentativeName' ILIKE {pattern})))
    OR (d."Kind"={EnrollmentKind} AND d."OwnerId"={organizationId} AND d."Body"->>'LinkedMembershipId' IS NULL
      AND ({group}='ALL' OR d."Body"->>'MemberGroup'={group})
      AND ({state}='ALL' OR ({state}='PENDING' AND d."Body"->>'State'='PENDING_VERIFICATION') OR ({state}='REVOKED' AND d."Body"->>'State'='REVOKED'))
      AND ({term}='' OR d."Body"->>'DisplayName' ILIKE {pattern} OR d."Body"->>'PhoneFingerprint'={phoneFingerprint}))
    ORDER BY d."Id" LIMIT 20 OFFSET {(page-1)*20}
    """).AsNoTracking().ToListAsync(ct);
  var result=new List<object>();
  foreach(var row in rows)
  {
   if(row.Kind==EnrollmentKind)
   {
    var e=JsonSerializer.Deserialize<OrganizationEnrollment>(row.Body);
    if(e is null||e.Id!=row.Id||e.OrganizationId!=organizationId||e.LinkedMembershipId!=null||e.State is not("PENDING_VERIFICATION" or "REVOKED")||e.MemberGroup is not("EMPLOYEE" or "SUPPORT_RECIPIENT"))throw new CommerceConflict("ENROLLMENT_INCONSISTENT");
    result.Add(new{recordId=e.Id,membershipId=(Guid?)null,enrollmentId=(Guid?)e.Id,accountId=(Guid?)null,name=e.DisplayName,mobileMasked=e.MobileMasked,group=e.MemberGroup,state=e.State=="REVOKED"?"REVOKED":"PENDING",verified=false});
   }
   else
   {
    var m=JsonSerializer.Deserialize<OrganizationMembership>(row.Body);
    if(m is null||m.Id!=row.Id||m.OrganizationId!=organizationId||m.AccountId!=row.OwnerId||m.Role is not("MANAGER" or "BENEFICIARY" or "REVOKED")||m.MemberGroup!=null&&m.MemberGroup is not("EMPLOYEE" or "SUPPORT_RECIPIENT"))throw new CommerceConflict("MEMBERSHIP_INCONSISTENT");
    var account=await identity.Accounts.AsNoTracking().SingleOrDefaultAsync(a=>a.Id==m.AccountId,ct);
    var name=await AdminOrgMemberName(organizationId,m.AccountId,m.Id,ct);
    result.Add(new{recordId=m.Id,membershipId=(Guid?)m.Id,enrollmentId=(Guid?)null,accountId=(Guid?)m.AccountId,name,mobileMasked=account is null?null:account.NormalizedPhone[..3]+"••••"+account.NormalizedPhone[^4..],group=m.MemberGroup??(m.Role=="MANAGER"||m.Role=="REVOKED"?"MANAGER":"UNCLASSIFIED"),state=m.Role=="REVOKED"?"REVOKED":"ACTIVE",verified=account?.PhoneVerifiedAtUtc!=null});
   }
  }
  await snapshot.CommitAsync(ct);await Admin(actor,ct);return new{organizationId,items=result,page,pageSize=20};
 }
 public async Task<object> OrganizationAdminProgramsAsync(Guid actor,Guid organizationId,int page,CancellationToken ct){
  await Admin(actor,ct);if(page is <1 or >10000)throw new ArgumentException("Page.");_=await Get<CommerceOrganization>(organizationId,"ORGANIZATION",ct);
  var selector=JsonSerializer.Serialize(new{OrganizationId=organizationId});
  var rows=await db.Documents.AsNoTracking().Where(d=>d.Kind=="PROGRAM"&&EF.Functions.JsonContains(d.Body,selector)).OrderBy(d=>d.Id).Skip((page-1)*20).Take(20).ToListAsync(ct);
  var items=rows.Select(row=>{var p=JsonSerializer.Deserialize<CreditProgram>(row.Body);if(p is null||p.Id!=row.Id||p.OrganizationId!=organizationId)throw new CommerceConflict("PROGRAM_INCONSISTENT");return new{programId=p.Id,name=p.Name,programKind=p.ProgramKind??"SUPPORTIVE",fundingOrigin=p.FundingOrigin,allocationMode=p.AllocationMode,fundedRial=p.FundedRial,unallocatedRial=p.UnallocatedRial,expiresAtUtc=p.ExpiresAtUtc};}).ToArray();
  await Admin(actor,ct);return new{organizationId,items,page,pageSize=20};
 }
}
