using System.Text.Json;
using Microsoft.EntityFrameworkCore;

namespace Hana.Infrastructure.Commerce;

/// <summary>
/// Private, issuer-neutral placement checkpoint. No public registration, code
/// issuance, runtime DI or authority producer is installed: the issuer funding
/// and seller settlement agreement is an explicit prerequisite.
/// </summary>
public sealed record ApprovedCouponQuote(
    Guid Id,Guid CouponInstanceId,Guid IssuerId,Guid BuyerId,Guid SellerId,Guid QuoteId,
    long DiscountRial,Guid[] EligibleProductIds,string FundingApprovalReference,
    DateTimeOffset ExpiresAtUtc);
public sealed record ConsumedCoupon(
    Guid CouponInstanceId,Guid ApprovedQuoteId,Guid IssuerId,Guid BuyerId,Guid SellerId,
    Guid QuoteId,Guid OrderId,long DiscountRial,DateTimeOffset ConsumedAtUtc);

/// <summary>Compensating issuer-neutral entitlement; the original consumption is immutable.
/// The provider/issuer must bind any new approved quote to ReplacementCouponInstanceId.</summary>
public sealed record RestoredCoupon(Guid OriginalCouponInstanceId,Guid ReplacementCouponInstanceId,
    Guid ApprovedQuoteId,Guid IssuerId,Guid BuyerId,Guid SellerId,Guid OrderId,Guid CancellationCommandId,
    long DiscountRial,Guid[] EligibleProductIds,string FundingApprovalReference,DateTimeOffset ExpiresAtUtc,
    DateTimeOffset RestoredAtUtc);

public static class CouponConsumptionLedger
{
    internal const string ApprovedQuoteKind="COUPON_APPROVED_QUOTE";
    internal const string ConsumptionKind="COUPON_CONSUMPTION";
    internal const string RestorationKind="COUPON_RESTORATION";

