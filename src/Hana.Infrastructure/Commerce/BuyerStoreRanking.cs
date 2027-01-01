namespace Hana.Infrastructure.Commerce;

/// <summary>Ranks current observations only; no Mono ETA is inferred from physical distance.</summary>
public sealed record BuyerStoreRank(Guid SellerId,bool PickupAvailable,int DistanceMeters,IReadOnlyList<QuoteItem> Available,IReadOnlyList<CartItem> Missing,long TotalRial);
public static class BuyerStoreRanking
{
 public static string Validate(string? sort)=>sort switch{
  null or "CHEAPEST"=>"CHEAPEST",
  "COMPLETE"=>"COMPLETE",
  "NEAREST"=>"NEAREST",
  "FASTEST"=>throw new CommerceConflict("DELIVERY_ETA_UNAVAILABLE"),
  _=>throw new ArgumentException("Invalid comparison sort.")
 };
 private static string Coverage(BuyerStoreRank x)=>string.Join("|",x.Available.OrderBy(i=>i.ProductId).Select(i=>$"{i.ProductId:D}:{i.Quantity}"));
 public static IReadOnlyList<BuyerStoreRank> TopThree(IEnumerable<BuyerStoreRank> candidates,string sort){
  var mode=Validate(sort);
  var ready=candidates.Where(c=>c.Available.Count>0&&c.DistanceMeters is >=0 and <5000);
  var leading=ready.OrderBy(c=>c.Missing.Count>0).ThenByDescending(c=>c.PickupAvailable);
  // For partial baskets, never compare total prices of different sets of goods as if they were the same basket.
  var ordered=mode switch{
   "NEAREST"=>leading.ThenBy(c=>c.DistanceMeters).ThenBy(c=>c.Missing.Count).ThenBy(c=>c.Missing.Sum(i=>i.Quantity)).ThenBy(Coverage,StringComparer.Ordinal).ThenBy(c=>c.TotalRial),
   "COMPLETE"=>leading.ThenBy(c=>c.Missing.Count).ThenBy(c=>c.Missing.Sum(i=>i.Quantity)).ThenBy(c=>c.DistanceMeters).ThenBy(Coverage,StringComparer.Ordinal).ThenBy(c=>c.TotalRial),
   _=>leading.ThenBy(c=>c.Missing.Count).ThenBy(c=>c.Missing.Sum(i=>i.Quantity)).ThenBy(Coverage,StringComparer.Ordinal).ThenBy(c=>c.TotalRial).ThenBy(c=>c.DistanceMeters)
  };
  return ordered.ThenBy(c=>c.SellerId).Take(3).ToArray();
 }
}
