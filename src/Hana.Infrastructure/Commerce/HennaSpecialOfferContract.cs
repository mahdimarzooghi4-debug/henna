using System.Text.Json;
using Microsoft.EntityFrameworkCore;

namespace Hana.Infrastructure.Commerce;

/// <summary>Commercial item-price agreement, entirely separate from supportive/charity funding.
/// These are approved commercial terms, not a public discount, funded balance or settlement payment.</summary>
internal sealed record HennaSpecialOfferTerm(Guid OfferId,Guid SellerId,string SellerName,
    Guid ProductId,string ProductName,int OfferVersion,long RegularUnitPriceRial,
    long BuyerUnitPriceRial,int QuantityCap)
{
    internal long UnitDifferenceRial=>checked(RegularUnitPriceRial-BuyerUnitPriceRial);
}

internal sealed record HennaSpecialOfferPlanVersion(Guid Id,Guid PlanId,int Version,string State,
    string Name,DateTimeOffset StartUtc,DateTimeOffset EndUtc,long BudgetRial,
    HennaSpecialOfferTerm[] Terms,string? ApprovalReference,Guid? ApprovedBy,
    DateTimeOffset? ApprovedAtUtc,Guid UpdatedBy,DateTimeOffset UpdatedAtUtc);

internal sealed record HennaSpecialOfferOrderLine(Guid OrderItemId,Guid OfferId,Guid ProductId,
    int OfferVersion,int Quantity,long RegularUnitPriceRial,long BuyerUnitPriceRial,long HennaDifferenceRial);
internal sealed record HennaSpecialOfferReservation(Guid Id,Guid PlanId,Guid PlanVersionId,int PlanVersion,
    Guid OrderId,Guid QuoteId,Guid BuyerId,Guid SellerId,HennaSpecialOfferOrderLine[] Lines,
    long AmountRial,DateTimeOffset ReservedAtUtc,Guid? FundingEvidenceId=null);
internal sealed record HennaSpecialOfferPayable(Guid Id,Guid ReservationId,Guid PlanId,Guid PlanVersionId,
    Guid OrderId,Guid SellerId,long AmountRial,DateTimeOffset ReceivedAtUtc,DateTimeOffset PreparedAtUtc);

internal static class HennaSpecialOfferContract
{
    internal const string PlanKind="HENNA_SPECIAL_PLAN_VERSION";
    internal const string ReservationKind="HENNA_SPECIAL_RESERVATION";
    internal const string PayableKind="HENNA_SPECIAL_PAYABLE";
    internal const long MaxMoney=9_007_199_254_740_991L;
    internal const int MaxQuantity=1_000_000;
    internal const int Capacity=10_000;

    internal static void Validate(HennaSpecialOfferPlanVersion p)
    {
        if(p.Id==Guid.Empty||p.PlanId==Guid.Empty||p.Version<=0||p.UpdatedBy==Guid.Empty||
           p.State is not("DRAFT" or "APPROVED" or "DISABLED")||
           string.IsNullOrWhiteSpace(p.Name)||p.Name.Length>120||p.Name.Any(char.IsControl)||
           p.StartUtc.Offset!=TimeSpan.Zero||p.EndUtc.Offset!=TimeSpan.Zero||p.StartUtc>=p.EndUtc||
           p.BudgetRial is <1 or >MaxMoney||p.Terms is null||p.Terms.Length is <1 or >100||
           p.Terms.Select(t=>t.OfferId).Distinct().Count()!=p.Terms.Length||
           p.Terms.Any(t=>t.OfferId==Guid.Empty||t.SellerId==Guid.Empty||t.ProductId==Guid.Empty||
               string.IsNullOrWhiteSpace(t.SellerName)||string.IsNullOrWhiteSpace(t.ProductName)||
               t.OfferVersion<=0||t.RegularUnitPriceRial is <1 or >MaxMoney||
               t.BuyerUnitPriceRial<=0||t.BuyerUnitPriceRial>=t.RegularUnitPriceRial||
               t.UnitDifferenceRial>p.BudgetRial||t.QuantityCap is <1 or >MaxQuantity))
            throw new CommerceConflict("HENNA_SPECIAL_PLAN_INVALID");
        var hasApproval=!string.IsNullOrWhiteSpace(p.ApprovalReference)&&p.ApprovalReference.Length<=240&&
            !p.ApprovalReference.Any(char.IsControl)&&p.ApprovedBy.HasValue&&p.ApprovedBy!=Guid.Empty&&
            p.ApprovedAtUtc.HasValue&&p.ApprovedAtUtc.Value<p.EndUtc;
        if(p.State=="APPROVED"&&!hasApproval||
           p.State=="DRAFT"&&(p.ApprovalReference!=null||p.ApprovedBy!=null||p.ApprovedAtUtc!=null)||
           p.State=="DISABLED"&&!hasApproval&&(p.ApprovalReference!=null||p.ApprovedBy!=null||p.ApprovedAtUtc!=null))
            throw new CommerceConflict("HENNA_SPECIAL_PLAN_APPROVAL_INVALID");
    }

