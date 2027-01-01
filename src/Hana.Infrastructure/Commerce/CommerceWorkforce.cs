using System.Text.Json;
using Hana.Domain.Identity;
using Hana.Infrastructure.Identity;
using Microsoft.EntityFrameworkCore;

namespace Hana.Infrastructure.Commerce;

// Kept in the same commerce database and advisory-lock boundary as existing
// grants/commands. No new identity, payment, SMS or external-provider write.
public sealed record OrganizationLeadReview(string Status,string? Note,DateTimeOffset AtUtc);
public sealed record OrganizationLead(Guid Id,string OrganizationName,string CooperationType,int CoveredPeople,
 string RepresentativeName,string RepresentativeMobile,string Status,int Version,DateTimeOffset CreatedAtUtc,
 DateTimeOffset UpdatedAtUtc,Guid? OrganizationId=null,string? AgreementReference=null,string? FollowUpNote=null,OrganizationLeadReview[]? History=null);
public sealed partial class CommerceService
{
 private static readonly string[] WorkforcePermissions=["FINANCE","OPERATIONS","SUPPORT"];
 private const string LeadKind="ORGANIZATION_LEAD";
 private const string WorkforceProfileKind="WORKFORCE_PROFILE";
 private sealed record WorkforceProfile(Guid Id,Guid AccountId,string FirstName,string LastName,string JobTitle,bool OperationsManager,int Version);
 private async Task<WorkforceProfile?> ReadWorkforceProfile(Guid account,CancellationToken ct)
 {
  var d=await db.Documents.AsNoTracking().SingleOrDefaultAsync(x=>x.OwnerId==account&&x.Kind==WorkforceProfileKind,ct);
  if(d is null)return null;
  var p=JsonSerializer.Deserialize<WorkforceProfile>(d.Body);
  if(p is null||p.Id!=d.Id||p.AccountId!=account||p.Version<1||
    !ValidStaffText(p.FirstName,60)||!ValidStaffText(p.LastName,60)||!ValidStaffText(p.JobTitle,120))
   throw new CommerceConflict("WORKFORCE_PROFILE_INCONSISTENT");
  return p;
 }
 private static bool ValidStaffText(string? text,int max)=>!string.IsNullOrWhiteSpace(text)&&text.Length<=max&&!text.Any(char.IsControl);
 private async Task<bool> IsExplicitOperationsManager(Guid actor,CancellationToken ct)
 {
  if(await roles.HasRoleAsync(actor,HanaRoles.Admin,ct))return false;
  if(!await HasPermission(actor,"OPERATIONS",ct))return false;
  return (await ReadWorkforceProfile(actor,ct))?.OperationsManager==true;
 }
 private async Task ClearOperationsManagerIfRevoked(Guid account,bool operationsActive,CancellationToken ct)
 {
  if(operationsActive)return;
  var p=await ReadWorkforceProfile(account,ct);
  if(p?.OperationsManager==true)await Put(p.Id,account,WorkforceProfileKind,p with{OperationsManager=false,Version=checked(p.Version+1)},ct);
 }
 private static readonly string[] LeadStatuses=["NEW","FOLLOW_UP","AGREED","REJECTED"];

