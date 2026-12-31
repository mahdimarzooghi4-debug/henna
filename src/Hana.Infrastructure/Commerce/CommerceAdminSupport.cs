using System.Text.Json;
using Microsoft.EntityFrameworkCore;
namespace Hana.Infrastructure.Commerce;

public sealed partial class CommerceService
{
 private static string SupportReference(Guid id)=>id.ToString("N")[..8].ToUpperInvariant();
 private static string SupportRefFilter(string? search){
  var value=RosterDigits(AdminOrgSearch(search)).ToLowerInvariant().Replace("-","");
  if(value.Length>32||value.Any(c=>!(c is >= '0' and <= '9' or >= 'a' and <= 'f')))throw new ArgumentException("Reference.");
  return value;
 }
 private static string SupportState(string state,int count,bool resolved=false)=>resolved||state=="RESOLVED"?"RESOLVED":state=="ANSWERED"?"WAITING":state=="OPEN"?(count<=1?"NEW":"IN_PROGRESS"):throw new CommerceConflict("TICKET_STATE_INCONSISTENT");
 private async Task<string?> TicketStoreName(Guid account,CancellationToken ct){
  var seller=await sellers.RegistrationDrafts.AsNoTracking().SingleOrDefaultAsync(x=>x.AccountId==account,ct);
  return seller?.StoreName??seller?.BusinessName;
 }
 private async Task<string> SupportOrigin(SupportTicket t,CancellationToken ct){
  if(t.CatalogEvidenceId is not null||t.OriginRole=="SELLER"){
   if(t.OrderId is not null)throw new CommerceConflict("TICKET_ORIGIN_INCONSISTENT");
   return "SELLER";
  }
  if(t.OrderId is Guid id){
   var o=await AdminOrder(id,ct);
   if(o.BuyerId!=t.AccountId)throw new CommerceConflict("TICKET_ORIGIN_INCONSISTENT");
   return "BUYER";
  }
  return t.OriginRole switch {"BUYER"=>"BUYER",null=>"UNKNOWN",_=>throw new CommerceConflict("TICKET_ORIGIN_INCONSISTENT")};
 }
 private async Task<DateTimeOffset?> LastSupportReply(SupportTicket t,CancellationToken ct){
  if(t.ThreadMessageCount==0)return null;
  var selector=JsonSerializer.Serialize(new{TicketId=t.Id,Sender="SUPPORT"});
  var row=await db.Documents.FromSqlInterpolated($"""
   SELECT * FROM commerce.documents WHERE "Kind"='TICKET_MESSAGE' AND "OwnerId"={t.AccountId}
    AND "Body" @> CAST({selector} AS jsonb)
   ORDER BY ("Body"->>'Sequence')::int DESC LIMIT 1
  """).AsNoTracking().SingleOrDefaultAsync(ct);
  if(row is null)return null;
  var m=JsonSerializer.Deserialize<SupportTicketMessage>(row.Body);
  if(m is null||m.Id!=row.Id||m.TicketId!=t.Id||m.Sender!="SUPPORT"||m.Sequence<1||m.Sequence>t.ThreadMessageCount||m.Id!=TicketMessageId(t.Id,m.Sequence))throw new CommerceConflict("TICKET_THREAD_CHANGED");
  return m.CreatedAtUtc;
 }
 // Every row is classified from an actual source record. Legacy unlinked
 // ordinary tickets intentionally remain UNKNOWN rather than guessing a role.
 public async Task<object> AdminSupportTicketsAsync(Guid actor,int page,string? search,string origin,string? subject,string state,CancellationToken ct){
  await Permission(actor,"SUPPORT",ct);
  if(page is <1 or >10000||origin is not("ALL" or "BUYER" or "SELLER" or "ORGANIZATION" or "UNKNOWN")||state is not("ALL" or "NEW" or "IN_PROGRESS" or "WAITING" or "RESOLVED"))throw new ArgumentException("Filters.");
  var reference=SupportRefFilter(search);var pattern=reference+"%";
  var term=AdminOrgSearch(subject);var subjectPattern="%"+term.Replace("\\","\\\\").Replace("%","\\%").Replace("_","\\_")+"%";
  await using var tx=await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.RepeatableRead,ct);
  var rows=await db.Documents.FromSqlInterpolated($"""
   WITH classified AS (
    SELECT d.*,CASE WHEN d."Kind"='ORG_TICKET' THEN 'ORGANIZATION'
      WHEN d."Body"->>'CatalogEvidenceId' IS NOT NULL OR d."Body"->>'OriginRole'='SELLER' THEN 'SELLER'
      WHEN d."Body"->>'OrderId' IS NOT NULL OR d."Body"->>'OriginRole'='BUYER' THEN 'BUYER' ELSE 'UNKNOWN' END AS origin,
     CASE WHEN d."Body"->>'State'='RESOLVED' OR d."Body"->>'OutcomeSmsQueuedAtUtc' IS NOT NULL THEN 'RESOLVED'
      WHEN d."Body"->>'State'='ANSWERED' THEN 'WAITING'
      WHEN COALESCE((d."Body"->>'MessageCount')::int,(d."Body"->>'ThreadMessageCount')::int,0)>1 OR d."Body"->>'Reply' IS NOT NULL THEN 'IN_PROGRESS'
      ELSE 'NEW' END AS status
    FROM commerce.documents d WHERE d."Kind" IN ('TICKET','ORG_TICKET')
   )
   SELECT c."Id",c."OwnerId",c."Kind",c."Body",c."Revision" FROM classified c
   WHERE ({reference}='' OR replace(c."Id"::text,'-','') LIKE {pattern} OR replace(COALESCE(c."Body"->>'OrderId',''),'-','') LIKE {pattern})
    AND ({origin}='ALL' OR origin={origin}) AND ({state}='ALL' OR status={state})
    AND ({term}='' OR c."Body"->>'Subject' ILIKE {subjectPattern} ESCAPE '\')
   ORDER BY COALESCE(c."Body"->>'UpdatedAtUtc',c."Body"->>'CreatedAtUtc')::timestamptz DESC,c."Id" LIMIT 20 OFFSET {(page-1)*20}
  """).AsNoTracking().ToListAsync(ct);
  var items=new List<object>();
  foreach(var row in rows){
   if(row.Kind==OrgTicketKind){
    var t=await OrganizationTicketExact(row.OwnerId,row.Id,ct);
    var org=await Get<CommerceOrganization>(t.OrganizationId,"ORGANIZATION",ct);
    // UpdatedAt is an actual update, not necessarily a support reply. Read
    // the latest support message, with exact organization/ticket provenance.
    var selector=JsonSerializer.Serialize(new{TicketId=t.Id,Sender="SUPPORT"});
    var reply=await db.Documents.FromSqlInterpolated($"""
      SELECT * FROM commerce.documents WHERE "Kind"='ORG_TICKET_MESSAGE' AND "OwnerId"={t.OrganizationId}
      AND "Body" @> CAST({selector} AS jsonb) ORDER BY ("Body"->>'Sequence')::int DESC LIMIT 1
    """).AsNoTracking().SingleOrDefaultAsync(ct);
    var m=reply is null?null:JsonSerializer.Deserialize<OrganizationTicketMessage>(reply.Body);
    if(reply is not null&&(m is null||m.Id!=reply.Id||m.OrganizationId!=t.OrganizationId||m.TicketId!=t.Id||m.Sender!="SUPPORT"||m.Sequence<1||m.Sequence>t.MessageCount||m.Id!=OrgMessageId(t.Id,m.Sequence)))throw new CommerceConflict("ORGANIZATION_TICKET_INCONSISTENT");
    items.Add(new{ticketId=t.Id,ticketReference=SupportReference(t.Id),origin="ORGANIZATION",organizationId=(Guid?)org.Id,userName=org.Name,subject=t.Subject,state=SupportState(t.State,t.MessageCount),createdAtUtc=t.OpenedAtUtc,lastReplyAtUtc=m?.CreatedAtUtc,orderId=(Guid?)null,orderReference=(string?)null,messageCount=t.MessageCount,catalogRequest=false});
   }else{
    var t=await TicketForThread(actor,row.Id,true,ct);
    var role=await SupportOrigin(t,ct);
    var count=t.ThreadMessageCount==0?LegacyTicketMessages(t).Count:t.ThreadMessageCount;
    var name=role=="SELLER"?await TicketStoreName(t.AccountId,ct):await StaffAccountName(t.AccountId,ct);
    items.Add(new{ticketId=t.Id,ticketReference=SupportReference(t.Id),origin=role,organizationId=(Guid?)null,userName=name,subject=t.Subject,state=SupportState(t.State,count,TicketResolved(t)),createdAtUtc=t.CreatedAtUtc,lastReplyAtUtc=await LastSupportReply(t,ct),orderId=t.OrderId,orderReference=t.OrderId is Guid id?SupportReference(id):null,messageCount=count,catalogRequest=t.CatalogEvidenceId is not null});
   }
  }
  var counts=await db.Database.SqlQueryRaw<SupportQueueCount>("""
   SELECT status AS "Status",COUNT(*) AS "Count" FROM (
    SELECT CASE WHEN "Body"->>'State'='RESOLVED' OR "Body"->>'OutcomeSmsQueuedAtUtc' IS NOT NULL THEN 'RESOLVED'
     WHEN "Body"->>'State'='ANSWERED' THEN 'WAITING'
     WHEN COALESCE(("Body"->>'MessageCount')::int,("Body"->>'ThreadMessageCount')::int,0)>1 OR "Body"->>'Reply' IS NOT NULL THEN 'IN_PROGRESS'
     ELSE 'NEW' END AS status FROM commerce.documents WHERE "Kind" IN ('TICKET','ORG_TICKET')
   ) classified GROUP BY status
  """).ToListAsync(ct);
  long N(string s)=>counts.SingleOrDefault(x=>x.Status==s)?.Count??0;
  await tx.CommitAsync(ct);await Permission(actor,"SUPPORT",ct);
  return new{items,page,pageSize=20,summary=new{@new=N("NEW"),inProgress=N("IN_PROGRESS"),waiting=N("WAITING"),resolved=N("RESOLVED")}};
 }
 private sealed class SupportQueueCount {public string Status{get;set;}="";public long Count{get;set;}}
 public async Task<object> AdminSupportIncidentsAsync(Guid actor,int page,string? search,string type,string state,bool returnsOnly,CancellationToken ct){
  await Permission(actor,"SUPPORT",ct);
  string[] states=["UNDER_REVIEW","REJECTED","AWAITING_REPLACEMENT","AWAITING_RETURN","RESOLVED","COLLECTED","CUSTOMER_UNAVAILABLE_VERIFIED"];
  if(page is <1 or >10000||type is not("ALL" or "MISSING_ITEM" or "DAMAGED_ITEM" or "EXPIRED_ITEM" or "COUNTERFEIT_ITEM")||state!="ALL"&&!states.Contains(state))throw new ArgumentException("Filters.");
  var reference=SupportRefFilter(search);var pattern=reference+"%";
  await using var tx=await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.RepeatableRead,ct);
  var rows=await db.Documents.FromSqlInterpolated($"""
   SELECT * FROM commerce.documents d WHERE d."Kind"='INCIDENT'
    AND ({reference}='' OR replace(d."Body"->>'OrderId','-','') LIKE {pattern})
    AND ({type}='ALL' OR upper(d."Body"->>'Type')={type})
    AND ({state}='ALL' OR d."Body"->>'State'={state})
    AND (NOT {returnsOnly} OR d."Body"->>'ReturnDueAtUtc' IS NOT NULL)
   ORDER BY (d."Body"->>'ReportedAtUtc')::timestamptz DESC,d."Id" LIMIT 20 OFFSET {(page-1)*20}
  """).AsNoTracking().ToListAsync(ct);
  var items=new List<object>();foreach(var row in rows){
   var q=JsonSerializer.Deserialize<Incident>(row.Body);
   if(q is null||q.Id!=row.Id||q.BuyerId!=row.OwnerId||!states.Contains(q.State))throw new CommerceConflict("INCIDENT_INCONSISTENT");
   var order=await AdminOrder(q.OrderId,ct);
   var line=order.Items.SingleOrDefault(x=>x.Id==q.OrderItemId);
   if(line is null||order.BuyerId!=q.BuyerId||order.SellerId!=q.SellerId||q.Quantity<1||q.Quantity>line.Quantity)throw new CommerceConflict("INCIDENT_INCONSISTENT");
   var invoice=await AdminOrderInvoiceSnapshot(order,ct);
   var sellerName=invoice?.Seller?.StoreName??invoice?.SellerName??await TicketStoreName(order.SellerId,ct);
   items.Add(new{incidentId=q.Id,orderId=order.Id,orderReference=SupportReference(order.Id),sellerName,type=q.Type.ToUpperInvariant(),state=q.State,productName=line.ProductName,quantity=q.Quantity,relatedRial=checked(line.UnitPriceRial*q.Quantity),refundRial=q.RefundRial,reportedAtUtc=q.ReportedAtUtc,returnDueAtUtc=q.ReturnDueAtUtc,firstContactAtUtc=q.FirstContactAtUtc,doorVisitAtUtc=q.DoorVisitAtUtc,collectedAtUtc=q.CollectedAtUtc,penaltyApplied=q.PenaltyApplied,replacementOfferedAtUtc=q.ReplacementOfferedAtUtc,replacementConfirmedAtUtc=q.ReplacementConfirmedAtUtc,evidenceId=Guid.TryParse(q.EvidenceReference,out var e)?(Guid?)e:null});
  }
  await tx.CommitAsync(ct);await Permission(actor,"SUPPORT",ct);
  return new{items,page,pageSize=20};
 }
 public async Task<object> AdminSupportOrdersAsync(Guid actor,int page,string? search,CancellationToken ct){
  await Permission(actor,"SUPPORT",ct);
  var reference=SupportRefFilter(search);if(page is <1 or >10000||reference.Length<4)throw new ArgumentException("Order reference.");
  var pattern=reference+"%";
  await using var tx=await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.RepeatableRead,ct);
  var rows=await db.Documents.FromSqlInterpolated($"""
   SELECT * FROM commerce.documents WHERE "Kind"='ORDER' AND replace("Id"::text,'-','') LIKE {pattern}
   ORDER BY "Id" LIMIT 20 OFFSET {(page-1)*20}
  """).AsNoTracking().ToListAsync(ct);
  var items=new List<object>();foreach(var row in rows)items.Add(await AdminOrderSummary(await AdminOrder(row.Id,ct),ct));
  await tx.CommitAsync(ct);await Permission(actor,"SUPPORT",ct);return new{items,page,pageSize=20};
 }
}
