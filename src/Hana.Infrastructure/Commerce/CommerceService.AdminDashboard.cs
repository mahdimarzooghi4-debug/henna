using System.Text.Json;
using Microsoft.EntityFrameworkCore;

namespace Hana.Infrastructure.Commerce;

public sealed partial class CommerceService
{
 // Dashboard counters come from persisted records, not marketing fixtures.
 // The money fields are internal snapshots, not bank receipts.
 public async Task<object> AdminDashboardAsync(Guid actor,CancellationToken ct)
 {
  await Admin(actor,ct);
  var users=await identity.Accounts.AsNoTracking().CountAsync(ct);
  var activeSellers=(await ActiveSellers(ct)).Distinct().Count();
  await using var tx=await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.RepeatableRead,ct);
  const int Limit=10000;
  async Task<List<CommerceDocument>> Rows(string kind){
   var rows=await db.Documents.AsNoTracking().Where(d=>d.Kind==kind).OrderBy(d=>d.Id).Take(Limit+1).ToListAsync(ct);
   if(rows.Count>Limit)throw new CommerceConflict("DASHBOARD_VOLUME_REQUIRES_AGGREGATION");
   return rows;
  }
  var orders=(await Rows("ORDER")).Select(d=>{var o=JsonSerializer.Deserialize<Order>(d.Body);if(o==null||o.Id!=d.Id||o.BuyerId!=d.OwnerId||o.TotalRial<0)throw new CommerceConflict("DASHBOARD_ORDER_INCONSISTENT");return o;}).ToDictionary(o=>o.Id);
  var incidents=(await Rows("INCIDENT")).Select(d=>{var i=JsonSerializer.Deserialize<Incident>(d.Body);if(i==null||i.Id!=d.Id)throw new CommerceConflict("DASHBOARD_INCIDENT_INCONSISTENT");return i;}).ToArray();
  var settlements=(await Rows("SETTLEMENT")).Select(d=>{var s=JsonSerializer.Deserialize<Settlement>(d.Body);if(s==null||s.Id!=d.Id||s.SellerId!=d.OwnerId)throw new CommerceConflict("DASHBOARD_SETTLEMENT_INCONSISTENT");return s;}).ToArray();
  var orgIds=(await Rows("ORGANIZATION")).Select(d=>{var o=JsonSerializer.Deserialize<CommerceOrganization>(d.Body);if(o==null||o.Id!=d.Id)throw new CommerceConflict("DASHBOARD_ORGANIZATION_INCONSISTENT");return o.Id;}).ToHashSet();
  var selector=JsonSerializer.Serialize(new{Role="MANAGER"});
  var managerRows=await db.Documents.AsNoTracking().Where(d=>d.Kind=="MEMBERSHIP"&&EF.Functions.JsonContains(d.Body,selector)).OrderBy(d=>d.Id).Take(Limit+1).ToListAsync(ct);
  if(managerRows.Count>Limit)throw new CommerceConflict("DASHBOARD_VOLUME_REQUIRES_AGGREGATION");
  var managers=managerRows.Select(d=>{var m=JsonSerializer.Deserialize<OrganizationMembership>(d.Body);if(m==null||m.Id!=d.Id||m.AccountId!=d.OwnerId||m.Role!="MANAGER")throw new CommerceConflict("DASHBOARD_MEMBERSHIP_INCONSISTENT");return m;}).ToArray();
  var managerIds=managers.Select(m=>m.AccountId).Distinct().ToArray();
  var verifiedManagers=(await identity.Accounts.AsNoTracking().Where(a=>managerIds.Contains(a.Id)&&a.PhoneVerifiedAtUtc!=null).Select(a=>a.Id).ToListAsync(ct)).ToHashSet();
  var activeOrganizations=managers.Where(m=>verifiedManagers.Contains(m.AccountId)&&orgIds.Contains(m.OrganizationId)).Select(m=>m.OrganizationId).Distinct().Count();

