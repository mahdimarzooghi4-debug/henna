using System.Text.Json;
using Microsoft.EntityFrameworkCore;

namespace Hana.Infrastructure.Commerce;

// Only aggregate data from a program's own grants and exact SUPPORT ledger.
public sealed record OrganizationProgramUsage(long allocatedRial,long availableRial,long consumedRial,long chargedRial,long refundedRial,int grantCount,int orderCount);
public sealed partial class CommerceService
{
 private async Task<OrganizationProgramUsage?> ReadOrganizationProgramUsage(CreditProgram p,CancellationToken ct)
 {
  if(p.OrganizationId is null||p.ProgramKind is not(null or "SUPPORTIVE" or "WELFARE")||p.FundedRial<=0)return null;
  var fund=CreditLedgerAccounts.ProgramKind(p);
  const int GrantLimit=10000,MovementLimit=100000;
  var selector=JsonSerializer.Serialize(new{ProgramId=p.Id});
  var rows=await db.Documents.AsNoTracking().Where(d=>d.Kind=="CREDIT"&&EF.Functions.JsonContains(d.Body,selector))
   .OrderBy(d=>d.Id).Take(GrantLimit+1).ToListAsync(ct);
  if(rows.Count>GrantLimit)return null;
  var grants=new Dictionary<Guid,CreditGrant>();
  try{
   foreach(var row in rows){
    var g=JsonSerializer.Deserialize<CreditGrant>(row.Body);
    if(g is null||g.Id!=row.Id||g.AccountId!=row.OwnerId||g.ProgramId!=p.Id||g.GrantedRial<=0||g.AvailableRial<0||g.AvailableRial>g.GrantedRial||CreditLedgerAccounts.Kind(g.FundKind)!=fund||!grants.TryAdd(g.Id,g))return null;
   }
   if(grants.Values.Aggregate(0m,(sum,g)=>sum+g.GrantedRial)+p.UnallocatedRial!=p.FundedRial)return null;
   var programAccount=CreditLedgerAccounts.Program(p.Id,fund);
   var origin=await db.Journal.AsNoTracking().Where(j=>j.ResourceId==p.Id&&j.Event=="MONEY_TRANSFER").Take(2).ToListAsync(ct);
   if(origin.Count!=1)return null;
   using(var doc=JsonDocument.Parse(origin[0].Body)){
    var x=doc.RootElement;
    if(x.GetProperty("debitAccount").GetString()!="APPROVED_SOURCE:"+p.FundingReference||x.GetProperty("creditAccount").GetString()!=programAccount||
       x.GetProperty("currency").GetString()!="IRR"||x.GetProperty("fundKind").GetString()!=fund||x.GetProperty("amountRial").GetInt64()!=p.FundedRial)return null;
   }
   if(grants.Count==0)return new(0,0,0,0,0,0,0);
   var keys=grants.Keys.Select(id=>CreditLedgerAccounts.Grant(id,fund)).ToArray();
   // This parameterized query filters by the grant accounts inside PostgreSQL;
   // unrelated tenant activity is never materialized.
   var movements=await db.Journal.FromSqlInterpolated($@"SELECT * FROM commerce.journal WHERE ""Event""='MONEY_TRANSFER' AND (""Body""->>'debitAccount'=ANY({keys}) OR ""Body""->>'creditAccount'=ANY({keys}))")
    .AsNoTracking().OrderBy(j=>j.Id).Take(MovementLimit+1).ToListAsync(ct);
   if(movements.Count>MovementLimit)return null;
   var accountToGrant=grants.Values.ToDictionary(g=>CreditLedgerAccounts.Grant(g.Id,fund));
   var allocation=new Dictionary<Guid,long>();
   var charged=new Dictionary<Guid,long>();var refunded=new Dictionary<Guid,long>();
   var orderCharges=new Dictionary<Guid,(Guid GrantId,long Amount,long Refund)>();
   foreach(var movement in movements){
    using var doc=JsonDocument.Parse(movement.Body);var x=doc.RootElement;
    var debit=x.GetProperty("debitAccount").GetString()??"";var credit=x.GetProperty("creditAccount").GetString()??"";
    var amount=x.GetProperty("amountRial").GetInt64();
    if(amount<=0||x.GetProperty("fundKind").GetString()!=fund||x.GetProperty("currency").GetString()!="IRR")return null;
    if(debit==programAccount&&accountToGrant.TryGetValue(credit,out var allocated)){
     if(movement.ResourceId!=allocated.Id||!allocation.TryAdd(allocated.Id,amount)||amount!=allocated.GrantedRial)return null;
    }else if(accountToGrant.TryGetValue(debit,out var source)&&credit==CreditLedgerAccounts.Order(movement.ResourceId,fund)){
     if(movement.ActorId!=source.AccountId||!orderCharges.TryAdd(movement.ResourceId,(source.Id,amount,0)))return null;
     charged[source.Id]=checked(charged.GetValueOrDefault(source.Id)+amount);
    }else if(accountToGrant.TryGetValue(credit,out var destination)&&debit==CreditLedgerAccounts.Order(movement.ResourceId,fund)){
     // Refund entries may be posted by finance/support. The immutable order and
     // grant are checked below rather than assuming the actor is the buyer.
     refunded[destination.Id]=checked(refunded.GetValueOrDefault(destination.Id)+amount);
    }else return null;
   }
   // Validate every refund against the original exact order transfer even when
   // journal row ordering places a refund before its charge.
   foreach(var movement in movements){
    using var doc=JsonDocument.Parse(movement.Body);var x=doc.RootElement;
    var debit=x.GetProperty("debitAccount").GetString()??"";var credit=x.GetProperty("creditAccount").GetString()??"";
    if(debit==CreditLedgerAccounts.Order(movement.ResourceId,fund)&&accountToGrant.TryGetValue(credit,out var g)){
     if(!orderCharges.TryGetValue(movement.ResourceId,out var value)||value.GrantId!=g.Id)return null;
     var total=checked(value.Refund+x.GetProperty("amountRial").GetInt64());
     if(total>value.Amount)return null;orderCharges[movement.ResourceId]=(value.GrantId,value.Amount,total);
    }
   }
   if(allocation.Count!=grants.Count)return null;
   var orderIds=orderCharges.Keys.ToArray();
   var orderRows=await db.Documents.AsNoTracking().Where(d=>d.Kind=="ORDER"&&orderIds.Contains(d.Id)).ToListAsync(ct);
   if(orderRows.Count!=orderIds.Length)return null;
   foreach(var row in orderRows){
    var order=JsonSerializer.Deserialize<Order>(row.Body);var item=orderCharges[row.Id];var grant=grants[item.GrantId];
    if(order is null||order.Id!=row.Id||order.BuyerId!=row.OwnerId||order.BuyerId!=grant.AccountId||order.CreditGrantId!=grant.Id||CreditLedgerAccounts.Kind(order.CreditFundKind)!=fund||order.CreditPaidRial!=item.Amount)return null;
   }
   long totalAllocated=0,totalAvailable=0,totalCharged=0,totalRefunded=0;
   foreach(var g in grants.Values){
    var spent=charged.GetValueOrDefault(g.Id);var returned=refunded.GetValueOrDefault(g.Id);
    if(returned>spent||checked(g.GrantedRial-spent+returned)!=g.AvailableRial)return null;
    totalAllocated=checked(totalAllocated+g.GrantedRial);totalAvailable=checked(totalAvailable+g.AvailableRial);
    totalCharged=checked(totalCharged+spent);totalRefunded=checked(totalRefunded+returned);
   }
   return new(totalAllocated,totalAvailable,checked(totalCharged-totalRefunded),totalCharged,totalRefunded,grants.Count,orderIds.Length);
  }catch(Exception e) when(e is JsonException or InvalidOperationException or OverflowException or KeyNotFoundException or FormatException or CommerceConflict){return null;}
 }
}
