using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;

namespace Hana.Infrastructure.Commerce;

public sealed record OrganizationTicket(Guid Id,Guid OrganizationId,string Subject,string State,int MessageCount,DateTimeOffset OpenedAtUtc,DateTimeOffset UpdatedAtUtc);
public sealed record OrganizationTicketMessage(Guid Id,Guid OrganizationId,Guid TicketId,int Sequence,string Sender,string Message,DateTimeOffset CreatedAtUtc);
public sealed record OrganizationNotice(Guid Id,Guid OrganizationId,Guid? TicketId,string Code,DateTimeOffset CreatedAtUtc,Guid? ResourceId=null);
public sealed record OrganizationNoticeRead(Guid Id,Guid OrganizationId,Guid NoticeId,Guid AccountId,DateTimeOffset ReadAtUtc);
public sealed partial class CommerceService
{
 private const string OrgTicketKind="ORG_TICKET",OrgMessageKind="ORG_TICKET_MESSAGE",OrgNoticeKind="ORG_NOTIFICATION",OrgReadKind="ORG_NOTIFICATION_READ";
 private static Guid OrganizationChildId(string purpose,Guid parent,string suffix){
  var bytes=SHA256.HashData(Encoding.UTF8.GetBytes("hana:"+purpose+":"+parent.ToString("D")+":"+suffix))[..16];
  bytes[7]=(byte)((bytes[7]&0x0f)|0x40);bytes[8]=(byte)((bytes[8]&0x3f)|0x80);
  return new Guid(bytes);
 }
 private static Guid OrgMessageId(Guid ticket,int sequence)=>OrganizationChildId("org-ticket-message",ticket,sequence.ToString(System.Globalization.CultureInfo.InvariantCulture));
 private static Guid OrgReadId(Guid notice,Guid actor)=>OrganizationChildId("org-notice-read",notice,actor.ToString("D"));
 private async Task<OrganizationTicket> OrganizationTicketExact(Guid org,Guid ticket,CancellationToken ct){
  var row=await db.Documents.AsNoTracking().SingleOrDefaultAsync(d=>d.Kind==OrgTicketKind&&d.OwnerId==org&&d.Id==ticket,ct)??throw new CommerceMissing();
  var t=JsonSerializer.Deserialize<OrganizationTicket>(row.Body)??throw new CommerceMissing();
  if(t.Id!=row.Id||t.OrganizationId!=org||t.MessageCount<1||t.State is not("OPEN" or "ANSWERED" or "RESOLVED"))throw new CommerceConflict("ORGANIZATION_TICKET_INCONSISTENT");
  return t;
 }
 private static object OrgTicketPublic(OrganizationTicket t)=>new{id=t.Id,organizationId=t.OrganizationId,subject=t.Subject,state=t.State,messageCount=t.MessageCount,openedAtUtc=t.OpenedAtUtc,updatedAtUtc=t.UpdatedAtUtc};
 private async Task InsertOrgMessage(OrganizationTicket ticket,int sequence,string sender,string message,CancellationToken ct){
  var id=OrgMessageId(ticket.Id,sequence);
  if(await db.Documents.AnyAsync(d=>d.Id==id,ct))throw new CommerceConflict("ORGANIZATION_TICKET_CHANGED");
  var m=new OrganizationTicketMessage(id,ticket.OrganizationId,ticket.Id,sequence,sender,message,clock.UtcNow);
  db.Documents.Add(new(){Id=id,OwnerId=ticket.OrganizationId,Kind=OrgMessageKind,Body=JsonSerializer.Serialize(m),Revision=1});
 }
 private async Task<object> OpenOrganizationTicket(Guid actor,JsonElement input,CancellationToken ct){
  ExactFields(input,"organizationId","subject","message");var org=Id(input,"organizationId");
  await RequireOrganizationRosterManager(actor,org,ct);
  var subject=Text(input,"subject",120);var message=Text(input,"message",2000);
  var selector=JsonSerializer.Serialize(new{Subject=subject});
  var candidates=await db.Documents.AsNoTracking().Where(d=>d.Kind==OrgTicketKind&&d.OwnerId==org&&EF.Functions.JsonContains(d.Body,selector)).Take(501).ToListAsync(ct);
  if(candidates.Count>500)throw new CommerceConflict("ORGANIZATION_TICKET_REVIEW_REQUIRED");
  foreach(var candidate in candidates){var current=JsonSerializer.Deserialize<OrganizationTicket>(candidate.Body);if(current is null||current.Id!=candidate.Id||current.OrganizationId!=org)throw new CommerceConflict("ORGANIZATION_TICKET_INCONSISTENT");if(current.State!="RESOLVED"){var first=await db.Documents.AsNoTracking().SingleOrDefaultAsync(d=>d.Kind==OrgMessageKind&&d.OwnerId==org&&d.Id==OrgMessageId(current.Id,1),ct);var prior=first is null?null:JsonSerializer.Deserialize<OrganizationTicketMessage>(first.Body);if(prior is null||prior.TicketId!=current.Id||prior.OrganizationId!=org)throw new CommerceConflict("ORGANIZATION_TICKET_INCONSISTENT");if(prior.Message==message)throw new CommerceConflict("ORGANIZATION_TICKET_ALREADY_OPEN");}}
  var t=new OrganizationTicket(Guid.NewGuid(),org,subject,"OPEN",1,clock.UtcNow,clock.UtcNow);
  await Put(t.Id,org,OrgTicketKind,t,ct);await InsertOrgMessage(t,1,"ORGANIZATION",message,ct);return OrgTicketPublic(t);
 }
 private async Task<object> FollowOrganizationTicket(Guid actor,JsonElement input,bool support,CancellationToken ct){
  if(support)ExactFields(input,"organizationId","ticketId","expectedMessageCount","message","resolve");
  else ExactFields(input,"organizationId","ticketId","expectedMessageCount","message");
  var org=Id(input,"organizationId");
  if(support)await Permission(actor,"SUPPORT",ct);else await RequireOrganizationRosterManager(actor,org,ct);
  var t=await OrganizationTicketExact(org,Id(input,"ticketId"),ct);
  if(t.State=="RESOLVED"||t.MessageCount!=Count(input,"expectedMessageCount",1,10000)||t.MessageCount>=10000)
   throw new CommerceConflict("ORGANIZATION_TICKET_CHANGED");
  var resolved=support&&input.GetProperty("resolve").GetBoolean();
  await InsertOrgMessage(t,t.MessageCount+1,support?"SUPPORT":"ORGANIZATION",Text(input,"message",2000),ct);
  t=t with{MessageCount=t.MessageCount+1,State=support?(resolved?"RESOLVED":"ANSWERED"):"OPEN",UpdatedAtUtc=clock.UtcNow};
  await Put(t.Id,org,OrgTicketKind,t,ct);
  if(support){
   var notice=new OrganizationNotice(Guid.NewGuid(),org,t.Id,resolved?"TICKET_RESOLVED":"TICKET_REPLY",clock.UtcNow);
   await Put(notice.Id,org,OrgNoticeKind,notice,ct);
  }
  return OrgTicketPublic(t);
 }
 private async Task NotifyOrganizationChange(Guid org,Guid resource,string code,CancellationToken ct){
  if(code is not("PLAN_APPROVED" or "PLAN_REJECTED" or "PLAN_FUNDED" or "ALLOCATION_APPROVED" or "ALLOCATION_REJECTED" or "ENROLLMENT_LINKED" or "ENROLLMENT_REVOKED"))throw new ArgumentException("Organization notification.");
  var notice=new OrganizationNotice(Guid.NewGuid(),org,null,code,clock.UtcNow,resource);await Put(notice.Id,org,OrgNoticeKind,notice,ct);
 }
 private async Task<object> ReadOrganizationNotice(Guid actor,JsonElement input,CancellationToken ct){
  ExactFields(input,"organizationId","noticeId");var org=Id(input,"organizationId");await RequireOrganizationRosterManager(actor,org,ct);var id=Id(input,"noticeId");
  var row=await db.Documents.AsNoTracking().SingleOrDefaultAsync(d=>d.Kind==OrgNoticeKind&&d.OwnerId==org&&d.Id==id,ct)??throw new CommerceMissing();
  var n=JsonSerializer.Deserialize<OrganizationNotice>(row.Body);if(n is null||n.Id!=id||n.OrganizationId!=org)throw new CommerceMissing();
  var readId=OrgReadId(id,actor);var existing=await db.Documents.AsNoTracking().SingleOrDefaultAsync(d=>d.Id==readId,ct);
  if(existing is null){var read=new OrganizationNoticeRead(readId,org,id,actor,clock.UtcNow);await Put(readId,actor,OrgReadKind,read,ct);}
  else {var read=JsonSerializer.Deserialize<OrganizationNoticeRead>(existing.Body);if(existing.Kind!=OrgReadKind||existing.OwnerId!=actor||read is null||read.Id!=readId||read.OrganizationId!=org||read.NoticeId!=id||read.AccountId!=actor)throw new CommerceConflict("ORGANIZATION_NOTICE_INCONSISTENT");}
  return new{organizationId=org,noticeId=id,read=true};
 }
 private async Task<(int Open,int Unread)> OrganizationSupportCounts(Guid actor,Guid[] managed,CancellationToken ct){
  var open=await db.Documents.AsNoTracking().CountAsync(d=>d.Kind==OrgTicketKind&&managed.Contains(d.OwnerId)&&(EF.Functions.JsonContains(d.Body,"{\"State\":\"OPEN\"}")||EF.Functions.JsonContains(d.Body,"{\"State\":\"ANSWERED\"}")),ct);
  var total=await db.Documents.AsNoTracking().CountAsync(d=>d.Kind==OrgNoticeKind&&managed.Contains(d.OwnerId),ct);
  var read=0;foreach(var org in managed){var selector=JsonSerializer.Serialize(new{OrganizationId=org,AccountId=actor});read=checked(read+await db.Documents.AsNoTracking().CountAsync(d=>d.Kind==OrgReadKind&&d.OwnerId==actor&&EF.Functions.JsonContains(d.Body,selector),ct));}
  if(read>total)throw new CommerceConflict("ORGANIZATION_NOTICE_INCONSISTENT");
  return(open,total-read);
 }
 public async Task<object> OrganizationSupportWorkspaceAsync(Guid actor,Guid org,int page,CancellationToken ct){
  if(page is <1 or >10000)throw new ArgumentException("Page.");
  await using var tx=await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.RepeatableRead,ct);
  await RequireOrganizationRosterManager(actor,org,ct);var offset=(page-1)*20;
  var rows=await db.Documents.FromSqlInterpolated($@"SELECT * FROM commerce.documents WHERE ""Kind""='ORG_TICKET' AND ""OwnerId""={org} ORDER BY ""Body""->>'UpdatedAtUtc' DESC,""Id"" DESC LIMIT 20 OFFSET {offset}").AsNoTracking().ToListAsync(ct);
  var tickets=rows.Select(d=>{var t=JsonSerializer.Deserialize<OrganizationTicket>(d.Body);if(t is null||t.Id!=d.Id||t.OrganizationId!=org)throw new CommerceConflict("ORGANIZATION_TICKET_INCONSISTENT");return OrgTicketPublic(t);}).ToArray();
  var noticeRows=await db.Documents.FromSqlInterpolated($@"SELECT * FROM commerce.documents WHERE ""Kind""='ORG_NOTIFICATION' AND ""OwnerId""={org} ORDER BY ""Body""->>'CreatedAtUtc' DESC,""Id"" DESC LIMIT 20 OFFSET {offset}").AsNoTracking().ToListAsync(ct);
  var readIds=noticeRows.Select(d=>OrgReadId(d.Id,actor)).ToArray();
  var readSet=(await db.Documents.AsNoTracking().Where(d=>d.Kind==OrgReadKind&&d.OwnerId==actor&&readIds.Contains(d.Id)).Select(d=>d.Id).ToListAsync(ct)).ToHashSet();
  var notices=noticeRows.Select(d=>{var n=JsonSerializer.Deserialize<OrganizationNotice>(d.Body);if(n is null||n.Id!=d.Id||n.OrganizationId!=org||((n.Code is "TICKET_REPLY" or "TICKET_RESOLVED")?(n.TicketId is null||n.ResourceId!=null):(n.Code is not("PLAN_APPROVED" or "PLAN_REJECTED" or "PLAN_FUNDED" or "ALLOCATION_APPROVED" or "ALLOCATION_REJECTED" or "ENROLLMENT_LINKED" or "ENROLLMENT_REVOKED")||n.TicketId!=null||n.ResourceId is null)))throw new CommerceConflict("ORGANIZATION_NOTICE_INCONSISTENT");return new{id=n.Id,organizationId=org,ticketId=n.TicketId,resourceId=n.ResourceId,code=n.Code,createdAtUtc=n.CreatedAtUtc,read=readSet.Contains(OrgReadId(n.Id,actor))};}).ToArray();
  var counts=await OrganizationSupportCounts(actor,[org],ct);
  await tx.CommitAsync(ct);await RequireOrganizationRosterManager(actor,org,ct);
  return new{organizationId=org,page,pageSize=20,tickets,notices,openTickets=counts.Open,unreadNotifications=counts.Unread};
 }
 public async Task<object> OrganizationSupportQueueAsync(Guid actor,int page,CancellationToken ct){
  if(page is <1 or >10000)throw new ArgumentException("Page.");await Permission(actor,"SUPPORT",ct);var offset=(page-1)*20;
  await using var tx=await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.RepeatableRead,ct);
  var rows=await db.Documents.FromSqlInterpolated($@"SELECT * FROM commerce.documents WHERE ""Kind""='ORG_TICKET' ORDER BY CASE WHEN ""Body""->>'State'='OPEN' THEN 0 WHEN ""Body""->>'State'='ANSWERED' THEN 1 ELSE 2 END,""Body""->>'UpdatedAtUtc' DESC,""Id"" DESC LIMIT 20 OFFSET {offset}").AsNoTracking().ToListAsync(ct);
  var result=new List<object>();
  foreach(var row in rows){var t=JsonSerializer.Deserialize<OrganizationTicket>(row.Body);if(t is null||t.Id!=row.Id||t.OrganizationId!=row.OwnerId)throw new CommerceConflict("ORGANIZATION_TICKET_INCONSISTENT");var org=await Get<CommerceOrganization>(t.OrganizationId,"ORGANIZATION",ct);result.Add(new{ticket=OrgTicketPublic(t),organizationName=org.Name});}
  await tx.CommitAsync(ct);await Permission(actor,"SUPPORT",ct);return new{page,pageSize=20,items=result};
 }
 public async Task<object> OrganizationTicketMessagesAsync(Guid actor,Guid org,Guid ticket,int page,bool support,CancellationToken ct){
  if(page is <1 or >500)throw new ArgumentException("Page.");
  await using var tx=await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.RepeatableRead,ct);
  if(support)await Permission(actor,"SUPPORT",ct);else await RequireOrganizationRosterManager(actor,org,ct);
  var t=await OrganizationTicketExact(org,ticket,ct);var start=(page-1)*20+1;
  var take=Math.Min(20,Math.Max(0,t.MessageCount-start+1));var ids=Enumerable.Range(start,take).Select(i=>OrgMessageId(t.Id,i)).ToArray();
  var items=(await db.Documents.AsNoTracking().Where(d=>d.Kind==OrgMessageKind&&d.OwnerId==org&&ids.Contains(d.Id)).ToListAsync(ct)).Select(d=>JsonSerializer.Deserialize<OrganizationTicketMessage>(d.Body)!).OrderBy(m=>m.Sequence).ToArray();
  if(items.Length!=take||items.Where((m,i)=>m.Id!=ids[i]||m.OrganizationId!=org||m.TicketId!=ticket||m.Sequence!=start+i||m.Sender is not("ORGANIZATION" or "SUPPORT")).Any())throw new CommerceConflict("ORGANIZATION_TICKET_INCONSISTENT");
  await tx.CommitAsync(ct);if(support)await Permission(actor,"SUPPORT",ct);else await RequireOrganizationRosterManager(actor,org,ct);
  return new{organizationId=org,ticket=OrgTicketPublic(t),page,pageSize=20,items=items.Select(m=>new{id=m.Id,sequence=m.Sequence,sender=m.Sender,message=m.Message,createdAtUtc=m.CreatedAtUtc})};
 }
}