  // Every recognized SUPPORT grant/order movement is reconciled with the
  // same per-program logic used for organization reports; welfare is excluded.
  // Never report a partial total as zero or as the full amount.
  long? supportConsumedRial=0;
  var programRows=await db.Documents.AsNoTracking().Where(d=>d.Kind=="PROGRAM").OrderBy(d=>d.Id).Take(101).ToListAsync(ct);
  if(programRows.Count>100)supportConsumedRial=null;
  else try{
   var countedGrants=0;
   foreach(var row in programRows){
    var p=JsonSerializer.Deserialize<CreditProgram>(row.Body);
    if(p==null||p.Id!=row.Id||p.ProgramKind is not(null or "SUPPORTIVE" or "WELFARE")){supportConsumedRial=null;break;}
    if(p.ProgramKind=="WELFARE")continue;
    var u=await ReadOrganizationProgramUsage(p,ct,allowUnscoped:true);
    if(u==null){supportConsumedRial=null;break;}
    supportConsumedRial=checked(supportConsumedRial!.Value+u.consumedRial);countedGrants=checked(countedGrants+u.grantCount);
   }
   if(supportConsumedRial is not null){var allGrants=await Rows("CREDIT");var actual=allGrants.Select(d=>{var g=JsonSerializer.Deserialize<CreditGrant>(d.Body);if(g==null||g.Id!=d.Id||g.AccountId!=d.OwnerId)throw new CommerceConflict("DASHBOARD_CREDIT_INCONSISTENT");return g;}).Count(g=>CreditLedgerAccounts.Kind(g.FundKind)=="SUPPORT");if(actual!=countedGrants)supportConsumedRial=null;}
  }catch(Exception e) when(e is JsonException or InvalidOperationException or OverflowException or CommerceConflict){supportConsumedRial=null;}

  long? fixedFeeRial=0;
  try{
   var policyRows=await Rows("FEE_VERSION");
   var policies=policyRows.Select(d=>{var p=JsonSerializer.Deserialize<FeePolicy>(d.Body);if(p==null||p.Id!=d.Id||p.FixedInvoiceFeeRial<0)throw new CommerceConflict("DASHBOARD_FEE_INCONSISTENT");return p;}).ToDictionary(p=>p.Version,StringComparer.Ordinal);
   if(settlements.Select(s=>s.OrderId).Distinct().Count()!=settlements.Length)fixedFeeRial=null;
   else foreach(var s in settlements.Where(s=>s.State=="READY_FOR_BANK_TRANSFER")){
    if(!orders.TryGetValue(s.OrderId,out var o)||o.State!="COLLECTED"||o.SellerId!=s.SellerId||o.TotalRial!=s.GrossRial||
      s.RefundRial<0||s.PenaltyRial<0||s.FixedFeeRial<0||s.NetRial<0||
      !policies.TryGetValue(s.FeeVersion,out var policy)||policy.FixedInvoiceFeeRial!=s.FixedFeeRial||
      checked(s.GrossRial-s.RefundRial-s.PenaltyRial-s.FixedFeeRial)!=s.NetRial){fixedFeeRial=null;break;}
    fixedFeeRial=checked(fixedFeeRial!.Value+s.FixedFeeRial);
   }
  }catch(Exception e) when(e is JsonException or InvalidOperationException or ArgumentException or OverflowException or CommerceConflict){fixedFeeRial=null;}
  var result=new {
   users,activeSellers,activeOrganizations,orders=orders.Count,cancelled=orders.Values.Count(o=>o.State=="CANCELLED"),
   collected=orders.Values.Count(o=>o.State=="COLLECTED"),openIncidents=incidents.Count(i=>i.State is "UNDER_REVIEW" or "AWAITING_RETURN"),
   preparedSettlements=settlements.Count(s=>s.State=="READY_FOR_BANK_TRANSFER"),
   grossRial=orders.Values.Where(o=>o.State!="CANCELLED").Aggregate(0L,(sum,o)=>checked(sum+o.TotalRial)),
   supportConsumedRial,fixedFeeRial,receivedRevenueRial=(long?)null,checkedAtUtc=clock.UtcNow
  };
  await tx.CommitAsync(ct);await Admin(actor,ct);return result;
 }
}
