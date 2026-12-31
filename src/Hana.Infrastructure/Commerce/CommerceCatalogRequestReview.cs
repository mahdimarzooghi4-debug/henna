using System.Text.Json;
using Hana.Infrastructure.Catalog;
using Microsoft.EntityFrameworkCore;
namespace Hana.Infrastructure.Commerce;

public sealed partial class CommerceService
{
 private static readonly string[] CatalogRequestStates=["PENDING","CORRECTION","APPROVED","REJECTED","CLOSED_UNCLASSIFIED"];
 private static string CatalogRequestState(SupportTicket t)=>t.CatalogReviewState??(TicketResolved(t)?"CLOSED_UNCLASSIFIED":"PENDING");
 private static bool IsCatalogRequest(SupportTicket t)=>t.CatalogEvidenceId.HasValue&&(t.Subject=="درخواست افزودن کالا"||t.Subject=="درخواست بررسی تصویر کالا");
 private static string? CatalogLegacyRequestName(SupportTicket t){
  if(t.CatalogRequestedName is not null)return t.CatalogRequestedName;
  const string prefix="نام کالا: ",separator=" | توضیحات: ";
  if(!t.Message.StartsWith(prefix,StringComparison.Ordinal))return null;
  var i=t.Message.IndexOf(separator,StringComparison.Ordinal);
  if(i<=prefix.Length||i!=t.Message.LastIndexOf(separator,StringComparison.Ordinal)||i-prefix.Length>120)return null;return t.Message[prefix.Length..i];
 }
 private static string CatalogDisplayDetails(SupportTicket t){
  if(t.CatalogRequestedDetails is not null)return t.CatalogRequestedDetails;
  var suffix=t.CatalogProductId is Guid id?" | شناسه کالا: "+id:null;
  return suffix!=null&&t.Message.EndsWith(suffix,StringComparison.Ordinal)?t.Message[..^suffix.Length]:t.Message;
 }
 private async Task<object> CatalogRequestView(CommerceDocument row,SupportTicket t,CancellationToken ct){
  var seller=await sellers.RegistrationDrafts.AsNoTracking().SingleOrDefaultAsync(s=>s.AccountId==t.AccountId,ct);
  var categoryId=t.CatalogCategoryId;
  if(!categoryId.HasValue&&t.CatalogProductId.HasValue)categoryId=await catalog.Products.AsNoTracking().Where(p=>p.Id==t.CatalogProductId).Select(p=>(Guid?)p.CategoryId).SingleOrDefaultAsync(ct);
  var categoryName=categoryId.HasValue?await catalog.Categories.AsNoTracking().Where(c=>c.Id==categoryId).Select(c=>c.Name).SingleOrDefaultAsync(ct):null;
  var messages=new List<object>();
  if(t.ThreadMessageCount>0){var thread=JsonSerializer.Serialize(new{TicketId=t.Id});var tail=await db.Documents.FromSqlInterpolated($"""
   SELECT * FROM commerce.documents WHERE "Kind"='TICKET_MESSAGE' AND "OwnerId"={t.AccountId} AND "Body" @> {thread}::jsonb
   ORDER BY ("Body"->>'Sequence')::integer DESC LIMIT 10
   """).AsNoTracking().ToListAsync(ct);
   foreach(var msg in tail.AsEnumerable().Reverse()){var m=JsonSerializer.Deserialize<SupportTicketMessage>(msg.Body);if(m is null||m.Id!=msg.Id||m.TicketId!=t.Id)throw new CommerceConflict("TICKET_THREAD_CHANGED");messages.Add(new{m.Sequence,m.Sender,Message=m.Sequence==1?CatalogDisplayDetails(t):m.Message,m.CreatedAtUtc});}
  }
  return new{messages,requestId=t.Id,version=row.Revision,sellerName=seller?.StoreName??seller?.BusinessName,requestedName=CatalogLegacyRequestName(t),details=CatalogDisplayDetails(t),categoryId,categoryName,
   state=CatalogRequestState(t),requestedAtUtc=t.CreatedAtUtc,linkedProductId=t.CatalogResolvedProductId,originalProductId=t.CatalogProductId,reviewNote=t.CatalogReviewNote,reviewedAtUtc=t.CatalogReviewedAtUtc};
 }
 public async Task<object> AdminCatalogRequestsAsync(Guid actor,int page,string state,CancellationToken ct){
  await Permission(actor,"OPERATIONS",ct);if(page is <1 or >10000||!(state=="ALL"||CatalogRequestStates.Contains(state)))throw new ArgumentException("Filters.");
  var rows=await db.Documents.FromSqlInterpolated($"""
   SELECT * FROM commerce.documents WHERE "Kind"='TICKET' AND "Body"->>'CatalogEvidenceId' IS NOT NULL
    AND "Body"->>'Subject' IN ('درخواست افزودن کالا','درخواست بررسی تصویر کالا')
    AND ({state}='ALL' OR COALESCE("Body"->>'CatalogReviewState',CASE WHEN "Body"->>'State'='RESOLVED' OR "Body"->>'OutcomeSmsQueuedAtUtc' IS NOT NULL THEN 'CLOSED_UNCLASSIFIED' ELSE 'PENDING' END)={state})
   ORDER BY ("Body"->>'CreatedAtUtc')::timestamptz DESC,"Id" LIMIT 20 OFFSET {(page-1)*20}
   """).AsNoTracking().ToListAsync(ct);
  var result=new List<object>();foreach(var row in rows){var t=JsonSerializer.Deserialize<SupportTicket>(row.Body);if(t is null||t.Id!=row.Id||t.AccountId!=row.OwnerId||!IsCatalogRequest(t)||!CatalogRequestStates.Contains(CatalogRequestState(t)))throw new CommerceConflict("CATALOG_REQUEST_INCONSISTENT");result.Add(await CatalogRequestView(row,t,ct));}
  await Permission(actor,"OPERATIONS",ct);return new{items=result,page,pageSize=20};
 }
 public async Task<CommerceEvidence> AdminCatalogRequestEvidenceAsync(Guid actor,Guid id,CancellationToken ct){
  await RequireReferenceCatalogEditor(actor,ct);var ticket=await Get<SupportTicket>(id,"TICKET",ct);
  if(!IsCatalogRequest(ticket)||ticket.CatalogEvidenceId is not Guid evidenceId)throw new CommerceMissing();
  var evidence=await Get<CommerceEvidence>(evidenceId,"EVIDENCE",ct);if(evidence.AccountId!=ticket.AccountId||evidence.ContentType!="image/jpeg")throw new CommerceMissing();
  await RequireReferenceCatalogEditor(actor,ct);return evidence;
 }
 private async Task<object> ReviewCatalogRequest(Guid actor,JsonElement input,CancellationToken ct)
 {
  await RequireReferenceCatalogEditor(actor,ct);ExactFields(input,"requestId","expectedVersion","decision","productId","note");
  var id=Id(input,"requestId");var row=await db.Documents.AsNoTracking().SingleOrDefaultAsync(d=>d.Id==id&&d.Kind=="TICKET",ct)??throw new CommerceMissing();
  var t=JsonSerializer.Deserialize<SupportTicket>(row.Body);
  if(t is null||t.Id!=row.Id||t.AccountId!=row.OwnerId||!IsCatalogRequest(t)||TicketResolved(t)||row.Revision!=Count(input,"expectedVersion",1,int.MaxValue-1))throw new CommerceConflict("CATALOG_REQUEST_CHANGED");
  if(t.AccountId==actor)throw new CommerceForbidden();
  var decision=LeadText(input,"decision",32);var note=LeadText(input,"note",1000);
  Guid? productId=input.GetProperty("productId").ValueKind==JsonValueKind.Null?null:Id(input,"productId");
  string status;
  if(decision=="LINK_EXISTING"){
   if(!productId.HasValue||t.CatalogProductId.HasValue&&t.CatalogProductId!=productId)throw new CommerceConflict("CATALOG_REQUEST_PRODUCT_MISMATCH");
   var product=await catalog.Products.AsNoTracking().SingleOrDefaultAsync(p=>p.Id==productId&&p.Kind==CatalogProductKinds.Good&&p.State==PublicationStates.Published&&p.Category.State==PublicationStates.Published,ct)??throw new CommerceConflict("CATALOG_PRODUCT_NOT_PUBLISHED");
   if(t.CatalogCategoryId.HasValue&&t.CatalogCategoryId!=product.CategoryId)throw new CommerceConflict("CATALOG_REQUEST_CATEGORY_MISMATCH");
   status="APPROVED";note="کالای مرجع تأیید شد: "+product.Name+"؛ "+note;
  }else if(decision=="CORRECTION"&&!productId.HasValue)status="CORRECTION";
  else if(decision=="REJECT"&&!productId.HasValue)status="REJECTED";
  else throw new ArgumentException("Review decision.");
  t=await AppendTicketMessage(t,"SUPPORT",note,ct);
  t=t with{State=status=="CORRECTION"?"ANSWERED":"RESOLVED",Reply=note,CatalogReviewState=status,CatalogReviewNote=note,CatalogResolvedProductId=productId,CatalogReviewedAtUtc=clock.UtcNow};
  await Put(t.Id,t.AccountId,"TICKET",t,ct);
  await Notify(t.AccountId,"SELLER_CATALOG_REQUEST_REVIEWED",t.Id,ct);
  return new{requestId=t.Id,version=checked(row.Revision+1),state=status,linkedProductId=productId};
 }
}