    internal static void EnsureNoOverlap(HennaSpecialOfferPlanVersion candidate,IEnumerable<HennaSpecialOfferPlanVersion> latest)
    {
        var offers=candidate.Terms.Select(t=>t.OfferId).ToHashSet();
        if(latest.Any(p=>p.PlanId!=candidate.PlanId&&p.State=="APPROVED"&&
              p.StartUtc<candidate.EndUtc&&candidate.StartUtc<p.EndUtc&&
              p.Terms.Any(t=>offers.Contains(t.OfferId))))
            throw new CommerceConflict("HENNA_SPECIAL_OFFER_OVERLAP");
    }

    internal static long ReservedTotal(HennaSpecialOfferPlanVersion plan,IReadOnlyCollection<HennaSpecialOfferReservation> prior)
    {
        if(prior.Select(r=>r.OrderId).Distinct().Count()!=prior.Count||
           prior.Any(r=>r.PlanId!=plan.PlanId||r.AmountRial<=0||r.Lines is null||r.Lines.Length==0||
               r.Lines.Select(l=>l.OfferId).Distinct().Count()!=r.Lines.Length||
               r.Lines.Any(l=>l.Quantity<=0||l.HennaDifferenceRial<=0)||
               r.Lines.Aggregate(0m,(n,l)=>n+l.HennaDifferenceRial)!=r.AmountRial))
            throw new CommerceConflict("HENNA_SPECIAL_RESERVATION_INVALID");
        // Decimal aggregation avoids overflow before the budget bound is checked.
        var total=prior.Sum(r=>(decimal)r.AmountRial);
        if(total>plan.BudgetRial)throw new CommerceConflict("HENNA_SPECIAL_BUDGET_EXCEEDED");
        return (long)total;
    }

