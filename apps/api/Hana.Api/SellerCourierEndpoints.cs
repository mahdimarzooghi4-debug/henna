using Hana.Infrastructure.Commerce;
using Hana.Infrastructure.External;
using Hana.Infrastructure.Identity;

namespace Hana.Api;
internal static class SellerCourierEndpoints
{
 internal static void MapSellerCourier(this RouteGroupBuilder rest,WebApplication app)
 {
  rest.MapGet("/seller/notifications",(int? page,HttpContext http,IServiceProvider services,CancellationToken ct)=>
   services.GetRequiredService<CommerceService>().SellerNotificationsAsync((Guid)http.Items["CommerceActor"]!,page??1,ct));
  rest.MapMethods("/seller/orders/{id:guid}/courier",new[]{"GET","POST"},async(Guid id,HttpContext http,IServiceProvider services,CancellationToken ct)=>{
   var refresh=HttpMethods.IsPost(http.Request.Method);
   if(refresh&&(http.Request.ContentLength is >0||http.Request.Headers.ContainsKey("Transfer-Encoding")))return Results.BadRequest();
   if(id==Guid.Empty||http.Request.Query.Count!=0)return Results.BadRequest();
   var actor=(Guid)http.Items["CommerceActor"]!;
   var commerce=services.GetRequiredService<CommerceService>();
   var scope=await commerce.SellerCourierScopeAsync(actor,id,ct);
   MonoDeliveryStatusRead? observation=null;
   MonoDeliveryCorrelationSnapshot? correlation=null;
   var state=scope.Pickup?"PICKUP":!scope.Active?"NOT_ACTIVE":"DISABLED";
   if(scope.Active&&app.Configuration.GetValue<bool>("MonoLogistics:SellerCourierStatusEnabled"))
   {
    var correlations=services.GetRequiredService<IMonoDeliveryCorrelationStore>();
    var before=await correlations.FindAsync(id,ct);
    if(before is null)state="NOT_RECORDED";
    else {
     try {
      var read=await services.GetRequiredService<MonoDeliveryStatusReader>().InspectAsync(id,ct);
      state=Project(read);observation=read;correlation=before;
     }catch(MonoDeliveryCorrelationException)when(!ct.IsCancellationRequested){state="UNAVAILABLE";}
      catch(MonoLogisticsException)when(!ct.IsCancellationRequested){state="UNAVAILABLE";}
     if(await correlations.FindAsync(id,ct)!=before)return Results.Conflict();
    }
   }
   if(await commerce.SellerCourierScopeAsync(actor,id,ct)!=scope)return Results.Conflict();
   var header=http.Request.Headers.Authorization.ToString();
   if(await services.GetRequiredService<AuthSessionService>().ResolveAccountAsync(header[7..],ct)!=actor)return Results.Unauthorized();
   if(refresh&&observation is not null&&correlation is not null&&(state is "COURIER_ASSIGNED" or "ARRIVED_PICKUP")){
    if(correlation.State!=MonoDeliveryCorrelationStates.MissionLinked||correlation.MissionId!=observation.MissionId)
     return Results.Ok(new{orderId=id,state="NOT_CONFIRMED"});
    await commerce.RecordSellerCourierNoticeAsync(actor,id,scope,correlation,observation,ct);
   }
   return Results.Ok(new{orderId=id,state});
  });
 }
 // Existing provider contract supplies a verified mission stage, not the
 // courier name, phone, vehicle or arrival estimate. No fabricated identity.
 internal static string Project(MonoDeliveryStatusRead read)
 {
  if(read.ProviderStatus is null)return "NOT_CONFIRMED";
  if(read.ProviderStatus=="RECEIVED"&&read.MissionStatus is null)return "RECEIVED";
  if(string.IsNullOrEmpty(read.MissionId))return "UNAVAILABLE";
  return read.MissionStatus is "PROMISED" or "SEARCHING_COURIER" or "COURIER_ASSIGNED" or "ARRIVED_PICKUP"
      or "HANDED_TO_COURIER" or "PICKED_UP" or "IN_TRANSIT" or "ARRIVED_DROPOFF" or "DELIVERED" or "CANCELLED" or "FAILED"
      ?read.MissionStatus:"UNAVAILABLE";
 }
}
