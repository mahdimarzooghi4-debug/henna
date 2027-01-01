using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;

namespace Hana.Infrastructure.Commerce;

/// <summary>A provider-neutral internal contract, NOT an external provider protocol.
/// No adapter, route, credential, runtime switch or payment authorization is registered here.
/// A future trusted adapter must verify provider authenticity and final capture independently
/// of any browser return. A customer-supplied payload is never confirmation evidence.</summary>
internal enum BuyerExternalPaymentSource { Kalabarg=1, Bnpl=2, Gateway=3 }

internal sealed record BuyerExternalPaymentIntent(
    Guid Id,Guid OrderId,Guid QuoteId,Guid BuyerId,Guid SellerId,string QuoteFingerprint,
    BuyerExternalPaymentSource Source,string ProviderCode,long AmountRial,
    BuyerPaymentPlan Plan,DateTimeOffset CreatedAtUtc);

internal sealed record VerifiedBuyerExternalPaymentProof(
    Guid IntentId,Guid OrderId,Guid QuoteId,Guid BuyerId,Guid SellerId,
    string QuoteFingerprint,BuyerExternalPaymentSource Source,string ProviderCode,
    string ProviderPaymentReference,long AmountRial,DateTimeOffset ConfirmedAtUtc);

/// <summary>Evidence of provider capture, not an order placement, allocation, or settlement.</summary>
internal sealed record BuyerExternalPaymentReceipt(Guid Id,VerifiedBuyerExternalPaymentProof Proof,BuyerPaymentPlan Plan);

internal static class BuyerExternalPaymentContract
{
    internal static string QuoteFingerprint(Quote quote)
    {
        // Stable binding to the quoted basket and checkout scope; exclude only Used,
        // which changes after successful order placement.
        return Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(new {
            quote.Id,quote.BuyerId,quote.SellerId,quote.AddressId,quote.PurchaseType,quote.FulfillmentMode,
            Items=quote.Items.OrderBy(i=>i.OfferId).ThenBy(i=>i.ProductId).ToArray(),
            Unavailable=quote.Unavailable.OrderBy(i=>i.ProductId).ToArray(),
            quote.ItemsTotalRial,quote.ExpiresAtUtc,quote.AddressSnapshot,quote.CartVersion,quote.CompanyVersion,quote.SellerAvailabilityVersion
        })));
    }

    internal static long PlannedAmount(BuyerPaymentPlan plan,BuyerExternalPaymentSource source)=>source switch
    {
        BuyerExternalPaymentSource.Kalabarg=>plan.KalabargRial,
        BuyerExternalPaymentSource.Bnpl=>plan.BnplRial,
        BuyerExternalPaymentSource.Gateway=>plan.GatewayRial,
        _=>throw new CommerceConflict("EXTERNAL_PAYMENT_INTENT_MISMATCH")
    };

    internal static bool ValidProviderCode(string value)=>value is not null
        &&Regex.IsMatch(value,@"\A[a-z0-9][a-z0-9_-]{0,39}\z");

    internal static bool ValidReference(string value)=>!string.IsNullOrWhiteSpace(value)
        &&value.Length<=240&&value==value.Trim()&&!value.Any(char.IsControl);

    internal static void ValidateIntent(BuyerExternalPaymentIntent intent,Quote quote)
    {
        if(intent.Id==Guid.Empty||intent.OrderId==Guid.Empty||intent.QuoteId==Guid.Empty||
           intent.BuyerId==Guid.Empty||intent.SellerId==Guid.Empty||
           intent.QuoteId!=quote.Id||intent.BuyerId!=quote.BuyerId||intent.SellerId!=quote.SellerId||
           intent.QuoteFingerprint!=QuoteFingerprint(quote)||!ValidProviderCode(intent.ProviderCode)||
           intent.Plan is null||intent.Plan.TotalRial!=quote.ItemsTotalRial||
           intent.Plan!=BuyerPaymentPlan.Calculate(intent.Plan.TotalRial,intent.Plan.DiscountRial,
               intent.Plan.KalabargRial,intent.Plan.SupportRial,intent.Plan.WalletRial,intent.Plan.BnplRial)||
           intent.AmountRial<=0||intent.AmountRial!=PlannedAmount(intent.Plan,intent.Source)||
           intent.CreatedAtUtc>=quote.ExpiresAtUtc)
            throw new CommerceConflict("EXTERNAL_PAYMENT_INTENT_MISMATCH");
    }

    /// <summary>Call before dispatching the next external payment, using persisted and verified
    /// same-plan receipts. A later provider capture can still be recorded as reconciliation
    /// evidence even if dispatch sequencing was violated; it never marks an order paid.</summary>
    internal static void RequireEarlierExternalConfirmations(BuyerExternalPaymentIntent intent,
        IReadOnlyList<BuyerExternalPaymentReceipt> earlierVerifiedReceipts)
    {
        var predecessors=intent.Source switch
        {
            BuyerExternalPaymentSource.Kalabarg=>Array.Empty<BuyerExternalPaymentSource>(),
            BuyerExternalPaymentSource.Bnpl=>new[]{BuyerExternalPaymentSource.Kalabarg},
            BuyerExternalPaymentSource.Gateway=>new[]{BuyerExternalPaymentSource.Kalabarg,BuyerExternalPaymentSource.Bnpl},
            _=>throw new CommerceConflict("EXTERNAL_PAYMENT_INTENT_MISMATCH")
        };
        if(earlierVerifiedReceipts.Any(p=>p.Proof is null||p.Plan!=intent.Plan||
            p.Proof.OrderId!=intent.OrderId||p.Proof.QuoteId!=intent.QuoteId||
            p.Proof.QuoteFingerprint!=intent.QuoteFingerprint||p.Proof.BuyerId!=intent.BuyerId||
            p.Proof.SellerId!=intent.SellerId||(int)p.Proof.Source>=(int)intent.Source||
            p.Proof.AmountRial<=0||p.Proof.AmountRial!=PlannedAmount(intent.Plan,p.Proof.Source))||
            earlierVerifiedReceipts.Select(p=>p.Proof.Source).Distinct().Count()!=earlierVerifiedReceipts.Count)
            throw new CommerceConflict("EXTERNAL_PAYMENT_PLAN_MISMATCH");
        foreach(var source in predecessors)
        {
            var expected=PlannedAmount(intent.Plan,source);
            var matching=earlierVerifiedReceipts.Where(p=>p.Proof.Source==source&&p.Proof.OrderId==intent.OrderId
                &&p.Proof.QuoteId==intent.QuoteId&&p.Proof.QuoteFingerprint==intent.QuoteFingerprint
                &&p.Proof.BuyerId==intent.BuyerId&&p.Proof.SellerId==intent.SellerId).ToArray();
            if(expected>0&&(matching.Length!=1||matching[0].Proof.AmountRial!=expected)
                ||expected==0&&matching.Length!=0)
                throw new CommerceConflict("EXTERNAL_PAYMENT_PRIOR_SOURCE_REQUIRED");
        }
    }

    internal static void ValidateProof(BuyerExternalPaymentIntent intent,VerifiedBuyerExternalPaymentProof proof,DateTimeOffset now)
    {
        if(proof.IntentId!=intent.Id||proof.OrderId!=intent.OrderId||proof.QuoteId!=intent.QuoteId||
           proof.BuyerId!=intent.BuyerId||proof.SellerId!=intent.SellerId||
           proof.QuoteFingerprint!=intent.QuoteFingerprint||proof.Source!=intent.Source||
           proof.ProviderCode!=intent.ProviderCode||proof.AmountRial!=intent.AmountRial||
           !ValidReference(proof.ProviderPaymentReference)||
           proof.ConfirmedAtUtc<intent.CreatedAtUtc||proof.ConfirmedAtUtc>now)
            throw new CommerceConflict("EXTERNAL_PAYMENT_PROOF_MISMATCH");
    }
}

