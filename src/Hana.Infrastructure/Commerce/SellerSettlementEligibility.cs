namespace Hana.Infrastructure.Commerce;

/// <summary>Conservative preparation gate shared by seller reporting and finance commands.
/// This is current internal eligibility, not proof of midnight eligibility or a bank receipt.</summary>
public static class SellerSettlementEligibility
{
 public const string DeliveryEvidenceMissing="DELIVERY_EVIDENCE_MISSING";
 public const string AwaitingIssueWindow="AWAITING_ISSUE_WINDOW";
 public const string IncidentHold="INCIDENT_HOLD";
 public const string AwaitingDailyCycle="AWAITING_DAILY_CYCLE";
 public const string FeeUnconfigured="FEE_UNCONFIGURED";
 public const string AwaitingPreparation="AWAITING_PREPARATION";
 public const string ReceiptEvidenceMissing="RECEIPT_EVIDENCE_MISSING";
 public const string Ineligible="INELIGIBLE";

 public static string Assess(Order order,IReadOnlyCollection<Incident> incidents,bool feeConfigured,DateTimeOffset now)
 {
  if(order.State!="COLLECTED")return Ineligible;
  if(order.ReceivedAtUtc is not { } received||received>now)return ReceiptEvidenceMissing;
  // ADR-007: delivered orders cannot be financially ready without an approved
  // quote/charge, accounting split and reconciliation evidence. Current
  // marketplace only writes pickup orders. Never assume a zero courier charge.
  if(order.FulfillmentMode!="PICKUP")return DeliveryEvidenceMissing;
  if(received.AddHours(1)>=now)return AwaitingIssueWindow;
  if(incidents.Any(i=>i.OrderId==order.Id&&(i.State=="UNDER_REVIEW"||i.State=="AWAITING_REPLACEMENT"||i.State=="AWAITING_RETURN"&&!i.PenaltyApplied)))return IncidentHold;
  var iran=TimeZoneInfo.FindSystemTimeZoneById("Asia/Tehran");
  var localDay=DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(now,iran).DateTime);
  if(DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(received,iran).DateTime)>=localDay)return AwaitingDailyCycle;
  if(!feeConfigured)return FeeUnconfigured;
  return AwaitingPreparation;
 }
}