    internal static HennaSpecialOfferOrderLine[] ExactLines(HennaSpecialOfferPlanVersion plan,Quote quote,Order order,
        IReadOnlyList<Guid> selectedOfferIds)
    {
        if(quote.Id==Guid.Empty||order.Id==Guid.Empty||order.BuyerId==Guid.Empty||order.SellerId==Guid.Empty||
           order.TotalRial<=0||order.CashPaidRial<0||order.CreditPaidRial<0||
           order.CreditPaidRial>0&&order.CreditGrantId is null||
           order.Items.Aggregate(0m,(n,i)=>n+i.CashRial)!=order.CashPaidRial||
           order.Items.Aggregate(0m,(n,i)=>n+i.CreditRial)!=order.CreditPaidRial||
           !quote.Used||quote.BuyerId!=order.BuyerId||quote.SellerId!=order.SellerId||
           quote.ItemsTotalRial!=order.TotalRial||quote.PurchaseType!=order.PurchaseType||
           quote.FulfillmentMode!=order.FulfillmentMode||quote.AddressId!=order.Address.Id||
           quote.AddressSnapshot is null||(quote.AddressSnapshot with{IsDefault=false})!=(order.Address with{IsDefault=false})||
           selectedOfferIds.Count is <1 or >100||selectedOfferIds.Distinct().Count()!=selectedOfferIds.Count||
           quote.Items.Select(i=>i.OfferId).Distinct().Count()!=quote.Items.Count||
           order.Items.Select(i=>i.OfferId).Distinct().Count()!=order.Items.Count||
           quote.Items.Count!=order.Items.Count||
           quote.Items.Aggregate(0m,(n,i)=>n+(decimal)i.Quantity*i.UnitPriceRial)!=quote.ItemsTotalRial)
            throw new CommerceConflict("HENNA_SPECIAL_ORDER_MISMATCH");
        foreach(var q in quote.Items)
        {
            var i=order.Items.SingleOrDefault(x=>x.OfferId==q.OfferId);
            if(i is null||i.Id==Guid.Empty||q.Quantity<=0||q.UnitPriceRial<=0||
               i.ProductId!=q.ProductId||i.Quantity!=q.Quantity||i.UnitPriceRial!=q.UnitPriceRial||
               i.RefundedQuantity!=0||i.CashRial<0||i.CreditRial<0||
               (decimal)i.CashRial+i.CreditRial!=(decimal)q.UnitPriceRial*q.Quantity)
                throw new CommerceConflict("HENNA_SPECIAL_ORDER_MISMATCH");
        }
        return selectedOfferIds.Order().Select(id=>{
            var t=plan.Terms.SingleOrDefault(x=>x.OfferId==id)
                ??throw new CommerceConflict("HENNA_SPECIAL_ORDER_MISMATCH");
            var q=quote.Items.SingleOrDefault(x=>x.OfferId==id);
            var i=order.Items.SingleOrDefault(x=>x.OfferId==id);
            if(q is null||i is null||t.SellerId!=order.SellerId||t.ProductId!=q.ProductId||
               (q.SpecialPlanVersionId.HasValue?(q.SpecialPlanVersionId!=plan.Id||q.SpecialFundingEvidenceId is null||q.SpecialFundingEvidenceId==Guid.Empty||t.OfferVersion!=q.SpecialCommercialVersion):t.OfferVersion!=q.OfferVersion)||q.UnitPriceRial!=t.BuyerUnitPriceRial||
               q.Quantity>t.QuantityCap||(decimal)t.UnitDifferenceRial*q.Quantity>MaxMoney)
                throw new CommerceConflict("HENNA_SPECIAL_ORDER_MISMATCH");
            return new HennaSpecialOfferOrderLine(i.Id,t.OfferId,t.ProductId,t.OfferVersion,q.Quantity,
                t.RegularUnitPriceRial,t.BuyerUnitPriceRial,checked(t.UnitDifferenceRial*q.Quantity));
        }).ToArray();
    }

    internal static void CheckCapacity(HennaSpecialOfferPlanVersion plan,IReadOnlyCollection<HennaSpecialOfferReservation> prior,
        IReadOnlyCollection<HennaSpecialOfferOrderLine> lines)
    {
        var reserved=ReservedTotal(plan,prior);
        if(lines.Sum(l=>(decimal)l.HennaDifferenceRial)>plan.BudgetRial-reserved)
            throw new CommerceConflict("HENNA_SPECIAL_BUDGET_EXCEEDED");
        foreach(var line in lines)
        {
            var term=plan.Terms.Single(t=>t.OfferId==line.OfferId);
            var quantity=prior.SelectMany(r=>r.Lines).Where(l=>l.OfferId==line.OfferId).Sum(l=>(long)l.Quantity);
            if(quantity+line.Quantity>term.QuantityCap)
                throw new CommerceConflict("HENNA_SPECIAL_QUANTITY_CAP_EXCEEDED");
        }
    }
}

