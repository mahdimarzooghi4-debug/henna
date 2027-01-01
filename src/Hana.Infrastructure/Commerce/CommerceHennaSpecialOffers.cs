using System.Text.Json;
using Hana.Infrastructure.Catalog;
using Microsoft.EntityFrameworkCore;

namespace Hana.Infrastructure.Commerce;

public sealed partial class CommerceService
{
    private sealed record SpecialOfferCandidate(Guid OfferId,Guid SellerId,string SellerName,
        Guid ProductId,string ProductName,long RegularUnitPriceRial,int OfferVersion,int Stock);

    private async Task<SpecialOfferCandidate[]> SpecialOfferCandidates(Guid[]? requested,CancellationToken ct)
    {
        var active=await AcceptingSellers(ct);
        var query=db.Documents.AsNoTracking().Where(d=>d.Kind=="OFFER"&&active.Contains(d.OwnerId)&&
            EF.Functions.JsonContains(d.Body,"{\"Published\":true}"));
        if(requested is not null)query=query.Where(d=>requested.Contains(d.Id));
        var rows=await query.OrderBy(d=>d.Id).Take(20001).ToListAsync(ct);
        if(rows.Count>20000)throw new CommerceConflict("HENNA_SPECIAL_CAPACITY");
        var offers=rows.Select(d=>{
            var o=JsonSerializer.Deserialize<Offer>(d.Body)
                ??throw new CommerceConflict("HENNA_SPECIAL_OFFER_CHANGED");
            if(o.Id!=d.Id||o.SellerId!=d.OwnerId||!o.Published||o.PriceRial<=0||
               o.PriceRial>HennaSpecialOfferContract.MaxMoney||o.Stock<0||o.Version<=0)
                throw new CommerceConflict("HENNA_SPECIAL_OFFER_CHANGED");
            return o;
        }).ToArray();
        var products=offers.Select(o=>o.ProductId).Distinct().ToArray();
        var sellersWithOffers=offers.Select(o=>o.SellerId).Distinct().ToArray();
        var goods=await catalog.Products.AsNoTracking().Where(p=>products.Contains(p.Id)&&
            p.State==PublicationStates.Published&&p.Category.State==PublicationStates.Published&&p.Kind==CatalogProductKinds.Good)
            .Select(p=>new{p.Id,p.CategoryId,p.Name}).ToDictionaryAsync(p=>p.Id,ct);
        var stores=await sellers.RegistrationDrafts.AsNoTracking().Where(s=>sellersWithOffers.Contains(s.AccountId)&&
            (s.OfferingType=="GOOD"||s.OfferingType=="BOTH"))
            .Select(s=>new{s.AccountId,Name=s.BusinessName??s.StoreName}).ToDictionaryAsync(s=>s.AccountId,ct);
        return offers.Where(o=>goods.TryGetValue(o.ProductId,out var p)&&p.CategoryId==o.CategoryId&&
            stores.TryGetValue(o.SellerId,out var store)&&!string.IsNullOrWhiteSpace(store.Name))
            .Select(o=>new SpecialOfferCandidate(o.Id,o.SellerId,stores[o.SellerId].Name!,o.ProductId,
                goods[o.ProductId].Name,o.PriceRial,HennaSpecialPricing.CommercialVersion(o),o.Stock)).ToArray();
    }

    public async Task<object> FinanceHennaSpecialOfferCandidatesAsync(Guid actor,int page,string? search,CancellationToken ct)
    {
        await Permission(actor,"FINANCE",ct);
        if(page is <1 or >10000||search?.Trim().Length>80||search?.Any(char.IsControl)==true)
            throw new ArgumentException("Special offer search.");
        var term=search?.Trim();
        var candidates=await SpecialOfferCandidates(null,ct);
        var items=candidates.Where(c=>string.IsNullOrWhiteSpace(term)||
            c.SellerName.Contains(term,StringComparison.OrdinalIgnoreCase)||
            c.ProductName.Contains(term,StringComparison.OrdinalIgnoreCase))
            .OrderBy(c=>c.SellerName,StringComparer.Ordinal).ThenBy(c=>c.ProductName,StringComparer.Ordinal).ThenBy(c=>c.OfferId)
            .Skip((page-1)*20).Take(20).Select(c=>new {
                offerId=c.OfferId,sellerId=c.SellerId,sellerName=c.SellerName,
                productId=c.ProductId,productName=c.ProductName,regularUnitPriceRial=c.RegularUnitPriceRial,
                offerVersion=c.OfferVersion,stock=c.Stock
            }).ToArray();
        await Permission(actor,"FINANCE",ct);
        return new{items,page,pageSize=20};
    }

    private static HennaSpecialOfferPlanVersion[] LatestSpecialPlans(IEnumerable<HennaSpecialOfferPlanVersion> all)
        =>all.GroupBy(p=>p.PlanId).Select(g=>g.OrderByDescending(p=>p.Version).First()).ToArray();