 private static string LeadText(JsonElement x,string key,int max)
 {
  if(!x.TryGetProperty(key,out var v)||v.ValueKind!=JsonValueKind.String)throw new ArgumentException(key);
  var value=v.GetString()!.Trim();
  if(value.Length<1||value.Length>max||value.Any(char.IsControl))throw new ArgumentException(key);
  return value;
 }
 private static void ExactFields(JsonElement x,params string[] fields)
 {
  if(x.ValueKind!=JsonValueKind.Object||!x.EnumerateObject().Select(p=>p.Name).Order().SequenceEqual(fields.Order()))
   throw new ArgumentException("Invalid fields.");
 }
 // Public intake is deliberately separate from authenticated commands. No
 // account discovery, OTP, role grant or sms. The key is a random per-form
 // submission intent, not an organization ID or an authorization credential.
 public async Task SubmitOrganizationLeadAsync(Guid submission,JsonElement input,CancellationToken ct)
 {
  if(submission==Guid.Empty)throw new ArgumentException("Submission required.");
  ExactFields(input,"organizationName","cooperationType","coveredPeople","representativeName","representativeMobile");
  var name=LeadText(input,"organizationName",200);
  var type=LeadText(input,"cooperationType",16);
  if(type is not("SUPPORTIVE" or "COMMERCIAL" or "BOTH"))throw new ArgumentException("Cooperation type.");
  var count=Count(input,"coveredPeople",1,100000000);
  var representative=LeadText(input,"representativeName",120);
  if(!IranianMobileNumber.TryParse(LeadText(input,"representativeMobile",32),out var phone)||phone is null)
   throw new ArgumentException("Mobile.");
  db.ChangeTracker.Clear();
  await using var tx=await db.Database.BeginTransactionAsync(ct);
  await db.Database.ExecuteSqlRawAsync("SELECT pg_advisory_xact_lock(48710261004)",ct);
  var existing=await db.Documents.AsNoTracking().SingleOrDefaultAsync(d=>d.Id==submission,ct);
  if(existing!=null)
  {
   if(existing.Kind!=LeadKind||existing.OwnerId!=Guid.Empty)throw new CommerceConflict("SUBMISSION_CONFLICT");
   var prior=JsonSerializer.Deserialize<OrganizationLead>(existing.Body)??throw new CommerceConflict("SUBMISSION_CONFLICT");
   if(prior.OrganizationName!=name||prior.CooperationType!=type||prior.CoveredPeople!=count||
      prior.RepresentativeName!=representative||prior.RepresentativeMobile!=phone.Value)
    throw new CommerceConflict("SUBMISSION_CONFLICT");
   return; // identical retry; never increment limits or reveal lead status.
  }
  var now=clock.UtcNow.ToUniversalTime();
  // Persistent all-replica rate bounds under the same advisory lock. No raw
  // IP is collected; per verified-format phone is untrusted and a global
  // cap bounds abuse even when the caller rotates arbitrary phones.
  var hour=now.AddHours(-1);var day=now.AddDays(-1);
  var recent=db.Documents.FromSqlInterpolated($"""
    SELECT * FROM commerce.documents
    WHERE "Kind" = {LeadKind} AND ("Body"->>'CreatedAtUtc')::timestamptz > {hour}
    """).AsNoTracking();
  var byPhone=db.Documents.FromSqlInterpolated($"""
    SELECT * FROM commerce.documents
    WHERE "Kind" = {LeadKind} AND ("Body"->>'CreatedAtUtc')::timestamptz > {day}
      AND "Body"->>'RepresentativeMobile' = {phone.Value}
    """).AsNoTracking();
  var samePhone=await byPhone.Take(4).ToListAsync(ct);
  if(samePhone.Select(d=>JsonSerializer.Deserialize<OrganizationLead>(d.Body)!).Any(prior=>prior.OrganizationName==name&&prior.CooperationType==type&&prior.CoveredPeople==count&&prior.RepresentativeName==representative))return;
  if(await recent.CountAsync(ct)>=60||samePhone.Count>=3)
   throw new CommerceConflict("LEAD_RATE_LIMITED");
  var lead=new OrganizationLead(submission,name,type,count,representative,phone.Value,"NEW",1,now,now);
  await Put(lead.Id,Guid.Empty,LeadKind,lead,ct);
  // Public form has no identity actor. No PII duplicated in journal.
  db.Journal.Add(new(){Id=Guid.NewGuid(),ActorId=Guid.Empty,CommandId=submission,ResourceId=lead.Id,
   Event="ORGANIZATION_LEAD_SUBMITTED",Body=JsonSerializer.Serialize(new{leadId=lead.Id}),CreatedAtUtc=now});
  await db.SaveChangesAsync(ct);await tx.CommitAsync(ct);
 }

 public async Task<object> WorkforceCapabilitiesAsync(Guid actor,CancellationToken ct)
 {
  var admin=await roles.HasRoleAsync(actor,HanaRoles.Admin,ct);
  var support=await HasPermission(actor,"SUPPORT",ct);
  var operations=await HasPermission(actor,"OPERATIONS",ct);
  var finance=await HasPermission(actor,"FINANCE",ct);
  if(!admin&&!support&&!operations&&!finance)throw new CommerceForbidden();
  var profile=await ReadWorkforceProfile(actor,ct);
  var name=profile is null?await StaffAccountName(actor,ct):profile.FirstName+" "+profile.LastName;
  var operationsManager=!admin&&operations&&profile?.OperationsManager==true;
  var title=admin?"مدیر کل حنا":profile?.JobTitle??string.Join("، ",new[]{support?"پشتیبانی حنا":null,operations?"عملیات حنا":null,finance?"امور مالی حنا":null}.Where(t=>t!=null));
  return new{accountId=actor,admin,support,operations,finance,displayName=name,jobTitle=title,operationsManager};
 }

 private async Task VerifiedStaffTarget(Guid account,CancellationToken ct,bool requireVerified=true)
 {
  if(!await identity.Accounts.AsNoTracking().AnyAsync(a=>a.Id==account&&(!requireVerified||a.PhoneVerifiedAtUtc!=null),ct))
   throw new CommerceMissing();
  // An administrator role is not editable through a staff grant/revoke.
  if(await roles.HasRoleAsync(account,HanaRoles.Admin,ct))throw new CommerceConflict("ADMIN_NOT_STAFF");
 }

