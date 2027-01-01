namespace Hana.Infrastructure.Commerce;

/// <summary>Ordered allocation of confirmed, eligible and buyer-authorized integer rial amounts.
/// This calculation does not reserve funds, authorize credit or prove any provider payment.</summary>
public sealed record BuyerPaymentPlan(long TotalRial,long DiscountRial,long KalabargRial,long SupportRial,
    long WalletRial,long BnplRial,long GatewayRial)
{
    public static BuyerPaymentPlan Calculate(long total,long discount,long kalabarg,long support,long wallet,long bnpl)
    {
        if(total<0)throw new ArgumentException("Payment total.");
        var remaining=total;
        foreach(var amount in new[]{discount,kalabarg,support,wallet,bnpl})
        {
            if(amount<0||amount>remaining)throw new CommerceConflict("PAYMENT_SPLIT_INVALID");
            remaining-=amount;
        }
        return new(total,discount,kalabarg,support,wallet,bnpl,remaining);
    }

    /// <summary>Independent selection ceilings; an unselected source passes RequestedRial=0.
    /// The eligible ceiling must come from the corresponding authoritative source and, for
    /// restricted funds, cover only eligible residual lines after earlier allocations.</summary>
    public readonly record struct Selection(long RequestedRial,long VerifiedEligibleRial);

    /// <summary>Advisory checkout allocation before reservation or payment. Bound every selected
    /// source by its verified eligible amount and the remaining payable total. Exact confirmation
    /// must use Calculate (which rejects, rather than silently clips, inconsistent amounts).</summary>
    public static BuyerPaymentPlan CalculateCapped(long total,Selection discount,Selection kalabarg,
        Selection support,Selection wallet,Selection bnpl)
    {
        if(total<0)throw new ArgumentException("Payment total.");
        var remaining=total;
        long Use(Selection selected)
        {
            if(selected.RequestedRial<0||selected.VerifiedEligibleRial<0)
                throw new CommerceConflict("PAYMENT_SPLIT_INVALID");
            var applied=Math.Min(remaining,Math.Min(selected.RequestedRial,selected.VerifiedEligibleRial));
            remaining-=applied;
            return applied;
        }
        var d=Use(discount);
        var k=Use(kalabarg);
        var s=Use(support);
        var w=Use(wallet);
        var b=Use(bnpl);
        return new(total,d,k,s,w,b,remaining);
    }
}