    private async Task<object> SpecialPlanProjection(HennaSpecialOfferPlanVersion plan,CancellationToken ct)
    {
        var reservations=await HennaSpecialOfferLedger.ReservationsAsync(db,plan.PlanId,ct);
        var reserved=HennaSpecialOfferContract.ReservedTotal(plan,reservations);
        var payables=await VerifiedSpecialPayables(reservations,ct);
        var bySeller=plan.Terms.GroupBy(t=>t.SellerId).Select(g=>new{
            sellerId=g.Key,sellerName=g.First().SellerName,
            reservedRial=reservations.Where(r=>r.SellerId==g.Key).Sum(r=>r.AmountRial),
            payableRial=payables.Where(p=>p.SellerId==g.Key).Sum(p=>p.AmountRial)
        }).ToArray();
        return new{
            planId=plan.PlanId,version=plan.Version,state=plan.State,name=plan.Name,
            startUtc=plan.StartUtc,endUtc=plan.EndUtc,budgetRial=plan.BudgetRial,
            reservedRial=reserved,remainingRial=plan.BudgetRial-reserved,
            payableRial=payables.Sum(p=>p.AmountRial),bySeller,
            terms=plan.Terms.Select(t=>new{
                offerId=t.OfferId,sellerId=t.SellerId,sellerName=t.SellerName,productId=t.ProductId,
                productName=t.ProductName,offerVersion=t.OfferVersion,regularUnitPriceRial=t.RegularUnitPriceRial,
                buyerUnitPriceRial=t.BuyerUnitPriceRial,quantityCap=t.QuantityCap
            }).ToArray(),
            approvalReference=plan.ApprovalReference,approvedAtUtc=plan.ApprovedAtUtc,updatedAtUtc=plan.UpdatedAtUtc
        };
    }

    public async Task<object> FinanceHennaSpecialOffersAsync(Guid actor,int page,CancellationToken ct)
    {
        await Permission(actor,"FINANCE",ct);
        if(page is <1 or >10000)throw new ArgumentException("Page.");
        var latest=LatestSpecialPlans(await HennaSpecialOfferLedger.VersionsAsync(db,ct))
            .OrderByDescending(p=>p.UpdatedAtUtc).ThenBy(p=>p.PlanId).Skip((page-1)*20).Take(20);
        var items=new List<object>();
        foreach(var p in latest)items.Add(await SpecialPlanProjection(p,ct));
        await Permission(actor,"FINANCE",ct);
        return new{items,page,pageSize=20,operationallyAvailable=hennaCommercialFunding?.IsAvailable==true};
    }

    private static void SpecialOfferInput(JsonElement input,params string[] names)
    {
        if(input.ValueKind!=JsonValueKind.Object||
           !input.EnumerateObject().Select(p=>p.Name).Order(StringComparer.Ordinal)
               .SequenceEqual(names.Order(StringComparer.Ordinal)))
            throw new ArgumentException("Special offer input.");
    }

    private async Task<object> SaveHennaSpecialOffer(Guid actor,JsonElement input,CancellationToken ct)
    {
        await Permission(actor,"FINANCE",ct);
        SpecialOfferInput(input,"planId","expectedVersion","name","startUtc","endUtc","budgetRial","terms");
        var id=Id(input,"planId");var expected=Count(input,"expectedVersion",0,int.MaxValue-1);
        var all=await HennaSpecialOfferLedger.VersionsAsync(db,ct);
        var prior=LatestSpecialPlans(all).SingleOrDefault(p=>p.PlanId==id);
        if((prior?.Version??0)!=expected||prior is not null&&prior.State!="DRAFT")
            throw new CommerceConflict("HENNA_SPECIAL_PLAN_VERSION_CHANGED");
        var termJson=input.GetProperty("terms");
        if(termJson.ValueKind!=JsonValueKind.Array||termJson.GetArrayLength() is <1 or >100)
            throw new ArgumentException("Special offer terms.");
        var raw=termJson.EnumerateArray().Select(x=>{
            SpecialOfferInput(x,"offerId","expectedOfferVersion","buyerUnitPriceRial","quantityCap");
            return(OfferId:Id(x,"offerId"),Version:Count(x,"expectedOfferVersion",1,int.MaxValue),
                Price:Money(x,"buyerUnitPriceRial"),Quantity:Count(x,"quantityCap",1,HennaSpecialOfferContract.MaxQuantity));
        }).ToArray();
        if(raw.Select(x=>x.OfferId).Distinct().Count()!=raw.Length)
            throw new CommerceConflict("HENNA_SPECIAL_PLAN_INVALID");
        var candidates=(await SpecialOfferCandidates(raw.Select(t=>t.OfferId).ToArray(),ct)).ToDictionary(c=>c.OfferId);
        var terms=raw.Select(x=>{
            if(!candidates.TryGetValue(x.OfferId,out var c)||c.OfferVersion!=x.Version)
                throw new CommerceConflict("HENNA_SPECIAL_OFFER_CHANGED");
            return new HennaSpecialOfferTerm(c.OfferId,c.SellerId,c.SellerName,c.ProductId,c.ProductName,
                c.OfferVersion,c.RegularUnitPriceRial,x.Price,x.Quantity);
        }).OrderBy(t=>t.OfferId).ToArray();
        var plan=new HennaSpecialOfferPlanVersion(Guid.NewGuid(),id,checked(expected+1),"DRAFT",
            Text(input,"name",120),Utc(input,"startUtc"),Utc(input,"endUtc"),Money(input,"budgetRial"),
            terms,null,null,null,actor,clock.UtcNow);
        HennaSpecialOfferContract.Validate(plan);
        if(plan.EndUtc<=clock.UtcNow)throw new CommerceConflict("HENNA_SPECIAL_PLAN_EXPIRED");
        await Put(plan.Id,plan.PlanId,HennaSpecialOfferContract.PlanKind,plan,ct);
        return await SpecialPlanProjection(plan,ct);
    }