internal static class HennaSpecialOfferLedger
{
    internal static async Task<HennaSpecialOfferPlanVersion[]> VersionsAsync(HanaCommerceDbContext db,CancellationToken ct)
    {
        var rows=await db.Documents.AsNoTracking().Where(d=>d.Kind==HennaSpecialOfferContract.PlanKind)
            .Take(HennaSpecialOfferContract.Capacity+1).ToArrayAsync(ct);
        if(rows.Length>HennaSpecialOfferContract.Capacity)throw new CommerceConflict("HENNA_SPECIAL_CAPACITY");
        var versions=rows.Select(d=>{
            var p=JsonSerializer.Deserialize<HennaSpecialOfferPlanVersion>(d.Body)
                ??throw new CommerceConflict("HENNA_SPECIAL_PLAN_INVALID");
            if(p.Id!=d.Id||p.PlanId!=d.OwnerId)throw new CommerceConflict("HENNA_SPECIAL_PLAN_INVALID");
            HennaSpecialOfferContract.Validate(p);return p;
        }).ToArray();
        if(versions.GroupBy(v=>v.PlanId).Any(g=>!g.Select(v=>v.Version).Order().SequenceEqual(Enumerable.Range(1,g.Count()))))
            throw new CommerceConflict("HENNA_SPECIAL_PLAN_INVALID");
        return versions;
    }

    internal static async Task<HennaSpecialOfferReservation[]> ReservationsAsync(HanaCommerceDbContext db,Guid planId,CancellationToken ct)
    {
        var rows=await db.Documents.AsNoTracking()
            .Where(d=>d.Kind==HennaSpecialOfferContract.ReservationKind&&d.OwnerId==planId)
            .Take(HennaSpecialOfferContract.Capacity+1).ToArrayAsync(ct);
        if(rows.Length>HennaSpecialOfferContract.Capacity)throw new CommerceConflict("HENNA_SPECIAL_CAPACITY");
        return rows.Select(d=>{
            var r=JsonSerializer.Deserialize<HennaSpecialOfferReservation>(d.Body)
                ??throw new CommerceConflict("HENNA_SPECIAL_RESERVATION_INVALID");
            if(r.Id!=d.Id||r.PlanId!=d.OwnerId)throw new CommerceConflict("HENNA_SPECIAL_RESERVATION_INVALID");
            return r;
        }).ToArray();
    }

