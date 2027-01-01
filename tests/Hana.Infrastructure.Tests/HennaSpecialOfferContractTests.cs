using System.Text.Json;
using Hana.Application.Time;
using Hana.Infrastructure.Catalog;
using Hana.Infrastructure.Commerce;
using Hana.Infrastructure.CreditLearning;
using Hana.Infrastructure.Geography;
using Hana.Infrastructure.Identity;
using Hana.Infrastructure.Seller;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using Xunit;

namespace Hana.Infrastructure.Tests;

public sealed class HennaSpecialOfferContractTests
{
    private static HennaSpecialOfferPlanVersion Approved(DateTimeOffset now,long budget=600_000,int cap=2)
    {
        var admin=Guid.NewGuid();
        return new(Guid.NewGuid(),Guid.NewGuid(),1,"APPROVED","CI commercial offer",
            now.AddHours(-1),now.AddDays(7),budget,
            new[]{new HennaSpecialOfferTerm(Guid.NewGuid(),Guid.NewGuid(),"CI seller",Guid.NewGuid(),
                "CI item",2,1_000_000,700_000,cap)},"CI negotiated reference",admin,now.AddMinutes(-30),admin,now);
    }

    [Fact]
    public void ApprovedSpecialPriceRequiresIndependentFundingAndExactCommercialRevision()
    {
        var now=DateTimeOffset.UtcNow;
        var plan=Approved(now);
        var term=plan.Terms.Single();
        var offer=new Offer(term.OfferId,term.SellerId,term.ProductId,Guid.NewGuid(),term.RegularUnitPriceRial,5,3,true,term.OfferVersion);
        var evidence=new VerifiedHennaCommercialFunding(Guid.NewGuid(),plan.PlanId,plan.Id,plan.BudgetRial,now.AddMinutes(-1),now.AddMinutes(1));
        Assert.True(HennaSpecialPricing.ValidFunding(plan,evidence,now));
        Assert.False(HennaSpecialPricing.ValidFunding(plan,null,now));
        Assert.False(HennaSpecialPricing.ValidFunding(plan,evidence with{PlanVersionId=Guid.NewGuid()},now));
        Assert.False(HennaSpecialPricing.ValidFunding(plan,evidence with{ExclusivelyAllocatedRial=plan.BudgetRial-1},now));
        var priced=HennaSpecialPricing.Price(offer,2,7,plan,evidence,[],now);
        Assert.Equal(700_000,priced.UnitPriceRial);
        Assert.Equal(plan.Id,priced.SpecialPlanVersionId);
        Assert.Equal(evidence.EvidenceId,priced.SpecialFundingEvidenceId);
        Assert.Equal(offer.Version,priced.OfferVersion);
        Assert.Equal(term.OfferVersion,priced.SpecialCommercialVersion);
        Assert.Equal(term.RegularUnitPriceRial,HennaSpecialPricing.Price(offer,3,7,plan,evidence,[],now).UnitPriceRial);
        Assert.Equal(term.RegularUnitPriceRial,HennaSpecialPricing.Price(offer with{CommercialVersion=3},1,7,plan,evidence,[],now).UnitPriceRial);
        Assert.Equal(term.RegularUnitPriceRial,HennaSpecialPricing.Price(offer,1,7,plan,evidence with{ExpiresAtUtc=now},[],now).UnitPriceRial);
    }

    [Fact]
    public void SpecialSellerSettlementIsNotAnAutomaticBankPayout()
    {
        var day=new DateOnly(2027,1,1);
        var cutoff=SellerSettlementCycleEvidence.Cutoff(day);
        var cycle=SellerSettlementCycleEvidence.Id(SellerSettlementCycleEvidence.CycleKind,SellerSettlementCycleEvidence.DateKey(day));
        var settlement=new Settlement(Guid.NewGuid(),Guid.NewGuid(),Guid.NewGuid(),1_000_000,0,0,
            5_000,"v1",995_000,"FINANCE_REVIEW_REQUIRED",cutoff,300_000);
        Assert.Empty(SellerDailyPayoutEngine.Prepare(day,cycle,cutoff,cutoff,[settlement],[]));
        Assert.Throws<InvalidOperationException>(()=>SellerDailyPayoutEngine.Prepare(day,cycle,cutoff,cutoff,
            [settlement with{State="READY_FOR_BANK_TRANSFER"}],[]));
    }