/// <summary>Immutable internal checkpoint for a future official provider payment adapter.
/// Requires an authoritative persisted intent and a trusted, independently verified capture.
/// The shared PostgreSQL lock serializes the one-receipt-per-order-source check; provider
/// reference identity is additionally claimed by the document primary key across all orders.
/// Never marks an order paid or transfers/reserves funds. Late captures are evidence for
/// reconciliation; final placement still requires the live quote/funding checks.</summary>
internal static class BuyerExternalPaymentReceiptLedger
{
    internal const string IntentKind="BUYER_EXTERNAL_PAY_INTENT";
    internal const string ReceiptKind="BUYER_EXTERNAL_PAY_RECEIPT";

    internal static async Task<BuyerExternalPaymentReceipt> RecordVerifiedAsync(
        HanaCommerceDbContext db,VerifiedBuyerExternalPaymentProof proof,DateTimeOffset now,
        CancellationToken ct=default)
    {
        if(db.Database.CurrentTransaction is null)
            throw new InvalidOperationException("External payment evidence requires a transaction.");
        await db.Database.ExecuteSqlRawAsync("SELECT pg_advisory_xact_lock(48710261004)",ct);
        var document=await db.Documents.AsNoTracking().SingleOrDefaultAsync(d=>d.Id==proof.IntentId&&d.Kind==IntentKind,ct)
            ??throw new CommerceConflict("EXTERNAL_PAYMENT_INTENT_REQUIRED");
        var intent=JsonSerializer.Deserialize<BuyerExternalPaymentIntent>(document.Body)
            ??throw new CommerceConflict("EXTERNAL_PAYMENT_INTENT_REQUIRED");
        if(intent.Id!=document.Id||intent.BuyerId!=document.OwnerId)
            throw new CommerceConflict("EXTERNAL_PAYMENT_INTENT_MISMATCH");
        var quoted=await db.Documents.AsNoTracking().SingleOrDefaultAsync(d=>d.Id==intent.QuoteId&&d.Kind=="QUOTE",ct)
            ??throw new CommerceConflict("EXTERNAL_PAYMENT_INTENT_MISMATCH");
        var quote=JsonSerializer.Deserialize<Quote>(quoted.Body)
            ??throw new CommerceConflict("EXTERNAL_PAYMENT_INTENT_MISMATCH");
        if(quoted.OwnerId!=intent.BuyerId)
            throw new CommerceConflict("EXTERNAL_PAYMENT_INTENT_MISMATCH");
        BuyerExternalPaymentContract.ValidateIntent(intent,quote);
        BuyerExternalPaymentContract.ValidateProof(intent,proof,now);
        // Same provider payment reference can never capture twice, even under
        // different source types or across different buyers/orders.
        var identity=SHA256.HashData(Encoding.UTF8.GetBytes("HANA_EXTERNAL_PAYMENT_V1\n"+proof.ProviderCode+"\n"+proof.ProviderPaymentReference));
        var receiptId=new Guid(identity.AsSpan(0,16));
        var current=await db.Documents.AsNoTracking().SingleOrDefaultAsync(d=>d.Id==receiptId,ct);
        if(current is not null)
        {
            if(current.Kind!=ReceiptKind||current.OwnerId!=intent.OrderId)
                throw new CommerceConflict("EXTERNAL_PAYMENT_REFERENCE_USED");
            var previous=JsonSerializer.Deserialize<BuyerExternalPaymentReceipt>(current.Body);
            if(previous is null||previous.Id!=current.Id||previous.Proof!=proof||previous.Plan!=intent.Plan)
                throw new CommerceConflict("EXTERNAL_PAYMENT_REFERENCE_USED");
            return previous;
        }
        var prior=await db.Documents.AsNoTracking().Where(d=>d.Kind==ReceiptKind&&d.OwnerId==intent.OrderId).Take(4).ToListAsync(ct);
        if(prior.Count>3)throw new CommerceConflict("EXTERNAL_PAYMENT_ORDER_SOURCE_ALREADY_CONFIRMED");
        foreach(var row in prior)
        {
            var receipt=JsonSerializer.Deserialize<BuyerExternalPaymentReceipt>(row.Body);
            if(receipt is null||receipt.Id!=row.Id||receipt.Proof is null||receipt.Plan!=intent.Plan||receipt.Proof.OrderId!=intent.OrderId||
               receipt.Proof.Source==intent.Source||receipt.Proof.QuoteId!=intent.QuoteId||
               receipt.Proof.QuoteFingerprint!=intent.QuoteFingerprint||receipt.Proof.BuyerId!=intent.BuyerId||
               receipt.Proof.SellerId!=intent.SellerId)
                throw new CommerceConflict("EXTERNAL_PAYMENT_ORDER_SOURCE_ALREADY_CONFIRMED");
            var earlierRow=await db.Documents.AsNoTracking().SingleOrDefaultAsync(
                d=>d.Id==receipt.Proof.IntentId&&d.Kind==IntentKind,ct);
            if(earlierRow is null||earlierRow.OwnerId!=intent.BuyerId)
                throw new CommerceConflict("EXTERNAL_PAYMENT_PLAN_MISMATCH");
            var earlierIntent=JsonSerializer.Deserialize<BuyerExternalPaymentIntent>(earlierRow.Body);
            if(earlierIntent is null||earlierIntent.Id!=earlierRow.Id||earlierIntent.Plan!=intent.Plan)
                throw new CommerceConflict("EXTERNAL_PAYMENT_PLAN_MISMATCH");
            BuyerExternalPaymentContract.ValidateIntent(earlierIntent,quote);
            BuyerExternalPaymentContract.ValidateProof(earlierIntent,receipt.Proof,now);
        }
        // Recording authenticated capture evidence is not dispatch or placement. If a
        // provider captures out of sequence, this evidence remains available to reconcile;
        // dispatch must use RequireEarlierExternalConfirmations before any gateway request.
        var result=new BuyerExternalPaymentReceipt(receiptId,proof,intent.Plan);
        db.Documents.Add(new CommerceDocument{Id=receiptId,OwnerId=intent.OrderId,Kind=ReceiptKind,
            Body=JsonSerializer.Serialize(result),Revision=1});
        await db.SaveChangesAsync(ct);
        return result;
    }
}

