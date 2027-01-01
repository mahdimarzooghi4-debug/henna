using System.Text.Json;
using Hana.Infrastructure.Commerce;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using Xunit;

namespace Hana.Infrastructure.Tests;

public sealed class BuyerExternalPaymentContractTests
{
    [Fact]
    public void IndependentSelectionsRespectEachVerifiedCapAndGatewayPaysOnlyRemainder()
    {
        // User's one-million-toman example, integer rial throughout.
        var example=BuyerPaymentPlan.CalculateCapped(10_000_000,new(0,0),new(0,0),
            new(9_000_000,9_000_000),new(500_000,500_000),new(250_000,250_000));
        Assert.Equal(250_000,example.GatewayRial);
        var plan=BuyerPaymentPlan.CalculateCapped(10_000,new(1_000,900),new(2_000,1_500),
            new(9_000,3_000),new(2_000,2_000),new(4_000,4_000));
        Assert.Equal(new BuyerPaymentPlan(10_000,900,1_500,3_000,2_000,2_600,0),plan);
        Assert.Equal(10_000,BuyerPaymentPlan.CalculateCapped(10_000,new(0,1_000),new(0,2_000),
            new(0,3_000),new(0,4_000),new(0,5_000)).GatewayRial);
        Assert.Equal(0,BuyerPaymentPlan.CalculateCapped(long.MaxValue,new(long.MaxValue,long.MaxValue),
            new(long.MaxValue,long.MaxValue),new(long.MaxValue,long.MaxValue),
            new(long.MaxValue,long.MaxValue),new(long.MaxValue,long.MaxValue)).GatewayRial);
        Assert.Throws<CommerceConflict>(()=>BuyerPaymentPlan.CalculateCapped(100,new(0,0),new(0,0),
            new(0,0),new(-1,100),new(0,0)));
        Assert.Throws<CommerceConflict>(()=>BuyerPaymentPlan.CalculateCapped(100,new(0,0),new(0,0),
            new(0,0),new(100,-1),new(0,0)));
    }

    private static Quote QuoteFor(DateTimeOffset now,Guid? buyer=null)
    {
        var actor=buyer??Guid.NewGuid();
        var address=new BuyerAddress(Guid.NewGuid(),actor,Guid.NewGuid(),"CI sample",35m,51m);
        return new Quote(Guid.NewGuid(),actor,Guid.NewGuid(),address.Id,"PERSONAL","PICKUP",
            new(){new(Guid.NewGuid(),Guid.NewGuid(),2,2500,1,1),new(Guid.NewGuid(),Guid.NewGuid(),1,5000,1,1)},
            new(),10_000,now.AddMinutes(5),false,address,1);
    }

    private static BuyerExternalPaymentIntent Intent(Quote quote,Guid orderId,
        BuyerExternalPaymentSource source,BuyerPaymentPlan plan,DateTimeOffset now,string provider="ci-provider")
        =>new(Guid.NewGuid(),orderId,quote.Id,quote.BuyerId,quote.SellerId,
            BuyerExternalPaymentContract.QuoteFingerprint(quote),source,provider,
            BuyerExternalPaymentContract.PlannedAmount(plan,source),plan,now);

    private static VerifiedBuyerExternalPaymentProof Proof(BuyerExternalPaymentIntent intent,
        string reference,DateTimeOffset confirmedAt)
        =>new(intent.Id,intent.OrderId,intent.QuoteId,intent.BuyerId,intent.SellerId,intent.QuoteFingerprint,
            intent.Source,intent.ProviderCode,reference,intent.AmountRial,confirmedAt);