    [Fact]
    public void CommercialPriceDifferenceIsIndependentOfCustomerCreditAndRejectsOverlappingApprovedOffers()
    {
        var now=DateTimeOffset.UtcNow;
        var plan=Approved(now);
        HennaSpecialOfferContract.Validate(plan);
        Assert.Equal(300_000L,plan.Terms[0].UnitDifferenceRial);
        var overlapping=plan with{Id=Guid.NewGuid(),PlanId=Guid.NewGuid()};
        Assert.Throws<CommerceConflict>(()=>HennaSpecialOfferContract.EnsureNoOverlap(overlapping,[plan]));
        HennaSpecialOfferContract.EnsureNoOverlap(overlapping with{StartUtc=plan.EndUtc,EndUtc=plan.EndUtc.AddDays(3)},[plan]);
        HennaSpecialOfferContract.EnsureNoOverlap(overlapping,[plan with{State="DISABLED"}]);
        Assert.Throws<CommerceConflict>(()=>HennaSpecialOfferContract.Validate(plan with{BudgetRial=299_999}));
        Assert.Throws<CommerceConflict>(()=>HennaSpecialOfferContract.Validate(plan with{Terms=[plan.Terms[0] with{BuyerUnitPriceRial=1_000_000}]}));
        Assert.Throws<CommerceConflict>(()=>HennaSpecialOfferContract.Validate(plan with{ApprovalReference=null}));
        Assert.Throws<CommerceConflict>(()=>HennaSpecialOfferContract.Validate(plan with{Terms=[plan.Terms[0],plan.Terms[0]]}));
    }

    private static async Task<string?> DatabaseAsync()
    {
        var connection=Environment.GetEnvironmentVariable("ConnectionStrings__IdentityDb");
        if(string.IsNullOrWhiteSpace(connection))return null;
        var database="henna_special_test_"+Guid.NewGuid().ToString("N");
        await using var c=new NpgsqlConnection(connection);
        await c.OpenAsync();await using var create=new NpgsqlCommand("CREATE DATABASE "+database,c);
        await create.ExecuteNonQueryAsync();
        return new NpgsqlConnectionStringBuilder(connection){Database=database}.ConnectionString;
    }

