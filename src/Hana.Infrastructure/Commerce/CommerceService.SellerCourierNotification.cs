using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Hana.Infrastructure.External;
using Microsoft.EntityFrameworkCore;

namespace Hana.Infrastructure.Commerce;

public sealed partial class CommerceService
{
 // Durable in-app notice only. Inputs come exclusively from authenticated,
 // provider-verified reads (not from request body or a claimed courier event).
 public async Task RecordSellerCourierNoticeAsync(Guid seller,Guid orderId,SellerCourierScope expected,
  MonoDeliveryCorrelationSnapshot correlation,MonoDeliveryStatusRead observed,CancellationToken ct)
 {
  var code=observed.MissionStatus switch {
   "COURIER_ASSIGNED"=>"MONO_COURIER_ASSIGNED",
   "ARRIVED_PICKUP"=>"MONO_COURIER_ARRIVED_PICKUP",
   _=>null};
  if(code is null)return;
  if(!expected.Active||observed.OrderId!=orderId||correlation.OrderId!=orderId||
    !MonoIds.IsMissionId(observed.MissionId)||!MonoIds.IsDeliveryRequestId(observed.DeliveryRequestId)||observed.DeliveryRequestId!=correlation.DeliveryRequestId||
    observed.CorrelationRevision!=correlation.Revision||
    correlation.State!=MonoDeliveryCorrelationStates.MissionLinked||correlation.MissionId!=observed.MissionId||
    correlation.RequestFingerprint is not {Length:64} fingerprint||!fingerprint.All(c=>c is >= '0' and <= '9' or >= 'a' and <= 'f')||observed.ProviderStatus is null)
   throw new CommerceConflict("COURIER_SCOPE_CHANGED");
  await using var tx=await db.Database.BeginTransactionAsync(ct);
  // Same lock as the correlation writer. Lock the order row as well so
  // cancellation, ownership or revision cannot change during notice capture.
  var lockKey="mono-delivery-correlation:"+orderId.ToString("N");
  await db.Database.ExecuteSqlInterpolatedAsync($"SELECT pg_advisory_xact_lock(hashtextextended({lockKey}, 0))",ct);
  var orderRow=(await db.Documents.FromSqlInterpolated($"SELECT * FROM commerce.documents WHERE \"Id\"={orderId} AND \"Kind\"='ORDER' FOR UPDATE").AsNoTracking().ToListAsync(ct)).SingleOrDefault();
  if(orderRow is null||orderRow.Revision!=expected.DocumentRevision||
     await SellerCourierScopeAsync(seller,orderId,ct)!=expected)
   throw new CommerceConflict("COURIER_SCOPE_CHANGED");
  var persisted=await db.MonoDeliveryCorrelations.AsNoTracking().SingleOrDefaultAsync(x=>x.OrderId==orderId,ct);
  if(persisted is null||persisted.Revision!=correlation.Revision||
    persisted.State!=correlation.State||persisted.DeliveryRequestId!=correlation.DeliveryRequestId||persisted.MissionId!=correlation.MissionId||
    persisted.RequestFingerprint!=correlation.RequestFingerprint)
   throw new CommerceConflict("COURIER_SCOPE_CHANGED");
  var id=CourierNoticeId(seller,orderId,observed.MissionId!,code);
  var prior=await db.Documents.AsNoTracking().SingleOrDefaultAsync(x=>x.Id==id,ct);
  if(prior is not null){
   var notice=prior.Kind=="NOTIFICATION"?JsonSerializer.Deserialize<CommerceNotification>(prior.Body):null;
   if(prior.OwnerId!=seller||notice is null||notice.AccountId!=seller||notice.ResourceId!=orderId||notice.Code!=code)
    throw new CommerceConflict("COURIER_NOTIFICATION_CONFLICT");
  } else {
   var notice=new CommerceNotification(id,seller,code,orderId,clock.UtcNow,false);
   await Put(id,seller,"NOTIFICATION",notice,ct);
   await db.SaveChangesAsync(ct);
  }
  await tx.CommitAsync(ct);
 }
 // Seller-only chronological notification page. Existing buyer owner endpoint
 // is untouched; new notices should not be lost among UUID-ordered old rows.
 public async Task<object> SellerNotificationsAsync(Guid seller,int page,CancellationToken ct)
 {
  await Seller(seller,ct);
  if(page is <1 or >10000)throw new ArgumentException("Page.");
  var rows=await db.Documents.FromSqlInterpolated($"""
   SELECT * FROM commerce.documents WHERE "Kind"='NOTIFICATION' AND "OwnerId"={seller}
   ORDER BY ("Body"->>'CreatedAtUtc')::timestamptz DESC, "Id"
   LIMIT 20 OFFSET {(page-1)*20}
   """).AsNoTracking().ToListAsync(ct);
  var items=rows.Where(d=>JsonSerializer.Deserialize<CommerceNotification>(d.Body)?.AccountId==seller).Select(d=>JsonSerializer.Deserialize<JsonElement>(d.Body)).ToList();
  return new{items,page,pageSize=20};
 }
 // Stage is observed once per exact mission/order/seller. No provider id,
 // courier name/contact or fabricated provider event time is returned/stored.
 internal static Guid CourierNoticeId(Guid seller,Guid orderId,string missionId,string code)
 {
  var digest=SHA256.HashData(Encoding.UTF8.GetBytes($"hana-mono-notice:v1:{seller:N}:{orderId:N}:{missionId}:{code}"));
  digest[7]=(byte)((digest[7]&0x0f)|0x40);
  digest[8]=(byte)((digest[8]&0x3f)|0x80);
  return new Guid(digest.AsSpan(0,16));
 }
}
