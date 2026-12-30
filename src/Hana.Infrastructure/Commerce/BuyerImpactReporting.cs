using System.Globalization;
namespace Hana.Infrastructure.Commerce;

/// <summary>Actual recorded purchases and restricted-credit redemption, not donations
/// or impact attributed to unrelated customers. Only fully closed Persian calendar
/// months may be published. Snapshot is as of the publication time.</summary>
public static class BuyerImpactReporting
{
 public static (DateTimeOffset Start,DateTimeOffset End) Period(int year,int month)
 {
  if(year is <1300 or >1500||month is <1 or >12)throw new ArgumentException("Persian month.");
  var pc=new PersianCalendar();var zone=TimeZoneInfo.FindSystemTimeZoneById("Asia/Tehran");
  var start=pc.ToDateTime(year,month,1,0,0,0,0);
  var end=pc.ToDateTime(month==12?year+1:year,month==12?1:month+1,1,0,0,0,0);
  return(new DateTimeOffset(TimeZoneInfo.ConvertTimeToUtc(DateTime.SpecifyKind(start,DateTimeKind.Unspecified),zone)),
         new DateTimeOffset(TimeZoneInfo.ConvertTimeToUtc(DateTime.SpecifyKind(end,DateTimeKind.Unspecified),zone)));
 }
 public static MonthlyImpactReport Build(Guid id,int year,int month,DateTimeOffset now,IEnumerable<Order> orders,IReadOnlyDictionary<Guid,CreditGrant> grants,Guid publisher)
 {
  var (start,end)=Period(year,month);
  if(now<end)throw new CommerceConflict("REPORT_MONTH_NOT_CLOSED");
  long purchase=0,credit=0;int completed=0,supported=0;
  var households=new HashSet<Guid>();
  foreach(var order in orders.Where(o=>o.State=="COLLECTED"&&o.ReceivedAtUtc>=start&&o.ReceivedAtUtc<end))
  {
   long net=0,spent=0;
   foreach(var item in order.Items)
   {
    var gross=checked(item.UnitPriceRial*item.Quantity);
    if(item.Quantity<=0||item.RefundedQuantity<0||item.RefundedQuantity>item.Quantity||item.CashRial<0||item.CreditRial<0||checked(item.CashRial+item.CreditRial)!=gross)
     throw new CommerceConflict("REPORT_LEDGER_INCONSISTENT");
    net=checked(net+checked(item.UnitPriceRial*(item.Quantity-item.RefundedQuantity)));
    spent=checked(spent+item.CreditRial-checked((long)decimal.Floor((decimal)item.CreditRial*item.RefundedQuantity/item.Quantity)));
   }
   if(order.Items.Sum(i=>checked(i.UnitPriceRial*i.Quantity))!=order.TotalRial||order.Items.Sum(i=>i.CreditRial)!=order.CreditPaidRial||order.Items.Sum(i=>i.CashRial)!=order.CashPaidRial||spent<0||spent>net)
    throw new CommerceConflict("REPORT_LEDGER_INCONSISTENT");
   if(net==0)continue;
   completed=checked(completed+1);purchase=checked(purchase+net);
   if(spent==0)continue;
   if(order.CreditGrantId is not Guid grantId||!grants.TryGetValue(grantId,out var g)||g.AccountId!=order.BuyerId)
    throw new CommerceConflict("REPORT_LEDGER_INCONSISTENT");
   if(CreditLedgerAccounts.Kind(g.FundKind)!=CreditLedgerAccounts.Kind(order.CreditFundKind))throw new CommerceConflict("REPORT_LEDGER_INCONSISTENT");
   if(g.FundKind=="WELFARE")continue; // employee benefits are not social support
   supported=checked(supported+1);credit=checked(credit+spent);
   if(g.HouseholdKey is Guid household&&household!=Guid.Empty)households.Add(household);
  }
  return new(id,year,month,start,end,now,completed,purchase,supported,credit,households.Count,publisher);
 }
}
