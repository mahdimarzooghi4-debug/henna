using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Hana.Domain.Identity;
using Hana.Infrastructure.Identity;
using Microsoft.EntityFrameworkCore;

namespace Hana.Infrastructure.Commerce;

// A roster entry is an organization declaration, not a buyer account or an
// identity/credit grant. Only masked phone and keyed identifiers are persisted.
public sealed record OrganizationEnrollment(Guid Id,Guid OrganizationId,string DisplayName,string MemberGroup,string MobileMasked,string PhoneFingerprint,string ReferenceFingerprint,string State,DateTimeOffset CreatedAtUtc,Guid? LinkedMembershipId=null,DateTimeOffset? ReviewedAtUtc=null,string? ReviewReference=null);
public sealed record OrganizationEnrollmentInput(int Row,string DisplayName,string Reference,string Mobile);
public sealed record OrganizationEnrollmentError(int Row,string Field,string Code,string Message);
public sealed partial class CommerceService
{
 private const string EnrollmentKind="ORGANIZATION_ENROLLMENT";
 private async Task<CommerceOrganization> RequireOrganizationRosterManager(Guid actor,Guid organizationId,CancellationToken ct)
 {
  if(organizationId==Guid.Empty)throw new ArgumentException("Organization.");
  if(!await identity.Accounts.AsNoTracking().AnyAsync(a=>a.Id==actor&&a.PhoneVerifiedAtUtc!=null,ct))throw new CommerceForbidden();
  var selector=JsonSerializer.Serialize(new{OrganizationId=organizationId,AccountId=actor,Role="MANAGER"});
  if(!await db.Documents.AsNoTracking().AnyAsync(d=>d.Kind=="MEMBERSHIP"&&d.OwnerId==actor&&EF.Functions.JsonContains(d.Body,selector),ct))throw new CommerceMissing();
  return await Get<CommerceOrganization>(organizationId,"ORGANIZATION",ct);
 }
 public async Task EnsureOrganizationEnrollmentAccessAsync(Guid actor,Guid organizationId,CancellationToken ct)=>_ = await RequireOrganizationRosterManager(actor,organizationId,ct);
 private static string RosterDigits(string text)=>new(text.Trim().Select(c=>c is >= '۰' and <= '۹'?(char)('0'+c-'۰'):c is >= '٠' and <= '٩'?(char)('0'+c-'٠'):c).ToArray());
 private static bool ValidRosterNationalCode(string c)
 {
  if(c.Length!=10||c.Any(x=>x is <'0' or >'9')||c.All(x=>x==c[0]))return false;
  var sum=Enumerable.Range(0,9).Sum(i=>(c[i]-'0')*(10-i));var remainder=sum%11;
  return c[9]-'0'==(remainder<2?remainder:11-remainder);
 }
 private sealed record PreparedEnrollment(int Row,string DisplayName,string MobileMasked,string PhoneFingerprint,string ReferenceFingerprint);
 private (List<PreparedEnrollment> Rows,List<OrganizationEnrollmentError> Errors,string? Token) PrepareEnrollment(CommerceOrganization org,Guid actor,string group,IReadOnlyList<OrganizationEnrollmentInput> inputs)
 {
  if(group is not("EMPLOYEE" or "SUPPORT_RECIPIENT")||inputs.Count is <1 or >500)throw new ArgumentException("Enrollment.");
  if(group=="SUPPORT_RECIPIENT"&&org.CooperationType is not("SUPPORTIVE" or "BOTH"))throw new CommerceConflict("ORGANIZATION_SUPPORT_NOT_AUTHORIZED");
  if(org.CooperationType is not("SUPPORTIVE" or "COMMERCIAL" or "BOTH"))throw new CommerceConflict("ORGANIZATION_TYPE_REQUIRED");
  var crypto=recipientCrypto??throw new CommerceConflict("ORGANIZATION_ROSTER_KEY_NOT_CONFIGURED");
  var rows=new List<PreparedEnrollment>();var errors=new List<OrganizationEnrollmentError>();
  var phoneSet=new HashSet<string>();var refSet=new HashSet<string>();var rowSet=new HashSet<int>();
  foreach(var i in inputs)
  {
   if(i.Row<1||!rowSet.Add(i.Row))throw new ArgumentException("Duplicate row.");
   var name=i.DisplayName?.Trim()??"";var reference=i.Reference?.Trim()??"";
   if(group=="SUPPORT_RECIPIENT")reference=RosterDigits(reference);
   if(name.Length is <1 or >120||name.Any(char.IsControl)){errors.Add(new(i.Row,"displayName","NAME","نام و نام خانوادگی معتبر نیست."));continue;}
   if(group=="SUPPORT_RECIPIENT"&&!ValidRosterNationalCode(reference)||group=="EMPLOYEE"&&(reference.Length is <1 or >100||reference.Any(char.IsControl)))
   {errors.Add(new(i.Row,"reference","REFERENCE",group=="SUPPORT_RECIPIENT"?"کد ملی معتبر نیست.":"کد پرسنلی معتبر نیست."));continue;}
   if(!IranianMobileNumber.TryParse(i.Mobile??"",out var phone)||phone is null)
   {errors.Add(new(i.Row,"mobile","MOBILE","شماره موبایل معتبر نیست."));continue;}
   var pf=crypto.RosterFingerprint(org.Id,"PHONE",phone.Value);
   var rf=crypto.RosterFingerprint(org.Id,group=="SUPPORT_RECIPIENT"?"NATIONAL_CODE":"EMPLOYEE_REFERENCE",reference);
   if(!phoneSet.Add(pf)||!refSet.Add(rf)){errors.Add(new(i.Row,"reference","DUPLICATE_INPUT","شماره موبایل یا شناسه در فایل تکراری است."));continue;}
   rows.Add(new(i.Row,name,phone.Value[..3]+"••••"+phone.Value[^4..],pf,rf));
  }
  var token=errors.Count==0?crypto.RosterFingerprint(org.Id,"PREVIEW",JsonSerializer.Serialize(new{actor,group,rows=rows.OrderBy(r=>r.Row)})):null;
  return(rows,errors,token);
 }
 private async Task CheckEnrollmentDuplicates(Guid orgId,IReadOnlyList<PreparedEnrollment> rows,List<OrganizationEnrollmentError> errors,CancellationToken ct)
 {
  var references=rows.Select(r=>r.ReferenceFingerprint).ToHashSet();var phones=rows.Select(r=>r.PhoneFingerprint).ToHashSet();
  var existing=await db.Documents.AsNoTracking().Where(d=>d.Kind==EnrollmentKind&&d.OwnerId==orgId).ToListAsync(ct);
  var usedRefs=new HashSet<string>();var usedPhones=new HashSet<string>();
  foreach(var document in existing)
  {
   var entry=JsonSerializer.Deserialize<OrganizationEnrollment>(document.Body);
   if(entry is null||entry.OrganizationId!=orgId||entry.Id!=document.Id)throw new InvalidOperationException("Roster mismatch.");
   if(references.Contains(entry.ReferenceFingerprint))usedRefs.Add(entry.ReferenceFingerprint);
   if(phones.Contains(entry.PhoneFingerprint))usedPhones.Add(entry.PhoneFingerprint);
  }
  var selector=JsonSerializer.Serialize(new{OrganizationId=orgId,Role="BENEFICIARY"});
  var existingMembers=await db.Documents.AsNoTracking().Where(d=>d.Kind=="MEMBERSHIP"&&EF.Functions.JsonContains(d.Body,selector)).Select(d=>d.OwnerId).Distinct().ToListAsync(ct);
  var registeredPhones=await identity.Accounts.AsNoTracking().Where(a=>existingMembers.Contains(a.Id)).Select(a=>a.NormalizedPhone).ToListAsync(ct);
  foreach(var phone in registeredPhones){var key=recipientCrypto!.RosterFingerprint(orgId,"PHONE",phone);if(phones.Contains(key))usedPhones.Add(key);}
  foreach(var row in rows.Where(r=>usedRefs.Contains(r.ReferenceFingerprint)||usedPhones.Contains(r.PhoneFingerprint)))
   errors.Add(new(row.Row,"reference","DUPLICATE_ORGANIZATION","این شماره یا شناسه قبلاً در همین سازمان ثبت شده است."));
 }
 private static object EnrollmentPublic(OrganizationEnrollment e)=>new{id=e.Id,displayName=e.DisplayName,memberGroup=e.MemberGroup,mobileMasked=e.MobileMasked,state=e.State,createdAtUtc=e.CreatedAtUtc};
 public async Task<object> PreviewOrganizationEnrollmentsAsync(Guid actor,Guid orgId,string group,IReadOnlyList<OrganizationEnrollmentInput> inputs,CancellationToken ct)
 {
  var organization=await RequireOrganizationRosterManager(actor,orgId,ct);
  var prepared=PrepareEnrollment(organization,actor,group,inputs);
  await CheckEnrollmentDuplicates(orgId,prepared.Rows,prepared.Errors,ct);
  await RequireOrganizationRosterManager(actor,orgId,ct);
  var valid=prepared.Errors.Count==0;
  return new{organizationId=orgId,memberGroup=group,previewToken=valid?prepared.Token:null,totalRows=inputs.Count,valid,
   rows=prepared.Rows.Select(r=>new{row=r.Row,displayName=r.DisplayName,mobileMasked=r.MobileMasked}).ToArray(),errors=prepared.Errors};
 }
 public async Task<object> CommitOrganizationEnrollmentsAsync(Guid actor,Guid orgId,string group,IReadOnlyList<OrganizationEnrollmentInput> inputs,string previewToken,Guid command,CancellationToken ct)
 {
  if(command==Guid.Empty||string.IsNullOrWhiteSpace(previewToken)||previewToken.Length!=64)throw new ArgumentException("Preview required.");
  db.ChangeTracker.Clear();await using var tx=await db.Database.BeginTransactionAsync(ct);
  await db.Database.ExecuteSqlRawAsync("SELECT pg_advisory_xact_lock(48710261004)",ct);
  var org=await RequireOrganizationRosterManager(actor,orgId,ct);var prepared=PrepareEnrollment(org,actor,group,inputs);
  if(prepared.Token!=previewToken||prepared.Errors.Count!=0)throw new CommerceConflict("ENROLLMENT_PREVIEW_CHANGED");
  var fingerprint=Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes("ORG_ENROLLMENT:"+orgId.ToString("D")+":"+previewToken)));
  var prior=await db.Receipts.AsNoTracking().SingleOrDefaultAsync(r=>r.ActorId==actor&&r.CommandId==command,ct);
  if(prior is not null)
  {
   if(prior.Fingerprint!=fingerprint)throw new CommerceConflict("IDEMPOTENCY_PAYLOAD_CHANGED");
   return JsonSerializer.Deserialize<JsonElement>(prior.ResultJson);
  }
  if(await db.Receipts.CountAsync(r=>r.ActorId==actor&&r.CreatedAtUtc>clock.UtcNow.AddMinutes(-1),ct)>=120)throw new CommerceConflict("COMMAND_RATE_LIMITED");
  await CheckEnrollmentDuplicates(orgId,prepared.Rows,prepared.Errors,ct);
  if(prepared.Errors.Count!=0)throw new CommerceConflict("ENROLLMENT_DUPLICATE_OR_CHANGED");
  var now=clock.UtcNow;var created=new List<object>();
  foreach(var r in prepared.Rows)
  {
   var e=new OrganizationEnrollment(Guid.NewGuid(),orgId,r.DisplayName,group,r.MobileMasked,r.PhoneFingerprint,r.ReferenceFingerprint,"PENDING_VERIFICATION",now);
   await Put(e.Id,orgId,EnrollmentKind,e,ct);created.Add(EnrollmentPublic(e));
  }
  var result=new{organizationId=orgId,createdCount=created.Count,items=created};
  db.Receipts.Add(new(){ActorId=actor,CommandId=command,Fingerprint=fingerprint,ResultJson=JsonSerializer.Serialize(result),CreatedAtUtc=now});
  db.Journal.Add(new(){Id=Guid.NewGuid(),ActorId=actor,CommandId=command,ResourceId=orgId,Event="ORGANIZATION_ENROLLMENT_REGISTERED",Body=JsonSerializer.Serialize(new{organizationId=orgId,memberGroup=group,createdCount=created.Count}),CreatedAtUtc=now});
  await db.SaveChangesAsync(ct);await tx.CommitAsync(ct);return result;
 }
 private async Task<OrganizationEnrollment?> EnrollmentForMembership(Guid actor,Guid orgId,Guid account,string role,string? group,JsonElement input,CancellationToken ct)
 {
  var hasEnrollment=input.TryGetProperty("enrollmentId",out var enrollmentValue)&&enrollmentValue.ValueKind!=JsonValueKind.Null;
  var hasReview=input.TryGetProperty("approvalReference",out var reviewValue)&&reviewValue.ValueKind!=JsonValueKind.Null;
  if(role!="BENEFICIARY"){if(hasEnrollment||hasReview)throw new ArgumentException("Enrollment review.");return null;}
  if(hasEnrollment!=hasReview)throw new ArgumentException("Enrollment review.");
  var phone=await identity.Accounts.AsNoTracking().Where(a=>a.Id==account&&a.PhoneVerifiedAtUtc!=null).Select(a=>a.NormalizedPhone).SingleOrDefaultAsync(ct);
  if(!hasEnrollment){
   // Legacy administrative registration remains available, but a declared
   // enrollment cannot be silently bypassed when its exact verified phone is known.
   if(phone!=null&&recipientCrypto!=null){
    var fingerprint=recipientCrypto.RosterFingerprint(orgId,"PHONE",phone);
    var selector=JsonSerializer.Serialize(new{PhoneFingerprint=fingerprint});
    if(await db.Documents.AsNoTracking().AnyAsync(d=>d.Kind==EnrollmentKind&&d.OwnerId==orgId&&EF.Functions.JsonContains(d.Body,selector),ct))
     throw new CommerceConflict("ORGANIZATION_ENROLLMENT_REVIEW_REQUIRED");
   }
   return null;
  }
  if(phone is null)throw new CommerceConflict("ENROLLMENT_PHONE_NOT_VERIFIED");
  var crypto=recipientCrypto??throw new CommerceConflict("ORGANIZATION_ROSTER_KEY_NOT_CONFIGURED");
  var enrollmentId=Id(input,"enrollmentId");
  var row=await db.Documents.SingleOrDefaultAsync(d=>d.Id==enrollmentId&&d.OwnerId==orgId&&d.Kind==EnrollmentKind,ct)??throw new CommerceMissing();
  var entry=JsonSerializer.Deserialize<OrganizationEnrollment>(row.Body)??throw new CommerceMissing();
  if(entry.Id!=row.Id||entry.OrganizationId!=orgId||entry.State!="PENDING_VERIFICATION"||entry.LinkedMembershipId!=null||entry.MemberGroup!=group)
   throw new CommerceConflict("ENROLLMENT_NOT_PENDING_OR_GROUP_CHANGED");
  if(entry.PhoneFingerprint!=crypto.RosterFingerprint(orgId,"PHONE",phone))throw new CommerceConflict("ENROLLMENT_VERIFICATION_MISMATCH");
  if(group=="SUPPORT_RECIPIENT"){
   var household=await Owned<CommerceHouseholdLink>(account,"HOUSEHOLD",ct);
   if(household is null||household.AccountId!=account)throw new CommerceConflict("SUPPORT_IDENTITY_REQUIRED");
   var proofs=await db.Documents.AsNoTracking().Where(d=>d.OwnerId==account&&d.Kind=="SUPPORT_IDENTITY_PROOF").ToListAsync(ct);
   // No generic admin or buyer request may create the proof or its fingerprint.
   // Legacy proof without a fingerprint is still valid for previously enrolled
   // accounts but cannot match a new organization's national-code declaration.
   var verified=proofs.Any(d=>{var p=JsonSerializer.Deserialize<SupportIdentityProof>(d.Body);return p is not null&&p.Id==d.Id&&p.AccountId==account&&p.OrganizationId==orgId&&
     p.HouseholdKey==household.HouseholdKey&&p.OrganizationNationalFingerprint==entry.ReferenceFingerprint&&
     !string.IsNullOrWhiteSpace(p.VerificationReference)&&p.VerificationReference.Length<=160&&p.VerifiedAtUtc<=clock.UtcNow&&p.ExpiresAtUtc>clock.UtcNow&&p.ExpiresAtUtc>p.VerifiedAtUtc;});
   if(!verified)throw new CommerceConflict("SUPPORT_IDENTITY_REQUIRED");
  }
  return entry with{ReviewReference=Text(input,"approvalReference",1000)};
 }
 private async Task UpdateEnrollmentMembership(OrganizationEnrollment entry,OrganizationMembership membership,CancellationToken ct)
 {
  await Put(entry.Id,entry.OrganizationId,EnrollmentKind,entry with{LinkedMembershipId=membership.Id,ReviewedAtUtc=clock.UtcNow,State="LINKED"},ct);await NotifyOrganizationChange(entry.OrganizationId,entry.Id,"ENROLLMENT_LINKED",ct);
 }
 private async Task RevokeLinkedEnrollment(OrganizationMembership membership,CancellationToken ct)
 {
  var selector=JsonSerializer.Serialize(new{LinkedMembershipId=membership.Id,State="LINKED"});
  var rows=await db.Documents.Where(d=>d.Kind==EnrollmentKind&&d.OwnerId==membership.OrganizationId&&EF.Functions.JsonContains(d.Body,selector)).Take(2).ToListAsync(ct);
  if(rows.Count>1)throw new CommerceConflict("ENROLLMENT_LINK_INCONSISTENT");
  if(rows.Count==1){var entry=JsonSerializer.Deserialize<OrganizationEnrollment>(rows[0].Body)??throw new CommerceConflict("ENROLLMENT_LINK_INCONSISTENT");if(entry.Id!=rows[0].Id||entry.OrganizationId!=membership.OrganizationId||entry.LinkedMembershipId!=membership.Id)throw new CommerceConflict("ENROLLMENT_LINK_INCONSISTENT");await Put(entry.Id,entry.OrganizationId,EnrollmentKind,entry with{State="REVOKED"},ct);await NotifyOrganizationChange(entry.OrganizationId,entry.Id,"ENROLLMENT_REVOKED",ct);}
 }
 private async Task RequireEnrollmentReadAccess(Guid actor,Guid org,CancellationToken ct){
  if(await roles.HasRoleAsync(actor,HanaRoles.Admin,ct)){_ = await Get<CommerceOrganization>(org,"ORGANIZATION",ct);return;}
  _=await RequireOrganizationRosterManager(actor,org,ct);
 }
 public async Task<object> OrganizationEnrollmentsAsync(Guid actor,Guid orgId,int page,CancellationToken ct,bool all=false)
 {
  if(page is <1 or >10000||all&&page!=1)throw new ArgumentException("Page.");
  await using var tx=await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.RepeatableRead,ct);
  await RequireEnrollmentReadAccess(actor,orgId,ct);
  var query=db.Documents.AsNoTracking().Where(d=>d.Kind==EnrollmentKind&&d.OwnerId==orgId).OrderByDescending(d=>d.Id);
  var total=await query.CountAsync(ct);if(all&&total>10000)throw new CommerceConflict("ORGANIZATION_ROSTER_EXPORT_LIMIT");
  var records=all?await query.Take(10001).ToListAsync(ct):await query.Skip((page-1)*20).Take(20).ToListAsync(ct);if(all&&records.Count!=total)throw new CommerceConflict("ORGANIZATION_ROSTER_CHANGED");
  var items=records.Select(d=>{var e=JsonSerializer.Deserialize<OrganizationEnrollment>(d.Body)!;if(e.Id!=d.Id||e.OrganizationId!=orgId)throw new InvalidOperationException("Roster mismatch.");return EnrollmentPublic(e);}).ToArray();
  await tx.CommitAsync(ct);await RequireEnrollmentReadAccess(actor,orgId,ct);
  return new{organizationId=orgId,items,page,pageSize=all?total:20,total,all};
 }
}