    [Fact]
    public async Task VerifiedReservationIsAtomicBudgetCappedAndPayableOnlyAfterValidFulfillment()
    {
        var connection=await DatabaseAsync();if(connection is null)return;
        await using var db=new HanaCommerceDbContext(new DbContextOptionsBuilder<HanaCommerceDbContext>().UseNpgsql(connection).Options);
        await db.Database.MigrateAsync();
        var now=DateTimeOffset.UtcNow;
        var plan=Approved(now);
        var term=plan.Terms[0];
        void Seed(Guid id,Guid owner,string kind,object body)=>db.Documents.Add(new CommerceDocument{
            Id=id,OwnerId=owner,Kind=kind,Body=JsonSerializer.Serialize(body),Revision=1});
        Seed(plan.Id,plan.PlanId,HennaSpecialOfferContract.PlanKind,plan);
        await db.SaveChangesAsync();

        (Quote Quote,Order Order) SeedPlacement(Guid buyer,int quantity,bool verified=true,long? price=null)
        {
            var address=new BuyerAddress(Guid.NewGuid(),buyer,Guid.NewGuid(),"CI",35m,51m);
            var unit=price??term.BuyerUnitPriceRial;var total=unit*quantity;
            var quote=new Quote(Guid.NewGuid(),buyer,term.SellerId,address.Id,"PERSONAL","PICKUP",
                new(){new(term.OfferId,term.ProductId,quantity,unit,term.OfferVersion,1)},new(),total,
                now.AddMinutes(5),true,address,1);
            var order=new Order(Guid.NewGuid(),buyer,term.SellerId,"PERSONAL","PICKUP",address,
                new(){new(Guid.NewGuid(),term.OfferId,term.ProductId,quantity,unit,total,0,0,"CI item")},
                total,total,0,null,"PAID","NONE",1,now,null,null);
            Seed(quote.Id,buyer,"QUOTE",quote);Seed(order.Id,buyer,"ORDER",order);
            if(verified)
            {
                var key=Guid.NewGuid();
                db.Receipts.Add(new(){ActorId=buyer,CommandId=key,Fingerprint="CI-fixture-only",ResultJson=JsonSerializer.Serialize(order),CreatedAtUtc=now});
                db.Journal.Add(new(){Id=Guid.NewGuid(),ActorId=buyer,CommandId=key,ResourceId=key,Event="PLACE_ORDER",
                    Body=JsonSerializer.Serialize(new{input=new{quoteId=quote.Id},result=order}),CreatedAtUtc=now});
                db.Journal.Add(new(){Id=Guid.NewGuid(),ActorId=buyer,CommandId=key,ResourceId=order.Id,Event="MONEY_TRANSFER",
                    Body=JsonSerializer.Serialize(new{debitAccount="BUYER_CASH:"+buyer,creditAccount="ORDER_CASH:"+order.Id,
                        fundKind="CASH",currency="IRR",amountRial=total}),CreatedAtUtc=now});
            }
            return(quote,order);
        }

        // A paid-looking order without durable placement evidence must be rejected.
        await using(var tx=await db.Database.BeginTransactionAsync())
        {
            var fake=SeedPlacement(Guid.NewGuid(),1,false);await db.SaveChangesAsync();
            await Assert.ThrowsAsync<CommerceConflict>(()=>HennaSpecialOfferLedger.ReserveVerifiedPlacementAsync(
                db,plan.Id,fake.Quote.Id,fake.Order.Id,[term.OfferId],now));
            await tx.RollbackAsync();
        }
        db.ChangeTracker.Clear();
        Guid rolledBack;
        await using(var tx=await db.Database.BeginTransactionAsync())
        {
            var purchase=SeedPlacement(Guid.NewGuid(),1);rolledBack=purchase.Order.Id;await db.SaveChangesAsync();
            await HennaSpecialOfferLedger.ReserveVerifiedPlacementAsync(db,plan.Id,purchase.Quote.Id,purchase.Order.Id,[term.OfferId],now);
            await tx.RollbackAsync();
        }
        db.ChangeTracker.Clear();
        Assert.False(await db.Documents.AnyAsync(d=>d.Id==rolledBack));
        Assert.False(await db.Documents.AnyAsync(d=>d.Kind==HennaSpecialOfferContract.ReservationKind));

        HennaSpecialOfferReservation first,second;
        // Any customer may use the approved item pricing: no support grant, household or
        // beneficiary classification is required. Two unrelated buyers use cash.
        await using(var tx=await db.Database.BeginTransactionAsync())
        {
            var purchase=SeedPlacement(Guid.NewGuid(),1);await db.SaveChangesAsync();
            first=await HennaSpecialOfferLedger.ReserveVerifiedPlacementAsync(db,plan.Id,purchase.Quote.Id,purchase.Order.Id,[term.OfferId],now);
            var replay=await HennaSpecialOfferLedger.ReserveVerifiedPlacementAsync(db,plan.Id,purchase.Quote.Id,purchase.Order.Id,[term.OfferId],now);
            Assert.Equal(first.Id,replay.Id);Assert.Equal(first.AmountRial,replay.AmountRial);
            Assert.Equal(300_000L,first.AmountRial);
            await tx.CommitAsync();
        }
        db.ChangeTracker.Clear();
        await using(var tx=await db.Database.BeginTransactionAsync())
        {
            var purchase=SeedPlacement(Guid.NewGuid(),1);await db.SaveChangesAsync();
            second=await HennaSpecialOfferLedger.ReserveVerifiedPlacementAsync(db,plan.Id,purchase.Quote.Id,purchase.Order.Id,[term.OfferId],now);
            Assert.NotEqual(first.BuyerId,second.BuyerId);
            await tx.CommitAsync();
        }
        db.ChangeTracker.Clear();
        await using(var tx=await db.Database.BeginTransactionAsync())
        {
            var purchase=SeedPlacement(Guid.NewGuid(),1);await db.SaveChangesAsync();
            Assert.Equal("HENNA_SPECIAL_BUDGET_EXCEEDED",(await Assert.ThrowsAsync<CommerceConflict>(()=>
                HennaSpecialOfferLedger.ReserveVerifiedPlacementAsync(db,plan.Id,purchase.Quote.Id,purchase.Order.Id,[term.OfferId],now))).Message);
            await tx.RollbackAsync();
        }
        db.ChangeTracker.Clear();
        Assert.Equal(600_000L,HennaSpecialOfferContract.ReservedTotal(plan,await HennaSpecialOfferLedger.ReservationsAsync(db,plan.PlanId,default)));
        Assert.Throws<CommerceConflict>(()=>HennaSpecialOfferContract.CheckCapacity(plan with{BudgetRial=900_000},
            [first,second],first.Lines));

        await using(var tx=await db.Database.BeginTransactionAsync())
        {
            await Assert.ThrowsAsync<CommerceConflict>(()=>HennaSpecialOfferLedger.PrepareVerifiedFulfillmentAsync(db,first.Id,now.AddDays(2)));
            await tx.RollbackAsync();
        }
        db.ChangeTracker.Clear();
        var orderDoc=await db.Documents.SingleAsync(d=>d.Id==first.OrderId);
        var original=JsonSerializer.Deserialize<Order>(orderDoc.Body)!;
        orderDoc.Body=JsonSerializer.Serialize(original with{State="COLLECTED",Version=3,
            HandoffAtUtc=now.AddMinutes(5),ReceivedAtUtc=now.AddMinutes(10)});orderDoc.Revision++;
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        await using(var tx=await db.Database.BeginTransactionAsync())
        {
            await Assert.ThrowsAsync<CommerceConflict>(()=>HennaSpecialOfferLedger.PrepareVerifiedFulfillmentAsync(db,first.Id,now.AddMinutes(30)));
            var payable=await HennaSpecialOfferLedger.PrepareVerifiedFulfillmentAsync(db,first.Id,now.AddDays(2));
            Assert.Equal(first.SellerId,payable.SellerId);Assert.Equal(300_000L,payable.AmountRial);
            Assert.Equal(payable,await HennaSpecialOfferLedger.PrepareVerifiedFulfillmentAsync(db,first.Id,now.AddDays(2)));
            await tx.CommitAsync();
        }
        Assert.Single(await db.Documents.AsNoTracking().Where(d=>d.Kind==HennaSpecialOfferContract.PayableKind).ToListAsync());
        Assert.Equal(2,await db.Journal.CountAsync(j=>j.Event=="MONEY_TRANSFER"));
        Assert.False(await db.Documents.AnyAsync(d=>d.Kind=="SETTLEMENT"||d.Kind=="PROGRAM"||d.Kind=="CREDIT"));
        Assert.False(await db.Journal.AnyAsync(j=>j.Event==HanaFeeAllocation.Reservation));
        var immutable=await db.Documents.SingleAsync(d=>d.Id==first.Id);immutable.Revision++;
        await Assert.ThrowsAsync<InvalidOperationException>(()=>db.SaveChangesAsync());
    }