    internal static async Task<HennaSpecialOfferReservation> ReserveVerifiedPlacementAsync(
        HanaCommerceDbContext db,Guid planVersionId,Guid quoteId,Guid orderId,
        IReadOnlyList<Guid> selectedOfferIds,DateTimeOffset now,CancellationToken ct=default)
    {
        // This is a dormant internal transaction checkpoint, not a public payment endpoint.
        if(db.Database.CurrentTransaction is null)throw new InvalidOperationException("Special offer reservation requires placement transaction.");
        await db.Database.ExecuteSqlRawAsync("SELECT pg_advisory_xact_lock(48710261004)",ct);
        var all=await VersionsAsync(db,ct);
        var plan=all.SingleOrDefault(p=>p.Id==planVersionId&&p.State=="APPROVED")
            ??throw new CommerceConflict("HENNA_SPECIAL_PLAN_NOT_APPROVED");
        var prior=await ReservationsAsync(db,plan.PlanId,ct);
        var q=await DocumentAsync<Quote>(db,quoteId,"QUOTE",ct);
        var o=await DocumentAsync<Order>(db,orderId,"ORDER",ct);
        if(q.Owner!=q.Value.BuyerId||o.Owner!=o.Value.BuyerId||q.Value.Id!=quoteId||o.Value.Id!=orderId)
            throw new CommerceConflict("HENNA_SPECIAL_ORDER_MISMATCH");
        var lines=HennaSpecialOfferContract.ExactLines(plan,q.Value,o.Value,selectedOfferIds);
        var fundingIds=q.Value.Items.Where(i=>selectedOfferIds.Contains(i.OfferId)).Select(i=>i.SpecialFundingEvidenceId).Distinct().ToArray();
        if(fundingIds.Length!=1)throw new CommerceConflict("HENNA_SPECIAL_ORDER_MISMATCH");
        var existing=prior.SingleOrDefault(r=>r.OrderId==orderId);
        if(existing is not null)
        {
            if(existing.PlanVersionId!=planVersionId||existing.QuoteId!=quoteId||existing.FundingEvidenceId!=fundingIds[0]||
               existing.BuyerId!=o.Value.BuyerId||existing.SellerId!=o.Value.SellerId||
               !existing.Lines.SequenceEqual(lines))
                throw new CommerceConflict("HENNA_SPECIAL_RESERVATION_CHANGED");
            return existing;
        }
        if(all.Where(p=>p.PlanId==plan.PlanId).Max(p=>p.Version)!=plan.Version||
           now<plan.StartUtc||now>=plan.EndUtc||o.Value.CreatedAtUtc<plan.StartUtc||
           o.Value.CreatedAtUtc>=plan.EndUtc||o.Value.CreatedAtUtc>now||
           o.Value.State!="PAID"||o.Value.RefundState!="NONE"||
           o.Value.Items.Any(i=>i.RefundedQuantity!=0)||
           (decimal)o.Value.CashPaidRial+o.Value.CreditPaidRial!=o.Value.TotalRial)
            throw new CommerceConflict("HENNA_SPECIAL_PLACEMENT_UNVERIFIED");
        await VerifyPlacementAsync(db,q.Value,o.Value,true,ct);
        // One order line can never be reserved against two different plans.
        var selector=JsonSerializer.Serialize(new{OrderId=orderId});
        var others=await db.Documents.AsNoTracking().Where(d=>d.Kind==HennaSpecialOfferContract.ReservationKind&&
            EF.Functions.JsonContains(d.Body,selector)).Take(101).ToListAsync(ct);
        if(others.Count>100||others.Any(d=>{
            var r=JsonSerializer.Deserialize<HennaSpecialOfferReservation>(d.Body);
            return r is null||r.OrderId!=orderId||r.Lines.Any(x=>selectedOfferIds.Contains(x.OfferId));
        }))throw new CommerceConflict("HENNA_SPECIAL_ALREADY_RESERVED");
        HennaSpecialOfferContract.CheckCapacity(plan,prior,lines);
        var result=new HennaSpecialOfferReservation(Guid.NewGuid(),plan.PlanId,planVersionId,plan.Version,
            orderId,quoteId,o.Value.BuyerId,o.Value.SellerId,lines,lines.Sum(l=>l.HennaDifferenceRial),now,fundingIds[0]);
        db.Documents.Add(new(){Id=result.Id,OwnerId=result.PlanId,Kind=HennaSpecialOfferContract.ReservationKind,
            Revision=1,Body=JsonSerializer.Serialize(result)});
        await db.SaveChangesAsync(ct);
        return result;
    }