    private async Task<object> ApproveHennaSpecialOffer(Guid actor,JsonElement input,CancellationToken ct)
    {
        await Permission(actor,"FINANCE",ct);
        SpecialOfferInput(input,"planId","expectedVersion","approvalReference");
        var id=Id(input,"planId");var expected=Count(input,"expectedVersion",1,int.MaxValue-1);
        var latest=LatestSpecialPlans(await HennaSpecialOfferLedger.VersionsAsync(db,ct));
        var prior=latest.SingleOrDefault(p=>p.PlanId==id)??throw new CommerceMissing();
        if(prior.Version!=expected||prior.State!="DRAFT")
            throw new CommerceConflict("HENNA_SPECIAL_PLAN_VERSION_CHANGED");
        if(prior.EndUtc<=clock.UtcNow)throw new CommerceConflict("HENNA_SPECIAL_PLAN_EXPIRED");
        var candidates=(await SpecialOfferCandidates(prior.Terms.Select(t=>t.OfferId).ToArray(),ct)).ToDictionary(c=>c.OfferId);
        foreach(var term in prior.Terms)
        {
            if(!candidates.TryGetValue(term.OfferId,out var c)||c.OfferVersion!=term.OfferVersion||
               c.SellerId!=term.SellerId||c.ProductId!=term.ProductId||c.RegularUnitPriceRial!=term.RegularUnitPriceRial||
               c.SellerName!=term.SellerName||c.ProductName!=term.ProductName)
                throw new CommerceConflict("HENNA_SPECIAL_OFFER_CHANGED");
        }
        var plan=prior with{Id=Guid.NewGuid(),Version=checked(expected+1),State="APPROVED",
            ApprovalReference=Text(input,"approvalReference",240),ApprovedBy=actor,ApprovedAtUtc=clock.UtcNow,
            UpdatedBy=actor,UpdatedAtUtc=clock.UtcNow};
        HennaSpecialOfferContract.Validate(plan);HennaSpecialOfferContract.EnsureNoOverlap(plan,latest);
        // Approval is immutable commercial plan evidence only. No actual funded balance,
        // charity reservation, promotion publication or bank transfer is created here.
        await Put(plan.Id,plan.PlanId,HennaSpecialOfferContract.PlanKind,plan,ct);
        return await SpecialPlanProjection(plan,ct);
    }

    private async Task<object> DisableHennaSpecialOffer(Guid actor,JsonElement input,CancellationToken ct)
    {
        await Permission(actor,"FINANCE",ct);
        SpecialOfferInput(input,"planId","expectedVersion");
        var id=Id(input,"planId");var expected=Count(input,"expectedVersion",1,int.MaxValue-1);
        var prior=LatestSpecialPlans(await HennaSpecialOfferLedger.VersionsAsync(db,ct)).SingleOrDefault(p=>p.PlanId==id)
            ??throw new CommerceMissing();
        if(prior.Version!=expected||prior.State=="DISABLED")
            throw new CommerceConflict("HENNA_SPECIAL_PLAN_VERSION_CHANGED");
        var plan=prior with{Id=Guid.NewGuid(),Version=checked(expected+1),State="DISABLED",
            UpdatedBy=actor,UpdatedAtUtc=clock.UtcNow};
        HennaSpecialOfferContract.Validate(plan);
        // Disabling future reservations must not reverse already recorded obligations.
        await Put(plan.Id,plan.PlanId,HennaSpecialOfferContract.PlanKind,plan,ct);
        return await SpecialPlanProjection(plan,ct);
    }
}
