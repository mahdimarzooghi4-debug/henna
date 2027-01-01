using System.Text.Json;
using Hana.Domain.Identity;
using Hana.Infrastructure.Identity;
using Microsoft.EntityFrameworkCore;

namespace Hana.Infrastructure.Commerce;

public sealed record OrganizationPlanRequest(Guid Id,Guid OrganizationId,string Name,string ProgramKind,string FundingOrigin,string AllocationMode,long RequestedRial,int DurationDays,List<Guid> CategoryIds,string State,int Version,DateTimeOffset CreatedAtUtc,DateTimeOffset UpdatedAtUtc,DateTimeOffset? ExpiresAtUtc=null,string? ReviewNote=null,Guid? ProgramId=null,string? FundingNote=null);
public sealed record OrganizationAllocationLine(Guid MembershipId,long AmountRial);
public sealed record OrganizationAllocationRequest(Guid Id,Guid OrganizationId,Guid ProgramId,List<OrganizationAllocationLine> Lines,long TotalRial,string State,int Version,DateTimeOffset CreatedAtUtc,DateTimeOffset UpdatedAtUtc,string? ReviewNote=null,long? ModelPoolRial=null,string? ModelDigest=null);
public sealed partial class CommerceService
{
 private const string OrgPlanKind="ORG_PLAN_REQUEST",OrgAllocationKind="ORG_ALLOCATION_REQUEST";
 private async Task<OrganizationPlanRequest> ExactOrgPlan(Guid org,Guid id,CancellationToken ct){
  var x=await db.Documents.SingleOrDefaultAsync(d=>d.Kind==OrgPlanKind&&d.OwnerId==org&&d.Id==id,ct)??throw new CommerceMissing();
  var p=JsonSerializer.Deserialize<OrganizationPlanRequest>(x.Body);if(p is null||p.Id!=id||p.OrganizationId!=org)throw new CommerceConflict("ORGANIZATION_PLAN_INCONSISTENT");return p;
 }
 private async Task<OrganizationAllocationRequest> ExactOrgAllocation(Guid org,Guid id,CancellationToken ct){
  var x=await db.Documents.SingleOrDefaultAsync(d=>d.Kind==OrgAllocationKind&&d.OwnerId==org&&d.Id==id,ct)??throw new CommerceMissing();
  var a=JsonSerializer.Deserialize<OrganizationAllocationRequest>(x.Body);if(a is null||a.Id!=id||a.OrganizationId!=org)throw new CommerceConflict("ORGANIZATION_ALLOCATION_INCONSISTENT");return a;
 }
 private static object OrgPlanPublic(OrganizationPlanRequest p)=>new{id=p.Id,organizationId=p.OrganizationId,name=p.Name,programKind=p.ProgramKind,fundingOrigin=p.FundingOrigin,allocationMode=p.AllocationMode,requestedRial=p.RequestedRial,durationDays=p.DurationDays,categoryIds=p.CategoryIds,state=p.State,version=p.Version,createdAtUtc=p.CreatedAtUtc,updatedAtUtc=p.UpdatedAtUtc,expiresAtUtc=p.ExpiresAtUtc,reviewNote=p.ReviewNote,programId=p.ProgramId,fundingNote=p.FundingNote};
 private static object OrgAllocationPublic(OrganizationAllocationRequest a)=>new{id=a.Id,organizationId=a.OrganizationId,programId=a.ProgramId,lines=a.Lines.Select(l=>new{membershipId=l.MembershipId,amountRial=l.AmountRial}),totalRial=a.TotalRial,state=a.State,version=a.Version,createdAtUtc=a.CreatedAtUtc,updatedAtUtc=a.UpdatedAtUtc,reviewNote=a.ReviewNote};
 private static void EnsureRequestedPolicy(CommerceOrganization org,string kind,string origin,string mode){
  if(org.CooperationType is not("SUPPORTIVE" or "COMMERCIAL" or "BOTH")||kind is not("SUPPORTIVE" or "WELFARE")||origin is not("HANA" or "ORGANIZATION")||mode is not("HANA_MODEL" or "ORGANIZATION_DEFINED"))throw new ArgumentException("Plan policy.");
  if(kind=="SUPPORTIVE"&&org.CooperationType is not("SUPPORTIVE" or "BOTH"))throw new CommerceConflict("ORGANIZATION_SUPPORT_NOT_AUTHORIZED");
  if(origin=="HANA"&&mode!="HANA_MODEL")throw new CommerceConflict("HANA_MODEL_REQUIRED");
  if(kind=="WELFARE"&&(origin!="ORGANIZATION"||mode!="ORGANIZATION_DEFINED"))throw new CommerceConflict("WELFARE_ORGANIZATION_FUNDING_REQUIRED");
 }
 private async Task<object> SaveOrganizationPlan(Guid actor,JsonElement input,CancellationToken ct){
  ExactFields(input,"organizationId","requestId","expectedVersion","name","programKind","fundingOrigin","allocationMode","requestedRial","durationDays","categoryIds");
  var orgId=Id(input,"organizationId");var org=await RequireOrganizationRosterManager(actor,orgId,ct);
  var kind=Text(input,"programKind");var origin=Text(input,"fundingOrigin");var mode=Text(input,"allocationMode");EnsureRequestedPolicy(org,kind,origin,mode);
  var categories=input.GetProperty("categoryIds").EnumerateArray().Select(e=>e.GetGuid()).ToList();
  if(categories.Count is <1 or >100||categories.Distinct().Count()!=categories.Count||await catalog.Categories.CountAsync(c=>categories.Contains(c.Id)&&c.State==Hana.Infrastructure.Catalog.PublicationStates.Published,ct)!=categories.Count)throw new ArgumentException("Categories.");
  var requested=Money(input,"requestedRial");var days=Count(input,"durationDays",1,365);var expected=Count(input,"expectedVersion",0,int.MaxValue);
  var idValue=input.GetProperty("requestId");OrganizationPlanRequest? old=null;
  if(idValue.ValueKind!=JsonValueKind.Null){old=await ExactOrgPlan(orgId,idValue.GetGuid(),ct);if(old.State!="DRAFT"||old.Version!=expected)throw new CommerceConflict("ORGANIZATION_PLAN_CHANGED");}
  else if(expected!=0)throw new CommerceConflict("ORGANIZATION_PLAN_CHANGED");
  var p=new OrganizationPlanRequest(old?.Id??Guid.NewGuid(),orgId,Text(input,"name",120),kind,origin,mode,requested,days,categories,"DRAFT",checked(expected+1),old?.CreatedAtUtc??clock.UtcNow,clock.UtcNow);
  await Put(p.Id,orgId,OrgPlanKind,p,ct);return OrgPlanPublic(p);
 }
 private async Task<object> SubmitOrganizationPlan(Guid actor,JsonElement input,bool withdraw,CancellationToken ct){
  ExactFields(input,"organizationId","requestId","expectedVersion");var orgId=Id(input,"organizationId");var org=await RequireOrganizationRosterManager(actor,orgId,ct);
  var p=await ExactOrgPlan(orgId,Id(input,"requestId"),ct);
  if(p.Version!=Count(input,"expectedVersion",1,int.MaxValue)||(withdraw?p.State is not("DRAFT" or "SUBMITTED"):p.State!="DRAFT"))throw new CommerceConflict("ORGANIZATION_PLAN_CHANGED");
  if(!withdraw){EnsureRequestedPolicy(org,p.ProgramKind,p.FundingOrigin,p.AllocationMode);if(await catalog.Categories.CountAsync(c=>p.CategoryIds.Contains(c.Id)&&c.State==Hana.Infrastructure.Catalog.PublicationStates.Published,ct)!=p.CategoryIds.Count)throw new CommerceConflict("ORGANIZATION_PLAN_CATEGORIES_CHANGED");}
  p=p with{State=withdraw?"WITHDRAWN":"SUBMITTED",Version=checked(p.Version+1),UpdatedAtUtc=clock.UtcNow,ExpiresAtUtc=withdraw?p.ExpiresAtUtc:clock.UtcNow.AddDays(p.DurationDays)};
  await Put(p.Id,orgId,OrgPlanKind,p,ct);return OrgPlanPublic(p);
 }
 private async Task<object> ReviewOrganizationPlan(Guid actor,JsonElement input,CancellationToken ct){
  await Permission(actor,"FINANCE",ct);ExactFields(input,"organizationId","requestId","expectedVersion","approve","note");
  var orgId=Id(input,"organizationId");var p=await ExactOrgPlan(orgId,Id(input,"requestId"),ct);
  if(p.State!="SUBMITTED"||p.Version!=Count(input,"expectedVersion",1,int.MaxValue))throw new CommerceConflict("ORGANIZATION_PLAN_CHANGED");
  var approve=input.GetProperty("approve").GetBoolean();
  if(approve){var org=await Get<CommerceOrganization>(orgId,"ORGANIZATION",ct);EnsureRequestedPolicy(org,p.ProgramKind,p.FundingOrigin,p.AllocationMode);if(p.ExpiresAtUtc is not DateTimeOffset expiry||expiry<=clock.UtcNow)throw new CommerceConflict("ORGANIZATION_PLAN_EXPIRED");}
  p=p with{State=approve?"APPROVED_PENDING_FUNDING":"REJECTED",ReviewNote=Text(input,"note",1000),Version=checked(p.Version+1),UpdatedAtUtc=clock.UtcNow};
  await Put(p.Id,orgId,OrgPlanKind,p,ct);await NotifyOrganizationChange(orgId,p.Id,approve?"PLAN_APPROVED":"PLAN_REJECTED",ct);return OrgPlanPublic(p);
 }
 private async Task<object> FundOrganizationPlan(Guid actor,JsonElement input,CancellationToken ct){
  await Permission(actor,"FINANCE",ct);
  if(input.TryGetProperty("fundingNote",out _))ExactFields(input,"organizationId","requestId","expectedVersion","fundingReference","fundingNote");
  else ExactFields(input,"organizationId","requestId","expectedVersion","fundingReference");
  var fundingNote=OptionalText(input,"fundingNote",1000);if(fundingNote!=null&&fundingNote.Any(char.IsControl))throw new ArgumentException("Funding note.");
  var orgId=Id(input,"organizationId");var p=await ExactOrgPlan(orgId,Id(input,"requestId"),ct);
  if(p.State!="APPROVED_PENDING_FUNDING"||p.ProgramId!=null||p.Version!=Count(input,"expectedVersion",1,int.MaxValue)||p.ExpiresAtUtc is not DateTimeOffset expires||expires<=clock.UtcNow)throw new CommerceConflict("ORGANIZATION_PLAN_CHANGED");
  var funding=Text(input,"fundingReference",240);var selector=JsonSerializer.Serialize(new{FundingReference=funding});
  if(await db.Documents.AsNoTracking().AnyAsync(d=>d.Kind=="PROGRAM"&&EF.Functions.JsonContains(d.Body,selector),ct))throw new CommerceConflict("PROGRAM_FUNDING_ALREADY_RECORDED");
  // Finance's explicit verified funding reference uses the existing internal
  // ledger command. This action never initiates a bank transfer.
  var result=await CreateProgram(actor,JsonSerializer.SerializeToElement(new{name=p.Name,fundingReference=funding,fundedRial=p.RequestedRial,expiresAtUtc=expires,categoryIds=p.CategoryIds,organizationId=orgId,programKind=p.ProgramKind,fundingOrigin=p.FundingOrigin,allocationMode=p.AllocationMode}),ct);
  if(result is not CreditProgram funded)throw new CommerceConflict("ORGANIZATION_PLAN_INCONSISTENT");
  p=p with{State="FUNDED_RECORDED",ProgramId=funded.Id,FundingNote=fundingNote,Version=checked(p.Version+1),UpdatedAtUtc=clock.UtcNow};
  await Put(p.Id,orgId,OrgPlanKind,p,ct);await NotifyOrganizationChange(orgId,p.Id,"PLAN_FUNDED",ct);return OrgPlanPublic(p);
 }
 private async Task<CreditProgram> ExactManualProgram(Guid org,Guid id,CancellationToken ct){
  var p=await Get<CreditProgram>(id,"PROGRAM",ct);
  if(p.OrganizationId!=org||p.FundingOrigin!="ORGANIZATION"||p.AllocationMode!="ORGANIZATION_DEFINED"||p.ProgramKind is not("SUPPORTIVE" or "WELFARE"))throw new CommerceConflict("ORGANIZATION_DEFINED_ALLOCATION_NOT_AUTHORIZED");return p;
 }
 private async Task<(OrganizationMembership Member,Guid? Household)> EligibleAllocationMember(CreditProgram p,Guid membershipId,CancellationToken ct){
  var org=p.OrganizationId!.Value;var row=await db.Documents.AsNoTracking().SingleOrDefaultAsync(d=>d.Id==membershipId&&d.Kind=="MEMBERSHIP",ct);
  var m=row is null?null:JsonSerializer.Deserialize<OrganizationMembership>(row.Body);
  if(m is null||m.Id!=membershipId||m.AccountId!=row!.OwnerId||m.OrganizationId!=org||m.Role!="BENEFICIARY"||m.MemberGroup!=(p.ProgramKind=="WELFARE"?"EMPLOYEE":"SUPPORT_RECIPIENT"))throw new CommerceForbidden();
  if(p.ProgramKind=="WELFARE"){if(!await IsWelfareEmployee(m.AccountId,org,ct))throw new CommerceForbidden();return(m,null);}
  var link=await Owned<CommerceHouseholdLink>(m.AccountId,"HOUSEHOLD",ct);
  if(link is null||link.AccountId!=m.AccountId||!(await VerifiedSupportIdentities(m.AccountId,ct)).Contains((org,link.HouseholdKey)))throw new CommerceConflict("SUPPORT_IDENTITY_REQUIRED");
  return(m,link.HouseholdKey);
 }
 private async Task<CreditProgram> ExactOrganizationModelProgram(Guid org,Guid programId,CancellationToken ct){
  var p=await Get<CreditProgram>(programId,"PROGRAM",ct);
  if(p.OrganizationId!=org||p.FundingOrigin!="ORGANIZATION"||p.ProgramKind!="SUPPORTIVE"||p.AllocationMode!="HANA_MODEL")throw new CommerceForbidden();return p;
 }
 private async Task<object> PreviewOrganizationModelAllocation(Guid actor,JsonElement input,CancellationToken ct){
  ExactFields(input,"organizationId","programId","poolRial","membershipIds");var org=Id(input,"organizationId");var p=await ExactOrganizationModelProgram(org,Id(input,"programId"),ct);
  var plan=await AttestedAllocationPlan(actor,p.Id,Money(input,"poolRial"),input.GetProperty("membershipIds").EnumerateArray().Select(v=>v.GetGuid()).ToArray(),ct,org);return plan.Result;
 }
 private async Task<object> SubmitOrganizationModelAllocation(Guid actor,JsonElement input,CancellationToken ct){
  ExactFields(input,"organizationId","programId","poolRial","membershipIds","digest");var org=Id(input,"organizationId");var p=await ExactOrganizationModelProgram(org,Id(input,"programId"),ct);
  var pool=Money(input,"poolRial");var ids=input.GetProperty("membershipIds").EnumerateArray().Select(v=>v.GetGuid()).ToArray();var plan=await AttestedAllocationPlan(actor,p.Id,pool,ids,ct,org);
  if(plan.Digest!=Text(input,"digest",64))throw new CommerceConflict("ALLOCATION_PREVIEW_CHANGED");
  var pendingSelector=JsonSerializer.Serialize(new{ProgramId=p.Id,State="SUBMITTED"});var pending=(await db.Documents.AsNoTracking().Where(d=>d.Kind==OrgAllocationKind&&d.OwnerId==org&&EF.Functions.JsonContains(d.Body,pendingSelector)).ToListAsync(ct)).Select(d=>JsonSerializer.Deserialize<OrganizationAllocationRequest>(d.Body)!).ToArray();
  if(pending.Any(a=>a.Lines.Any(l=>ids.Contains(l.MembershipId)))||pending.Aggregate(0m,(sum,a)=>sum+(a.ModelPoolRial??a.TotalRial))+pool>p.UnallocatedRial)throw new CommerceConflict("ORGANIZATION_ALLOCATION_ALREADY_REQUESTED");
  var preview=JsonSerializer.SerializeToElement(plan.Result);
  var lines=preview.GetProperty("items").EnumerateArray().Select(v=>new OrganizationAllocationLine(v.GetProperty("membershipId").GetGuid(),v.GetProperty("amountRial").GetInt64())).ToList();
  if(lines.Any(l=>l.AmountRial<=0))throw new CommerceConflict("ALLOCATION_AMOUNT_TOO_SMALL");
  var request=new OrganizationAllocationRequest(Guid.NewGuid(),org,p.Id,lines,lines.Sum(l=>l.AmountRial),"SUBMITTED",1,clock.UtcNow,clock.UtcNow,ModelPoolRial:pool,ModelDigest:plan.Digest);
  await Put(request.Id,org,OrgAllocationKind,request,ct);return OrgAllocationPublic(request);
 }
 private async Task<object> SubmitOrganizationAllocation(Guid actor,JsonElement input,CancellationToken ct){
  ExactFields(input,"organizationId","programId","lines");var org=Id(input,"organizationId");await RequireOrganizationRosterManager(actor,org,ct);
  var p=await ExactManualProgram(org,Id(input,"programId"),ct);if(p.ExpiresAtUtc<=clock.UtcNow)throw new CommerceConflict("PROGRAM_EXPIRED");
  var values=input.GetProperty("lines").EnumerateArray().ToArray();if(values.Length is <1 or >500)throw new ArgumentException("Allocation lines.");
  var selected=new HashSet<Guid>();var accounts=new HashSet<Guid>();var households=new HashSet<Guid>();var lines=new List<OrganizationAllocationLine>();long total=0;
  var pendingSelector=JsonSerializer.Serialize(new{ProgramId=p.Id,State="SUBMITTED"});
  var pending=(await db.Documents.AsNoTracking().Where(d=>d.Kind==OrgAllocationKind&&d.OwnerId==org&&EF.Functions.JsonContains(d.Body,pendingSelector)).ToListAsync(ct)).Select(d=>JsonSerializer.Deserialize<OrganizationAllocationRequest>(d.Body)!).ToArray();
  var grants=(await db.Documents.AsNoTracking().Where(d=>d.Kind=="CREDIT"&&EF.Functions.JsonContains(d.Body,JsonSerializer.Serialize(new{ProgramId=p.Id}))).ToListAsync(ct)).Select(d=>JsonSerializer.Deserialize<CreditGrant>(d.Body)!).ToArray();
  foreach(var x in values){ExactFields(x,"membershipId","amountRial");var id=Id(x,"membershipId");var amount=Money(x,"amountRial");if(!selected.Add(id))throw new ArgumentException("Duplicate member.");
   var (m,household)=await EligibleAllocationMember(p,id,ct);
   if(!accounts.Add(m.AccountId)||household is Guid h&&!households.Add(h)||grants.Any(g=>g.AccountId==m.AccountId||household!=null&&g.HouseholdKey==household)||pending.Any(a=>a.Lines.Any(l=>l.MembershipId==id)))throw new CommerceConflict("ORGANIZATION_ALLOCATION_ALREADY_REQUESTED");
   total=checked(total+amount);if(total>p.UnallocatedRial)throw new CommerceConflict("PROGRAM_FUNDS_INSUFFICIENT");lines.Add(new(id,amount));
  }
  if(pending.Aggregate(0m,(sum,a)=>sum+a.TotalRial)+total>p.UnallocatedRial)throw new CommerceConflict("PROGRAM_FUNDS_INSUFFICIENT");
  var request=new OrganizationAllocationRequest(Guid.NewGuid(),org,p.Id,lines,total,"SUBMITTED",1,clock.UtcNow,clock.UtcNow);
  await Put(request.Id,org,OrgAllocationKind,request,ct);return OrgAllocationPublic(request);
 }
 private async Task<object> ReviewOrganizationAllocation(Guid actor,JsonElement input,CancellationToken ct){
  await Permission(actor,"FINANCE",ct);ExactFields(input,"organizationId","requestId","expectedVersion","approve","note");
  var org=Id(input,"organizationId");var a=await ExactOrgAllocation(org,Id(input,"requestId"),ct);
  if(a.State!="SUBMITTED"||a.Version!=Count(input,"expectedVersion",1,int.MaxValue))throw new CommerceConflict("ORGANIZATION_ALLOCATION_CHANGED");
  var approve=input.GetProperty("approve").GetBoolean();var note=Text(input,"note",1000);
  if(approve&&a.ModelPoolRial is long modelPool&&a.ModelDigest is string modelDigest){
   var p=await ExactOrganizationModelProgram(org,a.ProgramId,ct);
   await CommitAttestedAllocation(actor,JsonSerializer.SerializeToElement(new{programId=p.Id,poolRial=modelPool,membershipIds=a.Lines.Select(l=>l.MembershipId),digest=modelDigest}),ct);
  }else if(approve){
   var p=await ExactManualProgram(org,a.ProgramId,ct);var employee=new List<object>();var supportive=new List<object>();
   foreach(var line in a.Lines){var (m,h)=await EligibleAllocationMember(p,line.MembershipId,ct);if(p.ProgramKind=="WELFARE")employee.Add(new{accountId=m.AccountId,amountRial=line.AmountRial});else supportive.Add(new{accountId=m.AccountId,householdKey=h!.Value,amountRial=line.AmountRial});}
   if(p.ProgramKind=="WELFARE")await AllocateWelfareCredit(actor,JsonSerializer.SerializeToElement(new{programId=p.Id,approvalReference=note,beneficiaries=employee}),ct);
   else await AllocateOrganizationDefined(actor,JsonSerializer.SerializeToElement(new{programId=p.Id,approvalReference=note,beneficiaries=supportive}),ct);
  }
  a=a with{State=approve?"ALLOCATED":"REJECTED",ReviewNote=note,Version=checked(a.Version+1),UpdatedAtUtc=clock.UtcNow};await Put(a.Id,org,OrgAllocationKind,a,ct);await NotifyOrganizationChange(org,a.Id,approve?"ALLOCATION_APPROVED":"ALLOCATION_REJECTED",ct);return OrgAllocationPublic(a);
 }
 private async Task<object> WithdrawOrganizationAllocation(Guid actor,JsonElement input,CancellationToken ct){
  ExactFields(input,"organizationId","requestId","expectedVersion");var org=Id(input,"organizationId");await RequireOrganizationRosterManager(actor,org,ct);var a=await ExactOrgAllocation(org,Id(input,"requestId"),ct);
  if(a.State!="SUBMITTED"||a.Version!=Count(input,"expectedVersion",1,int.MaxValue))throw new CommerceConflict("ORGANIZATION_ALLOCATION_CHANGED");a=a with{State="WITHDRAWN",Version=checked(a.Version+1),UpdatedAtUtc=clock.UtcNow};await Put(a.Id,org,OrgAllocationKind,a,ct);return OrgAllocationPublic(a);
 }
 public async Task<object> OrganizationCreditRequestsAsync(Guid actor,Guid? organizationId,int page,CancellationToken ct){
  if(page is <1 or >10000)throw new ArgumentException("Page.");
  await using var tx=await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.RepeatableRead,ct);
  if(organizationId is Guid managerOrg)await RequireOrganizationRosterManager(actor,managerOrg,ct);else await Permission(actor,"FINANCE",ct);
  var offset=(page-1)*20;
  async Task<List<CommerceDocument>> RequestRows(string kind)
  {
   if(organizationId is Guid scoped)return await db.Documents.FromSqlInterpolated($@"SELECT * FROM commerce.documents WHERE ""Kind""={kind} AND ""OwnerId""={scoped} ORDER BY ""Body""->>'UpdatedAtUtc' DESC,""Id"" DESC LIMIT 20 OFFSET {offset}").AsNoTracking().ToListAsync(ct);
   return await db.Documents.FromSqlInterpolated($@"SELECT * FROM commerce.documents WHERE ""Kind""={kind} AND ""Body""->>'State' NOT IN ('DRAFT','WITHDRAWN') ORDER BY CASE WHEN ""Body""->>'State'='SUBMITTED' THEN 0 WHEN ""Body""->>'State'='APPROVED_PENDING_FUNDING' THEN 1 ELSE 2 END,""Body""->>'UpdatedAtUtc' DESC,""Id"" DESC LIMIT 20 OFFSET {offset}").AsNoTracking().ToListAsync(ct);
  }
  var plans=await RequestRows(OrgPlanKind);var allocations=await RequestRows(OrgAllocationKind);
  var planEntries=new List<object>();var allocationEntries=new List<object>();
  foreach(var row in plans){var p=JsonSerializer.Deserialize<OrganizationPlanRequest>(row.Body);if(p is null||p.Id!=row.Id||p.OrganizationId!=row.OwnerId)throw new CommerceConflict("ORGANIZATION_PLAN_INCONSISTENT");var org=await Get<CommerceOrganization>(p.OrganizationId,"ORGANIZATION",ct);planEntries.Add(new{organizationName=org.Name,request=OrgPlanPublic(p)});}
  foreach(var row in allocations){var a=JsonSerializer.Deserialize<OrganizationAllocationRequest>(row.Body);if(a is null||a.Id!=row.Id||a.OrganizationId!=row.OwnerId)throw new CommerceConflict("ORGANIZATION_ALLOCATION_INCONSISTENT");var org=await Get<CommerceOrganization>(a.OrganizationId,"ORGANIZATION",ct);var ids=a.Lines.Select(l=>l.MembershipId).ToArray();var memberRows=await db.Documents.AsNoTracking().Where(d=>d.Kind=="MEMBERSHIP"&&ids.Contains(d.Id)).ToListAsync(ct);
   var members=new Dictionary<Guid,(OrganizationMembership Member,string Mask,string? Name)>();var accounts=memberRows.Select(d=>d.OwnerId).Distinct().ToArray();var phones=await identity.Accounts.AsNoTracking().Where(x=>accounts.Contains(x.Id)).ToDictionaryAsync(x=>x.Id,x=>x.NormalizedPhone,ct);
   foreach(var rowMember in memberRows){var m=JsonSerializer.Deserialize<OrganizationMembership>(rowMember.Body);if(m is null||m.Id!=rowMember.Id||m.AccountId!=rowMember.OwnerId||m.OrganizationId!=a.OrganizationId||!phones.TryGetValue(m.AccountId,out var phone))throw new CommerceConflict("ORGANIZATION_ALLOCATION_INCONSISTENT");
    var selector=JsonSerializer.Serialize(new{LinkedMembershipId=m.Id});var enroll=await db.Documents.AsNoTracking().Where(d=>d.Kind==EnrollmentKind&&d.OwnerId==a.OrganizationId&&EF.Functions.JsonContains(d.Body,selector)).Take(2).ToListAsync(ct);if(enroll.Count>1)throw new CommerceConflict("ENROLLMENT_LINK_INCONSISTENT");
    var e=enroll.Count==1?JsonSerializer.Deserialize<OrganizationEnrollment>(enroll[0].Body):null;if(enroll.Count==1&&(e is null||e.Id!=enroll[0].Id||e.OrganizationId!=a.OrganizationId||e.LinkedMembershipId!=m.Id))throw new CommerceConflict("ENROLLMENT_LINK_INCONSISTENT");
    members[m.Id]=(m,phone[..3]+"••••"+phone[^4..],e?.DisplayName);
   }
   if(members.Count!=ids.Length)throw new CommerceConflict("ORGANIZATION_ALLOCATION_INCONSISTENT");
   allocationEntries.Add(new{organizationName=org.Name,request=OrgAllocationPublic(a),members=a.Lines.Select(l=>new{membershipId=l.MembershipId,displayName=members[l.MembershipId].Name,mobileMasked=members[l.MembershipId].Mask,amountRial=l.AmountRial})});}
  await tx.CommitAsync(ct);if(organizationId is Guid authorized)await RequireOrganizationRosterManager(actor,authorized,ct);else await Permission(actor,"FINANCE",ct);
  return new{organizationId,page,pageSize=20,plans=planEntries,allocations=allocationEntries};
 }
 public async Task<object> OrganizationAllocationCandidatesAsync(Guid actor,Guid org,Guid programId,int page,CancellationToken ct){
  if(page is <1 or >10000)throw new ArgumentException("Page.");await using var tx=await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.RepeatableRead,ct);
  await RequireOrganizationRosterManager(actor,org,ct);var candidateProgram=await Get<CreditProgram>(programId,"PROGRAM",ct);var p=candidateProgram.AllocationMode=="HANA_MODEL"?await ExactOrganizationModelProgram(org,programId,ct):await ExactManualProgram(org,programId,ct);
  var selector=JsonSerializer.Serialize(new{OrganizationId=org,Role="BENEFICIARY",MemberGroup=p.ProgramKind=="WELFARE"?"EMPLOYEE":"SUPPORT_RECIPIENT"});
  var rows=await db.Documents.AsNoTracking().Where(d=>d.Kind=="MEMBERSHIP"&&EF.Functions.JsonContains(d.Body,selector)).OrderBy(d=>d.Id).Skip((page-1)*20).Take(21).ToListAsync(ct);
  var items=new List<object>();var hasMore=rows.Count>20;
  var grants=(await db.Documents.AsNoTracking().Where(d=>d.Kind=="CREDIT"&&EF.Functions.JsonContains(d.Body,JsonSerializer.Serialize(new{ProgramId=p.Id}))).ToListAsync(ct)).Select(d=>JsonSerializer.Deserialize<CreditGrant>(d.Body)!).ToArray();
  foreach(var row in rows.Take(20)){var m=JsonSerializer.Deserialize<OrganizationMembership>(row.Body);if(m is null||m.Id!=row.Id||m.AccountId!=row.OwnerId||m.OrganizationId!=org)throw new CommerceConflict("ORGANIZATION_ALLOCATION_INCONSISTENT");
   var account=await identity.Accounts.AsNoTracking().SingleOrDefaultAsync(a=>a.Id==m.AccountId,ct)??throw new CommerceMissing();
   var enrollmentSelector=JsonSerializer.Serialize(new{LinkedMembershipId=m.Id,State="LINKED"});
   var linked=await db.Documents.AsNoTracking().Where(d=>d.Kind==EnrollmentKind&&d.OwnerId==org&&EF.Functions.JsonContains(d.Body,enrollmentSelector)).Take(2).ToListAsync(ct);
   if(linked.Count>1)throw new CommerceConflict("ENROLLMENT_LINK_INCONSISTENT");
   var entry=linked.Count==1?JsonSerializer.Deserialize<OrganizationEnrollment>(linked[0].Body):null;if(linked.Count==1&&(entry is null||entry.Id!=linked[0].Id||entry.OrganizationId!=org||entry.LinkedMembershipId!=m.Id))throw new CommerceConflict("ENROLLMENT_LINK_INCONSISTENT");var name=entry?.DisplayName;
   var eligible=false;try{var (_,household)=await EligibleAllocationMember(p,m.Id,ct);if(p.ProgramKind=="SUPPORTIVE"&&household is Guid h)_=await RequireMonthlyMember(m.AccountId,h,org,ct);eligible=p.ExpiresAtUtc>clock.UtcNow&&!grants.Any(g=>g.AccountId==m.AccountId||household!=null&&g.HouseholdKey==household);}catch(CommerceForbidden){}catch(CommerceConflict){}
   items.Add(new{membershipId=m.Id,displayName=name,mobileMasked=account.NormalizedPhone[..3]+"••••"+account.NormalizedPhone[^4..],memberGroup=m.MemberGroup,eligible});
  }
  await tx.CommitAsync(ct);await RequireOrganizationRosterManager(actor,org,ct);return new{organizationId=org,programId,page,pageSize=20,hasMore,items};
 }
}
