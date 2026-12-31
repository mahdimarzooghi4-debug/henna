using System.Data;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
namespace Hana.Infrastructure.Commerce;

public sealed partial class CommerceService
{
 private static readonly string[] FinanceOrgStates=["SUBMITTED","APPROVED_PENDING_FUNDING","FUNDED_RECORDED","REJECTED","ALLOCATED"];
 private async Task<object> FinanceOrgItem(CommerceDocument row,CancellationToken ct)
 {
  var org=await Get<CommerceOrganization>(row.OwnerId,"ORGANIZATION",ct);
  if(row.Kind==OrgPlanKind){
   var p=FinanceDocument<OrganizationPlanRequest>(row);if(p.Id!=row.Id||p.OrganizationId!=row.OwnerId||!FinanceOrgStates.Contains(p.State)||p.RequestedRial<=0)throw new CommerceConflict("ORGANIZATION_PLAN_INCONSISTENT");
   return new{requestId=p.Id,organizationId=org.Id,organizationName=org.Name,kind="PLAN",name=p.Name,p.ProgramKind,p.FundingOrigin,p.AllocationMode,amountRial=p.RequestedRial,p.State,p.Version,p.UpdatedAtUtc};
  }
  if(row.Kind!=OrgAllocationKind)throw new CommerceMissing();
  var a=FinanceDocument<OrganizationAllocationRequest>(row);if(a.Id!=row.Id||a.OrganizationId!=row.OwnerId||!FinanceOrgStates.Contains(a.State)||a.TotalRial<=0)throw new CommerceConflict("ORGANIZATION_ALLOCATION_INCONSISTENT");
  var program=await ExactManualProgram(org.Id,a.ProgramId,ct);
  return new{requestId=a.Id,organizationId=org.Id,organizationName=org.Name,kind="ALLOCATION",name=program.Name,program.ProgramKind,program.FundingOrigin,program.AllocationMode,amountRial=a.TotalRial,a.State,a.Version,a.UpdatedAtUtc};
 }
 public async Task<object> FinanceOrganizationListAsync(Guid actor,int page,string? organizationSearch,string kind,string state,CancellationToken ct)
 {
  await Permission(actor,"FINANCE",ct);FinancePage(page);
  var term=AdminOrgSearch(organizationSearch);var like="%"+term.Replace("\\","\\\\").Replace("%","\\%").Replace("_","\\_")+"%";
  if(kind is not("ALL" or "PLAN" or "ALLOCATION")||state!="ALL"&&!FinanceOrgStates.Contains(state))throw new ArgumentException("Filters.");
  await using var tx=await db.Database.BeginTransactionAsync(IsolationLevel.RepeatableRead,ct);
  var rows=await db.Documents.FromSqlInterpolated($"""
   SELECT d.* FROM commerce.documents d WHERE d."Kind" IN ({OrgPlanKind},{OrgAllocationKind})
   AND d."Body"->>'State' IN ('SUBMITTED','APPROVED_PENDING_FUNDING','FUNDED_RECORDED','REJECTED','ALLOCATED')
   AND ({kind}='ALL' OR {kind}='PLAN' AND d."Kind"={OrgPlanKind} OR {kind}='ALLOCATION' AND d."Kind"={OrgAllocationKind})
   AND ({state}='ALL' OR d."Body"->>'State'={state})
   AND ({term}='' OR EXISTS(SELECT 1 FROM commerce.documents o WHERE o."Kind"='ORGANIZATION' AND o."Id"=d."OwnerId" AND o."Body"->>'Name' ILIKE {like} ESCAPE '\'))
   ORDER BY CASE WHEN d."Body"->>'State'='SUBMITTED' THEN 0 WHEN d."Body"->>'State'='APPROVED_PENDING_FUNDING' THEN 1 ELSE 2 END,(d."Body"->>'UpdatedAtUtc')::timestamptz DESC,d."Id"
   LIMIT 20 OFFSET {(page-1)*20}
   """).AsNoTracking().ToListAsync(ct);
  var items=new List<object>();foreach(var row in rows)items.Add(await FinanceOrgItem(row,ct));
  await tx.CommitAsync(ct);await Permission(actor,"FINANCE",ct);return new{items,page,pageSize=20};
 }
 public async Task<object> FinanceOrganizationDetailAsync(Guid actor,Guid id,CancellationToken ct)
 {
  await Permission(actor,"FINANCE",ct);await using var tx=await db.Database.BeginTransactionAsync(IsolationLevel.RepeatableRead,ct);
  var row=await db.Documents.AsNoTracking().SingleOrDefaultAsync(d=>d.Id==id&&(d.Kind==OrgPlanKind||d.Kind==OrgAllocationKind),ct)??throw new CommerceMissing();
  var summary=await FinanceOrgItem(row,ct);
  object detail;
  if(row.Kind==OrgPlanKind){
   var p=FinanceDocument<OrganizationPlanRequest>(row);
   if(p.CategoryIds.Count is <1 or >100||p.CategoryIds.Distinct().Count()!=p.CategoryIds.Count)throw new CommerceConflict("ORGANIZATION_PLAN_INCONSISTENT");
   var names=await catalog.Categories.AsNoTracking().Where(c=>p.CategoryIds.Contains(c.Id)).Select(c=>c.Name).ToListAsync(ct);
   if(names.Count!=p.CategoryIds.Count)throw new CommerceConflict("ORGANIZATION_PLAN_INCONSISTENT");
   CreditProgram? funded=null;
   if(p.ProgramId.HasValue){funded=await Get<CreditProgram>(p.ProgramId.Value,"PROGRAM",ct);if(funded.OrganizationId!=p.OrganizationId||funded.FundedRial!=p.RequestedRial||funded.ProgramKind!=p.ProgramKind||funded.FundingOrigin!=p.FundingOrigin||funded.AllocationMode!=p.AllocationMode)throw new CommerceConflict("ORGANIZATION_PLAN_INCONSISTENT");}
   if((p.State=="FUNDED_RECORDED")!=(funded!=null))throw new CommerceConflict("ORGANIZATION_PLAN_INCONSISTENT");
   detail=new{summary,p.DurationDays,categoryNames=names,p.ExpiresAtUtc,p.ReviewNote,p.FundingNote,fundedRial=funded?.FundedRial,unallocatedRial=funded?.UnallocatedRial,members=Array.Empty<object>()};
  }else{
   var a=FinanceDocument<OrganizationAllocationRequest>(row);var p=await ExactManualProgram(a.OrganizationId,a.ProgramId,ct);
   if(a.Lines.Count is <1 or >500||a.Lines.Select(l=>l.MembershipId).Distinct().Count()!=a.Lines.Count||a.Lines.Any(l=>l.AmountRial<=0)||a.Lines.Sum(l=>l.AmountRial)!=a.TotalRial)throw new CommerceConflict("ORGANIZATION_ALLOCATION_INCONSISTENT");
   var members=new List<object>();
   foreach(var l in a.Lines){
    var mr=await db.Documents.AsNoTracking().SingleOrDefaultAsync(d=>d.Kind=="MEMBERSHIP"&&d.Id==l.MembershipId,ct);
    if(mr is null)throw new CommerceConflict("ORGANIZATION_ALLOCATION_INCONSISTENT");
    var m=FinanceDocument<OrganizationMembership>(mr);if(m.Id!=mr.Id||m.AccountId!=mr.OwnerId||m.OrganizationId!=a.OrganizationId)throw new CommerceConflict("ORGANIZATION_ALLOCATION_INCONSISTENT");
    var selector=JsonSerializer.Serialize(new{LinkedMembershipId=m.Id});
    var enroll=await db.Documents.AsNoTracking().Where(d=>d.Kind==EnrollmentKind&&d.OwnerId==a.OrganizationId&&EF.Functions.JsonContains(d.Body,selector)).Take(2).ToListAsync(ct);
    if(enroll.Count>1)throw new CommerceConflict("ENROLLMENT_LINK_INCONSISTENT");
    var e=enroll.Count==1?FinanceDocument<OrganizationEnrollment>(enroll[0]):null;
    if(e!=null&&(e.Id!=enroll[0].Id||e.OrganizationId!=a.OrganizationId||e.LinkedMembershipId!=m.Id))throw new CommerceConflict("ENROLLMENT_LINK_INCONSISTENT");
    var eligible=false;try{await EligibleAllocationMember(p,m.Id,ct);eligible=true;}catch(CommerceForbidden){}catch(CommerceConflict){}
    members.Add(new{membershipId=m.Id,displayName=e?.DisplayName??await StaffAccountName(m.AccountId,ct),memberGroup=m.MemberGroup,l.AmountRial,eligible});
   }
   detail=new{summary,durationDays=(int?)null,categoryNames=Array.Empty<string>(),expiresAtUtc=(DateTimeOffset?)p.ExpiresAtUtc,a.ReviewNote,fundingNote=(string?)null,fundedRial=(long?)p.FundedRial,unallocatedRial=(long?)p.UnallocatedRial,members};
  }
  await tx.CommitAsync(ct);await Permission(actor,"FINANCE",ct);return detail;
 }
}
