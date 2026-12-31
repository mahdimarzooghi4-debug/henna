using System.Text.Json;
using Microsoft.EntityFrameworkCore;
namespace Hana.Infrastructure.Commerce;
public sealed record AllocationTrainingMode(Guid Id,string Mode,int Version,Guid UpdatedBy,DateTimeOffset? UpdatedAtUtc);
public sealed partial class CommerceService
{
 private const string TrainingModeKind="ALLOCATION_TRAINING_MODE";
 private static readonly Guid TrainingModeId=new("58a28c9a-1d66-471d-8a20-d48b73a73102");
 public async Task<AllocationTrainingMode> AllocationTrainingModeAsync(CancellationToken ct)
 {
  var doc=await db.Documents.AsNoTracking().SingleOrDefaultAsync(d=>d.Id==TrainingModeId&&d.OwnerId==Guid.Empty&&d.Kind==TrainingModeKind,ct);
  if(doc is null)return new(TrainingModeId,"MANUAL",0,Guid.Empty,null);
  var mode=JsonSerializer.Deserialize<AllocationTrainingMode>(doc.Body);
  if(mode is null||mode.Id!=TrainingModeId||mode.Mode is not("MANUAL" or "AUTOMATIC")||mode.Version<1||mode.UpdatedBy==Guid.Empty||mode.UpdatedAtUtc is null)throw new CommerceConflict("TRAINING_MODE_INCONSISTENT");
  return mode;
 }
 private async Task<object> SetAllocationTrainingMode(Guid actor,JsonElement x,CancellationToken ct)
 {
  await Admin(actor,ct);ExactFields(x,"mode","expectedVersion");
  var current=await AllocationTrainingModeAsync(ct);
  if(current.Version!=Count(x,"expectedVersion",0,int.MaxValue))throw new CommerceConflict("TRAINING_MODE_CHANGED");
  var mode=Text(x,"mode",12);if(mode is not("MANUAL" or "AUTOMATIC"))throw new ArgumentException("Training mode.");
  var updated=new AllocationTrainingMode(TrainingModeId,mode,checked(current.Version+1),actor,clock.UtcNow);
  await Put(updated.Id,Guid.Empty,TrainingModeKind,updated,ct);
  return new{mode=updated.Mode,version=updated.Version};
 }
}
