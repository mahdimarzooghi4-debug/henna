using System.Text.Json;
using Microsoft.EntityFrameworkCore;

namespace Hana.Infrastructure.Commerce;

public sealed partial class CommerceService
{
 private async Task<object> DecideQualityIncident(Guid actor,Incident incident,string decision,string reason,CancellationToken ct)
 {
  // Existing damaged/missing policies remain unchanged; urgent quality cases
  // require an actual support grant, not the administrator's inherited grant.
  await RequireRestrictionSupport(actor,ct);
  if(incident.BuyerId==actor||incident.SellerId==actor)throw new CommerceForbidden();
  if(decision=="REJECT")
  {
   var rejected=incident with{State="REJECTED"};await Put(rejected.Id,rejected.BuyerId,"INCIDENT",rejected,ct);
   QueueCustomerSmsIntent("SUPPORT_OUTCOME",rejected.Id,rejected.BuyerId);return new{incident=rejected,reason};
  }
  if(decision!="APPROVE")throw new ArgumentException("Decision.");
  var order=await Get<Order>(incident.OrderId,"ORDER",ct);
  if(order.BuyerId!=incident.BuyerId||order.SellerId!=incident.SellerId||order.State!="COLLECTED")throw new CommerceConflict("QUALITY_INCIDENT_INVALID");
  var item=order.Items.Single(t=>t.Id==incident.OrderItemId);
  if(incident.Quantity>item.Quantity-item.RefundedQuantity)throw new CommerceConflict("REFUND_LIMIT_EXCEEDED");
  await RequireQualityUnsettled(order.Id,ct);
  var next=incident with{State="AWAITING_REPLACEMENT",ApprovedAtUtc=clock.UtcNow,ReturnDueAtUtc=clock.UtcNow.AddHours(1)};
  await Put(next.Id,next.BuyerId,"INCIDENT",next,ct);
  await CreateUrgentQualityCase(actor,next,reason,ct);
  await Notify(next.SellerId,"SELLER_QUALITY_REPLACEMENT_REQUIRED",next.Id,ct);
  await Notify(next.BuyerId,"QUALITY_REPLACEMENT_PENDING",next.Id,ct);
  QueueCustomerSmsIntent("SUPPORT_OUTCOME",next.Id,next.BuyerId);
  return new{incident=next,reason};
 }
 private async Task RequireQualityUnsettled(Guid orderId,CancellationToken ct)
 {
  var selector=JsonSerializer.Serialize(new{OrderId=orderId});
  if(await db.Documents.AsNoTracking().AnyAsync(d=>d.Kind=="SETTLEMENT"&&EF.Functions.JsonContains(d.Body,selector),ct))
   throw new CommerceConflict("SETTLEMENT_ALREADY_PREPARED");
 }
 private async Task<object> RecordQualityReplacement(Guid actor,JsonElement input,CancellationToken ct)
 {
  await Seller(actor,ct);ExactFields(input,"incidentId","evidenceReference");
  var incident=await Get<Incident>(Id(input,"incidentId"),"INCIDENT",ct);
  if(incident.SellerId!=actor)throw new CommerceForbidden();
  if(!QualityIncident(incident.Type)||incident.State!="AWAITING_REPLACEMENT"||incident.ReturnDueAtUtc is null||incident.ReturnDueAtUtc<clock.UtcNow||incident.ReplacementOfferedAtUtc!=null||incident.FirstContactAtUtc is null||incident.DoorVisitAtUtc is null)
   throw new CommerceConflict("QUALITY_REPLACEMENT_STATE_INVALID");
  var evidence=LeadText(input,"evidenceReference",240);
  var changed=incident with{ReplacementOfferedAtUtc=clock.UtcNow,ReplacementEvidenceReference=evidence};
  await Put(changed.Id,changed.BuyerId,"INCIDENT",changed,ct);
  await Notify(changed.BuyerId,"QUALITY_REPLACEMENT_REPORTED",changed.Id,ct);
  return new{incident=changed,evidence};
 }
 private async Task<object> ConfirmQualityReplacement(Guid actor,JsonElement input,bool support,CancellationToken ct)
 {
  if(support){await RequireRestrictionSupport(actor,ct);ExactFields(input,"incidentId","reason");}
  else ExactFields(input,"incidentId");
  var incident=await Get<Incident>(Id(input,"incidentId"),"INCIDENT",ct);
  if(support?(actor==incident.SellerId||actor==incident.BuyerId):incident.BuyerId!=actor)throw new CommerceForbidden();
  if(!QualityIncident(incident.Type)||incident.State!="AWAITING_REPLACEMENT"||incident.ReplacementOfferedAtUtc is null||incident.ReturnDueAtUtc is null||incident.ReplacementOfferedAtUtc>incident.ReturnDueAtUtc||string.IsNullOrWhiteSpace(incident.ReplacementEvidenceReference))
   throw new CommerceConflict("QUALITY_REPLACEMENT_STATE_INVALID");
  if(support)LeadText(input,"reason",1000);
  await RequireQualityUnsettled(incident.OrderId,ct);
  // Confirmation attests both collection and delivery of a safe replacement;
  // seller evidence alone never settles the case.
  var changed=incident with{State="RESOLVED",ReplacementConfirmedAtUtc=clock.UtcNow,CollectedAtUtc=clock.UtcNow,PenaltyApplied=false};
  await Put(changed.Id,changed.BuyerId,"INCIDENT",changed,ct);
  await Notify(changed.BuyerId,"QUALITY_REPLACEMENT_COMPLETED",changed.Id,ct);
  return changed;
 }
 private async Task<object> ResolveQualityFailure(Guid actor,JsonElement input,CancellationToken ct)
 {
  await RequireRestrictionSupport(actor,ct);ExactFields(input,"incidentId","reason");
  var incident=await Get<Incident>(Id(input,"incidentId"),"INCIDENT",ct);
  if(actor==incident.SellerId||actor==incident.BuyerId)throw new CommerceForbidden();
  if(!QualityIncident(incident.Type)||incident.State!="AWAITING_REPLACEMENT"||incident.ReturnDueAtUtc is null||clock.UtcNow<=incident.ReturnDueAtUtc||incident.ReplacementConfirmedAtUtc!=null||incident.RefundRial!=0)
   throw new CommerceConflict("QUALITY_REPLACEMENT_DEADLINE_NOT_MET");
  LeadText(input,"reason",1000);
  await RequireQualityUnsettled(incident.OrderId,ct);
  var order=await Get<Order>(incident.OrderId,"ORDER",ct);
  if(order.BuyerId!=incident.BuyerId||order.SellerId!=incident.SellerId)throw new CommerceConflict("QUALITY_INCIDENT_INVALID");
  var item=order.Items.Single(t=>t.Id==incident.OrderItemId);
  if(incident.Quantity>item.Quantity-item.RefundedQuantity)throw new CommerceConflict("REFUND_LIMIT_EXCEEDED");
  // Same cumulative fractional refund as approved damaged/missing cases,
  // but no additional penalty for this replacement-first workflow.
  var credit=checked((long)(decimal.Floor((decimal)item.CreditRial*(item.RefundedQuantity+incident.Quantity)/item.Quantity)-decimal.Floor((decimal)item.CreditRial*item.RefundedQuantity/item.Quantity)));
  var net=checked(item.CashRial+item.CreditRial);var gross=checked(item.UnitPriceRial*item.Quantity);
  if(item.CashRial<0||item.CreditRial<0||net>gross)throw new CommerceConflict("REFUND_LIMIT_EXCEEDED");
  var cash=net==gross?checked(item.UnitPriceRial*incident.Quantity-credit):checked((long)(decimal.Floor((decimal)item.CashRial*(item.RefundedQuantity+incident.Quantity)/item.Quantity)-decimal.Floor((decimal)item.CashRial*item.RefundedQuantity/item.Quantity)));
  await Refund(order,cash,credit,ct);
  var items=order.Items.Select(t=>t.Id==item.Id?t with{RefundedQuantity=t.RefundedQuantity+incident.Quantity}:t).ToList();
  var updated=order with{Items=items,RefundState=items.All(t=>t.RefundedQuantity==t.Quantity)?"REFUNDED":"PARTIAL",Version=checked(order.Version+1)};
  await Put(updated.Id,updated.BuyerId,"ORDER",updated,ct);
  var changed=incident with{State="RESOLVED",RefundRial=checked(cash+credit),PenaltyApplied=false};
  await Put(changed.Id,changed.BuyerId,"INCIDENT",changed,ct);
  await Notify(changed.BuyerId,"QUALITY_REFUND_COMPLETED",changed.Id,ct);
  QueueCustomerSmsIntent("SUPPORT_OUTCOME",changed.Id,changed.BuyerId);
  return changed;
 }
}