/// <summary>Internal request snapshot for a future official Kalabarg validation call.
/// Eligibility must have already been established from authoritative catalog/provider policy,
/// and discount amounts allocated to exact quote lines. This is NOT payment evidence.</summary>
internal sealed record KalabargInquiryLine(Guid OfferId,Guid ProductId,int Quantity,long UnitPriceRial,long DiscountRial)
{
    internal long EligibleNetRial=>checked(UnitPriceRial*Quantity-DiscountRial);
}

internal sealed record VerifiedKalabargAllowance(Guid InquiryId,Guid QuoteId,Guid BuyerId,Guid SellerId,
    string BasketFingerprint,long AllowedRial,string ProviderAuthorizationReference);

internal sealed class KalabargInquiry
{
    internal Guid InquiryId { get; }
    internal Guid QuoteId { get; }
    internal Guid BuyerId { get; }
    internal Guid SellerId { get; }
    internal string BasketFingerprint { get; }
    internal IReadOnlyList<KalabargInquiryLine> EligibleLines { get; }
    internal long EligibleNetRial { get; }
    internal DateTimeOffset ExpiresAtUtc { get; }
    // The user obtains this outside Hana. Specially excluded from serialization;
    // the future authorized adapter uses it directly and never logs/persists it.
    [JsonIgnore] internal string UserCode { get; }