    [Fact]
    public void KalabargCheckOnlyUsesEligibleExactPostDiscountQuoteLinesAndBoundVerifiedAllowance()
    {
        var now=DateTimeOffset.UtcNow;
        var quote=QuoteFor(now);
        var eligible=quote.Items[0];
        var code="CI-CODE-FROM-EXTERNAL-SOURCE";
        var request=KalabargInquiry.Create(quote,now,code,
            new HashSet<Guid>{eligible.OfferId},new Dictionary<Guid,long>{{eligible.OfferId,1_000}});
        Assert.Equal(code,request.UserCode);
        var line=Assert.Single(request.EligibleLines);
        Assert.Equal(eligible.ProductId,line.ProductId);Assert.Equal(eligible.OfferId,line.OfferId);
        Assert.Equal(2,line.Quantity);Assert.Equal(2500,line.UnitPriceRial);
        Assert.Equal(1000,line.DiscountRial);Assert.Equal(4000,request.EligibleNetRial);
        Assert.DoesNotContain(code,JsonSerializer.Serialize(request));
        var official=new VerifiedKalabargAllowance(request.InquiryId,request.QuoteId,request.BuyerId,
            request.SellerId,request.BasketFingerprint,3000,"CI-approved-provider-proof");
        Assert.Equal(3000,request.ValidateVerifiedAllowance(official,now));
        Assert.Throws<CommerceConflict>(()=>request.ValidateVerifiedAllowance(official,quote.ExpiresAtUtc));
        Assert.Equal(0,request.ValidateVerifiedAllowance(official with{AllowedRial=0},now));
        Assert.Throws<CommerceConflict>(()=>request.ValidateVerifiedAllowance(official with{AllowedRial=4001},now));
        Assert.Throws<CommerceConflict>(()=>request.ValidateVerifiedAllowance(official with{InquiryId=Guid.NewGuid()},now));
        Assert.Throws<CommerceConflict>(()=>request.ValidateVerifiedAllowance(official with{QuoteId=Guid.NewGuid()},now));
        Assert.Throws<CommerceConflict>(()=>request.ValidateVerifiedAllowance(official with{BuyerId=Guid.NewGuid()},now));
        Assert.Throws<CommerceConflict>(()=>request.ValidateVerifiedAllowance(official with{ProviderAuthorizationReference=""},now));
        var changed=KalabargInquiry.Create(quote,now,code,
            new HashSet<Guid>{eligible.OfferId},new Dictionary<Guid,long>{{eligible.OfferId,500}});
        Assert.NotEqual(request.BasketFingerprint,changed.BasketFingerprint);
        var differentCode=KalabargInquiry.Create(quote,now,"CI-ANOTHER-CODE",
            new HashSet<Guid>{eligible.OfferId},new Dictionary<Guid,long>{{eligible.OfferId,1_000}});
        Assert.NotEqual(request.InquiryId,differentCode.InquiryId);
        Assert.Throws<CommerceConflict>(()=>differentCode.ValidateVerifiedAllowance(official,now));
        Assert.Throws<CommerceConflict>(()=>KalabargInquiry.Create(quote,now,code,
            new HashSet<Guid>{Guid.NewGuid()},new Dictionary<Guid,long>()));
        Assert.Throws<CommerceConflict>(()=>KalabargInquiry.Create(quote,now,code,
            new HashSet<Guid>{eligible.OfferId},new Dictionary<Guid,long>{{eligible.OfferId,5001}}));
    }

    [Fact]
    public void ProofRequiresExactOrderQuoteBuyerSellerSourceProviderAmountAndImmutableBasket()
    {
        var now=DateTimeOffset.UtcNow;
        var quote=QuoteFor(now);
        var plan=BuyerPaymentPlan.Calculate(10000,0,2000,1000,1000,1500);
        var intent=Intent(quote,Guid.NewGuid(),BuyerExternalPaymentSource.Bnpl,plan,now);
        var proof=Proof(intent,"CI-provider-capture",now.AddSeconds(1));
        BuyerExternalPaymentContract.ValidateIntent(intent,quote);
        BuyerExternalPaymentContract.ValidateProof(intent,proof,now.AddSeconds(2));
        Assert.Throws<CommerceConflict>(()=>BuyerExternalPaymentContract.ValidateIntent(intent,quote with{ItemsTotalRial=9999}));
        Assert.Throws<CommerceConflict>(()=>BuyerExternalPaymentContract.ValidateIntent(intent with{AmountRial=1},quote));
        Assert.Throws<CommerceConflict>(()=>BuyerExternalPaymentContract.ValidateIntent(intent with{Plan=plan with{GatewayRial=1}},quote));
        Assert.Throws<CommerceConflict>(()=>BuyerExternalPaymentContract.ValidateProof(intent,proof with{OrderId=Guid.NewGuid()},now.AddSeconds(2)));
        Assert.Throws<CommerceConflict>(()=>BuyerExternalPaymentContract.ValidateProof(intent,proof with{QuoteId=Guid.NewGuid()},now.AddSeconds(2)));
        Assert.Throws<CommerceConflict>(()=>BuyerExternalPaymentContract.ValidateProof(intent,proof with{BuyerId=Guid.NewGuid()},now.AddSeconds(2)));
        Assert.Throws<CommerceConflict>(()=>BuyerExternalPaymentContract.ValidateProof(intent,proof with{SellerId=Guid.NewGuid()},now.AddSeconds(2)));
        Assert.Throws<CommerceConflict>(()=>BuyerExternalPaymentContract.ValidateProof(intent,proof with{Source=BuyerExternalPaymentSource.Gateway},now.AddSeconds(2)));
        Assert.Throws<CommerceConflict>(()=>BuyerExternalPaymentContract.ValidateProof(intent,proof with{ProviderCode="other-provider"},now.AddSeconds(2)));
        Assert.Throws<CommerceConflict>(()=>BuyerExternalPaymentContract.ValidateProof(intent,proof with{AmountRial=1499},now.AddSeconds(2)));
        Assert.Throws<CommerceConflict>(()=>BuyerExternalPaymentContract.ValidateProof(intent,proof with{ProviderPaymentReference=""},now.AddSeconds(2)));
        Assert.Throws<CommerceConflict>(()=>BuyerExternalPaymentContract.ValidateProof(intent,proof with{ConfirmedAtUtc=now.AddSeconds(3)},now.AddSeconds(2)));
        Assert.Throws<CommerceConflict>(()=>BuyerExternalPaymentContract.ValidateProof(intent,proof with{QuoteFingerprint=new string('F',64)},now.AddSeconds(2)));
        // A later Used flag should not break exact replay; price/quantity changes must.
        Assert.Equal(BuyerExternalPaymentContract.QuoteFingerprint(quote),BuyerExternalPaymentContract.QuoteFingerprint(quote with{Used=true}));
        var changed=quote with{Items=quote.Items.Select(i=>i with{UnitPriceRial=i.UnitPriceRial+1}).ToList()};
        Assert.NotEqual(intent.QuoteFingerprint,BuyerExternalPaymentContract.QuoteFingerprint(changed));
    }