    private sealed class Clock:IClock
    {
        public DateTimeOffset UtcNow { get; set; }
    }

    private sealed class TestCommercialFunding(VerifiedHennaCommercialFunding evidence):IHennaCommercialFundingVerifier
    {
        public bool IsAvailable=>true;
        public Task<VerifiedHennaCommercialFunding?> VerifyExclusiveAllocationAsync(Guid planId,Guid versionId,CancellationToken ct)
            =>Task.FromResult<VerifiedHennaCommercialFunding?>(evidence.PlanId==planId&&evidence.PlanVersionId==versionId?evidence:null);
    }

    [Fact]
    public async Task FinanceDraftApprovalThenFundedBuyerCheckoutAndSellerSettlementRemainIndependentOfCharity()
    {
        var connection=await DatabaseAsync();if(connection is null)return;
        await using var db=new HanaCommerceDbContext(new DbContextOptionsBuilder<HanaCommerceDbContext>().UseNpgsql(connection).Options);
        await using var identity=new HanaIdentityDbContext(new DbContextOptionsBuilder<HanaIdentityDbContext>().UseNpgsql(connection).Options);
        await using var catalog=new HanaCatalogDbContext(new DbContextOptionsBuilder<HanaCatalogDbContext>().UseNpgsql(connection).Options);
        await using var sellers=new HanaSellerDbContext(new DbContextOptionsBuilder<HanaSellerDbContext>().UseNpgsql(connection).Options);
        await using var geo=new HanaGeographyDbContext(new DbContextOptionsBuilder<HanaGeographyDbContext>().UseNpgsql(connection).Options);
        await db.Database.MigrateAsync();await identity.Database.MigrateAsync();await sellers.Database.MigrateAsync();
        await catalog.Database.MigrateAsync();await geo.Database.MigrateAsync();
        var now=DateTimeOffset.UtcNow;var clock=new Clock{UtcNow=now};
        var admin=Guid.NewGuid();var seller=Guid.NewGuid();var buyer=Guid.NewGuid();
        var province=Guid.NewGuid();var city=Guid.NewGuid();
        identity.Accounts.Add(new(){Id=admin,NormalizedPhone="09123456780",CreatedAtUtc=now,PhoneVerifiedAtUtc=now});
        identity.Accounts.Add(new(){Id=seller,NormalizedPhone="09123456781",CreatedAtUtc=now,PhoneVerifiedAtUtc=now});
        identity.Accounts.Add(new(){Id=buyer,NormalizedPhone="09123456782",CreatedAtUtc=now,PhoneVerifiedAtUtc=now});
        identity.RoleAssignments.Add(new(){AccountId=admin,Role=HanaRoles.Admin,GrantedAtUtc=now});
        identity.RoleAssignments.Add(new(){AccountId=seller,Role=HanaRoles.Seller,GrantedAtUtc=now});
        await identity.SaveChangesAsync();
        sellers.RegistrationDrafts.Add(new(){AccountId=seller,StoreName="CI",OwnerName="CI",Phone="09123456781",
            City="CI",Address="CI",PostalCode="1234567890",UpdatedAtUtc=now});
        await sellers.SaveChangesAsync();
        sellers.SellerActivations.Add(new(){Id=Guid.NewGuid(),ApplicationAccountId=seller,ActivatedByAccountId=admin,
            ActivationKey=Guid.NewGuid(),ExpectedRevision=1,CreatedAtUtc=now});
        await sellers.SaveChangesAsync();
        geo.Provinces.Add(new(){Id=province,Name="تهران",Slug="ci-"+province,State=GeographyStates.Selectable});
        geo.Cities.Add(new(){Id=city,ProvinceId=province,Name="تهران",Slug="ci-"+city,State=GeographyStates.Selectable});
        await geo.SaveChangesAsync();
        var draft=await sellers.RegistrationDrafts.SingleAsync(d=>d.AccountId==seller);
        draft.CompletedStep=6;draft.ApplicantType="NATURAL";draft.NaturalNationalCode="0013549829";draft.IdentityStatus="VERIFIED";
        draft.BusinessCategoryId=Guid.NewGuid();sellers.BusinessCategories.Add(new(){Id=draft.BusinessCategoryId.Value,Name="CI",IsActive=true,UpdatedAtUtc=now});
        draft.BusinessName="CI";draft.BusinessDescription="CI";draft.BusinessPhone="02112345678";draft.ServiceArea="CI city";
        draft.OfferingType="GOOD";draft.ActivityProvinceId=province;draft.ActivityCityId=city;draft.ActivityAddress="CI";
        draft.ActivityLatitude=35.01m;draft.ActivityLongitude=51m;draft.ActivityHours="CI";draft.Pickup=true;draft.SellerDelivery=false;
        draft.RegistrationContactName="CI owner";draft.ResponseHours="CI";draft.Status="SUBMITTED";draft.Revision=2;
        draft.SubmissionKey=Guid.NewGuid();draft.SubmissionExpectedRevision=1;draft.SubmittedAtUtc=now.AddMinutes(-30);
        draft.AccuracyConfirmedAtUtc=now.AddMinutes(-30);draft.TrackingCode="HNA-A1B2C3D4E5F60718";
        draft.ReviewStatus="APPROVED";draft.ReviewedByAccountId=admin;draft.ReviewedAtUtc=now.AddMinutes(-20);
        draft.ActivatedAtUtc=now.AddMinutes(-10);draft.ActivatedByAccountId=admin;draft.UpdatedAtUtc=now.AddMinutes(-10);
        await sellers.SaveChangesAsync();
        var category=Guid.NewGuid();var product=Guid.NewGuid();
        catalog.Categories.Add(new(){Id=category,Name="CI food",Slug="ci-"+category,State=PublicationStates.Published,CreatedAtUtc=now});
        catalog.Products.Add(new(){Id=product,CategoryId=category,Name="CI good",Kind=CatalogProductKinds.Good,State=PublicationStates.Published,CreatedAtUtc=now});
        await catalog.SaveChangesAsync();
        var service=new CommerceService(db,catalog,sellers,geo,identity,
            new RoleAuthorizationService(identity,new AuthSessionService(identity,clock)),clock,new BaselineAllocationRuntimeProfileProvider());
        Task<JsonElement> Command(Guid actor,string action,object body,Guid? key=null)=>service.ExecuteAsync(actor,key??Guid.NewGuid(),action,JsonSerializer.SerializeToElement(body));
        var offerId=Guid.NewGuid();
        await Command(seller,"SAVE_OFFER",new{offerId,productId=product,priceRial=1_000_000,stock=5,expectedVersion=0});
        await Assert.ThrowsAsync<CommerceForbidden>(()=>service.FinanceHennaSpecialOfferCandidatesAsync(buyer,1,null,default));
        var candidates=JsonSerializer.SerializeToElement(await service.FinanceHennaSpecialOfferCandidatesAsync(admin,1,"CI",default));
        var candidate=Assert.Single(candidates.GetProperty("items").EnumerateArray());
        Assert.Equal(offerId,candidate.GetProperty("offerId").GetGuid());
        Assert.Equal(1_000_000L,candidate.GetProperty("regularUnitPriceRial").GetInt64());
        var id=Guid.NewGuid();var key=Guid.NewGuid();
        var request=new{planId=id,expectedVersion=0,name="CI negotiated commercial",startUtc=now.AddMinutes(-1),
            endUtc=now.AddDays(2),budgetRial=600_000,terms=new[]{new{offerId,expectedOfferVersion=1,buyerUnitPriceRial=700_000,quantityCap=2}}};
        await Assert.ThrowsAsync<CommerceForbidden>(()=>Command(buyer,"SAVE_HENNA_SPECIAL_OFFER",request));
        var saved=await Command(admin,"SAVE_HENNA_SPECIAL_OFFER",request,key);
        Assert.True(JsonElement.DeepEquals(saved,await Command(admin,"SAVE_HENNA_SPECIAL_OFFER",request,key)));
        Assert.Equal("DRAFT",saved.GetProperty("state").GetString());
        Assert.Equal(1,saved.GetProperty("version").GetInt32());
        var approved=await Command(admin,"APPROVE_HENNA_SPECIAL_OFFER",new{planId=id,expectedVersion=1,approvalReference="CI negotiated commercial agreement"});
        Assert.Equal(2,approved.GetProperty("version").GetInt32());
        Assert.Equal("APPROVED",approved.GetProperty("state").GetString());
        var list=JsonSerializer.SerializeToElement(await service.FinanceHennaSpecialOffersAsync(admin,1,default));
        Assert.False(list.GetProperty("operationallyAvailable").GetBoolean());
        Assert.Equal(600_000L,list.GetProperty("items")[0].GetProperty("remainingRial").GetInt64());
        Assert.Equal(0,list.GetProperty("items")[0].GetProperty("reservedRial").GetInt64());
        Assert.Equal(0,list.GetProperty("items")[0].GetProperty("payableRial").GetInt64());
        Assert.Equal(0,list.GetProperty("items")[0].GetProperty("bySeller")[0].GetProperty("payableRial").GetInt64());
        Assert.Equal(0,list.GetProperty("items")[0].GetProperty("bySeller")[0].GetProperty("reservedRial").GetInt64());
        Assert.False(await db.Documents.AnyAsync(d=>d.Kind=="PROGRAM"||d.Kind=="CREDIT"||d.Kind==HennaSpecialOfferContract.ReservationKind));
        Assert.False(await db.Journal.AnyAsync(j=>j.Event=="MONEY_TRANSFER"||j.Event==HanaFeeAllocation.Reservation));
        var ordinary=JsonSerializer.Deserialize<Offer>((await db.Documents.AsNoTracking().SingleAsync(d=>d.Id==offerId)).Body)!;
        Assert.Equal(1_000_000L,ordinary.PriceRial);Assert.Equal(1,ordinary.Version);
        // Test-only trusted adapter attests an independent allocation. The production
        // composition root remains disabled and the admin agreement alone did not fund it.
        var planRows=await HennaSpecialOfferLedger.VersionsAsync(db,default);
        var activePlan=planRows.Single(p=>p.PlanId==id&&p.State=="APPROVED");
        var funding=new TestCommercialFunding(new(Guid.NewGuid(),id,activePlan.Id,600_000,now.AddMinutes(-1),now.AddDays(2)));
        service=new CommerceService(db,catalog,sellers,geo,identity,
            new RoleAuthorizationService(identity,new AuthSessionService(identity,clock)),clock,new BaselineAllocationRuntimeProfileProvider(),
            invoiceIssuer:new InvoiceIssuerOptions("CI Hana legal issuer"),hennaCommercialFunding:funding);
        db.Documents.Add(new(){Id=Guid.NewGuid(),OwnerId=buyer,Kind="WALLET",Revision=1,
            Body=JsonSerializer.Serialize(new CashWallet(buyer,2_500_000))});
        await db.SaveChangesAsync();
        await Command(buyer,"SAVE_BUYER_NAME",new{name="CI Customer",expectedVersion=0});
        var addressId=Guid.NewGuid();
        await Command(buyer,"SAVE_ADDRESS",new{addressId,cityId=city,text="CI only",latitude=35m,longitude=51m});
        var catalogOffer=Assert.Single(JsonSerializer.SerializeToElement(await service.PublicOffers(product,1,default)).GetProperty("items").EnumerateArray());
        Assert.True(catalogOffer.GetProperty("HennaSpecialOffer").GetBoolean());
        Assert.Equal(700_000L,catalogOffer.GetProperty("PriceRial").GetInt64());
        Assert.Equal(1_000_000L,catalogOffer.GetProperty("RegularPriceRial").GetInt64());
        async Task<Order> Purchase()
        {
            await Command(buyer,"SET_CART_ITEM",new{productId=product,quantity=1});
            var comparison=Assert.Single(JsonSerializer.SerializeToElement(await service.ComparisonAsync(buyer,addressId)).EnumerateArray());
            Assert.Equal(700_000L,comparison.GetProperty("itemsTotalRial").GetInt64());
            var q=await Command(buyer,"CREATE_QUOTE",new{sellerId=seller,addressId,purchaseType="PERSONAL",fulfillmentMode="PICKUP"});
            Assert.Equal(700_000L,q.GetProperty("ItemsTotalRial").GetInt64());
            Assert.Equal(activePlan.Id,q.GetProperty("Items")[0].GetProperty("SpecialPlanVersionId").GetGuid());
            var input=new{quoteId=q.GetProperty("Id").GetGuid(),unavailableDisposition="KEEP"};
            var cmd=Guid.NewGuid();var result=await Command(buyer,"PLACE_ORDER",input,cmd);
            Assert.True(JsonElement.DeepEquals(result,await Command(buyer,"PLACE_ORDER",input,cmd)));
            var placed=result.Deserialize<Order>()!;
            Assert.Equal(700_000L,placed.TotalRial);Assert.Equal(700_000L,placed.CashPaidRial);Assert.Equal(0,placed.CreditPaidRial);
            return placed;
        }
        var firstOrder=await Purchase();
        var afterFirst=JsonSerializer.Deserialize<Offer>((await db.Documents.AsNoTracking().SingleAsync(d=>d.Id==offerId)).Body)!;
        Assert.Equal(2,afterFirst.Version);Assert.Equal(1,HennaSpecialPricing.CommercialVersion(afterFirst));
        var secondOrder=await Purchase();
        var ledger=await HennaSpecialOfferLedger.ReservationsAsync(db,id,default);
        Assert.Equal(2,ledger.Length);
        Assert.Equal(600_000L,ledger.Sum(r=>r.AmountRial));
        Assert.Contains(ledger,r=>r.OrderId==firstOrder.Id&&r.FundingEvidenceId.HasValue);
        Assert.Contains(ledger,r=>r.OrderId==secondOrder.Id&&r.FundingEvidenceId.HasValue);
        await Command(buyer,"CANCEL_ORDER",new{orderId=secondOrder.Id,expectedVersion=1,confirmCancellation=true,cashRefundRial=700_000,creditRefundRial=0});
        // Cancellation restores stock, but conservative commercial capacity remains
        // held for reconciliation until a separately approved reversal policy exists.
        Assert.Equal(2,(await HennaSpecialOfferLedger.ReservationsAsync(db,id,default)).Length);
        var afterCancel=JsonSerializer.Deserialize<Offer>((await db.Documents.AsNoTracking().SingleAsync(d=>d.Id==offerId)).Body)!;
        Assert.Equal(1,HennaSpecialPricing.CommercialVersion(afterCancel));Assert.Equal(4,afterCancel.Stock);
        catalogOffer=Assert.Single(JsonSerializer.SerializeToElement(await service.PublicOffers(product,1,default)).GetProperty("items").EnumerateArray());
        Assert.False(catalogOffer.GetProperty("HennaSpecialOffer").GetBoolean());Assert.Equal(1_000_000L,catalogOffer.GetProperty("PriceRial").GetInt64());
        await Command(seller,"SELLER_ORDER_STATE",new{orderId=firstOrder.Id,expectedVersion=1,state="PREPARING"});
        clock.UtcNow=now.AddMinutes(1);
        await Command(seller,"SELLER_ORDER_STATE",new{orderId=firstOrder.Id,expectedVersion=2,state="READY_FOR_PICKUP"});
        clock.UtcNow=now.AddMinutes(2);
        await Command(buyer,"CONFIRM_PICKUP",new{orderId=firstOrder.Id,expectedVersion=3});
        await Command(admin,"SET_FEE_POLICY",new{version="ci-special-v1",fixedInvoiceFeeRial=5_000,approvalReference="CI fee"});
        Assert.Empty((await Command(admin,"BUILD_SETTLEMENTS",new{})).EnumerateArray());
        clock.UtcNow=now.AddDays(2);
        var settlement=Assert.Single((await Command(admin,"BUILD_SETTLEMENTS",new{})).EnumerateArray()).Deserialize<Settlement>()!;
        Assert.Equal(firstOrder.Id,settlement.OrderId);Assert.Equal(1_000_000L,settlement.GrossRial);
        Assert.Equal(300_000L,settlement.HennaSpecialDifferenceRial);Assert.Equal(995_000L,settlement.NetRial);
        Assert.Equal("FINANCE_REVIEW_REQUIRED",settlement.State);
        Assert.Empty((await Command(admin,"BUILD_SETTLEMENTS",new{})).EnumerateArray());
        var review=JsonSerializer.SerializeToElement(await service.FinanceUnbatchedReviewAsync(admin,1,default));
        Assert.Equal(300_000L,Assert.Single(review.GetProperty("items").EnumerateArray()).GetProperty("HennaSpecialDifferenceRial").GetInt64());
        var fundedList=JsonSerializer.SerializeToElement(await service.FinanceHennaSpecialOffersAsync(admin,1,default));
        var projection=fundedList.GetProperty("items")[0];
        Assert.Equal(600_000L,projection.GetProperty("reservedRial").GetInt64());
        Assert.Equal(300_000L,projection.GetProperty("payableRial").GetInt64());
        Assert.Equal(300_000L,projection.GetProperty("bySeller")[0].GetProperty("payableRial").GetInt64());
        Assert.False(await db.Documents.AnyAsync(d=>d.Kind=="PROGRAM"||d.Kind=="CREDIT"||d.Kind==SellerDailyPayoutEngine.Kind));
        Assert.False(await db.Journal.AnyAsync(j=>j.Event==HanaFeeAllocation.Reservation));
        var disabled=await Command(admin,"DISABLE_HENNA_SPECIAL_OFFER",new{planId=id,expectedVersion=2});
        Assert.Equal("DISABLED",disabled.GetProperty("state").GetString());
        Assert.Equal(3,await db.Documents.CountAsync(d=>d.Kind==HennaSpecialOfferContract.PlanKind));
    }
}