    internal static async Task<HennaSpecialOfferPayable> PrepareVerifiedFulfillmentAsync(
        HanaCommerceDbContext db,Guid reservationId,DateTimeOffset now,CancellationToken ct=default)
    {
        if(db.Database.CurrentTransaction is null)throw new InvalidOperationException("Special offer payable requires transaction.");
        await db.Database.ExecuteSqlRawAsync("SELECT pg_advisory_xact_lock(48710261004)",ct);
        var r=await DocumentAsync<HennaSpecialOfferReservation>(db,reservationId,HennaSpecialOfferContract.ReservationKind,ct);
        var reservation=r.Value;
        var plan=(await VersionsAsync(db,ct)).SingleOrDefault(p=>p.Id==reservation.PlanVersionId&&p.State=="APPROVED")
            ??throw new CommerceConflict("HENNA_SPECIAL_PLAN_NOT_APPROVED");
        if(r.Owner!=reservation.PlanId||reservation.Id!=reservationId||plan.PlanId!=reservation.PlanId||
           reservation.PlanVersion!=plan.Version||reservation.AmountRial!=reservation.Lines.Sum(l=>l.HennaDifferenceRial))
            throw new CommerceConflict("HENNA_SPECIAL_RESERVATION_INVALID");
        var q=await DocumentAsync<Quote>(db,reservation.QuoteId,"QUOTE",ct);
        var o=await DocumentAsync<Order>(db,reservation.OrderId,"ORDER",ct);
        var order=o.Value;
        if(q.Owner!=reservation.BuyerId||o.Owner!=reservation.BuyerId||q.Value.Id!=reservation.QuoteId||
           order.Id!=reservation.OrderId||order.BuyerId!=reservation.BuyerId||
           order.SellerId!=reservation.SellerId||q.Value.Items.Where(i=>reservation.Lines.Any(l=>l.OfferId==i.OfferId)).Any(i=>i.SpecialFundingEvidenceId!=reservation.FundingEvidenceId)||!HennaSpecialOfferContract.ExactLines(plan,q.Value,order,
               reservation.Lines.Select(l=>l.OfferId).ToArray()).SequenceEqual(reservation.Lines))
            throw new CommerceConflict("HENNA_SPECIAL_ORDER_MISMATCH");
        var existing=await db.Documents.AsNoTracking().SingleOrDefaultAsync(d=>
            d.Kind==HennaSpecialOfferContract.PayableKind&&d.OwnerId==reservation.Id,ct);
        if(existing is not null)
        {
            var prior=JsonSerializer.Deserialize<HennaSpecialOfferPayable>(existing.Body);
            if(prior is null||prior.Id!=existing.Id||prior.OrderId!=reservation.OrderId||
               prior.SellerId!=reservation.SellerId||prior.AmountRial!=reservation.AmountRial||
               prior.PlanId!=reservation.PlanId||prior.PlanVersionId!=reservation.PlanVersionId||prior.ReservationId!=reservationId)
                throw new CommerceConflict("HENNA_SPECIAL_PAYABLE_CHANGED");
            return prior;
        }
        var selector=JsonSerializer.Serialize(new{OrderId=order.Id});
        var incidentRows=await db.Documents.AsNoTracking().Where(d=>d.Kind=="INCIDENT"&&EF.Functions.JsonContains(d.Body,selector))
            .Take(101).ToListAsync(ct);
        if(incidentRows.Count>100)throw new CommerceConflict("HENNA_SPECIAL_CAPACITY");
        var incidents=incidentRows.Select(d=>JsonSerializer.Deserialize<Incident>(d.Body)
            ??throw new CommerceConflict("HENNA_SPECIAL_ORDER_MISMATCH")).ToArray();
        // Preserve the existing settlement eligibility policy: verified pickup,
        // complaint window and daily-cycle cutoff. Partial refund/return funding
        // is intentionally blocked pending the explicit commercial reversal policy.
        if(SellerSettlementEligibility.Assess(order,incidents,true,now)!=SellerSettlementEligibility.AwaitingPreparation||
           order.RefundState!="NONE"||order.DeliveryResolution!=null||order.Items.Any(i=>i.RefundedQuantity!=0)||
           incidents.Any(i=>i.RefundRial!=0||i.PenaltyApplied)||
           (decimal)order.CashPaidRial+order.CreditPaidRial!=order.TotalRial)
            throw new CommerceConflict("HENNA_SPECIAL_FULFILLMENT_UNVERIFIED");
        await VerifyPlacementAsync(db,q.Value,order,false,ct);
        var result=new HennaSpecialOfferPayable(Guid.NewGuid(),reservationId,reservation.PlanId,reservation.PlanVersionId,
            order.Id,order.SellerId,reservation.AmountRial,order.ReceivedAtUtc!.Value,now);
        db.Documents.Add(new(){Id=result.Id,OwnerId=reservationId,Kind=HennaSpecialOfferContract.PayableKind,
            Revision=1,Body=JsonSerializer.Serialize(result)});
        await db.SaveChangesAsync(ct);
        // Internal payable evidence only; settlement reconciliation happens separately, with no bank instruction.
        return result;
    }