    /// <summary>
    /// Called only within the future authorized placement transaction, after
    /// writing the exact quote, order, and internal payment journal. A rollback
    /// removes both placement and consumption. Only seller cancellation can append a replacement entitlement.
    /// </summary>
    public static async Task<ConsumedCoupon> RecordSuccessfulPlacementAsync(
        HanaCommerceDbContext db,Guid approvedQuoteId,Guid orderId,DateTimeOffset now,
        CancellationToken ct=default)
    {
        if(db.Database.CurrentTransaction is null)
            throw new InvalidOperationException("Coupon consumption requires placement transaction.");
        // Same lock as CommerceService. Database PK also rejects concurrent duplicate instance IDs.
        await db.Database.ExecuteSqlRawAsync("SELECT pg_advisory_xact_lock(48710261004)",ct);
        var source=await db.Documents.SingleOrDefaultAsync(d=>d.Id==approvedQuoteId&&d.Kind==ApprovedQuoteKind,ct)
            ??throw new CommerceConflict("COUPON_AUTHORITY_REQUIRED");
        var approved=JsonSerializer.Deserialize<ApprovedCouponQuote>(source.Body)
            ??throw new CommerceConflict("COUPON_AUTHORITY_REQUIRED");
        if(approved.Id!=source.Id||source.OwnerId!=approved.BuyerId||approved.IssuerId==Guid.Empty||
           approved.QuoteId==Guid.Empty||approved.CouponInstanceId==Guid.Empty||
           approved.BuyerId==Guid.Empty||approved.SellerId==Guid.Empty||
           string.IsNullOrWhiteSpace(approved.FundingApprovalReference)||
           approved.DiscountRial<=0||approved.EligibleProductIds.Length==0)
            throw new CommerceConflict("COUPON_AUTHORITY_REQUIRED");
        var prior=await db.Documents.SingleOrDefaultAsync(d=>d.Id==approved.CouponInstanceId,ct);
        if(prior is not null)
        {
            if(prior.Kind!=ConsumptionKind||prior.OwnerId!=approved.BuyerId)
                throw new CommerceConflict("COUPON_ALREADY_CONSUMED");
            var used=JsonSerializer.Deserialize<ConsumedCoupon>(prior.Body);
            if(used is null||used.ApprovedQuoteId!=approvedQuoteId||used.OrderId!=orderId||
               used.QuoteId!=approved.QuoteId||used.IssuerId!=approved.IssuerId||
               used.SellerId!=approved.SellerId||used.BuyerId!=approved.BuyerId||
               used.CouponInstanceId!=approved.CouponInstanceId||used.DiscountRial!=approved.DiscountRial)
                throw new CommerceConflict("COUPON_ALREADY_CONSUMED");
            return used; // Original instance stays consumed even after cancellation/expiry.
        }
        if(now>=approved.ExpiresAtUtc)throw new CommerceConflict("COUPON_EXPIRED");
        var replacementFilter=JsonSerializer.Serialize(new{ReplacementCouponInstanceId=approved.CouponInstanceId});
        var restorations=await db.Documents.AsNoTracking().Where(d=>d.Kind==RestorationKind&&EF.Functions.JsonContains(d.Body,replacementFilter)).Take(2).ToListAsync(ct);
        if(restorations.Count>0) {
            var restored=restorations.Count==1?JsonSerializer.Deserialize<RestoredCoupon>(restorations[0].Body):null;
            if(restored is null||restorations[0].OwnerId!=approved.BuyerId||restored.BuyerId!=approved.BuyerId||
               restored.SellerId!=approved.SellerId||restored.IssuerId!=approved.IssuerId||
               restored.FundingApprovalReference!=approved.FundingApprovalReference||approved.DiscountRial>restored.DiscountRial||
               approved.EligibleProductIds.Any(id=>!restored.EligibleProductIds.Contains(id))||approved.ExpiresAtUtc>restored.ExpiresAtUtc||now>=restored.ExpiresAtUtc)
                throw new CommerceConflict("COUPON_RESTORATION_UNVERIFIED");
        }

        var quoteRecord=await db.Documents.SingleOrDefaultAsync(d=>d.Kind=="QUOTE"&&d.Id==approved.QuoteId&&d.OwnerId==approved.BuyerId,ct);
        var orderRecord=await db.Documents.SingleOrDefaultAsync(d=>d.Kind=="ORDER"&&d.Id==orderId&&d.OwnerId==approved.BuyerId,ct);
        var q=quoteRecord is null?null:JsonSerializer.Deserialize<Quote>(quoteRecord.Body);
        var o=orderRecord is null?null:JsonSerializer.Deserialize<Order>(orderRecord.Body);
        if(q is null||o is null||!q.Used||q.Id!=approved.QuoteId||o.Id!=orderId||
           q.BuyerId!=approved.BuyerId||o.BuyerId!=approved.BuyerId||
           q.SellerId!=approved.SellerId||o.SellerId!=approved.SellerId||
           o.State!="PAID"||o.RefundState!="NONE"||o.CreatedAtUtc!=now||q.ExpiresAtUtc<=now||
           o.CashPaidRial<0||o.CreditPaidRial<0||o.TotalRial<0||o.CreditPaidRial>0&&o.CreditGrantId is null||
           o.Items.Count!=q.Items.Count||o.Items.Count==0||
           (decimal)o.TotalRial+approved.DiscountRial!=q.ItemsTotalRial||
           (decimal)o.CashPaidRial+o.CreditPaidRial!=o.TotalRial)
            throw new CommerceConflict("COUPON_PLACEMENT_UNVERIFIED");
        var expected=BuyerCouponAllocation.Allocate(q.Items.Select(x=>new BuyerCouponAllocation.EligibleLine(
            x.OfferId,checked(x.UnitPriceRial*x.Quantity),approved.EligibleProductIds.Contains(x.ProductId))).ToArray(),
            approved.DiscountRial);
        foreach(var line in q.Items)
        {
            var paid=o.Items.SingleOrDefault(x=>x.OfferId==line.OfferId);
            var allocation=expected.Single(x=>x.Id==line.OfferId);
            if(paid is null||paid.ProductId!=line.ProductId||paid.UnitPriceRial!=line.UnitPriceRial||
               paid.Quantity!=line.Quantity||paid.RefundedQuantity!=0||paid.CreditRial<0||paid.CashRial<0||
               (decimal)paid.CreditRial+paid.CashRial!=allocation.GrossRial-allocation.DiscountRial)
                throw new CommerceConflict("COUPON_PLACEMENT_UNVERIFIED");
        }
        if(o.Items.Sum(x=>x.CashRial)!=o.CashPaidRial||o.Items.Sum(x=>x.CreditRial)!=o.CreditPaidRial)
            throw new CommerceConflict("COUPON_PLACEMENT_UNVERIFIED");
        // Quote.Used and a similar paid basket are not sufficient. Require the exact
        // persisted placement command, its durable response receipt and original
        // result; these are all written inside the same CommerceService transaction.
        var selector=JsonSerializer.Serialize(new{input=new{quoteId=q.Id},result=new{Id=o.Id}});
        var placements=await db.Journal.AsNoTracking().Where(j=>j.ActorId==o.BuyerId&&j.Event=="PLACE_ORDER"&&
            EF.Functions.JsonContains(j.Body,selector)).Take(2).ToListAsync(ct);
        if(placements.Count!=1||placements[0].CommandId==Guid.Empty||
           placements[0].ResourceId!=placements[0].CommandId)
            throw new CommerceConflict("COUPON_PLACEMENT_UNVERIFIED");
        var placement=placements[0];
        var placementResult=JsonSerializer.Deserialize<JsonElement>(placement.Body).GetProperty("result");
        var receipt=await db.Receipts.AsNoTracking().SingleOrDefaultAsync(r=>r.ActorId==o.BuyerId&&r.CommandId==placement.CommandId,ct);
        if(receipt is null||!JsonElement.DeepEquals(placementResult,JsonSerializer.Deserialize<JsonElement>(receipt.ResultJson))||
           !JsonElement.DeepEquals(placementResult,JsonSerializer.Deserialize<JsonElement>(orderRecord!.Body)))
            throw new CommerceConflict("COUPON_PLACEMENT_UNVERIFIED");
        var money=await db.Journal.AsNoTracking().Where(j=>j.ResourceId==o.Id&&j.Event=="MONEY_TRANSFER").ToListAsync(ct);
        bool Posted(string debit,string credit,long expectedAmount,string fundKind){
            var matching=money.Select(j=>JsonSerializer.Deserialize<JsonElement>(j.Body))
                .Where(j=>j.GetProperty("debitAccount").GetString()==debit&&j.GetProperty("creditAccount").GetString()==credit&&
                    j.GetProperty("fundKind").GetString()==fundKind&&j.GetProperty("currency").GetString()=="IRR").ToArray();
            return expectedAmount==0?matching.Length==0:matching.Length==1&&matching[0].GetProperty("amountRial").GetInt64()==expectedAmount;
        }
        if(money.Any(j=>j.ActorId!=o.BuyerId||j.CommandId!=placement.CommandId)||
           money.Count!=(o.CashPaidRial>0?1:0)+(o.CreditPaidRial>0?1:0)||
           !Posted("BUYER_CASH:"+o.BuyerId,"ORDER_CASH:"+o.Id,o.CashPaidRial,"CASH")||
           !Posted(CreditLedgerAccounts.Grant(o.CreditGrantId,o.CreditFundKind),CreditLedgerAccounts.Order(o.Id,o.CreditFundKind),o.CreditPaidRial,CreditLedgerAccounts.Kind(o.CreditFundKind)))
            throw new CommerceConflict("COUPON_PLACEMENT_UNVERIFIED");
        var usedCoupon=new ConsumedCoupon(approved.CouponInstanceId,approved.Id,approved.IssuerId,
            approved.BuyerId,approved.SellerId,approved.QuoteId,o.Id,approved.DiscountRial,now);
        db.Documents.Add(new CommerceDocument{Id=approved.CouponInstanceId,OwnerId=approved.BuyerId,
            Kind=ConsumptionKind,Body=JsonSerializer.Serialize(usedCoupon),Revision=1});
        await db.SaveChangesAsync(ct);
        return usedCoupon;
    }
    internal static bool HasExactTransfer(IReadOnlyCollection<CommerceJournal> transfers,string debit,string credit,long expectedAmount,string fundKind)
    {
        var matching=transfers.Select(j=>JsonSerializer.Deserialize<JsonElement>(j.Body))
            .Where(j=>j.GetProperty("debitAccount").GetString()==debit&&j.GetProperty("creditAccount").GetString()==credit&&
                j.GetProperty("fundKind").GetString()==fundKind&&j.GetProperty("currency").GetString()=="IRR").ToArray();
        return expectedAmount==0?matching.Length==0:matching.Length==1&&matching[0].GetProperty("amountRial").GetInt64()==expectedAmount;
    }

