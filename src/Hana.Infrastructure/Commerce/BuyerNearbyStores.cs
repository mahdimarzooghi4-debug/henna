namespace Hana.Infrastructure.Commerce;
/// <summary>Physical-radius prefilter only; dispatch still requires a provider-confirmed route.
/// A shared entrance can have zero geometric distance; it does not meet Mono's positive-route requirement.</summary>
public static class BuyerNearbyStores
{
 public const double RadiusMeters=5000;
 public static double? DistanceMeters(decimal latitude,decimal longitude,decimal? storeLatitude,decimal? storeLongitude)
 {
  if(latitude is <-90 or >90||longitude is <-180 or >180||storeLatitude is null or <-90 or >90||storeLongitude is null or <-180 or >180||
    (latitude==0&&longitude==0)||(storeLatitude==0&&storeLongitude==0))return null;
  static double Rad(decimal value)=>(double)value*(Math.PI/180);
  var lat1=Rad(latitude);var lat2=Rad(storeLatitude.Value);
  var sinLat=Math.Sin((lat2-lat1)/2);var sinLon=Math.Sin(Rad(storeLongitude.Value-longitude)/2);
  var a=Math.Clamp(sinLat*sinLat+Math.Cos(lat1)*Math.Cos(lat2)*sinLon*sinLon,0,1);
  var metres=2*6371008.8*Math.Asin(Math.Sqrt(a));
  return double.IsFinite(metres)&&metres<RadiusMeters?metres:null;
 }
}
