using System.Numerics;

namespace Hana.Infrastructure.Commerce;

/// <summary>Exact whole-rial discount allocation over already validated eligible lines.
/// The caller must provide a persisted issuer/funding snapshot and a stable sorted
/// line identity; this utility authorizes neither a coupon nor a payment.
/// </summary>
public static class BuyerCouponAllocation
{
    public sealed record EligibleLine(Guid Id,long GrossRial,bool Eligible);
    public sealed record AllocatedLine(Guid Id,long GrossRial,long DiscountRial);

    public static IReadOnlyList<AllocatedLine> Allocate(IReadOnlyList<EligibleLine> lines,long discountRial)
    {
        if(lines.Count==0||lines.Count>100||discountRial<0||
           lines.Any(x=>x.Id==Guid.Empty||x.GrossRial<=0)||
           lines.Select(x=>x.Id).Distinct().Count()!=lines.Count)
            throw new CommerceConflict("DISCOUNT_ALLOCATION_INVALID");
        // BigInteger avoids overflow in the product of two valid Int64 monetary amounts.
        var total=lines.Where(x=>x.Eligible).Aggregate(BigInteger.Zero,(s,x)=>s+x.GrossRial);
        if(total>long.MaxValue||discountRial>total)
            throw new CommerceConflict("DISCOUNT_ALLOCATION_INVALID");
        if(discountRial==0)return lines.Select(x=>new AllocatedLine(x.Id,x.GrossRial,0)).ToArray();
        var rows=lines.Select(x=>{
            var scaled=x.Eligible?(BigInteger)x.GrossRial*discountRial:BigInteger.Zero;
            return (Line:x,Floor:(long)(scaled/total),Remainder:scaled%total);
        }).ToArray();
        var remaining=discountRial-rows.Sum(x=>x.Floor);
        // Stable largest remainder: greater fractional remainder first, then immutable line Id.
        var increment=rows.Where(x=>x.Line.Eligible&&x.Remainder>0)
            .OrderByDescending(x=>x.Remainder).ThenBy(x=>x.Line.Id)
            .Take(checked((int)remaining)).Select(x=>x.Line.Id).ToHashSet();
        if(increment.Count!=remaining)throw new CommerceConflict("DISCOUNT_ALLOCATION_INVALID");
        return rows.Select(x=>new AllocatedLine(x.Line.Id,x.Line.GrossRial,
           checked(x.Floor+(increment.Contains(x.Line.Id)?1:0)))).ToArray();
    }

    /// <summary>Only actually charged net funds are refundable. Difference of cumulative
    /// integer floors means repeated partial refunds telescope to the paid line amount.</summary>
    public static long RefundableNet(long grossRial,long discountRial,int quantity,int alreadyRefunded,int newQuantity)
    {
        if(grossRial<=0||discountRial<0||discountRial>grossRial||quantity<=0||
           alreadyRefunded<0||newQuantity<=0||alreadyRefunded>quantity-newQuantity)
            throw new CommerceConflict("DISCOUNT_REFUND_INVALID");
        var net=(BigInteger)grossRial-discountRial;
        return checked((long)(net*(alreadyRefunded+newQuantity)/quantity-net*alreadyRefunded/quantity));
    }
}
