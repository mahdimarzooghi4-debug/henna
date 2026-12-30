using System.Text.Json;
using Microsoft.EntityFrameworkCore;

namespace Hana.Infrastructure.Commerce;
public sealed partial class CommerceService
{
 private async Task<bool> IsWelfareEmployee(Guid actor,Guid organizationId,CancellationToken ct){
  if(!await identity.Accounts.AsNoTracking().AnyAsync(a=>a.Id==actor&&a.PhoneVerifiedAtUtc!=null,ct))return false;
  var selector=JsonSerializer.Serialize(new{OrganizationId=organizationId,AccountId=actor,Role="BENEFICIARY",MemberGroup="EMPLOYEE"});
  return await db.Documents.AsNoTracking().AnyAsync(d=>d.Kind=="MEMBERSHIP"&&d.OwnerId==actor&&EF.Functions.JsonContains(d.Body,selector),ct);
 }
 private async Task<bool> IsBuyerCreditEligible(Guid actor,CreditGrant grant,CancellationToken ct){
  if(grant.AccountId!=actor)return false;
  var p=await Get<CreditProgram>(grant.ProgramId,"PROGRAM",ct);
  var kind=CreditLedgerAccounts.Kind(grant.FundKind);
  if(kind!=CreditLedgerAccounts.ProgramKind(p))return false;
  if(kind=="SUPPORT")return await IsSupportCreditVerified(actor,grant,ct);
  return grant.HouseholdKey is null&&p.OrganizationId is Guid org&&p.FundingOrigin=="ORGANIZATION"&&p.AllocationMode=="ORGANIZATION_DEFINED"&&await IsWelfareEmployee(actor,org,ct);
 }
 private async Task RequireBuyerCreditEligibility(Guid actor,CreditGrant grant,CancellationToken ct){
  if(!await IsBuyerCreditEligible(actor,grant,ct))throw new CommerceConflict(grant.FundKind=="WELFARE"?"WELFARE_MEMBERSHIP_REQUIRED":"SUPPORT_IDENTITY_REQUIRED");
 }
 private async Task<object> AllocateWelfareCredit(Guid actor,JsonElement input,CancellationToken ct){
  await Permission(actor,"FINANCE",ct);ExactFields(input,"programId","approvalReference","beneficiaries");
  var p=await Get<CreditProgram>(Id(input,"programId"),"PROGRAM",ct);
  if(p.ProgramKind!="WELFARE"||p.FundingOrigin!="ORGANIZATION"||p.AllocationMode!="ORGANIZATION_DEFINED"||p.OrganizationId is not Guid org)
   throw new CommerceConflict("WELFARE_ORGANIZATION_FUNDING_REQUIRED");
  if(p.ExpiresAtUtc<=clock.UtcNow)throw new CommerceConflict("PROGRAM_EXPIRED");
  var reference=Text(input,"approvalReference",1000);var rows=input.GetProperty("beneficiaries").EnumerateArray().ToArray();
  if(rows.Length is <1 or >500)throw new ArgumentException("Beneficiaries.");
  var selector=JsonSerializer.Serialize(new{ProgramId=p.Id});
  var existing=(await db.Documents.AsNoTracking().Where(d=>d.Kind=="CREDIT"&&EF.Functions.JsonContains(d.Body,selector)).ToListAsync(ct))
    .Select(d=>JsonSerializer.Deserialize<CreditGrant>(d.Body)!).ToArray();
  if(existing.Any(g=>g.FundKind!="WELFARE"||g.HouseholdKey!=null))throw new CommerceConflict("CREDIT_FUND_KIND_INVALID");
  var allocations=new List<(Guid Account,long Amount)>();var seen=new HashSet<Guid>();long total=0;
  foreach(var row in rows){ExactFields(row,"accountId","amountRial");var account=Id(row,"accountId");var amount=Money(row,"amountRial");
   if(!seen.Add(account))throw new ArgumentException("Duplicate employee.");
   if(!await IsWelfareEmployee(account,org,ct))throw new CommerceForbidden();
   if(existing.Any(g=>g.AccountId==account))throw new CommerceConflict("EMPLOYEE_ALREADY_ALLOCATED");
   total=checked(total+amount);if(total>p.UnallocatedRial)throw new CommerceConflict("PROGRAM_FUNDS_INSUFFICIENT");allocations.Add((account,amount));
  }
  var grants=new List<CreditGrant>();foreach(var item in allocations){
   var g=new CreditGrant(Guid.NewGuid(),item.Account,p.Id,item.Amount,item.Amount,p.ExpiresAtUtc,p.CategoryIds,null,"WELFARE");
   await Put(g.Id,g.AccountId,"CREDIT",g,ct);Transfer(g.Id,CreditLedgerAccounts.Program(p.Id,"WELFARE"),CreditLedgerAccounts.Grant(g.Id,"WELFARE"),item.Amount,"WELFARE");grants.Add(g);
  }
  var owner=(await db.Documents.SingleAsync(d=>d.Id==p.Id,ct)).OwnerId;
  await Put(p.Id,owner,"PROGRAM",p with{UnallocatedRial=p.UnallocatedRial-total},ct);
  return new{grants,unallocatedRial=p.UnallocatedRial-total,allocationMode="ORGANIZATION_DEFINED",programKind="WELFARE",approvalReference=reference};
 }
}
