using Hana.Infrastructure.Commerce;
using Xunit;

namespace Hana.Infrastructure.Tests;
public sealed class BuyerStoreRankingTests
{
 [Fact]
 public void TopThreeAreModeSpecificAndExcludeZeroStockAndOutOfRange()
 {
  var a=Guid.NewGuid();var b=Guid.NewGuid();
  BuyerStoreRank Store(int id,int distance,int price,bool complete=true,bool pickup=true,bool stock=true){
   var seller=Guid.Parse($"60000000-0000-4000-8000-{id:D12}");
   List<QuoteItem> available=stock?[new(Guid.NewGuid(),a,1,price,1)]:[];
   if(complete&&stock)available.Add(new(Guid.NewGuid(),b,1,100,1));
   List<CartItem> missing=complete&&stock?[]:stock?[new(b,1)]:[new(a,1),new(b,1)];
   return new(seller,pickup,distance,available,missing,available.Sum(i=>i.UnitPriceRial*i.Quantity));
  }
  var cheapest=Store(1,3900,100);var nearest=Store(2,20,800);var good=Store(3,1200,400);var fourth=Store(4,100,500);
  var partial=Store(5,1,1,false);var noStock=Store(6,2,0,false,true,false);var outside=Store(7,5000,1);
  var candidates=new[]{partial,noStock,outside,cheapest,nearest,good,fourth};
  Assert.Equal(new[]{cheapest.SellerId,good.SellerId,fourth.SellerId},BuyerStoreRanking.TopThree(candidates,"CHEAPEST").Select(c=>c.SellerId));
  Assert.Equal(new[]{nearest.SellerId,fourth.SellerId,good.SellerId},BuyerStoreRanking.TopThree(candidates,"NEAREST").Select(c=>c.SellerId));
  Assert.Equal(new[]{nearest.SellerId,fourth.SellerId,good.SellerId},BuyerStoreRanking.TopThree(candidates,"COMPLETE").Select(c=>c.SellerId));
  Assert.Equal(new[]{cheapest.SellerId,partial.SellerId},BuyerStoreRanking.TopThree(new[]{partial,noStock,outside,cheapest},"NEAREST").Select(c=>c.SellerId));
  Assert.Equal("DELIVERY_ETA_UNAVAILABLE",Assert.Throws<CommerceConflict>(()=>BuyerStoreRanking.TopThree(candidates,"FASTEST")).Message);
  Assert.Throws<ArgumentException>(()=>BuyerStoreRanking.TopThree(candidates,"invent"));
 }
}