    [Fact]
    public void BankAndBnplDispatchWaitForEarlierSelectedExternalConfirmations()
    {
        var now=DateTimeOffset.UtcNow;var quote=QuoteFor(now);var orderId=Guid.NewGuid();
        var plan=BuyerPaymentPlan.Calculate(10000,0,2000,1000,1000,1500);
        var kala=Intent(quote,orderId,BuyerExternalPaymentSource.Kalabarg,plan,now);
        var bnpl=Intent(quote,orderId,BuyerExternalPaymentSource.Bnpl,plan,now);
        var gateway=Intent(quote,orderId,BuyerExternalPaymentSource.Gateway,plan,now);
        var kalaReceipt=new BuyerExternalPaymentReceipt(Guid.NewGuid(),Proof(kala,"CI-kala",now),plan);
        var bnplReceipt=new BuyerExternalPaymentReceipt(Guid.NewGuid(),Proof(bnpl,"CI-bnpl",now),plan);
        Assert.Throws<CommerceConflict>(()=>BuyerExternalPaymentContract.RequireEarlierExternalConfirmations(bnpl,[]));
        BuyerExternalPaymentContract.RequireEarlierExternalConfirmations(bnpl,[kalaReceipt]);
        Assert.Throws<CommerceConflict>(()=>BuyerExternalPaymentContract.RequireEarlierExternalConfirmations(gateway,[kalaReceipt]));
        Assert.Throws<CommerceConflict>(()=>BuyerExternalPaymentContract.RequireEarlierExternalConfirmations(gateway,[kalaReceipt,
            bnplReceipt with{Proof=bnplReceipt.Proof with{OrderId=Guid.NewGuid()}}]));
        BuyerExternalPaymentContract.RequireEarlierExternalConfirmations(gateway,[kalaReceipt,bnplReceipt]);
    }