 private async Task<List<CommerceStaffPermission>> StaffGrantRows(Guid account,CancellationToken ct)
 {
  var rows=await db.Documents.AsNoTracking().Where(d=>d.Kind=="PERMISSION"&&d.OwnerId==account).ToListAsync(ct);
  var grants=rows.Select(d=>JsonSerializer.Deserialize<CommerceStaffPermission>(d.Body)!).ToList();
  if(grants.Any(g=>g.AccountId!=account||!WorkforcePermissions.Contains(g.Permission))||
     grants.Select(g=>g.Permission).Distinct().Count()!=grants.Count)
   throw new CommerceConflict("STAFF_PERMISSION_INTEGRITY");
  return grants;
 }
 private static string[] PermissionSet(JsonElement x,string field)
 {
  if(!x.TryGetProperty(field,out var values)||values.ValueKind!=JsonValueKind.Array)throw new ArgumentException(field);
  var permissions=values.EnumerateArray().Select(p=>p.GetString()??"").Order().ToArray();
  if(permissions.Length>WorkforcePermissions.Length||permissions.Distinct().Count()!=permissions.Length||
   permissions.Any(p=>!WorkforcePermissions.Contains(p)))throw new ArgumentException(field);
  return permissions;
 }
 public async Task<object> FindVerifiedWorkforceAccountAsync(Guid actor,JsonElement input,CancellationToken ct)
 {
  await Admin(actor,ct);ExactFields(input,"mobile");
  if(!IranianMobileNumber.TryParse(LeadText(input,"mobile",32),out var phone)||phone is null)throw new ArgumentException("Mobile.");
  var account=await identity.Accounts.AsNoTracking().SingleOrDefaultAsync(a=>a.NormalizedPhone==phone.Value&&a.PhoneVerifiedAtUtc!=null,ct)??throw new CommerceMissing();
  var administrator=await roles.HasRoleAsync(account.Id,HanaRoles.Admin,ct);
  var grants=await StaffGrantRows(account.Id,ct);
  var profile=await ReadWorkforceProfile(account.Id,ct);
  var name=profile is null?await StaffAccountName(account.Id,ct):profile.FirstName+" "+profile.LastName;
  await Admin(actor,ct);
  return new{accountId=account.Id,administrator,name,profile=profile is null?null:(object)new{firstName=profile.FirstName,lastName=profile.LastName,jobTitle=profile.JobTitle,operationsManager=profile.OperationsManager,version=profile.Version},permissions=grants.Where(p=>p.Active).Select(p=>p.Permission).Order().ToArray()};
 }
 public async Task<object> WorkforceStaffAsync(Guid actor,int page,CancellationToken ct)
 {
  await Admin(actor,ct);
  if(page is <1 or >10000)throw new ArgumentException("Page.");
  // Includes previously deactivated staff, but not every customer account.
  var ids=await db.Documents.AsNoTracking().Where(d=>d.Kind=="PERMISSION").Select(d=>d.OwnerId).Distinct()
   .OrderBy(x=>x).Skip((page-1)*20).Take(20).ToListAsync(ct);
  var result=new List<object>();
  foreach(var id in ids)
  {
   var account=await identity.Accounts.AsNoTracking().SingleOrDefaultAsync(a=>a.Id==id,ct);
   if(account==null)continue;
   var grants=await StaffGrantRows(id,ct);
   var verified=account.PhoneVerifiedAtUtc!=null;var profile=await ReadWorkforceProfile(id,ct);
   result.Add(new{accountId=id,mobileMasked=account.NormalizedPhone[..3]+"••••"+account.NormalizedPhone[^4..],
    verified,administrator=await roles.HasRoleAsync(id,HanaRoles.Admin,ct),name=profile is null?await StaffAccountName(id,ct):profile.FirstName+" "+profile.LastName,
    profile=profile is null?null:(object)new{firstName=profile.FirstName,lastName=profile.LastName,jobTitle=profile.JobTitle,operationsManager=profile.OperationsManager,version=profile.Version},
    permissions=grants.Where(g=>g.Active).Select(g=>g.Permission).Order().ToArray()});
  }
  await Admin(actor,ct);return new{items=result,page,pageSize=20};
 }
 private async Task<string?> StaffAccountName(Guid accountId,CancellationToken ct){var d=await db.Documents.AsNoTracking().SingleOrDefaultAsync(d=>d.Kind==ProfileKind&&d.OwnerId==accountId,ct);if(d==null)return null;var n=JsonSerializer.Deserialize<BuyerName>(d.Body);if(n==null||n.Id!=d.Id||n.AccountId!=accountId||string.IsNullOrWhiteSpace(n.Name)||n.Name.Length>120||n.Name.Any(char.IsControl))throw new CommerceConflict("BUYER_PROFILE_INCONSISTENT");return n.Name;}
 private async Task<object[]> ProjectAdminAccounts(List<AccountRecord> accounts,CancellationToken ct)
 {
  var ids=accounts.Select(a=>a.Id).ToArray();
  var restrictionRows=await db.Documents.AsNoTracking().Where(d=>d.Kind==BuyerRestrictionKind&&ids.Contains(d.OwnerId)).ToListAsync(ct);
  var restricted=restrictionRows.ToDictionary(d=>d.OwnerId,d=>{var v=JsonSerializer.Deserialize<BuyerPurchaseRestriction>(d.Body);if(v is null||v.Id!=d.Id||v.AccountId!=d.OwnerId||v.Version<1)throw new CommerceConflict("BUYER_RESTRICTION_INCONSISTENT");return v.RestrictedUntilUtc>clock.UtcNow?v.RestrictedUntilUtc:null;});
  var names=await db.Documents.AsNoTracking().Where(d=>d.Kind==ProfileKind&&ids.Contains(d.OwnerId)).ToListAsync(ct);
  var staffNames=await db.Documents.AsNoTracking().Where(d=>d.Kind==WorkforceProfileKind&&ids.Contains(d.OwnerId)).ToListAsync(ct);
  var staffNameMap=staffNames.ToDictionary(d=>d.OwnerId,d=>{var v=JsonSerializer.Deserialize<WorkforceProfile>(d.Body);if(v is null||v.Id!=d.Id||v.AccountId!=d.OwnerId||!ValidStaffText(v.FirstName,60)||!ValidStaffText(v.LastName,60))throw new CommerceConflict("WORKFORCE_PROFILE_INCONSISTENT");return v.FirstName+" "+v.LastName;});
  var companyIds=await db.Documents.AsNoTracking().Where(d=>d.Kind==CompanyKind&&ids.Contains(d.OwnerId)).Select(d=>d.OwnerId).Distinct().ToListAsync(ct);
  var memberships=await db.Documents.AsNoTracking().Where(d=>d.Kind=="MEMBERSHIP"&&ids.Contains(d.OwnerId)).ToListAsync(ct);
  var activeGrants=await db.Documents.AsNoTracking().Where(d=>d.Kind=="PERMISSION"&&ids.Contains(d.OwnerId)).ToListAsync(ct);
  var assignments=await identity.RoleAssignments.AsNoTracking().Where(a=>ids.Contains(a.AccountId)&&(a.Role==HanaRoles.Admin||a.Role==HanaRoles.Seller)).ToListAsync(ct);
  var nameMap=names.ToDictionary(d=>d.OwnerId,d=>{var n=JsonSerializer.Deserialize<BuyerName>(d.Body);if(n is null||n.AccountId!=d.OwnerId||n.Id!=d.Id||string.IsNullOrWhiteSpace(n.Name)||n.Name.Length>120||n.Name.Any(char.IsControl))throw new CommerceConflict("BUYER_PROFILE_INCONSISTENT");return n.Name;});
  var memberMap=memberships.Select(d=>{var m=JsonSerializer.Deserialize<OrganizationMembership>(d.Body);if(m is null||m.AccountId!=d.OwnerId||m.Id!=d.Id)throw new CommerceConflict("MEMBERSHIP_INCONSISTENT");return m;}).ToLookup(m=>m.AccountId);
  var grantMap=activeGrants.Select(d=>{var g=JsonSerializer.Deserialize<CommerceStaffPermission>(d.Body);if(g is null||g.AccountId!=d.OwnerId||g.Id!=d.Id||!WorkforcePermissions.Contains(g.Permission))throw new CommerceConflict("STAFF_PERMISSION_INTEGRITY");return g;}).ToLookup(g=>g.AccountId);
  return accounts.Select(a=>{
    if(a.NormalizedPhone.Length!=11)throw new CommerceConflict("ACCOUNT_INCONSISTENT");
    var grants=grantMap[a.Id].ToArray();if(grants.Select(g=>g.Permission).Distinct().Count()!=grants.Length)throw new CommerceConflict("STAFF_PERMISSION_INTEGRITY");
    return (object)new{accountId=a.Id,name=staffNameMap.GetValueOrDefault(a.Id)??nameMap.GetValueOrDefault(a.Id),restrictedUntilUtc=restricted.GetValueOrDefault(a.Id),mobileMasked=a.NormalizedPhone[..3]+"••••"+a.NormalizedPhone[^4..],verified=a.PhoneVerifiedAtUtc!=null,createdAtUtc=a.CreatedAtUtc,administrator=assignments.Any(r=>r.AccountId==a.Id&&r.Role==HanaRoles.Admin),seller=assignments.Any(r=>r.AccountId==a.Id&&r.Role==HanaRoles.Seller),corporate=companyIds.Contains(a.Id),organizationManager=memberMap[a.Id].Any(m=>m.Role=="MANAGER"),organizationMember=memberMap[a.Id].Any(m=>m.Role=="BENEFICIARY"),permissions=grants.Where(g=>g.Active).Select(g=>g.Permission).Order().ToArray()};
  }).ToArray();
 }
 public async Task<object> WorkforceAccountsAsync(Guid actor,int page,CancellationToken ct,string role="ALL",string verification="ALL",string purchaseState="ALL")
 {
  await Admin(actor,ct);if(page is <1 or >10000||role is not("ALL" or "REGULAR" or "SELLER" or "STAFF" or "ORGANIZATION" or "CORPORATE" or "ADMIN")||verification is not("ALL" or "VERIFIED" or "PENDING")||purchaseState is not("ALL" or "ACTIVE" or "RESTRICTED"))throw new ArgumentException("Account filters.");
  var query=identity.Accounts.AsNoTracking();
  if(verification=="VERIFIED")query=query.Where(a=>a.PhoneVerifiedAtUtc!=null);
  if(verification=="PENDING")query=query.Where(a=>a.PhoneVerifiedAtUtc==null);
  if(purchaseState!="ALL")
  {
   var now=clock.UtcNow;
   var restrictedIds=await db.Documents.FromSqlInterpolated($"""
    SELECT * FROM commerce.documents WHERE "Kind"={BuyerRestrictionKind} AND ("Body"->>'RestrictedUntilUtc')::timestamptz>{now}
    """).AsNoTracking().Select(d=>d.OwnerId).Distinct().Take(10001).ToArrayAsync(ct);
   if(restrictedIds.Length>10000)throw new CommerceConflict("ACCOUNT_FILTER_VOLUME_REQUIRES_AGGREGATION");
   query=purchaseState=="RESTRICTED"?query.Where(a=>restrictedIds.Contains(a.Id)):query.Where(a=>!restrictedIds.Contains(a.Id));
  }
  if(role is "ADMIN" or "SELLER"){
   var exact=role=="ADMIN"?HanaRoles.Admin:HanaRoles.Seller;
   query=query.Where(a=>identity.RoleAssignments.Any(r=>r.AccountId==a.Id&&r.Role==exact));
  }else if(role!="ALL"){
   // Commerce and identity can use separate database contexts. Resolve only
   // exact role owner IDs; refuse a silently truncated filter at volume.
   var selection=db.Documents.AsNoTracking();
   var staff=JsonSerializer.Serialize(new{Active=true});
   var mgr=JsonSerializer.Serialize(new{Role="MANAGER"});
   var member=JsonSerializer.Serialize(new{Role="BENEFICIARY"});
   selection=role switch{
    "STAFF"=>selection.Where(d=>d.Kind=="PERMISSION"&&EF.Functions.JsonContains(d.Body,staff)),
    "ORGANIZATION"=>selection.Where(d=>d.Kind=="MEMBERSHIP"&&(EF.Functions.JsonContains(d.Body,mgr)||EF.Functions.JsonContains(d.Body,member))),
    "CORPORATE"=>selection.Where(d=>d.Kind==CompanyKind),
    _=>selection.Where(d=>d.Kind==CompanyKind||(d.Kind=="PERMISSION"&&EF.Functions.JsonContains(d.Body,staff))||(d.Kind=="MEMBERSHIP"&&(EF.Functions.JsonContains(d.Body,mgr)||EF.Functions.JsonContains(d.Body,member))))
   };
   var ids=await selection.Select(d=>d.OwnerId).Distinct().Take(10001).ToArrayAsync(ct);
   if(ids.Length>10000)throw new CommerceConflict("ACCOUNT_FILTER_VOLUME_REQUIRES_AGGREGATION");
   if(role=="REGULAR")query=query.Where(a=>!ids.Contains(a.Id)&&!identity.RoleAssignments.Any(r=>r.AccountId==a.Id&&(r.Role==HanaRoles.Admin||r.Role==HanaRoles.Seller)));
   else query=query.Where(a=>ids.Contains(a.Id));
  }
  var accounts=await query.OrderByDescending(a=>a.CreatedAtUtc).ThenBy(a=>a.Id).Skip((page-1)*20).Take(20).ToListAsync(ct);
  var items=await ProjectAdminAccounts(accounts,ct);await Admin(actor,ct);
  return new{items,page,pageSize=20};
 }
 public async Task<object> FindWorkforceAccountAsync(Guid actor,JsonElement input,CancellationToken ct)
 {
  await Admin(actor,ct);ExactFields(input,"mobile");
  if(!IranianMobileNumber.TryParse(LeadText(input,"mobile",32),out var phone)||phone is null)throw new ArgumentException("Mobile.");
  var account=await identity.Accounts.AsNoTracking().SingleOrDefaultAsync(a=>a.NormalizedPhone==phone.Value,ct)??throw new CommerceMissing();
  var item=(await ProjectAdminAccounts([account],ct)).Single();await Admin(actor,ct);return item;
 }
 private async Task<object> SetWorkforceAccess(Guid actor,JsonElement input,CancellationToken ct)
 {
  await Admin(actor,ct);ExactFields(input,"accountId","expectedPermissions","permissions");
  var account=Id(input,"accountId");
  var expected=PermissionSet(input,"expectedPermissions");var next=PermissionSet(input,"permissions");
  await VerifiedStaffTarget(account,ct,next.Length>0);
  var grants=await StaffGrantRows(account,ct);
  if(!expected.SequenceEqual(grants.Where(p=>p.Active).Select(p=>p.Permission).Order()))
   throw new CommerceConflict("STAFF_ACCESS_CHANGED");
  foreach(var permission in WorkforcePermissions)
  {
   var prior=grants.SingleOrDefault(g=>g.Permission==permission);
   var active=next.Contains(permission);
   if((prior?.Active??false)==active)continue;
   var grant=new CommerceStaffPermission(prior?.Id??Guid.NewGuid(),account,permission,active);
   await Put(grant.Id,account,"PERMISSION",grant,ct);
  }
  await ClearOperationsManagerIfRevoked(account,next.Contains("OPERATIONS"),ct);
  return new{accountId=account,permissions=next};
 }
 private async Task<object> SetWorkforceProfileAccess(Guid actor,JsonElement input,CancellationToken ct)
 {
  await Admin(actor,ct);ExactFields(input,"accountId","expectedPermissions","permissions","firstName","lastName","jobTitle","operationsManager","expectedProfileVersion");
  var account=Id(input,"accountId");
  var first=LeadText(input,"firstName",60);var last=LeadText(input,"lastName",60);var title=LeadText(input,"jobTitle",120);
  var manager=input.GetProperty("operationsManager").ValueKind switch{JsonValueKind.True=>true,JsonValueKind.False=>false,_=>throw new ArgumentException("operationsManager")};
  var next=PermissionSet(input,"permissions");var expected=PermissionSet(input,"expectedPermissions");
  if(manager&&!next.Contains("OPERATIONS"))throw new ArgumentException("Operations manager requires operations permission.");
  await VerifiedStaffTarget(account,ct);
  var prior=await ReadWorkforceProfile(account,ct);
  if((prior?.Version??0)!=Count(input,"expectedProfileVersion",0,int.MaxValue))throw new CommerceConflict("WORKFORCE_PROFILE_CHANGED");
  var grants=await StaffGrantRows(account,ct);
  if(!expected.SequenceEqual(grants.Where(p=>p.Active).Select(p=>p.Permission).Order()))throw new CommerceConflict("STAFF_ACCESS_CHANGED");
  foreach(var permission in WorkforcePermissions)
  {
   var previous=grants.SingleOrDefault(g=>g.Permission==permission);
   var active=next.Contains(permission);
   if((previous?.Active??false)==active)continue;
   var grant=new CommerceStaffPermission(previous?.Id??Guid.NewGuid(),account,permission,active);
   await Put(grant.Id,account,"PERMISSION",grant,ct);
  }
  var updated=new WorkforceProfile(prior?.Id??Guid.NewGuid(),account,first,last,title,manager,checked((prior?.Version??0)+1));
  await Put(updated.Id,account,WorkforceProfileKind,updated,ct);
  return new{accountId=account,permissions=next,profileVersion=updated.Version};
 }
 public async Task<object> OrganizationLeadsAsync(Guid actor,int page,CancellationToken ct,string? search=null,string type="ALL",string status="ALL")
 {
  await Permission(actor,"SUPPORT",ct);
  if(page is <1 or >10000||type is not("ALL" or "SUPPORTIVE" or "COMMERCIAL" or "BOTH")||!(status=="ALL"||LeadStatuses.Contains(status)))throw new ArgumentException("Filters.");
  var term=AdminOrgSearch(search);var pattern="%"+term+"%";
  var rows=await db.Documents.FromSqlInterpolated($"""
   SELECT * FROM commerce.documents WHERE "Kind"={LeadKind} AND "OwnerId"={Guid.Empty}
    AND ({term}='' OR "Body"->>'OrganizationName' ILIKE {pattern} OR "Body"->>'RepresentativeName' ILIKE {pattern})
    AND ({type}='ALL' OR "Body"->>'CooperationType'={type}) AND ({status}='ALL' OR "Body"->>'Status'={status})
   ORDER BY ("Body"->>'CreatedAtUtc')::timestamptz DESC, "Id"
   LIMIT 20 OFFSET {(page-1)*20}
   """).AsNoTracking().ToListAsync(ct);
  var items=new List<object>();
  foreach(var row in rows){
   var lead=JsonSerializer.Deserialize<OrganizationLead>(row.Body)!;
   if(lead is null||lead.Id!=row.Id||lead.Version!=row.Revision)throw new CommerceConflict("ORGANIZATION_LEAD_INCONSISTENT");
   var onboarding=await FindOnboardingByLead(lead.Id,ct);
   items.Add(new{lead.Id,lead.OrganizationName,lead.CooperationType,lead.CoveredPeople,lead.RepresentativeName,lead.RepresentativeMobile,lead.Status,lead.Version,lead.CreatedAtUtc,lead.UpdatedAtUtc,lead.OrganizationId,lead.AgreementReference,lead.FollowUpNote,history=(lead.History??[]).Select(h=>new{h.Status,h.Note,h.AtUtc}),onboardingId=onboarding?.Id,onboardingState=onboarding?.State});
  }
  await Permission(actor,"SUPPORT",ct);
  return new{items,page,pageSize=20};
 }
 private async Task<object> UpdateOrganizationLead(Guid actor,JsonElement input,CancellationToken ct)
 {
  await Permission(actor,"SUPPORT",ct);if(input.TryGetProperty("note",out _))ExactFields(input,"leadId","expectedVersion","status","note");else ExactFields(input,"leadId","expectedVersion","status");
  var id=Id(input,"leadId");var lead=await Get<OrganizationLead>(id,LeadKind,ct);
  var status=LeadText(input,"status",16);
  if(!LeadStatuses.Contains(status))throw new ArgumentException("Status.");
  if(lead.Version!=Count(input,"expectedVersion",1,int.MaxValue)||lead.OrganizationId!=null||await FindOnboardingByLead(lead.Id,ct)!=null)
   throw new CommerceConflict("LEAD_CHANGED");
  if(!(lead.Status=="NEW"&&(status is "FOLLOW_UP" or "REJECTED") ||
       lead.Status=="FOLLOW_UP"&&(status is "AGREED" or "REJECTED")))
   throw new CommerceConflict("LEAD_TRANSITION_INVALID");
  var note=input.TryGetProperty("note",out _)?LeadText(input,"note",1000):lead.FollowUpNote;
  var updated=lead with{Status=status,FollowUpNote=note,AgreementReference=status=="AGREED"?note??lead.AgreementReference:lead.AgreementReference,History=[..(lead.History??[]),new OrganizationLeadReview(status,note,clock.UtcNow)],Version=checked(lead.Version+1),UpdatedAtUtc=clock.UtcNow};
  await Put(id,Guid.Empty,LeadKind,updated,ct);
  // Standard command journal is the audited status history; avoid storing
  // representative contact details in command receipts or duplicated audit.
  return new{leadId=id,status,version=updated.Version};
 }
 private async Task<object> CreateOrganizationFromLead(Guid actor,JsonElement input,CancellationToken ct)
 {
  // Legacy direct-create endpoint retained only to reject bypasses of the
  // preliminary approval, own-document submission and final review workflow.
  await Admin(actor,ct);ExactFields(input,"leadId","expectedVersion","registrationReference");
  throw new CommerceConflict("ORGANIZATION_ONBOARDING_REQUIRED");
 }
 public async Task<object> OperationsOrdersAsync(Guid actor,int page,CancellationToken ct,bool deliveryOnly=false)
 {
  await Permission(actor,"OPERATIONS",ct);
  if(page is <1 or >10000)throw new ArgumentException("Page.");
  var query=db.Documents.AsNoTracking().Where(d=>d.Kind=="ORDER");
  if(deliveryOnly){var filter=JsonSerializer.Serialize(new{FulfillmentMode="DELIVERY"});query=query.Where(d=>EF.Functions.JsonContains(d.Body,filter));}
  var rows=await query.OrderBy(d=>d.Id).Skip((page-1)*20).Take(20).ToListAsync(ct);
  var orders=rows.Select(d=>{var o=JsonSerializer.Deserialize<Order>(d.Body);if(o==null||o.Id!=d.Id||o.BuyerId!=d.OwnerId||(deliveryOnly&&o.FulfillmentMode!="DELIVERY"))throw new CommerceConflict("ORDER_INCONSISTENT");return o;}).ToArray();
  await Permission(actor,"OPERATIONS",ct);
  return new{items=orders.Select(o=>new{orderId=o.Id,sellerId=o.SellerId,orderState=o.State,fulfillmentMode=o.FulfillmentMode}),page,pageSize=20};
 }
 public async Task<object> OperationsStoresAsync(Guid actor,int page,CancellationToken ct)
 {
  await Permission(actor,"OPERATIONS",ct);
  if(page is <1 or >10000)throw new ArgumentException("Page.");
  var activated=await sellers.SellerActivations.AsNoTracking().Select(a=>a.ApplicationAccountId).Distinct()
    .OrderBy(x=>x).Skip((page-1)*20).Take(20).ToListAsync(ct);
  var active=await ActiveSellers(ct);
  var records=await sellers.RegistrationDrafts.AsNoTracking().Where(d=>activated.Contains(d.AccountId))
   .Select(d=>new{sellerId=d.AccountId,name=d.BusinessName??d.StoreName}).ToListAsync(ct);
  return new{items=records.OrderBy(r=>r.sellerId).Select(r=>new{r.sellerId,r.name,active=active.Contains(r.sellerId)}),page,pageSize=20};
 }
 public async Task<object> OrganizationRosterAsync(Guid actor,Guid organizationId,int page,CancellationToken ct)
 {
  if(organizationId==Guid.Empty||page is <1 or >10000)throw new ArgumentException("Roster.");
  if(!await identity.Accounts.AsNoTracking().AnyAsync(a=>a.Id==actor&&a.PhoneVerifiedAtUtc!=null,ct))throw new CommerceForbidden();
  await using var tx=await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.RepeatableRead,ct);
  var manager=JsonSerializer.Serialize(new{OrganizationId=organizationId,AccountId=actor,Role="MANAGER"});
  if(!await db.Documents.AsNoTracking().AnyAsync(d=>d.Kind=="MEMBERSHIP"&&d.OwnerId==actor&&EF.Functions.JsonContains(d.Body,manager),ct))
   throw new CommerceMissing();
  var selector=JsonSerializer.Serialize(new{OrganizationId=organizationId});
  var activeManager=JsonSerializer.Serialize(new{Role="MANAGER"});
  var activeMember=JsonSerializer.Serialize(new{Role="BENEFICIARY"});
  var rows=await db.Documents.AsNoTracking().Where(d=>d.Kind=="MEMBERSHIP"&&EF.Functions.JsonContains(d.Body,selector)&&
    (EF.Functions.JsonContains(d.Body,activeManager)||EF.Functions.JsonContains(d.Body,activeMember)))
    .OrderBy(d=>d.Id).Skip((page-1)*20).Take(20).ToListAsync(ct);
  var members=rows.Select(d=>JsonSerializer.Deserialize<OrganizationMembership>(d.Body)!).ToList();
  if(members.Where((m,i)=>m.Id!=rows[i].Id||m.AccountId!=rows[i].OwnerId||m.OrganizationId!=organizationId).Any())
   throw new InvalidOperationException("Roster identity mismatch.");
  var accountIds=members.Select(m=>m.AccountId).Distinct().ToArray();
  var accounts=await identity.Accounts.AsNoTracking().Where(a=>accountIds.Contains(a.Id)).ToDictionaryAsync(a=>a.Id,ct);
  if(accounts.Count!=accountIds.Length)throw new InvalidOperationException("Roster account missing.");
  // The organization has membership provenance, not permission to read raw
  // contact data, purchases, wallets or credits outside its own programs.
  var items=members.Select(m=>new{membershipId=m.Id,role=m.Role,memberGroup=m.MemberGroup,
   mobileMasked=accounts[m.AccountId].NormalizedPhone[..3]+"••••"+accounts[m.AccountId].NormalizedPhone[^4..],
   verified=accounts[m.AccountId].PhoneVerifiedAtUtc!=null}).ToArray();
  await tx.CommitAsync(ct);
  // Current access and revocation also checked after the read snapshot.
  if(!await db.Documents.AsNoTracking().AnyAsync(d=>d.Kind=="MEMBERSHIP"&&d.OwnerId==actor&&EF.Functions.JsonContains(d.Body,manager),ct))
   throw new CommerceMissing();
  return new{organizationId,items,page,pageSize=20};
 }

}
