using System.Text.Json;
using Hana.Infrastructure.Geography;
using Microsoft.EntityFrameworkCore;

namespace Hana.Infrastructure.Commerce;
public sealed partial class CommerceService
{
 // The advisory transaction lock in ExecuteAsync serializes address edits, default
 // changes and purchase commits. A deleted ID is retired, never re-created.
 private async Task<List<BuyerAddress>> BuyerAddresses(Guid actor,CancellationToken ct) {
  var rows=await LocalCommerceDb.Documents.Where(d=>d.Kind=="ADDRESS"&&d.OwnerId==actor).OrderBy(d=>d.Id).ToListAsync(ct);
  return rows.Select(d=>JsonSerializer.Deserialize<BuyerAddress>(d.Body)!).ToList();
 }
 private async Task<BuyerAddress> ActiveOwnedAddress(Guid actor,Guid id,CancellationToken ct) {
  var row=await LocalCommerceDb.Documents.SingleOrDefaultAsync(d=>d.Id==id&&d.OwnerId==actor&&d.Kind=="ADDRESS",ct)
   ??throw new CommerceMissing();
  var address=JsonSerializer.Deserialize<BuyerAddress>(row.Body)!;
  if(address.BuyerId!=actor)throw new CommerceMissing();
  return address;
 }
 private static void CheckAddressVersion(BuyerAddress current,JsonElement input) {
  if(current.Version!=Count(input,"expectedVersion",0,int.MaxValue-1))throw new CommerceConflict("ADDRESS_VERSION_CHANGED");
 }
 private async Task<object> SaveAddress(Guid actor,JsonElement input,CancellationToken ct) {
  var id=Id(input,"addressId");var row=await LocalCommerceDb.Documents.SingleOrDefaultAsync(d=>d.Id==id,ct);
  BuyerAddress? current=null;
  if(row is not null) {
   if(row.OwnerId!=actor||row.Kind!="ADDRESS")throw new CommerceMissing();
   current=JsonSerializer.Deserialize<BuyerAddress>(row.Body)!;
   if(current.BuyerId!=actor)throw new CommerceMissing();
   CheckAddressVersion(current,input);
  }else if(input.TryGetProperty("expectedVersion",out _)&&Count(input,"expectedVersion",0,int.MaxValue-1)!=0)throw new CommerceConflict("ADDRESS_VERSION_CHANGED");
  var cityId=Id(input,"cityId");
  if(!await LocalGeographyDb.Cities.AnyAsync(c=>c.Id==cityId&&c.State==GeographyStates.Selectable,ct))throw new CommerceMissing();
  if(!input.TryGetProperty("latitude",out var lat)||!lat.TryGetDecimal(out var latitude)||latitude is < -90 or >90||
     !input.TryGetProperty("longitude",out var lon)||!lon.TryGetDecimal(out var longitude)||longitude is < -180 or >180)throw new ArgumentException("Coordinates.");
  var label=OptionalText(input,"label",80)?.Trim();
  if(string.IsNullOrWhiteSpace(label))label=null;
  var addresses=await BuyerAddresses(actor,ct);
  bool isDefault=current?.IsDefault==true||!addresses.Any(a=>a.IsDefault);
  var address=new BuyerAddress(id,actor,cityId,Text(input,"text",1000),latitude,longitude,label,isDefault,checked((current?.Version??0)+1));
  await Put(id,actor,"ADDRESS",address,ct);
  return address;
 }
 private async Task<object> SetDefaultAddress(Guid actor,JsonElement input,CancellationToken ct) {
  var current=await ActiveOwnedAddress(actor,Id(input,"addressId"),ct);
  CheckAddressVersion(current,input);
  if(!current.IsDefault)await Put(current.Id,actor,"ADDRESS",current with{IsDefault=true},ct);
  foreach(var other in await BuyerAddresses(actor,ct))
   if(other.Id!=current.Id&&other.IsDefault)await Put(other.Id,actor,"ADDRESS",other with{IsDefault=false},ct);
  return current with{IsDefault=true};
 }
 private async Task<object> DeleteAddress(Guid actor,JsonElement input,CancellationToken ct) {
  var address=await ActiveOwnedAddress(actor,Id(input,"addressId"),ct);
  CheckAddressVersion(address,input);
  var row=await LocalCommerceDb.Documents.SingleAsync(d=>d.Id==address.Id,ct);
  row.Kind="DELETED_ADDRESS";row.Body=JsonSerializer.Serialize(new{address.Id});row.Revision=checked(row.Revision+1);
  var remaining=(await BuyerAddresses(actor,ct)).Where(a=>a.Id!=address.Id).ToList();
  if(remaining.Count>0&&!remaining.Any(a=>a.IsDefault))await Put(remaining[0].Id,actor,"ADDRESS",remaining[0] with{IsDefault=true},ct);
  // Return the owner's immutable pre-delete record to identify the completed command.
  // Existing orders retain their independent address snapshot.
  return address;
 }
}
