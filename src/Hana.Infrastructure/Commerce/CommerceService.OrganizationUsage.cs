using System.Text.Json;
using Microsoft.EntityFrameworkCore;

namespace Hana.Infrastructure.Commerce;

// Only aggregate data from a program's own grants and exact SUPPORT ledger.
public sealed record OrganizationUsageMonth(int year,int month,long fundedRial,long allocatedRial,long chargedRial,long refundedRial);
public sealed record OrganizationProgramUsage(long allocatedRial,long availableRial,long consumedRial,long chargedRial,long refundedRial,int grantCount,int orderCount,List<OrganizationUsageMonth> months);
public sealed partial class CommerceService
{
 private async Task<OrganizationProgramUsage?> ReadOrganizationProgramUsage(CreditProgram p,CancellationToken ct,bool allowUnscoped=false)
 {
  if((p.OrganizationId is null&&!allowUnscoped)||p.ProgramKind is not(null or "SUPPORTIVE" or "WELFARE")||p.FundedRial<=0)return null;
  var fund=CreditLedgerAccounts.ProgramKind(p);
  var months=new Dictionary<(int Year,int Month),OrganizationUsageMonth>();var persian=new System.Globalization.PersianCalendar();var zone=TimeZoneInfo.FindSystemTimeZoneById("Asia/Tehran");
  void AddMonth(DateTimeOffset utc,long funded=0,long allocated=0,long chargedAmount=0,long refundedAmount=0){var local=TimeZoneInfo.ConvertTime(utc,zone).DateTime;var key=(persian.GetYear(local),persian.GetMonth(local));var m=months.GetValueOrDefault(key)??new(key.Item1,key.Item2,0,0,0,0);months[key]=m with{fundedRial=checked(m.fundedRial+funded),allocatedRial=checked(m.allocatedRial+allocated),chargedRial=checked(m.chargedRial+chargedAmount),refundedRial=checked(m.refundedRial+refundedAmount)};}
  List<OrganizationUsageMonth> SortedMonths()=>months.Values.OrderBy(m=>m.year).ThenBy(m=>m.month).ToList();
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
   AddMonth(origin[0].CreatedAtUtc,funded:p.FundedRial);
   if(grants.Count==0)return new(0,0,0,0,0,0,0,SortedMonths());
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
     AddMonth(movement.CreatedAtUtc,allocated:amount);
    }else if(accountToGrant.TryGetValue(debit,out var source)&&credit==CreditLedgerAccounts.Order(movement.ResourceId,fund)){
     if(movement.ActorId!=source.AccountId||!orderCharges.TryAdd(movement.ResourceId,(source.Id,amount,0)))return null;
     charged[source.Id]=checked(charged.GetValueOrDefault(source.Id)+amount);AddMonth(movement.CreatedAtUtc,chargedAmount:amount);
    }else if(accountToGrant.TryGetValue(credit,out var destination)&&debit==CreditLedgerAccounts.Order(movement.ResourceId,fund)){
     // Refund entries may be posted by finance/support. The immutable order and
     // grant are checked below rather than assuming the actor is the buyer.
     refunded[destination.Id]=checked(refunded.GetValueOrDefault(destination.Id)+amount);AddMonth(movement.CreatedAtUtc,refundedAmount:amount);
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
   return new(totalAllocated,totalAvailable,checked(totalCharged-totalRefunded),totalCharged,totalRefunded,grants.Count,orderIds.Length,SortedMonths());
  }catch(Exception e) when(e is JsonException or InvalidOperationException or OverflowException or KeyNotFoundException or FormatException or CommerceConflict){return null;}
 }

 public async Task<object> OrganizationMemberUsageAsync(Guid actor,Guid org,Guid programId,int page,bool all,CancellationToken ct){
  if(page is <1 or >10000||all&&page!=1)throw new ArgumentException("Page.");
  await using var tx=await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.RepeatableRead,ct);
  await RequireOrganizationRosterManager(actor,org,ct);var program=await Get<CreditProgram>(programId,"PROGRAM",ct);if(program.OrganizationId!=org)throw new CommerceMissing();
  var usage=await ReadOrganizationProgramUsage(program,ct)??throw new CommerceConflict("ORGANIZATION_USAGE_UNVERIFIED");
  var selector=JsonSerializer.Serialize(new{ProgramId=programId});
  var query=db.Documents.AsNoTracking().Where(d=>d.Kind=="CREDIT"&&EF.Functions.JsonContains(d.Body,selector)).OrderBy(d=>d.Id);
  var rows=all?await query.Take(10001).ToListAsync(ct):await query.Skip((page-1)*20).Take(20).ToListAsync(ct);
  if(all&&rows.Count!=usage.grantCount)throw new CommerceConflict("ORGANIZATION_USAGE_UNVERIFIED");
  var grants=rows.Select(d=>{var g=JsonSerializer.Deserialize<CreditGrant>(d.Body);if(g is null||g.Id!=d.Id||g.AccountId!=d.OwnerId||g.ProgramId!=programId)throw new CommerceConflict("ORGANIZATION_USAGE_UNVERIFIED");return g;}).ToArray();
  var ids=grants.Select(g=>g.AccountId).Distinct().ToArray();var membershipSelector=JsonSerializer.Serialize(new{OrganizationId=org});
  var memberRows=await db.Documents.AsNoTracking().Where(d=>d.Kind=="MEMBERSHIP"&&ids.Contains(d.OwnerId)&&EF.Functions.JsonContains(d.Body,membershipSelector)).ToListAsync(ct);
  var members=memberRows.Select(d=>{var m=JsonSerializer.Deserialize<OrganizationMembership>(d.Body);if(m is null||m.Id!=d.Id||m.AccountId!=d.OwnerId||m.OrganizationId!=org)throw new CommerceConflict("ORGANIZATION_USAGE_UNVERIFIED");return m;}).ToArray();
  var memberAccounts=members.Select(m=>m.AccountId).Distinct().ToArray();var phones=await identity.Accounts.AsNoTracking().Where(a=>memberAccounts.Contains(a.Id)).ToDictionaryAsync(a=>a.Id,a=>a.NormalizedPhone,ct);
  var linkedIds=members.Select(m=>m.Id.ToString("D")).ToArray();
  var enrollmentRows=await db.Documents.FromSqlInterpolated($@"SELECT * FROM commerce.documents WHERE ""Kind""='ORGANIZATION_ENROLLMENT' AND ""OwnerId""={org} AND ""Body""->>'LinkedMembershipId'=ANY({linkedIds})").AsNoTracking().Take(20001).ToListAsync(ct);
  if(enrollmentRows.Count>20000)throw new CommerceConflict("ORGANIZATION_USAGE_UNVERIFIED");
  var enrollments=enrollmentRows.Select(d=>{var e=JsonSerializer.Deserialize<OrganizationEnrollment>(d.Body);if(e is null||e.Id!=d.Id||e.OrganizationId!=org)throw new CommerceConflict("ORGANIZATION_USAGE_UNVERIFIED");return e;}).Where(e=>e.LinkedMembershipId.HasValue).ToArray();
  var grouped=enrollments.GroupBy(e=>e.LinkedMembershipId!.Value).ToDictionary(g=>g.Key,g=>g.Single());
  var items=grants.Select(g=>{
   var group=members.Where(m=>m.AccountId==g.AccountId&&(m.Role is "BENEFICIARY" or "REVOKED")).ToArray();
   var declared=group.Select(m=>grouped.GetValueOrDefault(m.Id)).Where(e=>e!=null).OrderByDescending(e=>e!.ReviewedAtUtc).FirstOrDefault();
   string? masked=null;if(group.Length>0&&phones.TryGetValue(g.AccountId,out var phone))masked=phone[..3]+"••••"+phone[^4..];
   return new{id=g.Id,displayName=declared?.DisplayName,mobileMasked=masked,fundKind=CreditLedgerAccounts.Kind(g.FundKind),grantedRial=g.GrantedRial,availableRial=g.AvailableRial,consumedRial=checked(g.GrantedRial-g.AvailableRial)};
  }).ToArray();
  await tx.CommitAsync(ct);await RequireOrganizationRosterManager(actor,org,ct);
  return new{organizationId=org,programId,programName=program.Name,page,pageSize=all?usage.grantCount:20,total=usage.grantCount,all,items};
 }
}