    [Fact]
    public async Task ConfirmationLedgerIsTransactionalAppendOnlyAndNeverDoubleCountsProviderReferenceOrSource()
    {
        var connection=Environment.GetEnvironmentVariable("ConnectionStrings__IdentityDb");
        if(string.IsNullOrWhiteSpace(connection))return; // existing CI supplies disposable PostgreSQL
        var database="external_pay_test_"+Guid.NewGuid().ToString("N");
        await using(var c=new NpgsqlConnection(connection))
        {
            await c.OpenAsync();
            await using var create=new NpgsqlCommand("CREATE DATABASE "+database,c);
            await create.ExecuteNonQueryAsync();
        }
        connection=new NpgsqlConnectionStringBuilder(connection){Database=database}.ConnectionString;
        await using var db=new HanaCommerceDbContext(new DbContextOptionsBuilder<HanaCommerceDbContext>().UseNpgsql(connection).Options);
        await db.Database.MigrateAsync();
        var now=DateTimeOffset.UtcNow;var quote=QuoteFor(now);var otherQuote=QuoteFor(now);var order=Guid.NewGuid();
        var plan=BuyerPaymentPlan.Calculate(10000,0,2000,1000,1000,1500);
        var first=Intent(quote,order,BuyerExternalPaymentSource.Bnpl,plan,now);
        var retry=Intent(quote,order,BuyerExternalPaymentSource.Bnpl,plan,now);
        var foreign=Intent(otherQuote,Guid.NewGuid(),BuyerExternalPaymentSource.Bnpl,plan,now);
        void Seed(Guid id,Guid owner,string kind,object body)=>db.Documents.Add(new CommerceDocument{
            Id=id,OwnerId=owner,Kind=kind,Body=JsonSerializer.Serialize(body),Revision=1});
        Seed(quote.Id,quote.BuyerId,"QUOTE",quote);Seed(otherQuote.Id,otherQuote.BuyerId,"QUOTE",otherQuote);
        foreach(var intent in new[]{first,retry,foreign})Seed(intent.Id,intent.BuyerId,BuyerExternalPaymentReceiptLedger.IntentKind,intent);
        await db.SaveChangesAsync();
        var proof=Proof(first,"CI-SAME-PROVIDER-REFERENCE",now.AddSeconds(1));
        var verifiedAt=now.AddSeconds(2);
        await Assert.ThrowsAsync<InvalidOperationException>(()=>BuyerExternalPaymentReceiptLedger.RecordVerifiedAsync(db,proof,verifiedAt));
        await using(var tx=await db.Database.BeginTransactionAsync())
        {
            await Assert.ThrowsAsync<CommerceConflict>(()=>BuyerExternalPaymentReceiptLedger.RecordVerifiedAsync(db,
                proof with{IntentId=Guid.NewGuid()},verifiedAt));
            await Assert.ThrowsAsync<CommerceConflict>(()=>BuyerExternalPaymentReceiptLedger.RecordVerifiedAsync(db,
                proof with{AmountRial=1499},verifiedAt));
            await BuyerExternalPaymentReceiptLedger.RecordVerifiedAsync(db,proof,verifiedAt);
            await tx.RollbackAsync();
        }
        db.ChangeTracker.Clear();
        Assert.False(await db.Documents.AnyAsync(d=>d.Kind==BuyerExternalPaymentReceiptLedger.ReceiptKind));
        BuyerExternalPaymentReceipt receipt;
        await using(var tx=await db.Database.BeginTransactionAsync())
        {
            receipt=await BuyerExternalPaymentReceiptLedger.RecordVerifiedAsync(db,proof,verifiedAt);
            await tx.CommitAsync();
        }
        db.ChangeTracker.Clear();
        await using(var tx=await db.Database.BeginTransactionAsync())
        {
            Assert.Equal(receipt,await BuyerExternalPaymentReceiptLedger.RecordVerifiedAsync(db,proof,verifiedAt.AddSeconds(1)));
            Assert.Equal("EXTERNAL_PAYMENT_REFERENCE_USED",(await Assert.ThrowsAsync<CommerceConflict>(()=>
                BuyerExternalPaymentReceiptLedger.RecordVerifiedAsync(db,Proof(foreign,proof.ProviderPaymentReference,proof.ConfirmedAtUtc),verifiedAt))).Message);
            Assert.Equal("EXTERNAL_PAYMENT_ORDER_SOURCE_ALREADY_CONFIRMED",(await Assert.ThrowsAsync<CommerceConflict>(()=>
                BuyerExternalPaymentReceiptLedger.RecordVerifiedAsync(db,Proof(retry,"CI-OTHER-REFERENCE",proof.ConfirmedAtUtc),verifiedAt))).Message);
            await tx.CommitAsync();
        }
        var document=await db.Documents.SingleAsync(d=>d.Kind==BuyerExternalPaymentReceiptLedger.ReceiptKind);
        Assert.Equal(receipt.Id,document.Id);
        Assert.False(await db.Documents.AnyAsync(d=>d.Kind=="ORDER"));
        Assert.False(await db.Journal.AnyAsync(j=>j.Event=="MONEY_TRANSFER"));
        document.Revision++;
        await Assert.ThrowsAsync<InvalidOperationException>(()=>db.SaveChangesAsync());
    }
}
