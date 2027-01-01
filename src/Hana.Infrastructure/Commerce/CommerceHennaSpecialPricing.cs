using Microsoft.EntityFrameworkCore;
using System.Text.Json;

namespace Hana.Infrastructure.Commerce;

// Only a trusted, separately configured finance source may attest exclusively
// allocated commercial funds. Never accept this from the buyer or admin form,
// never use charity allocation, and never create a bank payment here.
public sealed record VerifiedHennaCommercialFunding(Guid EvidenceId,Guid PlanId,Guid PlanVersionId,
    long ExclusivelyAllocatedRial,DateTimeOffset VerifiedAtUtc,DateTimeOffset ExpiresAtUtc);
public interface IHennaCommercialFundingVerifier
{
    bool IsAvailable {get;}
    Task<VerifiedHennaCommercialFunding?> VerifyExclusiveAllocationAsync(Guid planId,Guid planVersionId,
        CancellationToken ct);
}
internal static class HennaSpecialPricing
{
    internal static int CommercialVersion(Offer offer)=>offer.CommercialVersion>0?offer.CommercialVersion:offer.Version;
    internal static bool ValidFunding(HennaSpecialOfferPlanVersion plan,VerifiedHennaCommercialFunding? funding,DateTimeOffset now)
        =>funding is not null&&funding.EvidenceId!=Guid.Empty&&funding.PlanId==plan.PlanId&&
            funding.PlanVersionId==plan.Id&&funding.ExclusivelyAllocatedRial==plan.BudgetRial&&
            funding.VerifiedAtUtc.Offset==TimeSpan.Zero&&funding.ExpiresAtUtc.Offset==TimeSpan.Zero&&
            funding.VerifiedAtUtc<=now&&funding.VerifiedAtUtc<funding.ExpiresAtUtc&&now<funding.ExpiresAtUtc;
    internal static QuoteItem Price(Offer offer,int quantity,int catalogRevision,HennaSpecialOfferPlanVersion plan,
        VerifiedHennaCommercialFunding funding,IReadOnlyCollection<HennaSpecialOfferReservation> reservations,DateTimeOffset now)
    {
        var ordinary=new QuoteItem(offer.Id,offer.ProductId,quantity,offer.PriceRial,offer.Version,catalogRevision);
        if(!offer.Published||quantity<=0||offer.Stock<quantity||plan.State!="APPROVED"||now<plan.StartUtc||now>=plan.EndUtc||
            !ValidFunding(plan,funding,now))return ordinary;
        var term=plan.Terms.SingleOrDefault(t=>t.OfferId==offer.Id);
        if(term is null||term.SellerId!=offer.SellerId||term.ProductId!=offer.ProductId||
           term.RegularUnitPriceRial!=offer.PriceRial||term.OfferVersion!=CommercialVersion(offer))return ordinary;
        var reserved=HennaSpecialOfferContract.ReservedTotal(plan,reservations);
        var quantityReserved=reservations.SelectMany(r=>r.Lines).Where(l=>l.OfferId==offer.Id).Sum(l=>(long)l.Quantity);
        if(quantityReserved+quantity>term.QuantityCap||(decimal)term.UnitDifferenceRial*quantity>plan.BudgetRial-reserved)return ordinary;
        return ordinary with{UnitPriceRial=term.BuyerUnitPriceRial,SpecialPlanVersionId=plan.Id,
            SpecialFundingEvidenceId=funding.EvidenceId,SpecialCommercialVersion=term.OfferVersion};
    }
}
public sealed partial class CommerceService
{
    private async Task<QuoteItem[]> SpecialPrices(IReadOnlyList<(Offer Offer,int Quantity,int CatalogRevision)> inputs,CancellationToken ct)
    {
        var ordinary=inputs.Select(x=>new QuoteItem(x.Offer.Id,x.Offer.ProductId,x.Quantity,x.Offer.PriceRial,x.Offer.Version,x.CatalogRevision)).ToArray();
        if(hennaCommercialFunding?.IsAvailable!=true||inputs.Count==0)return ordinary;
        var now=clock.UtcNow;
        var latest=LatestSpecialPlans(await HennaSpecialOfferLedger.VersionsAsync(db,ct))
            .Where(p=>p.State=="APPROVED"&&p.StartUtc<=now&&now<p.EndUtc).ToArray();
        var selected=inputs.Select((x,i)=>(x,i)).Where(x=>latest.Any(p=>p.Terms.Any(t=>t.OfferId==x.x.Offer.Id))).ToArray();
        foreach(var plan in latest)
        {
            var matching=selected.Where(x=>plan.Terms.Any(t=>t.OfferId==x.x.Offer.Id)).ToArray();
            if(matching.Length==0)continue;
            VerifiedHennaCommercialFunding? funding;
            try{funding=await hennaCommercialFunding.VerifyExclusiveAllocationAsync(plan.PlanId,plan.Id,ct);}
            catch(Exception)when(!ct.IsCancellationRequested){continue;}
            if(!hennaCommercialFunding.IsAvailable||!HennaSpecialPricing.ValidFunding(plan,funding,now))continue;
            var prior=await HennaSpecialOfferLedger.ReservationsAsync(db,plan.PlanId,ct);
            var proposals=matching.Select(x=>(x.i,item:HennaSpecialPricing.Price(x.x.Offer,x.x.Quantity,x.x.CatalogRevision,
                plan,funding!,prior,now))).Where(x=>x.item.SpecialPlanVersionId.HasValue).ToArray();
            // A combined basket can exceed a plan budget even if each line fits.
            // Prefer no special pricing for that plan over quoting a partial subsidy
            // according to an arbitrary cart order.
            var total=proposals.Sum(x=>(decimal)plan.Terms.Single(t=>t.OfferId==x.item.OfferId).UnitDifferenceRial*x.item.Quantity);
            if(total>plan.BudgetRial-HennaSpecialOfferContract.ReservedTotal(plan,prior))continue;
            foreach(var proposal in proposals)ordinary[proposal.i]=proposal.item;
        }
        return ordinary;
    }

