using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;

namespace Hana.Infrastructure.Commerce;

public sealed partial class CommerceService
{
 private const int TicketPageSize=20;
 private static bool TicketResolved(SupportTicket ticket)=>ticket.State=="RESOLVED"||ticket.OutcomeSmsQueuedAtUtc is not null;
 private static string TicketState(SupportTicket ticket)=>TicketResolved(ticket)?"RESOLVED":ticket.State;

 // Stable, ticket-scoped IDs for immutable message ordinals. Legacy initial/reply
 // IDs are the same before and after the first materialization. Unknown historical
 // reply timestamps stay null; they are not invented from the ticket's opening time.
 private static Guid TicketMessageId(Guid ticketId,int sequence) {
  var bytes=SHA256.HashData(Encoding.UTF8.GetBytes($"hana-ticket-message:{ticketId:D}:{sequence.ToString(CultureInfo.InvariantCulture)}"))[..16];
  bytes[7]=(byte)((bytes[7]&0x0f)|0x40);bytes[8]=(byte)((bytes[8]&0x3f)|0x80);
  return new Guid(bytes);
 }
 private static List<SupportTicketMessage> LegacyTicketMessages(SupportTicket ticket) {
  var items=new List<SupportTicketMessage>{new(TicketMessageId(ticket.Id,1),ticket.Id,1,"BUYER",ticket.Message,ticket.CreatedAtUtc)};
  if(ticket.Reply is not null)items.Add(new(TicketMessageId(ticket.Id,2),ticket.Id,2,"SUPPORT",ticket.Reply,null));
  return items;
 }
 private async Task<SupportTicket> TicketForThread(Guid actor,Guid id,bool support,CancellationToken ct) {
  if(support)await Permission(actor,"SUPPORT",ct);
  var query=TicketDb.Documents.AsNoTracking().Where(d=>d.Id==id&&d.Kind=="TICKET");
  if(!support)query=query.Where(d=>d.OwnerId==actor);
  var doc=await query.SingleOrDefaultAsync(ct)??throw new CommerceMissing();
  var ticket=JsonSerializer.Deserialize<SupportTicket>(doc.Body)??throw new CommerceMissing();
  if(ticket.Id!=id||ticket.AccountId!=doc.OwnerId)throw new CommerceMissing();
  return ticket;
 }
 private async Task<SupportTicket> AppendTicketMessage(SupportTicket ticket,string sender,string message,CancellationToken ct) {
  // ExecuteAsync serializes writes across API processes, including legacy migration
  // and receipt replay. Never mutate a message or overwrite historical content.
  if(ticket.ThreadMessageCount==0){
   var legacy=LegacyTicketMessages(ticket);
   foreach(var old in legacy)await InsertTicketMessage(ticket.AccountId,old,ct);
   ticket=ticket with{ThreadMessageCount=legacy.Count};
  }
  var sequence=checked(ticket.ThreadMessageCount+1);
  await InsertTicketMessage(ticket.AccountId,new(TicketMessageId(ticket.Id,sequence),ticket.Id,sequence,sender,message,TicketNow),ct);
  return ticket with{ThreadMessageCount=sequence};
 }
 private async Task InsertTicketMessage(Guid owner,SupportTicketMessage message,CancellationToken ct){
  if(await TicketDb.Documents.AnyAsync(d=>d.Id==message.Id,ct))throw new CommerceConflict("TICKET_THREAD_CHANGED");
  TicketDb.Documents.Add(new(){Id=message.Id,OwnerId=owner,Kind="TICKET_MESSAGE",Body=JsonSerializer.Serialize(message),Revision=1});
 }
 private async Task<object> FollowupTicket(Guid actor,JsonElement input,CancellationToken ct){
  var ticket=await TicketForThread(actor,Id(input,"ticketId"),false,ct);
  if(TicketResolved(ticket))throw new CommerceConflict("TICKET_OUTCOME_ALREADY_RECORDED");
  if(ticket.OrderId is Guid orderId)await BuyerOrderShippingAsync(actor,orderId,ct);
  if(input.EnumerateObject().Any(p=>p.Name is not("ticketId" or "message")))throw new ArgumentException("Unexpected follow-up input.");
  ticket=await AppendTicketMessage(ticket,"BUYER",Text(input,"message",2000),ct);
  ticket=ticket with{State="OPEN",CatalogReviewState=ticket.CatalogReviewState=="CORRECTION"?"PENDING":ticket.CatalogReviewState};
  await Put(ticket.Id,ticket.AccountId,"TICKET",ticket,ct);
  return ticket;
 }
 public async Task<object> TicketThreadAsync(Guid actor,Guid ticketId,Guid? cursor,bool support,CancellationToken ct){
  var ticket=await TicketForThread(actor,ticketId,support,ct);
  var legacy=ticket.ThreadMessageCount==0?LegacyTicketMessages(ticket):null;
  var count=legacy?.Count??ticket.ThreadMessageCount;
  var start=1;
  if(cursor is Guid c){
   if(c==Guid.Empty)throw new CommerceMissing();
   SupportTicketMessage? previous;
   if(legacy is not null)previous=legacy.SingleOrDefault(m=>m.Id==c);
   else {
    var doc=await TicketDb.Documents.AsNoTracking().SingleOrDefaultAsync(d=>d.Id==c&&d.Kind=="TICKET_MESSAGE"&&d.OwnerId==ticket.AccountId,ct);
    previous=doc is null?null:JsonSerializer.Deserialize<SupportTicketMessage>(doc.Body);
   }
   if(previous is null||previous.Id!=c||previous.TicketId!=ticket.Id||previous.Sequence<1||previous.Sequence>count||TicketMessageId(ticket.Id,previous.Sequence)!=c)throw new CommerceMissing();
   start=checked(previous.Sequence+1);
  }
  var take=Math.Min(TicketPageSize,Math.Max(0,count-start+1));
  var sequences=Enumerable.Range(start,take).ToArray();
  var ids=sequences.Select(i=>TicketMessageId(ticket.Id,i)).ToArray();
  List<SupportTicketMessage> items;
  if(legacy is not null)items=legacy.Where(x=>ids.Contains(x.Id)).ToList();
  else {
   var rows=await TicketDb.Documents.AsNoTracking().Where(d=>d.Kind=="TICKET_MESSAGE"&&d.OwnerId==ticket.AccountId&&ids.Contains(d.Id)).ToListAsync(ct);
   items=rows.Select(d=>JsonSerializer.Deserialize<SupportTicketMessage>(d.Body)!).OrderBy(m=>m.Sequence).ToList();
  }
  if(items.Count!=take||items.Where((m,i)=>m.TicketId!=ticket.Id||m.Sequence!=sequences[i]||m.Id!=ids[i]||m.Sender is not("BUYER" or "SUPPORT")).Any())throw new CommerceConflict("TICKET_THREAD_CHANGED");
  // Check authorization again before returning content. The cursor is an opaque
  // message ID, never a global offset, and never authorizes other ticket access.
  if(support)await Permission(actor,"SUPPORT",ct);
  return new{ticketId=ticket.Id,state=TicketState(ticket),items=items.Select(m=>new{id=m.Id,sender=m.Sender,message=m.Message,createdAtUtc=m.CreatedAtUtc}),nextCursor=take>0&&start+take<=count?(Guid?)items[^1].Id:null};
 }
}
