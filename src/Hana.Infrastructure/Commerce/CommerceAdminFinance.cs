using System.Data;
using System.Globalization;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Hana.Infrastructure.Identity;

namespace Hana.Infrastructure.Commerce;

public sealed partial class CommerceService
{
 private const int FinanceReportLimit=20000;
 private static readonly string[] FinancePayoutStates=["AWAITING_VERIFIED_BANK_DESTINATION","AWAITING_BANK_RECONCILIATION","FINANCE_REVIEW_REQUIRED","CONFIRMED_RECONCILED","NO_BANK_TRANSFER_REQUIRED"];
 private static readonly string[] FinanceCaseStates=["REFUNDED","FINANCE_REVIEW_PENDING","OWNERSHIP_VERIFICATION_PENDING","CANCELLED"];
 private static void FinancePage(int page){if(page is <1 or >10000)throw new ArgumentException("Page.");}
 private static string FinanceReference(Guid id)=>id.ToString("N")[..8].ToUpperInvariant();
 private static string FinanceSearch(string? text){var value=RosterDigits(AdminOrgSearch(text)).ToLowerInvariant().Replace("-","");if(value.Length>32||value.Any(c=>!(c is >='0' and <='9' or >='a' and <='f')))throw new ArgumentException("Reference.");return value;}
 private static DateTimeOffset TehranStart(DateTime day){var tz=TimeZoneInfo.FindSystemTimeZoneById("Asia/Tehran");return new DateTimeOffset(TimeZoneInfo.ConvertTimeToUtc(DateTime.SpecifyKind(day.Date,DateTimeKind.Unspecified),tz),TimeSpan.Zero);}
 private static bool FinanceInRange(DateTimeOffset value,DateTimeOffset start,DateTimeOffset end)=>value>=start&&value<end;
 private static T FinanceDocument<T>(CommerceDocument row) where T:class=>JsonSerializer.Deserialize<T>(row.Body)??throw new CommerceConflict("FINANCE_DOCUMENT_INCONSISTENT");
 private static void FinanceLimit(int count,int limit=FinanceReportLimit){if(count>limit)throw new CommerceConflict("FINANCE_REPORT_CAPACITY");}
 private async Task<string?> FinanceSellerName(Guid seller,CancellationToken ct)
 {var s=await sellers.RegistrationDrafts.AsNoTracking().SingleOrDefaultAsync(s=>s.AccountId==seller,ct);return s?.StoreName??s?.BusinessName;}
 private static object FinancePayoutRow(SellerDailyPayout b,string? sellerName)
 {
  if(!FinancePayoutStates.Contains(b.BankStatus)||b.GrossRial<0||b.RefundRial<0||b.PenaltyRial<0||b.FixedFeeRial<0||b.NetRial<0||b.RefundRial>b.GrossRial||
    checked(b.GrossRial-b.RefundRial-b.PenaltyRial-b.FixedFeeRial)!=b.NetRial||b.Lines.Count==0||
    b.Lines.Select(x=>x.SettlementId).Distinct().Count()!=b.Lines.Count||b.Lines.Select(x=>x.OrderId).Distinct().Count()!=b.Lines.Count||
    b.Lines.Sum(x=>x.GrossRial)!=b.GrossRial||b.Lines.Sum(x=>x.RefundRial)!=b.RefundRial||b.Lines.Sum(x=>x.PenaltyRial)!=b.PenaltyRial||
    b.Lines.Sum(x=>x.FixedFeeRial)!=b.FixedFeeRial||b.Lines.Sum(x=>x.NetRial)!=b.NetRial||
    (b.BankStatus=="CONFIRMED_RECONCILED")!=b.BankConfirmedAtUtc.HasValue)throw new CommerceConflict("PAYOUT_SNAPSHOT_INVALID");
  return new{payoutId=b.Id,sellerName,b.BusinessDate,b.PreparedAtUtc,b.GrossRial,b.RefundRial,b.PenaltyRial,b.FixedFeeRial,b.NetRial,invoiceCount=b.Lines.Count,b.BankStatus,b.BankConfirmedAtUtc};
 }
 private static void ValidateFinanceSettlement(CommerceDocument row,Settlement s){
  if(s.Id!=row.Id||s.SellerId!=row.OwnerId||s.GrossRial<0||s.RefundRial<0||s.RefundRial>s.GrossRial||s.PenaltyRial<0||s.FixedFeeRial<0||s.HennaSpecialDifferenceRial<0||s.HennaSpecialDifferenceRial>s.GrossRial||
     checked(s.GrossRial-s.RefundRial-s.PenaltyRial-s.FixedFeeRial)!=s.NetRial||
     s.State!=(s.NetRial<0||s.HennaSpecialDifferenceRial>0?"FINANCE_REVIEW_REQUIRED":"READY_FOR_BANK_TRANSFER"))throw new CommerceConflict("FINANCE_SETTLEMENT_INCONSISTENT");
 }
 private async Task RequireSpecialSettlementEvidence(Settlement settlement,CancellationToken ct)
 {
  var reservations=await SpecialReservationsForOrder(settlement.OrderId,ct);
  var payables=await VerifiedSpecialPayables(reservations,ct);
  if(reservations.Length==0||payables.Length!=reservations.Length||
     payables.Any(p=>p.SellerId!=settlement.SellerId||p.PreparedAtUtc>settlement.CreatedAtUtc)||
     payables.Sum(p=>p.AmountRial)!=settlement.HennaSpecialDifferenceRial)
   throw new CommerceConflict("FINANCE_SETTLEMENT_INCONSISTENT");
 }
 private sealed record FinanceRefundAmounts(long Cash,long Support,long Welfare,DateTimeOffset LastAtUtc){public long Total=>checked(Cash+Support+Welfare);}
 // Read the actual append-only credit/cash refund postings, never infer the
 // split from the requested amount or from a status string.
 private static FinanceRefundAmounts FinanceRefunds(Order order,IReadOnlyCollection<CommerceJournal> postings)
 {
  long cash=0,support=0,welfare=0;var last=default(DateTimeOffset);
  foreach(var p in postings){
   using var json=JsonDocument.Parse(p.Body);var x=json.RootElement;
   var debit=x.GetProperty("debitAccount").GetString();var credit=x.GetProperty("creditAccount").GetString();
   var fund=x.GetProperty("fundKind").GetString();var amount=x.GetProperty("amountRial").GetInt64();
   if(p.ResourceId!=order.Id||p.Event!="MONEY_TRANSFER"||x.GetProperty("currency").GetString()!="IRR"||amount<=0)throw new CommerceConflict("FINANCE_REFUND_INCONSISTENT");
   if(debit=="ORDER_CASH:"+order.Id&&credit=="BUYER_CASH:"+order.BuyerId&&fund=="CASH")cash=checked(cash+amount);
   else if(order.CreditGrantId.HasValue&&debit==CreditLedgerAccounts.Order(order.Id,order.CreditFundKind)&&credit==CreditLedgerAccounts.Grant(order.CreditGrantId,order.CreditFundKind)&&fund==CreditLedgerAccounts.Kind(order.CreditFundKind))
   {if(fund=="SUPPORT")support=checked(support+amount);else if(fund=="WELFARE")welfare=checked(welfare+amount);else throw new CommerceConflict("FINANCE_REFUND_INCONSISTENT");}
   else throw new CommerceConflict("FINANCE_REFUND_INCONSISTENT");
   if(p.CreatedAtUtc>last)last=p.CreatedAtUtc;
  }
  if(cash>order.CashPaidRial||checked(support+welfare)>order.CreditPaidRial)throw new CommerceConflict("FINANCE_REFUND_INCONSISTENT");
  return new(cash,support,welfare,last);
 }
 private IQueryable<CommerceJournal> FinanceRefundQuery(Guid? orderId,DateTimeOffset? start,DateTimeOffset? end)
 {
  // The journal's debit account denotes an actual transfer out of order funds.
  // Order funding and wallet holds never match these prefixes.
  return db.Journal.FromSqlInterpolated($"""
    SELECT * FROM commerce.journal WHERE "Event"='MONEY_TRANSFER'
      AND ("Body"->>'debitAccount' LIKE 'ORDER_CASH:%' OR "Body"->>'debitAccount' LIKE 'ORDER_CREDIT:%' OR "Body"->>'debitAccount' LIKE 'ORDER_WELFARE:%')
      AND ({orderId}::uuid IS NULL OR "ResourceId"={orderId})
      AND ({start}::timestamptz IS NULL OR "CreatedAtUtc">={start}) AND ({end}::timestamptz IS NULL OR "CreatedAtUtc"<{end})
    """).AsNoTracking();
 }
 public async Task<object> FinanceOverviewAsync(Guid actor,int days,CancellationToken ct)
 {
  await Permission(actor,"FINANCE",ct);if(days is not(1 or 7 or 30))throw new ArgumentException("Reporting range.");
  var now=clock.UtcNow;var local=TimeZoneInfo.ConvertTime(now,TimeZoneInfo.FindSystemTimeZoneById("Asia/Tehran")).Date;
  var start=TehranStart(local.AddDays(1-days));var end=now.AddTicks(10);
  await using var tx=await db.Database.BeginTransactionAsync(IsolationLevel.RepeatableRead,ct);
  var invoices=await db.Documents.FromSqlInterpolated($"""
    SELECT * FROM commerce.documents WHERE "Kind"={PurchaseInvoiceKind} AND ("Body"->>'IssuedAtUtc')::timestamptz >= {start} AND ("Body"->>'IssuedAtUtc')::timestamptz < {end}
    LIMIT {FinanceReportLimit+1}
    """).AsNoTracking().ToListAsync(ct);FinanceLimit(invoices.Count);
  long gross=0;var invoiceOrders=new HashSet<Guid>();
  foreach(var row in invoices){var v=FinanceDocument<PurchaseInvoice>(row);if(v.Id!=row.Id||v.BuyerId!=row.OwnerId||v.TotalRial<=0||checked(v.CashPaidRial+v.CreditPaidRial)!=v.TotalRial||!invoiceOrders.Add(v.OrderId))throw new CommerceConflict("INVOICE_INCONSISTENT");gross=checked(gross+v.TotalRial);}
  var settlements=await db.Documents.FromSqlInterpolated($"""
    SELECT * FROM commerce.documents WHERE "Kind"='SETTLEMENT' AND ("Body"->>'CreatedAtUtc')::timestamptz >= {start} AND ("Body"->>'CreatedAtUtc')::timestamptz < {end}
    LIMIT {FinanceReportLimit+1}
    """).AsNoTracking().ToListAsync(ct);FinanceLimit(settlements.Count);
  long fee=0,sellerNet=0,hennaSpecialPayable=0,specialReviewNet=0;var settledOrders=new HashSet<Guid>();
  foreach(var row in settlements){var v=FinanceDocument<Settlement>(row);ValidateFinanceSettlement(row,v);if(!settledOrders.Add(v.OrderId))throw new CommerceConflict("FINANCE_SETTLEMENT_INCONSISTENT");fee=checked(fee+v.FixedFeeRial);sellerNet=checked(sellerNet+v.NetRial);
   if(v.HennaSpecialDifferenceRial>0){await RequireSpecialSettlementEvidence(v,ct);hennaSpecialPayable=checked(hennaSpecialPayable+v.HennaSpecialDifferenceRial);specialReviewNet=checked(specialReviewNet+v.NetRial);}}
  var journal=await FinanceRefundQuery(null,start,end).Take(FinanceReportLimit+1).ToListAsync(ct);FinanceLimit(journal.Count);
  long refunds=0;foreach(var group in journal.GroupBy(x=>x.ResourceId)){var order=await AdminOrder(group.Key,ct);refunds=checked(refunds+FinanceRefunds(order,group.ToArray()).Total);}
  // Prepared amounts are outstanding internally prepared batches during the
  // selected period. A confirmation dated in the period may refer to an older batch.
  var proofRows=await db.Documents.FromSqlInterpolated($"""
    SELECT * FROM commerce.documents WHERE "Kind"={SellerPayoutAttemptPolicy.ConfirmationKind} AND ("Body"->>'RecordedAtUtc')::timestamptz >= {start} AND ("Body"->>'RecordedAtUtc')::timestamptz < {end}
    LIMIT {FinanceReportLimit+1}
    """).AsNoTracking().ToListAsync(ct);FinanceLimit(proofRows.Count);
  var proofIds=proofRows.Select(r=>FinanceDocument<SellerPayoutConfirmation>(r).PayoutId).Distinct().ToArray();
  var batches=await db.Documents.FromSqlInterpolated($"""
   SELECT * FROM commerce.documents WHERE "Kind"={SellerDailyPayoutEngine.Kind} AND (("Body"->>'PreparedAtUtc')::timestamptz >= {start} AND ("Body"->>'PreparedAtUtc')::timestamptz < {end} OR "Id"=ANY({proofIds}))
   LIMIT 2001
   """).AsNoTracking().ToListAsync(ct);FinanceLimit(batches.Count,2000);
  long pending=0,confirmed=0;foreach(var row in batches){var b=await ProjectSellerPayoutAsync(row,ct);_ = FinancePayoutRow(b,null);if(b.BankStatus=="CONFIRMED_RECONCILED"&&b.BankConfirmedAtUtc is DateTimeOffset paid&&FinanceInRange(paid,start,end))confirmed=checked(confirmed+b.NetRial);
   if(FinanceInRange(b.PreparedAtUtc,start,end)&&b.BankStatus is "AWAITING_VERIFIED_BANK_DESTINATION" or "AWAITING_BANK_RECONCILIATION")pending=checked(pending+b.NetRial);}
  var (recognized,collected,reserved)=await HanaFeeRecords(ct);var charity=HanaFeeAllocation.Balance(recognized,collected,reserved);
  var eligible=recognized.Where(x=>settlements.Any(row=>row.Id==x.SettlementId)).ToArray();
  await tx.CommitAsync(ct);await Permission(actor,"FINANCE",ct);
  return new{days,startUtc=start,endUtc=now,grossRial=gross,recordedFeeRial=fee,preparedSellerNetRial=sellerNet,hennaSpecialPayableRial=hennaSpecialPayable,hennaSpecialReviewNetRial=specialReviewNet,refundRial=refunds,preparedAwaitingBankRial=pending,confirmedBankRial=confirmed,bankTransferAvailable=false,operatingFeeRial=eligible.Sum(x=>x.OperatingRial),charityRecognizedRial=eligible.Sum(x=>x.CharityRial),charityCollectedRial=charity.CollectedRial,charityReservedRial=charity.ReservedRial,charityAvailableRial=charity.AvailableRial};
 }
 public async Task<object> FinancePayoutsAsync(Guid actor,int page,string? sellerSearch,string? businessDate,string state,CancellationToken ct)
 {
  await Permission(actor,"FINANCE",ct);FinancePage(page);if(state!="ALL"&&!FinancePayoutStates.Contains(state))throw new ArgumentException("State.");
  var date=businessDate??"";if(date.Length>0&&!DateOnly.TryParseExact(date,"yyyy-MM-dd",CultureInfo.InvariantCulture,DateTimeStyles.None,out _))throw new ArgumentException("Date.");
  var term=AdminOrgSearch(sellerSearch);var sellerIds=Array.Empty<Guid>();
  if(term.Length>0){var like="%"+term.Replace("\\","\\\\").Replace("%","\\%").Replace("_","\\_")+"%";
   sellerIds=await sellers.RegistrationDrafts.AsNoTracking().Where(s=>EF.Functions.ILike(s.StoreName,like,"\\")||EF.Functions.ILike(s.BusinessName??"",like,"\\")).Select(s=>s.AccountId).Take(10001).ToArrayAsync(ct);FinanceLimit(sellerIds.Length,10000);}
  await using var tx=await db.Database.BeginTransactionAsync(IsolationLevel.RepeatableRead,ct);
  var rows=await db.Documents.FromSqlInterpolated($"""
   SELECT * FROM commerce.documents WHERE "Kind"={SellerDailyPayoutEngine.Kind} AND ({date}='' OR "Body"->>'BusinessDate'={date}) AND ({term}='' OR "OwnerId"=ANY({sellerIds}))
   ORDER BY "Body"->>'BusinessDate' DESC,"Id" LIMIT 2001
   """).AsNoTracking().ToListAsync(ct);FinanceLimit(rows.Count,2000);
  var result=new List<object>();var offset=(page-1)*20;var matching=0;
  foreach(var row in rows){var b=await ProjectSellerPayoutAsync(row,ct);if(state!="ALL"&&b.BankStatus!=state)continue;if(matching++<offset)continue;if(result.Count==20)break;result.Add(FinancePayoutRow(b,await FinanceSellerName(b.SellerId,ct)));}
  await tx.CommitAsync(ct);await Permission(actor,"FINANCE",ct);return new{items=result,page,pageSize=20};
 }
 public async Task<object> FinanceUnbatchedReviewAsync(Guid actor,int page,CancellationToken ct)
 {
  await Permission(actor,"FINANCE",ct);FinancePage(page);await using var tx=await db.Database.BeginTransactionAsync(IsolationLevel.RepeatableRead,ct);
  var rows=await db.Documents.FromSqlInterpolated($"""
   SELECT * FROM commerce.documents WHERE "Kind"='SETTLEMENT' AND "Body"->>'State'='FINANCE_REVIEW_REQUIRED'
   ORDER BY ("Body"->>'CreatedAtUtc')::timestamptz DESC,"Id" LIMIT 20 OFFSET {(page-1)*20}
   """).AsNoTracking().ToListAsync(ct);
  var items=new List<object>();foreach(var row in rows){var s=FinanceDocument<Settlement>(row);ValidateFinanceSettlement(row,s);var order=await AdminOrder(s.OrderId,ct);if(order.SellerId!=s.SellerId)throw new CommerceConflict("FINANCE_SETTLEMENT_INCONSISTENT");var invoice=await AdminOrderInvoiceSnapshot(order,ct);
   if(s.HennaSpecialDifferenceRial>0)await RequireSpecialSettlementEvidence(s,ct);
   items.Add(new{orderId=s.OrderId,orderReference=FinanceReference(s.OrderId),sellerName=invoice?.Seller?.StoreName??invoice?.SellerName??await FinanceSellerName(s.SellerId,ct),invoiceNumber=invoice?.Number,s.GrossRial,s.RefundRial,s.PenaltyRial,s.FixedFeeRial,s.NetRial,s.State,s.HennaSpecialDifferenceRial,reviewReason=s.HennaSpecialDifferenceRial>0?"HENNA_SPECIAL_COMMERCIAL_RECONCILIATION":"NEGATIVE_NET"});}
  await tx.CommitAsync(ct);await Permission(actor,"FINANCE",ct);return new{items,page,pageSize=20};
 }
 public async Task<object> FinancePayoutDetailAsync(Guid actor,Guid id,int page,CancellationToken ct)
 {
  await Permission(actor,"FINANCE",ct);FinancePage(page);await using var tx=await db.Database.BeginTransactionAsync(IsolationLevel.RepeatableRead,ct);
  var row=await db.Documents.AsNoTracking().SingleOrDefaultAsync(d=>d.Id==id&&d.Kind==SellerDailyPayoutEngine.Kind,ct)??throw new CommerceMissing();
  var b=await ProjectSellerPayoutAsync(row,ct);var summary=FinancePayoutRow(b,await FinanceSellerName(b.SellerId,ct));var lines=new List<object>();
  foreach(var l in b.Lines.Skip((page-1)*20).Take(20)){
   var sr=await db.Documents.AsNoTracking().SingleOrDefaultAsync(d=>d.Id==l.SettlementId&&d.Kind=="SETTLEMENT",ct)??throw new CommerceConflict("FINANCE_SETTLEMENT_INCONSISTENT");
   var s=FinanceDocument<Settlement>(sr);ValidateFinanceSettlement(sr,s);
   if(s.HennaSpecialDifferenceRial!=0||s.State!="READY_FOR_BANK_TRANSFER"||s.OrderId!=l.OrderId||s.SellerId!=b.SellerId||s.GrossRial!=l.GrossRial||s.RefundRial!=l.RefundRial||s.PenaltyRial!=l.PenaltyRial||s.FixedFeeRial!=l.FixedFeeRial||s.NetRial!=l.NetRial||s.FeeVersion!=l.FeeVersion)throw new CommerceConflict("FINANCE_SETTLEMENT_INCONSISTENT");
   var order=await AdminOrder(l.OrderId,ct);if(order.SellerId!=b.SellerId)throw new CommerceConflict("FINANCE_SETTLEMENT_INCONSISTENT");
   var invoice=await AdminOrderInvoiceSnapshot(order,ct);
   lines.Add(new{l.OrderId,orderReference=FinanceReference(l.OrderId),invoiceNumber=invoice?.Number,l.GrossRial,l.RefundRial,l.PenaltyRial,l.FixedFeeRial,l.NetRial,l.FeeVersion});
  }
  await tx.CommitAsync(ct);await Permission(actor,"FINANCE",ct);return new{batch=summary,items=lines,page,pageSize=20};
 }
 private async Task<(Order Order,FinanceRefundAmounts Refund,PurchaseInvoice? Invoice)> FinanceRefundOrder(Guid id,CancellationToken ct){
  var order=await AdminOrder(id,ct);var postings=await FinanceRefundQuery(id,null,null).Take(10001).ToListAsync(ct);FinanceLimit(postings.Count,10000);
  if(postings.Count==0)throw new CommerceMissing();var refund=FinanceRefunds(order,postings);return(order,refund,await AdminOrderInvoiceSnapshot(order,ct));
 }
 private static void ValidateWithdrawal(CommerceDocument row,Withdrawal w){
  if(w.Id!=row.Id||w.BuyerId!=row.OwnerId||w.AmountRial<=0||w.State is not("FINANCE_REVIEW_PENDING" or "OWNERSHIP_VERIFICATION_PENDING" or "CANCELLED")||w.DueAtUtc<w.RequestedAtUtc||
    (w.VerifiedDestinationId.HasValue&&(w.IbanLastFour is null||w.IbanLastFour.Length!=4||!w.IbanLastFour.All(char.IsAsciiDigit)||!w.OwnershipVerifiedAtUtc.HasValue)))throw new CommerceConflict("FINANCE_WITHDRAWAL_INCONSISTENT");
 }
 public async Task<object> FinanceCaseListAsync(Guid actor,int page,string? search,string kind,string state,CancellationToken ct)
 {
  await Permission(actor,"FINANCE",ct);FinancePage(page);
  var term=FinanceSearch(search);if(kind is not("ALL" or "WITHDRAWAL" or "REFUND")||state!="ALL"&&!FinanceCaseStates.Contains(state))throw new ArgumentException("Filters.");
  await using var tx=await db.Database.BeginTransactionAsync(IsolationLevel.RepeatableRead,ct);
  // Filter and paginate the union before fetching private details. Refunds
  // use one row per exact order, not one row per source or incident.
  var selected=await db.Database.SqlQuery<FinanceCaseIndex>($"""
   WITH finance_cases AS (
    SELECT "Id" AS "Id",'WITHDRAWAL' AS "Kind","Body"->>'State' AS "State",("Body"->>'RequestedAtUtc')::timestamptz AS "At" FROM commerce.documents WHERE "Kind"='WITHDRAWAL'
    UNION ALL
    SELECT "ResourceId" AS "Id",'REFUND' AS "Kind",'REFUNDED' AS "State",MAX("CreatedAtUtc") AS "At" FROM commerce.journal
      WHERE "Event"='MONEY_TRANSFER' AND ("Body"->>'debitAccount' LIKE 'ORDER_CASH:%' OR "Body"->>'debitAccount' LIKE 'ORDER_CREDIT:%' OR "Body"->>'debitAccount' LIKE 'ORDER_WELFARE:%') GROUP BY "ResourceId"
   )
   SELECT "Id","Kind","State","At" FROM finance_cases WHERE ({kind}='ALL' OR "Kind"={kind}) AND ({state}='ALL' OR "State"={state}) AND replace("Id"::text,'-','') LIKE {term+"%"}
   ORDER BY "At" DESC,"Id","Kind" LIMIT 20 OFFSET {(page-1)*20}
   """).ToListAsync(ct);
  var result=new List<object>();
  foreach(var item in selected){
   if(item.Kind=="REFUND"){var (o,r,invoice)=await FinanceRefundOrder(item.Id,ct);result.Add(new{caseId=o.Id,caseReference=FinanceReference(o.Id),kind="REFUND",buyerName=invoice?.BuyerName??await StaffAccountName(o.BuyerId,ct),amountRial=r.Total,state="REFUNDED",atUtc=r.LastAtUtc});}
   else{var row=await db.Documents.AsNoTracking().SingleAsync(d=>d.Kind=="WITHDRAWAL"&&d.Id==item.Id,ct);var w=FinanceDocument<Withdrawal>(row);ValidateWithdrawal(row,w);result.Add(new{caseId=w.Id,caseReference=FinanceReference(w.Id),kind="WITHDRAWAL",buyerName=await StaffAccountName(w.BuyerId,ct),amountRial=w.AmountRial,state=w.State,atUtc=w.RequestedAtUtc});}
  }
  await tx.CommitAsync(ct);await Permission(actor,"FINANCE",ct);return new{items=result,page,pageSize=20};
 }
 private sealed class FinanceCaseIndex{public Guid Id{get;set;}public string Kind{get;set;}="";public string State{get;set;}="";public DateTimeOffset At{get;set;}}
 public async Task<object> FinanceWithdrawalDetailAsync(Guid actor,Guid id,CancellationToken ct)
 {
  await Permission(actor,"FINANCE",ct);var row=await db.Documents.AsNoTracking().SingleOrDefaultAsync(d=>d.Kind=="WITHDRAWAL"&&d.Id==id,ct)??throw new CommerceMissing();
  var w=FinanceDocument<Withdrawal>(row);ValidateWithdrawal(row,w);var buyer=await StaffAccountName(w.BuyerId,ct);await Permission(actor,"FINANCE",ct);
  return new{caseId=w.Id,caseReference=FinanceReference(w.Id),buyerName=buyer,w.AmountRial,w.State,w.RequestedAtUtc,w.DueAtUtc,w.SlaEscalated,ibanLastFour=w.VerifiedDestinationId.HasValue?w.IbanLastFour:null,ownershipVerifiedAtUtc=w.VerifiedDestinationId.HasValue?w.OwnershipVerifiedAtUtc:null,bankConfirmed=false};
 }
 public async Task<object> FinanceRefundDetailAsync(Guid actor,Guid id,CancellationToken ct)
 {
  await Permission(actor,"FINANCE",ct);await using var tx=await db.Database.BeginTransactionAsync(IsolationLevel.RepeatableRead,ct);
  var (order,refund,invoice)=await FinanceRefundOrder(id,ct);var sel=JsonSerializer.Serialize(new{OrderId=id});
  var settlements=await db.Documents.AsNoTracking().Where(d=>d.Kind=="SETTLEMENT"&&EF.Functions.JsonContains(d.Body,sel)).Take(2).ToListAsync(ct);
  if(settlements.Count>1)throw new CommerceConflict("FINANCE_SETTLEMENT_INCONSISTENT");
  Settlement? settlement=null;if(settlements.Count==1){settlement=FinanceDocument<Settlement>(settlements[0]);ValidateFinanceSettlement(settlements[0],settlement);if(settlement.SellerId!=order.SellerId||settlement.OrderId!=id)throw new CommerceConflict("FINANCE_SETTLEMENT_INCONSISTENT");}
  var cases=await db.Documents.AsNoTracking().Where(d=>d.Kind=="INCIDENT"&&EF.Functions.JsonContains(d.Body,sel)).Take(1001).ToListAsync(ct);FinanceLimit(cases.Count,1000);
  var incidents=cases.Select(r=>{var i=FinanceDocument<Incident>(r);if(i.Id!=r.Id||i.OrderId!=id||i.BuyerId!=order.BuyerId||i.SellerId!=order.SellerId||i.RefundRial<0)throw new CommerceConflict("FINANCE_REFUND_INCONSISTENT");return i;}).Where(i=>i.RefundRial>0).ToArray();
  var coupons=await db.Documents.AsNoTracking().Where(d=>d.Kind==CouponConsumptionLedger.ConsumptionKind&&EF.Functions.JsonContains(d.Body,sel)).Take(2).ToListAsync(ct);
  var restorations=await db.Documents.AsNoTracking().Where(d=>d.Kind==CouponConsumptionLedger.RestorationKind&&EF.Functions.JsonContains(d.Body,sel)).Take(2).ToListAsync(ct);
  if(coupons.Count>1||restorations.Count>1||restorations.Count>coupons.Count)throw new CommerceConflict("FINANCE_COUPON_INCONSISTENT");
  var coupon="NONE";if(coupons.Count==1){var c=FinanceDocument<ConsumedCoupon>(coupons[0]);if(c.OrderId!=id||c.BuyerId!=order.BuyerId||c.SellerId!=order.SellerId||coupons[0].OwnerId!=order.BuyerId)throw new CommerceConflict("FINANCE_COUPON_INCONSISTENT");coupon="CONSUMED";if(restorations.Count==1){var r=FinanceDocument<RestoredCoupon>(restorations[0]);if(r.OrderId!=id||r.BuyerId!=c.BuyerId||r.SellerId!=c.SellerId||r.OriginalCouponInstanceId!=c.CouponInstanceId||restorations[0].OwnerId!=order.BuyerId||order.CancelledBy!="SELLER")throw new CommerceConflict("FINANCE_COUPON_INCONSISTENT");coupon="RESTORATION_RECORDED";}}
  var reason=order.CancelledBy=="SELLER"?"SELLER_CANCELLED":order.CancelledBy=="BUYER"?"BUYER_CANCELLED":order.DeliveryResolution!=null?"DELIVERY_RESOLUTION":"ITEM_REFUND";
  var buyerName=invoice?.BuyerName??await StaffAccountName(order.BuyerId,ct);var sellerName=invoice?.Seller?.StoreName??invoice?.SellerName??await FinanceSellerName(order.SellerId,ct);
  await tx.CommitAsync(ct);await Permission(actor,"FINANCE",ct);
  return new{orderId=id,caseReference=FinanceReference(id),orderReference=FinanceReference(id),buyerName,sellerName,reason,incidentTypes=incidents.Select(i=>i.Type).Distinct().ToArray(),refundRial=refund.Total,cashRial=refund.Cash,supportRial=refund.Support,welfareRial=refund.Welfare,refundedAtUtc=refund.LastAtUtc,couponState=coupon,
   settlementState=settlement is null?"NOT_PREPARED":settlement.RefundRial==refund.Total?"REFUND_RECORDED":"REVIEW_REQUIRED",settlementRefundRial=settlement?.RefundRial,settlementOtherDeductionsRial=settlement?.PenaltyRial,invoiceNumber=invoice?.Number};
 }
 public async Task<object> FinancePolicyReadAsync(Guid actor,CancellationToken ct)
 {
  await Admin(actor,ct);var fee=await Owned<FeePolicy>(Guid.Empty,"FEE",ct);PurchaseInvoiceIssuer? issuer=null;try{issuer=await RequireInvoiceIssuerAsync(ct);}catch(CommerceConflict){}
  await Admin(actor,ct);return new{fee=fee==null?null:new{fee.Version,fee.FixedInvoiceFeeRial,fee.ApprovalReference},issuer=issuer==null?null:new{issuer.LegalName,stampConfigured=issuer.StampPngBase64!=null}};
 }
}
