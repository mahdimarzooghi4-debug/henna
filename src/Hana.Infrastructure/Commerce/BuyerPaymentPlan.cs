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
}