    private async Task ReserveSpecialPlacement(Quote quote,Order order,CancellationToken ct)
    {
        foreach(var group in quote.Items.Where(i=>i.SpecialPlanVersionId.HasValue).GroupBy(i=>i.SpecialPlanVersionId!.Value))
            await HennaSpecialOfferLedger.ReserveVerifiedPlacementAsync(db,group.Key,quote.Id,order.Id,
                group.Select(i=>i.OfferId).ToArray(),clock.UtcNow,ct);
    }

    // Read only exact immutable payable evidence against the original reservation.
    // No seller approval, a planned cap or unfulfilled reservation counts as owed.
    private async Task<HennaSpecialOfferPayable[]> VerifiedSpecialPayables(IReadOnlyCollection<HennaSpecialOfferReservation> reservations,CancellationToken ct)
    {
        if(reservations.Count==0)return [];
        var ids=reservations.Select(r=>r.Id).ToArray();
        var rows=await db.Documents.AsNoTracking().Where(d=>d.Kind==HennaSpecialOfferContract.PayableKind&&ids.Contains(d.OwnerId))
            .Take(HennaSpecialOfferContract.Capacity+1).ToArrayAsync(ct);
        if(rows.Length>HennaSpecialOfferContract.Capacity||rows.Select(d=>d.OwnerId).Distinct().Count()!=rows.Length)
            throw new CommerceConflict("HENNA_SPECIAL_PAYABLE_CHANGED");
        return rows.Select(row=>{
            var p=JsonSerializer.Deserialize<HennaSpecialOfferPayable>(row.Body)
                ??throw new CommerceConflict("HENNA_SPECIAL_PAYABLE_CHANGED");
            var r=reservations.Single(x=>x.Id==row.OwnerId);
            if(p.Id!=row.Id||p.ReservationId!=r.Id||p.PlanId!=r.PlanId||p.PlanVersionId!=r.PlanVersionId||
               p.OrderId!=r.OrderId||p.SellerId!=r.SellerId||p.AmountRial!=r.AmountRial||
               p.AmountRial<=0||p.ReceivedAtUtc<r.ReservedAtUtc||p.PreparedAtUtc<p.ReceivedAtUtc)
                throw new CommerceConflict("HENNA_SPECIAL_PAYABLE_CHANGED");
            return p;
        }).ToArray();
    }

    private async Task<HennaSpecialOfferReservation[]> SpecialReservationsForOrder(Guid orderId,CancellationToken ct)
    {
        var selector=JsonSerializer.Serialize(new{OrderId=orderId});
        var rows=await db.Documents.AsNoTracking().Where(d=>d.Kind==HennaSpecialOfferContract.ReservationKind&&
            EF.Functions.JsonContains(d.Body,selector)).Take(101).ToArrayAsync(ct);
        if(rows.Length>100)throw new CommerceConflict("HENNA_SPECIAL_CAPACITY");
        return rows.Select(d=>{
            var r=JsonSerializer.Deserialize<HennaSpecialOfferReservation>(d.Body)
                ??throw new CommerceConflict("HENNA_SPECIAL_RESERVATION_INVALID");
            if(r.Id!=d.Id||r.PlanId!=d.OwnerId||r.OrderId!=orderId)throw new CommerceConflict("HENNA_SPECIAL_RESERVATION_INVALID");
            return r;
        }).ToArray();
    }
}