    // Require the existing placement journal, exact order/quote command replay receipt,
    // and verified journal funding. A merely similar paid basket or fabricated state is insufficient.
    // Future external-payment integration must extend this evidence check, not bypass it.
    private static async Task VerifyPlacementAsync(HanaCommerceDbContext db,Quote quote,Order current,
        bool originalState,CancellationToken ct)
    {
        var selector=JsonSerializer.Serialize(new{input=new{quoteId=quote.Id}});
        var placements=await db.Journal.AsNoTracking().Where(j=>j.ActorId==current.BuyerId&&
            j.Event=="PLACE_ORDER"&&EF.Functions.JsonContains(j.Body,selector)).Take(2).ToListAsync(ct);
        if(placements.Count!=1||placements[0].CommandId==Guid.Empty||
           placements[0].ResourceId!=placements[0].CommandId)
            throw new CommerceConflict("HENNA_SPECIAL_PLACEMENT_UNVERIFIED");
        var placement=placements[0];
        var result=JsonSerializer.Deserialize<JsonElement>(placement.Body).GetProperty("result");
        var original=result.Deserialize<Order>();
        var receipt=await db.Receipts.AsNoTracking().SingleOrDefaultAsync(r=>
            r.ActorId==current.BuyerId&&r.CommandId==placement.CommandId,ct);
        if(original is null||receipt is null||!JsonElement.DeepEquals(result,JsonSerializer.Deserialize<JsonElement>(receipt.ResultJson))||
           original.Id!=current.Id||original.BuyerId!=current.BuyerId||original.SellerId!=current.SellerId||
           original.PurchaseType!=current.PurchaseType||original.FulfillmentMode!=current.FulfillmentMode||
           original.Address!=current.Address||original.TotalRial!=current.TotalRial||
           original.CashPaidRial!=current.CashPaidRial||original.CreditPaidRial!=current.CreditPaidRial||
           original.CreditGrantId!=current.CreditGrantId||original.CreditFundKind!=current.CreditFundKind||
           original.CreatedAtUtc!=current.CreatedAtUtc||original.CreatedAtUtc>=quote.ExpiresAtUtc||
           original.State!="PAID"||original.RefundState!="NONE"||!original.Items.SequenceEqual(current.Items)||
           originalState&&(current.State!=original.State||current.Version!=original.Version))
            throw new CommerceConflict("HENNA_SPECIAL_PLACEMENT_UNVERIFIED");
        var transfers=await db.Journal.AsNoTracking().Where(j=>j.ResourceId==original.Id&&j.Event=="MONEY_TRANSFER"
            &&j.CommandId==placement.CommandId).ToListAsync(ct);
        bool Posted(string debit,string credit,long amount,string fundKind)
        {
            var matches=transfers.Select(j=>JsonSerializer.Deserialize<JsonElement>(j.Body)).Where(j=>
                j.GetProperty("debitAccount").GetString()==debit&&j.GetProperty("creditAccount").GetString()==credit&&
                j.GetProperty("fundKind").GetString()==fundKind&&j.GetProperty("currency").GetString()=="IRR").ToArray();
            return amount==0?matches.Length==0:matches.Length==1&&matches[0].GetProperty("amountRial").GetInt64()==amount;
        }
        if(transfers.Any(j=>j.ActorId!=original.BuyerId)||
           transfers.Count!=(original.CashPaidRial>0?1:0)+(original.CreditPaidRial>0?1:0)||
           !Posted("BUYER_CASH:"+original.BuyerId,"ORDER_CASH:"+original.Id,original.CashPaidRial,"CASH")||
           !Posted(CreditLedgerAccounts.Grant(original.CreditGrantId,original.CreditFundKind),
               CreditLedgerAccounts.Order(original.Id,original.CreditFundKind),original.CreditPaidRial,
               CreditLedgerAccounts.Kind(original.CreditFundKind)))
            throw new CommerceConflict("HENNA_SPECIAL_PLACEMENT_UNVERIFIED");
    }

    private static async Task<(Guid Owner,T Value)> DocumentAsync<T>(HanaCommerceDbContext db,Guid id,string kind,CancellationToken ct) where T:class
    {
        var document=await db.Documents.AsNoTracking().SingleOrDefaultAsync(d=>d.Id==id&&d.Kind==kind,ct)
            ??throw new CommerceConflict("HENNA_SPECIAL_ORDER_MISMATCH");
        return (document.OwnerId,JsonSerializer.Deserialize<T>(document.Body)
            ??throw new CommerceConflict("HENNA_SPECIAL_ORDER_MISMATCH"));
    }
}
