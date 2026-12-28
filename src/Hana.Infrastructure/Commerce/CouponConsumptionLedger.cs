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

public static class CouponConsumptionLedger
{
    internal const string ApprovedQuoteKind="COUPON_APPROVED_QUOTE";
    internal const string ConsumptionKind="COUPON_CONSUMPTION";

    /// <summary>
    /// Called only within the future authorized placement transaction, after
    /// writing the exact quote, order, and internal payment journal. A rollback
    /// removes both placement and consumption. No cancellation restoration exists.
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
            return used; // Exact replay stays consumed even after cancellation/expiry.
        }
        if(now>=approved.ExpiresAtUtc)throw new CommerceConflict("COUPON_EXPIRED");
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
           !Posted("HOUSEHOLD_CREDIT:"+o.CreditGrantId,"ORDER_CREDIT:"+o.Id,o.CreditPaidRial,"SUPPORT"))
            throw new CommerceConflict("COUPON_PLACEMENT_UNVERIFIED");
        var usedCoupon=new ConsumedCoupon(approved.CouponInstanceId,approved.Id,approved.IssuerId,
            approved.BuyerId,approved.SellerId,approved.QuoteId,o.Id,approved.DiscountRial,now);
        db.Documents.Add(new CommerceDocument{Id=approved.CouponInstanceId,OwnerId=approved.BuyerId,
            Kind=ConsumptionKind,Body=JsonSerializer.Serialize(usedCoupon),Revision=1});
        await db.SaveChangesAsync(ct);
        return usedCoupon;
    }
}