    /// <summary>After the authorized seller cancellation receipt and full internal refund
    /// have been persisted in the same transaction, append one replacement entitlement.
    /// No public coupon issuance/activation or provider claim is made.</summary>
    public static async Task<RestoredCoupon?> RecordSellerCancellationAsync(HanaCommerceDbContext db,Guid sellerId,Guid commandId,Guid orderId,DateTimeOffset now,CancellationToken ct=default)
    {
        if(db.Database.CurrentTransaction is null)throw new InvalidOperationException("Coupon restoration requires cancellation transaction.");
        await db.Database.ExecuteSqlRawAsync("SELECT pg_advisory_xact_lock(48710261004)",ct);
        var selector=JsonSerializer.Serialize(new{OrderId=orderId});
        var consumptions=await db.Documents.AsNoTracking().Where(d=>d.Kind==ConsumptionKind&&EF.Functions.JsonContains(d.Body,selector)).Take(2).ToListAsync(ct);
        if(consumptions.Count==0)return null;
        if(consumptions.Count!=1)throw new CommerceConflict("COUPON_RESTORATION_UNVERIFIED");
        var consumed=JsonSerializer.Deserialize<ConsumedCoupon>(consumptions[0].Body);
        if(consumed is null||consumed.OrderId!=orderId||consumed.SellerId!=sellerId||consumptions[0].Id!=consumed.CouponInstanceId||consumptions[0].OwnerId!=consumed.BuyerId)
            throw new CommerceConflict("COUPON_RESTORATION_UNVERIFIED");
        var approvalRecord=await db.Documents.AsNoTracking().SingleOrDefaultAsync(d=>d.Id==consumed.ApprovedQuoteId&&d.Kind==ApprovedQuoteKind&&d.OwnerId==consumed.BuyerId,ct);
        var approved=approvalRecord is null?null:JsonSerializer.Deserialize<ApprovedCouponQuote>(approvalRecord.Body);
        if(approved is null||approved.Id!=consumed.ApprovedQuoteId||approved.CouponInstanceId!=consumed.CouponInstanceId||
           approved.BuyerId!=consumed.BuyerId||approved.SellerId!=sellerId||approved.IssuerId!=consumed.IssuerId||
           approved.QuoteId!=consumed.QuoteId||approved.DiscountRial!=consumed.DiscountRial||approved.DiscountRial<=0||
           string.IsNullOrWhiteSpace(approved.FundingApprovalReference)||approved.EligibleProductIds.Length==0)
            throw new CommerceConflict("COUPON_RESTORATION_UNVERIFIED");
        var orderRecord=await db.Documents.AsNoTracking().SingleOrDefaultAsync(d=>d.Id==orderId&&d.Kind=="ORDER"&&d.OwnerId==consumed.BuyerId,ct);
        var order=orderRecord is null?null:JsonSerializer.Deserialize<Order>(orderRecord.Body);
        if(order is null||order.Id!=orderId||order.BuyerId!=consumed.BuyerId||order.SellerId!=sellerId||order.State!="CANCELLED"||order.CancelledBy!="SELLER"||
           order.CancellationReason is not("STORE_CLOSED" or "STOCK_UNAVAILABLE" or "TECHNICAL_ISSUE" or "OTHER")||order.RefundState!="REFUNDED"||
           order.FulfillmentMode!="PICKUP"||order.HandoffAtUtc!=null||order.ReceivedAtUtc!=null||order.Items.Any(i=>i.RefundedQuantity!=0)||
           order.CreatedAtUtc!=consumed.ConsumedAtUtc||order.CashPaidRial<0||order.CreditPaidRial<0||(decimal)order.CashPaidRial+order.CreditPaidRial!=order.TotalRial)
            throw new CommerceConflict("COUPON_RESTORATION_UNVERIFIED");
        var cancellation=await db.Journal.AsNoTracking().Where(j=>j.Event=="SELLER_ORDER_STATE"&&j.ActorId==sellerId&&j.CommandId==commandId&&j.ResourceId==commandId).Take(2).ToListAsync(ct);
        var receipt=await db.Receipts.AsNoTracking().SingleOrDefaultAsync(r=>r.ActorId==sellerId&&r.CommandId==commandId,ct);
        if(cancellation.Count!=1||receipt is null)throw new CommerceConflict("COUPON_RESTORATION_UNVERIFIED");
        var audit=JsonSerializer.Deserialize<JsonElement>(cancellation[0].Body);
        if(!JsonElement.DeepEquals(audit.GetProperty("result"),JsonSerializer.Deserialize<JsonElement>(receipt.ResultJson))||
           !JsonElement.DeepEquals(audit.GetProperty("result"),JsonSerializer.Deserialize<JsonElement>(orderRecord!.Body))||
           audit.GetProperty("input").GetProperty("orderId").GetGuid()!=orderId||audit.GetProperty("input").GetProperty("state").GetString()!="CANCELLED")
            throw new CommerceConflict("COUPON_RESTORATION_UNVERIFIED");
        var refund=await db.Journal.AsNoTracking().Where(j=>j.ResourceId==orderId&&j.Event=="MONEY_TRANSFER"&&j.ActorId==sellerId&&j.CommandId==commandId).ToListAsync(ct);
        if(refund.Count!=(order.CashPaidRial>0?1:0)+(order.CreditPaidRial>0?1:0)||
           !HasExactTransfer(refund,"ORDER_CASH:"+order.Id,"BUYER_CASH:"+order.BuyerId,order.CashPaidRial,"CASH")||
           !HasExactTransfer(refund,CreditLedgerAccounts.Order(order.Id,order.CreditFundKind),CreditLedgerAccounts.Grant(order.CreditGrantId,order.CreditFundKind),order.CreditPaidRial,CreditLedgerAccounts.Kind(order.CreditFundKind)))
            throw new CommerceConflict("COUPON_RESTORATION_UNVERIFIED");
        var previousFilter=JsonSerializer.Serialize(new{OriginalCouponInstanceId=consumed.CouponInstanceId});
        var existing=await db.Documents.AsNoTracking().Where(d=>d.Kind==RestorationKind&&EF.Functions.JsonContains(d.Body,previousFilter)).Take(2).ToListAsync(ct);
        if(existing.Count>0){
            var prior=existing.Count==1?JsonSerializer.Deserialize<RestoredCoupon>(existing[0].Body):null;
            if(prior is null||prior.CancellationCommandId!=commandId||prior.OrderId!=orderId||prior.BuyerId!=order.BuyerId||prior.SellerId!=sellerId)
                throw new CommerceConflict("COUPON_RESTORATION_UNVERIFIED");
            return prior;
        }
        // Never extend expired issuer authority or invent funding. The cancellation/refund
        // still succeeds when the original entitlement has already expired.
        if(now>=approved.ExpiresAtUtc)return null;
        var restored=new RestoredCoupon(consumed.CouponInstanceId,Guid.NewGuid(),approved.Id,approved.IssuerId,
            approved.BuyerId,approved.SellerId,orderId,commandId,approved.DiscountRial,approved.EligibleProductIds,
            approved.FundingApprovalReference,approved.ExpiresAtUtc,now);
        db.Documents.Add(new CommerceDocument{Id=Guid.NewGuid(),OwnerId=order.BuyerId,Kind=RestorationKind,Body=JsonSerializer.Serialize(restored),Revision=1});
        await db.SaveChangesAsync(ct);
        return restored;
    }
}