    private KalabargInquiry(Quote quote,string code,KalabargInquiryLine[] lines,long net)
    {
        InquiryId=Guid.NewGuid();QuoteId=quote.Id;BuyerId=quote.BuyerId;SellerId=quote.SellerId;
        UserCode=code;EligibleLines=Array.AsReadOnly(lines);EligibleNetRial=net;ExpiresAtUtc=quote.ExpiresAtUtc;
        BasketFingerprint=Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(new {
            Quote=BuyerExternalPaymentContract.QuoteFingerprint(quote),Lines=lines
        })));
    }

    internal static KalabargInquiry Create(Quote quote,DateTimeOffset now,string userCode,
        IReadOnlySet<Guid> verifiedEligibleOfferIds,IReadOnlyDictionary<Guid,long> appliedDiscountByOfferId)
    {
        if(quote.Id==Guid.Empty||quote.BuyerId==Guid.Empty||quote.SellerId==Guid.Empty
            ||quote.Used||quote.ExpiresAtUtc<=now||string.IsNullOrWhiteSpace(userCode)||userCode.Length>120||userCode.Any(char.IsControl)
            ||quote.Items.Count is <1 or >100||verifiedEligibleOfferIds.Count==0
            ||quote.Items.Any(i=>i.OfferId==Guid.Empty||i.ProductId==Guid.Empty||i.Quantity<=0||i.UnitPriceRial<=0)
            ||quote.Items.Select(i=>i.OfferId).Distinct().Count()!=quote.Items.Count
            ||verifiedEligibleOfferIds.Except(quote.Items.Select(i=>i.OfferId)).Any()
            ||appliedDiscountByOfferId.Keys.Except(quote.Items.Select(i=>i.OfferId)).Any())
            throw new CommerceConflict("KALABARG_INQUIRY_INVALID");
        long total=0;long eligible=0;
        var lines=new List<KalabargInquiryLine>();
        foreach(var item in quote.Items.OrderBy(i=>i.OfferId))
        {
            var gross=checked(item.UnitPriceRial*item.Quantity);
            var discount=appliedDiscountByOfferId.GetValueOrDefault(item.OfferId);
            if(discount<0||discount>gross)throw new CommerceConflict("KALABARG_INQUIRY_INVALID");
            total=checked(total+gross);
            if(!verifiedEligibleOfferIds.Contains(item.OfferId))continue;
            var line=new KalabargInquiryLine(item.OfferId,item.ProductId,item.Quantity,item.UnitPriceRial,discount);
            lines.Add(line);eligible=checked(eligible+line.EligibleNetRial);
        }
        if(total!=quote.ItemsTotalRial||eligible<=0)
            throw new CommerceConflict("KALABARG_INQUIRY_INVALID");
        return new KalabargInquiry(quote,userCode,lines.ToArray(),eligible);
    }

    /// <summary>Applies only the official adapter's verified allowance for this exact inquiry.
    /// A successful allowance is a ceiling, not proof that funds were captured.</summary>
    internal long ValidateVerifiedAllowance(VerifiedKalabargAllowance response,DateTimeOffset now)
    {
        if(now>=ExpiresAtUtc||response.InquiryId!=InquiryId||response.QuoteId!=QuoteId||response.BuyerId!=BuyerId||
           response.SellerId!=SellerId||response.BasketFingerprint!=BasketFingerprint||
           !BuyerExternalPaymentContract.ValidReference(response.ProviderAuthorizationReference)||
           response.AllowedRial<0||response.AllowedRial>EligibleNetRial)
            throw new CommerceConflict("KALABARG_ALLOWANCE_MISMATCH");
        return response.AllowedRial;
    }
}
