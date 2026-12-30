using System.Text.Json;
using Hana.Infrastructure.Identity;
using Microsoft.EntityFrameworkCore;

namespace Hana.Infrastructure.Commerce;

public sealed partial class CommerceService
{
 private const string SellerOversightKind="SELLER_OVERSIGHT_CASE";
 private const string SellerQualityHoldKind="SELLER_QUALITY_HOLD";
 private sealed record SellerOversightCase(Guid Id,Guid SellerId,string Category,Guid? IncidentId,string Reason,string EvidenceReference,string State,int Version,Guid CreatedBy,DateTimeOffset CreatedAtUtc,Guid? DecidedBy=null,string? DecisionReason=null,DateTimeOffset? DecidedAtUtc=null);
 private sealed record SellerQualityHold(Guid Id,Guid SellerId,string State,int Version,Guid CaseId,Guid UpdatedBy,string Reason,DateTimeOffset UpdatedAtUtc);
 private static bool QualityIncident(string type)=>type is "EXPIRED_ITEM" or "COUNTERFEIT_ITEM";
 private static bool QualityPending(Incident incident)=>QualityIncident(incident.Type)&&(incident.State is "UNDER_REVIEW" or "AWAITING_REPLACEMENT");
 private async Task RequireOversightReader(Guid actor,CancellationToken ct)
 {
  if(!await roles.HasRoleAsync(actor,HanaRoles.Admin,ct)&&!await ExplicitRestrictionSupport(actor,ct)&&!await IsExplicitOperationsManager(actor,ct))
   throw new CommerceForbidden();
 }
 private async Task<SellerQualityHold?> ReadSellerQualityHold(Guid seller,CancellationToken ct)
 {
  var row=await db.Documents.AsNoTracking().SingleOrDefaultAsync(d=>d.Kind==SellerQualityHoldKind&&d.OwnerId==seller,ct);
  if(row is null)return null;
  var state=JsonSerializer.Deserialize<SellerQualityHold>(row.Body);
  if(state is null||state.Id!=row.Id||state.SellerId!=seller||state.Version!=row.Revision||state.Version<1||state.State is not("STOPPED" or "SUSPENDED" or "CLEAR"))
   throw new CommerceConflict("SELLER_QUALITY_STATE_INCONSISTENT");
  return state;
 }
 private async Task BumpSellerAvailability(Guid seller,CancellationToken ct)
 {
  var (row,state)=await SellerAvailabilityState(seller,ct);
  // Invalidate quotes across stop/restore without changing the seller's own pause preference.
  await Put(row?.Id??Guid.NewGuid(),seller,SellerAvailabilityKind,state with{Version=checked(state.Version+1),UpdatedAtUtc=clock.UtcNow,QualityHoldState=null},ct);
 }
 private async Task ChangeSellerQualityHold(Guid actor,Guid seller,Guid caseId,string reason,string state,CancellationToken ct)
 {
  var prior=await ReadSellerQualityHold(seller,ct);
  if(prior?.State==state)return;
  var changed=new SellerQualityHold(prior?.Id??Guid.NewGuid(),seller,state,checked((prior?.Version??0)+1),caseId,actor,reason,clock.UtcNow);
  await Put(changed.Id,seller,SellerQualityHoldKind,changed,ct);
  await BumpSellerAvailability(seller,ct);
  await Notify(seller,state=="CLEAR"?"SELLER_QUALITY_SALES_RESTORED":"SELLER_QUALITY_SALES_STOPPED",caseId,ct);
 }
 private async Task<object> CreateSellerOversightCase(Guid actor,JsonElement input,CancellationToken ct)
 {
  await RequireRestrictionSupport(actor,ct);ExactFields(input,"sellerId","category","reason","evidenceReference");
  var seller=Id(input,"sellerId");await EnsureApprovedSeller(seller,ct);
  if(seller==actor)throw new CommerceForbidden();
  var category=LeadText(input,"category",32);
  if(category is not("LOW_RATING" or "REPEATED_COMPLAINT" or "VERIFIED_FRAUD"))throw new ArgumentException("Oversight category.");
  var reason=LeadText(input,"reason",1000);var evidence=LeadText(input,"evidenceReference",240);
  var duplicate=JsonSerializer.Serialize(new{Category=category,EvidenceReference=evidence,State="PENDING"});
  if(await db.Documents.AsNoTracking().AnyAsync(d=>d.Kind==SellerOversightKind&&d.OwnerId==seller&&EF.Functions.JsonContains(d.Body,duplicate),ct))throw new CommerceConflict("SELLER_OVERSIGHT_CASE_PENDING");
  var entry=new SellerOversightCase(Guid.NewGuid(),seller,category,null,reason,evidence,"PENDING",1,actor,clock.UtcNow);
  await Put(entry.Id,seller,SellerOversightKind,entry,ct);return new{caseId=entry.Id,sellerId=seller,state=entry.State,version=entry.Version};
 }
 private async Task CreateUrgentQualityCase(Guid actor,Incident incident,string reason,CancellationToken ct)
 {
  if(!QualityIncident(incident.Type)||incident.State!="AWAITING_REPLACEMENT")throw new CommerceConflict("QUALITY_INCIDENT_INVALID");
  var existing=JsonSerializer.Serialize(new{IncidentId=incident.Id});
  if(await db.Documents.AsNoTracking().AnyAsync(d=>d.Kind==SellerOversightKind&&d.OwnerId==incident.SellerId&&EF.Functions.JsonContains(d.Body,existing),ct))
   throw new CommerceConflict("QUALITY_CASE_ALREADY_EXISTS");
  var entry=new SellerOversightCase(Guid.NewGuid(),incident.SellerId,incident.Type,incident.Id,reason,incident.EvidenceReference,"PENDING",1,actor,clock.UtcNow);
  await Put(entry.Id,incident.SellerId,SellerOversightKind,entry,ct);
  var state=await ReadSellerQualityHold(incident.SellerId,ct);
  if(state is null||state.State=="CLEAR")await ChangeSellerQualityHold(actor,incident.SellerId,entry.Id,reason,"STOPPED",ct);
 }
 private async Task<object> DecideSellerOversightCase(Guid actor,JsonElement input,CancellationToken ct)
 {
  await RequireRestrictionManager(actor,ct);ExactFields(input,"caseId","expectedVersion","expectedHoldVersion","decision","reason");
  var id=Id(input,"caseId");var row=await db.Documents.AsNoTracking().SingleOrDefaultAsync(d=>d.Kind==SellerOversightKind&&d.Id==id,ct)??throw new CommerceMissing();
  var entry=JsonSerializer.Deserialize<SellerOversightCase>(row.Body);
  if(entry is null||entry.Id!=row.Id||entry.SellerId!=row.OwnerId||entry.State!="PENDING"||entry.Version!=Count(input,"expectedVersion",1,int.MaxValue))throw new CommerceConflict("SELLER_OVERSIGHT_CASE_CHANGED");
  if(entry.CreatedBy==actor||entry.SellerId==actor)throw new CommerceForbidden();
  var hold=await ReadSellerQualityHold(entry.SellerId,ct);
  if((hold?.Version??0)!=Count(input,"expectedHoldVersion",0,int.MaxValue))throw new CommerceConflict("SELLER_QUALITY_STATE_CHANGED");
  var decision=LeadText(input,"decision",20);var reason=LeadText(input,"reason",1000);
  if(decision is not("WARNING" or "SUSPEND" or "DISMISS"))throw new ArgumentException("Oversight decision.");
  if(decision=="SUSPEND")await ChangeSellerQualityHold(actor,entry.SellerId,entry.Id,reason,"SUSPENDED",ct);
  var changed=entry with{State=decision,Version=checked(entry.Version+1),DecidedBy=actor,DecisionReason=reason,DecidedAtUtc=clock.UtcNow};
  await Put(changed.Id,changed.SellerId,SellerOversightKind,changed,ct);
  return new{caseId=changed.Id,sellerId=changed.SellerId,state=changed.State,version=changed.Version};
 }
 private async Task<object> RestoreSellerQualitySales(Guid actor,JsonElement input,CancellationToken ct)
 {
  await RequireRestrictionManager(actor,ct);ExactFields(input,"sellerId","expectedHoldVersion","reason");
  var seller=Id(input,"sellerId");if(actor==seller)throw new CommerceForbidden();
  var hold=await ReadSellerQualityHold(seller,ct)??throw new CommerceMissing();
  if(hold.State=="CLEAR"||hold.Version!=Count(input,"expectedHoldVersion",1,int.MaxValue))throw new CommerceConflict("SELLER_QUALITY_STATE_CHANGED");
  var pending=JsonSerializer.Serialize(new{State="PENDING"});
  if(await db.Documents.AsNoTracking().AnyAsync(d=>d.Kind==SellerOversightKind&&d.OwnerId==seller&&EF.Functions.JsonContains(d.Body,pending),ct))
   throw new CommerceConflict("SELLER_OVERSIGHT_PENDING");
  var sellerSelector=JsonSerializer.Serialize(new{SellerId=seller});
  var orderCases=await db.Documents.AsNoTracking().Where(d=>d.Kind=="INCIDENT"&&EF.Functions.JsonContains(d.Body,sellerSelector)).ToListAsync(ct);
  if(orderCases.Select(d=>JsonSerializer.Deserialize<Incident>(d.Body)!).Any(i=>i.SellerId==seller&&QualityPending(i)))
   throw new CommerceConflict("SELLER_QUALITY_REPLACEMENT_PENDING");
  var reason=LeadText(input,"reason",1000);await ChangeSellerQualityHold(actor,seller,hold.CaseId,reason,"CLEAR",ct);
  return new{sellerId=seller,state="CLEAR",version=checked(hold.Version+1)};
 }
 public async Task<object> SellerOversightStoresAsync(Guid actor,int page,CancellationToken ct,string? search=null,string status="ALL",string? area=null)
 {
  await RequireOversightReader(actor,ct);if(page is <1 or >10000)throw new ArgumentException("Page.");
  
  search=(search??"").Trim();area=(area??"").Trim();
  if(search.Length>200||area.Length>120||search.Any(char.IsControl)||area.Any(char.IsControl)||status is not("ALL" or "ACTIVE" or "STOPPED" or "SUSPENDED" or "PAUSED"))throw new ArgumentException("Filters.");
  var active=await ActiveSellers(ct);
  var accepting=await AcceptingSellers(ct);
  var stopped=await db.Documents.AsNoTracking().Where(d=>d.Kind==SellerQualityHoldKind&&active.Contains(d.OwnerId)&&EF.Functions.JsonContains(d.Body,"{\"State\":\"STOPPED\"}")).Select(d=>d.OwnerId).ToArrayAsync(ct);
  var suspended=await db.Documents.AsNoTracking().Where(d=>d.Kind==SellerQualityHoldKind&&active.Contains(d.OwnerId)&&EF.Functions.JsonContains(d.Body,"{\"State\":\"SUSPENDED\"}")).Select(d=>d.OwnerId).ToArrayAsync(ct);
  var paused=active.Except(accepting).Except(stopped).Except(suspended).ToArray();
  var selection=status switch{"ACTIVE"=>accepting,"STOPPED"=>stopped,"SUSPENDED"=>suspended,"PAUSED"=>paused,_=>active};
  var query=sellers.RegistrationDrafts.AsNoTracking().Where(s=>selection.Contains(s.AccountId));
  if(search.Length>0)query=query.Where(s=>(s.BusinessName??s.StoreName??"").Contains(search));
  if(area.Length>0)query=query.Where(s=>(s.City??"").Contains(area));
  var stores=await query.OrderBy(s=>s.BusinessName??s.StoreName).ThenBy(s=>s.AccountId).Skip((page-1)*20).Take(20).ToListAsync(ct);
  var pendingSummary=JsonSerializer.Serialize(new{State="PENDING"});
  var needsReview=await db.Documents.AsNoTracking().Where(d=>d.Kind==SellerOversightKind&&active.Contains(d.OwnerId)&&EF.Functions.JsonContains(d.Body,pendingSummary)).Select(d=>d.OwnerId).Distinct().CountAsync(ct);
  var items=new List<object>();foreach(var store in stores)
  {
   var hold=await ReadSellerQualityHold(store.AccountId,ct);var availability=(await SellerAvailabilityState(store.AccountId,ct)).Value;
   var pending=JsonSerializer.Serialize(new{State="PENDING"});var cases=await db.Documents.AsNoTracking().CountAsync(d=>d.Kind==SellerOversightKind&&d.OwnerId==store.AccountId&&EF.Functions.JsonContains(d.Body,pending),ct);
   items.Add(new{sellerId=store.AccountId,name=store.BusinessName??store.StoreName,holdState=hold?.State??"CLEAR",holdVersion=hold?.Version??0,acceptingOrders=availability.AcceptingOrders&&(hold is null||hold.State=="CLEAR"),sellerPaused=!availability.AcceptingOrders,openCases=cases,reason=hold?.Reason});
  }
  await RequireOversightReader(actor,ct);return new{items,page,pageSize=20,summary=new{accepting=accepting.Length,needsReview,stopped=stopped.Length+suspended.Length}};
 }
 public async Task<object> SellerOversightCasesAsync(Guid actor,int page,CancellationToken ct,string? search=null,string category="ALL",string status="ALL")
 {
  await RequireOversightReader(actor,ct);if(page is <1 or >10000)throw new ArgumentException("Page.");
  var manager=await IsExplicitOperationsManager(actor,ct);
  search=(search??"").Trim();if(search.Length>200||search.Any(char.IsControl)||category is not("ALL" or "LOW_RATING" or "REPEATED_COMPLAINT" or "VERIFIED_FRAUD" or "EXPIRED_ITEM" or "COUNTERFEIT_ITEM")||status is not("ALL" or "PENDING" or "WARNING" or "SUSPEND" or "DISMISS"))throw new ArgumentException("Filters.");
  var matching=search.Length==0?Array.Empty<Guid>():await sellers.RegistrationDrafts.AsNoTracking().Where(s=>(s.BusinessName??s.StoreName??"").Contains(search)).Select(s=>s.AccountId).Take(10001).ToArrayAsync(ct);
  if(matching.Length>10000)throw new CommerceConflict("SELLER_FILTER_VOLUME_REQUIRES_AGGREGATION");
  var noSearch=search.Length==0;
  var docs=await db.Documents.FromSqlInterpolated($"""
    SELECT * FROM commerce.documents WHERE "Kind"={SellerOversightKind}
    AND ({noSearch} OR "OwnerId"=ANY({matching})) AND ({category}='ALL' OR "Body"->>'Category'={category}) AND ({status}='ALL' OR "Body"->>'State'={status})
    ORDER BY ("Body"->>'CreatedAtUtc')::timestamptz DESC,"Id" LIMIT 20 OFFSET {(page-1)*20}
    """).AsNoTracking().ToListAsync(ct);
  var items=new List<object>();foreach(var doc in docs)
  {
   var item=JsonSerializer.Deserialize<SellerOversightCase>(doc.Body);
   if(item is null||item.Id!=doc.Id||item.SellerId!=doc.OwnerId||item.Version!=doc.Revision)throw new CommerceConflict("SELLER_OVERSIGHT_INCONSISTENT");
   var store=await sellers.RegistrationDrafts.AsNoTracking().SingleOrDefaultAsync(s=>s.AccountId==item.SellerId,ct)??throw new CommerceMissing();
   var hold=await ReadSellerQualityHold(item.SellerId,ct);
   Incident? incident=item.IncidentId is Guid incidentId?await Get<Incident>(incidentId,"INCIDENT",ct):null;
   if(incident!=null&&(incident.Id!=item.IncidentId||incident.SellerId!=item.SellerId||!QualityIncident(incident.Type)))throw new CommerceConflict("SELLER_OVERSIGHT_INCONSISTENT");
   items.Add(new{caseId=item.Id,sellerId=item.SellerId,sellerName=store.BusinessName??store.StoreName,item.Category,item.IncidentId,item.Reason,item.EvidenceReference,item.State,item.Version,item.CreatedAtUtc,createdByName=await RestrictionStaffDisplayName(item.CreatedBy,ct),decidedByName=item.DecidedBy.HasValue?await RestrictionStaffDisplayName(item.DecidedBy.Value,ct):null,item.DecisionReason,item.DecidedAtUtc,holdState=hold?.State??"CLEAR",holdVersion=hold?.Version??0,incidentState=incident?.State,orderId=incident?.OrderId,returnDueAtUtc=incident?.ReturnDueAtUtc,replacementOfferedAtUtc=incident?.ReplacementOfferedAtUtc,refundRial=incident?.RefundRial,mayDecide=manager&&item.CreatedBy!=actor&&item.SellerId!=actor&&item.State=="PENDING"});
  }
  await RequireOversightReader(actor,ct);return new{items,page,pageSize=20};
 }
}
