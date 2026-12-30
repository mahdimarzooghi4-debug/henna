using System.Text.Json;
using Hana.Domain.Identity;
using Hana.Infrastructure.Identity;
using Microsoft.EntityFrameworkCore;

namespace Hana.Infrastructure.Commerce;

public sealed partial class CommerceService
{
 private const string BuyerRestrictionKind="BUYER_PURCHASE_RESTRICTION";
 private const string BuyerRestrictionRequestKind="BUYER_PURCHASE_RESTRICTION_REQUEST";
 private sealed record BuyerPurchaseRestriction(Guid Id,Guid AccountId,int Version,DateTimeOffset? RestrictedUntilUtc,Guid LastDecisionId);
 private sealed record BuyerPurchaseRestrictionRequest(Guid Id,Guid AccountId,Guid RequestedBy,string Kind,int DurationHours,string Reason,string CaseReference,int ExpectedStateVersion,DateTimeOffset CreatedAtUtc,string Status,Guid? DecidedBy=null,string? DecisionReason=null,DateTimeOffset? DecidedAtUtc=null);
 private async Task<bool> ExplicitRestrictionSupport(Guid actor,CancellationToken ct)
  =>!await roles.HasRoleAsync(actor,HanaRoles.Admin,ct)&&await HasPermission(actor,"SUPPORT",ct);
 private async Task RequireRestrictionSupport(Guid actor,CancellationToken ct)
 {if(!await ExplicitRestrictionSupport(actor,ct))throw new CommerceForbidden();}
 private async Task RequireRestrictionManager(Guid actor,CancellationToken ct)
 {if(!await IsExplicitOperationsManager(actor,ct))throw new CommerceForbidden();}
 private async Task<BuyerPurchaseRestriction?> ReadBuyerRestriction(Guid account,CancellationToken ct)
 {
  var doc=await db.Documents.AsNoTracking().SingleOrDefaultAsync(d=>d.OwnerId==account&&d.Kind==BuyerRestrictionKind,ct);
  if(doc is null)return null;
  var state=JsonSerializer.Deserialize<BuyerPurchaseRestriction>(doc.Body);
  if(state is null||state.Id!=doc.Id||state.AccountId!=account||state.Version<1||state.LastDecisionId==Guid.Empty)
   throw new CommerceConflict("BUYER_RESTRICTION_INCONSISTENT");
  return state;
 }
 private async Task RequireBuyerPurchasesAllowed(Guid actor,CancellationToken ct)
 {
  var state=await ReadBuyerRestriction(actor,ct);
  if(state?.RestrictedUntilUtc>clock.UtcNow)throw new CommerceConflict("BUYER_PURCHASE_TEMPORARILY_RESTRICTED");
 }
 private async Task<object> RequestBuyerRestriction(Guid actor,JsonElement input,CancellationToken ct)
 {
  await RequireRestrictionSupport(actor,ct);
  ExactFields(input,"accountId","kind","durationHours","reason","caseReference","expectedStateVersion");
  var account=Id(input,"accountId");
  if(actor==account||!await identity.Accounts.AsNoTracking().AnyAsync(a=>a.Id==account&&a.PhoneVerifiedAtUtc!=null,ct)||await roles.HasRoleAsync(account,HanaRoles.Admin,ct))throw new CommerceMissing();
  var kind=LeadText(input,"kind",20);
  if(kind is not("RESTRICT" or "RESTORE"))throw new ArgumentException("kind");
  var hours=Count(input,"durationHours",0,8760);
  if((kind=="RESTRICT"&&hours<1)||(kind=="RESTORE"&&hours!=0))throw new ArgumentException("durationHours");
  var reason=LeadText(input,"reason",1000);var caseRef=LeadText(input,"caseReference",120);
  var expected=Count(input,"expectedStateVersion",0,int.MaxValue);
  var state=await ReadBuyerRestriction(account,ct);
  var active=state?.RestrictedUntilUtc>clock.UtcNow;
  if((state?.Version??0)!=expected||(kind=="RESTRICT"&&active)||(kind=="RESTORE"&&!active))throw new CommerceConflict("BUYER_RESTRICTION_CHANGED");
  var pending=JsonSerializer.Serialize(new{Status="PENDING"});
  if(await db.Documents.AsNoTracking().AnyAsync(d=>d.Kind==BuyerRestrictionRequestKind&&d.OwnerId==account&&EF.Functions.JsonContains(d.Body,pending),ct))
   throw new CommerceConflict("BUYER_RESTRICTION_PENDING");
  var request=new BuyerPurchaseRestrictionRequest(Guid.NewGuid(),account,actor,kind,hours,reason,caseRef,expected,clock.UtcNow,"PENDING");
  await Put(request.Id,account,BuyerRestrictionRequestKind,request,ct);
  return new{requestId=request.Id,accountId=account,status=request.Status};
 }
 private async Task<object> DecideBuyerRestriction(Guid actor,JsonElement input,CancellationToken ct)
 {
  await RequireRestrictionManager(actor,ct);ExactFields(input,"requestId","decision","reason");
  var id=Id(input,"requestId");var doc=await db.Documents.AsNoTracking().SingleOrDefaultAsync(d=>d.Id==id&&d.Kind==BuyerRestrictionRequestKind,ct)??throw new CommerceMissing();
  var request=JsonSerializer.Deserialize<BuyerPurchaseRestrictionRequest>(doc.Body);
  if(request is null||request.Id!=doc.Id||request.AccountId!=doc.OwnerId||request.Status!="PENDING")throw new CommerceConflict("BUYER_RESTRICTION_REQUEST_CHANGED");
  if(request.RequestedBy==actor)throw new CommerceForbidden();
  var decision=LeadText(input,"decision",20);var reason=LeadText(input,"reason",1000);
  if(decision is not("APPROVE" or "REJECT"))throw new ArgumentException("decision");
  var current=await ReadBuyerRestriction(request.AccountId,ct);var now=clock.UtcNow;
  var active=current?.RestrictedUntilUtc>now;
  if(decision=="APPROVE")
  {
   if((current?.Version??0)!=request.ExpectedStateVersion||(request.Kind=="RESTRICT"&&active)||(request.Kind=="RESTORE"&&!active))throw new CommerceConflict("BUYER_RESTRICTION_CHANGED");
   if(request.Kind is not("RESTRICT" or "RESTORE")||request.Kind=="RESTRICT"&&(request.DurationHours<1||request.DurationHours>8760)||request.Kind=="RESTORE"&&request.DurationHours!=0)throw new CommerceConflict("BUYER_RESTRICTION_INCONSISTENT");
   if(!await identity.Accounts.AsNoTracking().AnyAsync(a=>a.Id==request.AccountId&&a.PhoneVerifiedAtUtc!=null,ct)||await roles.HasRoleAsync(request.AccountId,HanaRoles.Admin,ct))throw new CommerceConflict("BUYER_RESTRICTION_TARGET_CHANGED");
   var next=new BuyerPurchaseRestriction(current?.Id??Guid.NewGuid(),request.AccountId,checked((current?.Version??0)+1),request.Kind=="RESTRICT"?now.AddHours(request.DurationHours):null,request.Id);
   await Put(next.Id,request.AccountId,BuyerRestrictionKind,next,ct);
   await Notify(request.AccountId,request.Kind=="RESTRICT"?"BUYER_PURCHASE_RESTRICTED":"BUYER_PURCHASE_RESTORED",next.Id,ct);
  }
  var changed=request with{Status=decision=="APPROVE"?"APPROVED":"REJECTED",DecidedBy=actor,DecisionReason=reason,DecidedAtUtc=now};
  await Put(changed.Id,changed.AccountId,BuyerRestrictionRequestKind,changed,ct);
  return new{requestId=changed.Id,accountId=changed.AccountId,status=changed.Status};
 }
 public async Task<object> FindBuyerRestrictionTargetAsync(Guid actor,JsonElement input,CancellationToken ct)
 {
  await RequireRestrictionSupport(actor,ct);ExactFields(input,"mobile");
  if(!IranianMobileNumber.TryParse(LeadText(input,"mobile",32),out var phone)||phone is null)throw new ArgumentException("Mobile.");
  var account=await identity.Accounts.AsNoTracking().SingleOrDefaultAsync(a=>a.NormalizedPhone==phone.Value&&a.PhoneVerifiedAtUtc!=null,ct)??throw new CommerceMissing();
  if(account.Id==actor||await roles.HasRoleAsync(account.Id,HanaRoles.Admin,ct))throw new CommerceMissing();
  var current=await ReadBuyerRestriction(account.Id,ct);var name=await StaffAccountName(account.Id,ct);
  await RequireRestrictionSupport(actor,ct);
  return new{accountId=account.Id,name,mobileMasked=account.NormalizedPhone[..3]+"••••"+account.NormalizedPhone[^4..],stateVersion=current?.Version??0,restrictedUntilUtc=current?.RestrictedUntilUtc>clock.UtcNow?current?.RestrictedUntilUtc:null};
 }
 public async Task<object> BuyerRestrictionRequestsAsync(Guid actor,int page,Guid? target,string view,CancellationToken ct)
 {
  var admin=await roles.HasRoleAsync(actor,HanaRoles.Admin,ct);var manager=await IsExplicitOperationsManager(actor,ct);var support=await ExplicitRestrictionSupport(actor,ct);
  if(!admin&&!manager&&!support)throw new CommerceForbidden();
  if(page is <1 or >10000||target==Guid.Empty||view is not("ALL" or "PENDING" or "HISTORY"))throw new ArgumentException("Page.");
  var targetId=target??Guid.Empty;var ownActor=admin||manager?Guid.Empty:actor;
  var docs=await db.Documents.FromSqlInterpolated($"""
    SELECT * FROM commerce.documents WHERE "Kind"={BuyerRestrictionRequestKind}
    AND ({targetId}={Guid.Empty} OR "OwnerId"={targetId})
    AND ({ownActor}={Guid.Empty} OR "Body"->>'RequestedBy'={ownActor.ToString()})
    AND ({view}='ALL' OR {view}='PENDING' AND "Body"->>'Status'='PENDING' OR {view}='HISTORY' AND "Body"->>'Status' IN ('APPROVED','REJECTED'))
    ORDER BY ("Body"->>'CreatedAtUtc')::timestamptz DESC, "Id"
    LIMIT 20 OFFSET {(page-1)*20}
    """).AsNoTracking().ToListAsync(ct);
  var items=new List<object>();
  foreach(var doc in docs)
  {
   var request=JsonSerializer.Deserialize<BuyerPurchaseRestrictionRequest>(doc.Body);
   if(request is null||request.Id!=doc.Id||request.AccountId!=doc.OwnerId||!admin&&!manager&&request.RequestedBy!=actor)throw new CommerceConflict("BUYER_RESTRICTION_INCONSISTENT");
   var account=await identity.Accounts.AsNoTracking().SingleOrDefaultAsync(a=>a.Id==request.AccountId,ct)??throw new CommerceMissing();
   var current=await ReadBuyerRestriction(account.Id,ct);
   items.Add(new{requestId=request.Id,accountId=request.AccountId,name=await StaffAccountName(account.Id,ct),mobileMasked=account.NormalizedPhone[..3]+"••••"+account.NormalizedPhone[^4..],kind=request.Kind,durationHours=request.DurationHours,reason=request.Reason,caseReference=request.CaseReference,createdAtUtc=request.CreatedAtUtc,status=request.Status,
    requestedByName=await RestrictionStaffDisplayName(request.RequestedBy,ct),decidedByName=request.DecidedBy.HasValue?await RestrictionStaffDisplayName(request.DecidedBy.Value,ct):null,decisionReason=request.DecisionReason,decidedAtUtc=request.DecidedAtUtc,restrictedUntilUtc=current?.RestrictedUntilUtc>clock.UtcNow?current?.RestrictedUntilUtc:null,mayDecide=manager&&request.RequestedBy!=actor&&request.Status=="PENDING"});
  }
  if(admin){await Admin(actor,ct);}else if(manager){await RequireRestrictionManager(actor,ct);}else await RequireRestrictionSupport(actor,ct);
  return new{items,page,pageSize=20};
 }
 private async Task<string?> RestrictionStaffDisplayName(Guid account,CancellationToken ct)
 {
  var profile=await ReadWorkforceProfile(account,ct);
  return profile is null?await StaffAccountName(account,ct):profile.FirstName+" "+profile.LastName;
 }
}