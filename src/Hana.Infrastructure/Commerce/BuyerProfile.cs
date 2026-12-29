using System.Text.Json;
using Microsoft.EntityFrameworkCore;
namespace Hana.Infrastructure.Commerce;

// Internal verification evidence produced only by a trusted verification ingestion
// adapter. No customer-facing or generic commerce command can create this record.
// Never persist the personal national ID, its unkeyed hash or provider payload.
public sealed record SupportIdentityProof(Guid Id,Guid AccountId,Guid OrganizationId,Guid HouseholdKey,
 string VerificationReference,DateTimeOffset VerifiedAtUtc,DateTimeOffset ExpiresAtUtc);
public sealed record BuyerName(Guid Id,Guid AccountId,string Name,int Version);
public sealed record BuyerCompany(Guid Id,Guid AccountId,string Name,string NationalId,string RegistrationNumber,
 string EconomicCode,string PostalCode,string Address,int Version);
public sealed record CompanyInvoiceRequest(Guid Id,Guid AccountId,Guid OrderId,BuyerCompany Company,
 long TotalRial,DateTimeOffset RequestedAtUtc,string State);
public sealed partial class CommerceService
{
 private const string SupportIdentityKind="SUPPORT_IDENTITY_PROOF";
 private const string CompanyKind="BUYER_COMPANY";
 private const string ProfileKind="BUYER_NAME";
 private const string InvoiceKind="COMPANY_INVOICE_REQUEST";
 private async Task<string> VerifiedBuyerPhone(Guid actor,CancellationToken ct) =>
  await ProfileIdentityDb.Accounts.AsNoTracking().Where(a=>a.Id==actor&&a.PhoneVerifiedAtUtc!=null)
   .Select(a=>a.NormalizedPhone).SingleOrDefaultAsync(ct)??throw new CommerceForbidden();
 private static void Fields(JsonElement x,params string[] allowed) {
  if(x.EnumerateObject().Any(p=>!allowed.Contains(p.Name)))throw new ArgumentException("Unexpected profile field.");
 }
 private static string Digits(string raw) {
  return new string(raw.Select(c=>c is >= '\u06f0' and <= '\u06f9'?(char)('0'+c-'\u06f0'):
   c is >= '\u0660' and <= '\u0669'?(char)('0'+c-'\u0660'):c).ToArray());
 }
 private static string CompanyDigits(JsonElement x,string key,int min,int max,bool optional=false) {
  var value=Digits((OptionalText(x,key,max)??"").Trim());
  if(optional&&value.Length==0)return "";
  if(value.Length<min||value.Length>max||value.Any(c=>c<'0'||c>'9')||(key=="nationalId"&&value.All(c=>c==value[0])))throw new ArgumentException(key);
  return value;
 }
 private static object? CompanyPublic(BuyerCompany? c)=>c==null?null:new {
  name=c.Name,nationalId=c.NationalId,registrationNumber=c.RegistrationNumber,economicCode=c.EconomicCode,
  postalCode=c.PostalCode,address=c.Address,version=c.Version
 };
 private async Task<object> SaveBuyerName(Guid actor,JsonElement x,CancellationToken ct) {
  await VerifiedBuyerPhone(actor,ct);Fields(x,"name","expectedVersion");
  var name=Text(x,"name",120);
  if(name.Any(char.IsControl)||!name.Any(char.IsLetter))throw new ArgumentException("Name.");
  var current=await Owned<BuyerName>(actor,ProfileKind,ct);
  if(Count(x,"expectedVersion",0,int.MaxValue)!=(current?.Version??0))throw new CommerceConflict("RESOURCE_CHANGED");
  var updated=new BuyerName(current?.Id??Guid.NewGuid(),actor,name,checked((current?.Version??0)+1));
  await Put(updated.Id,actor,ProfileKind,updated,ct);
  return new{saved=true,version=updated.Version};
 }
 private async Task<object> SaveBuyerCompany(Guid actor,JsonElement x,CancellationToken ct) {
  await VerifiedBuyerPhone(actor,ct);Fields(x,"name","nationalId","registrationNumber","economicCode","postalCode","address","expectedVersion");
  var current=await Owned<BuyerCompany>(actor,CompanyKind,ct);
  if(Count(x,"expectedVersion",0,int.MaxValue)!=(current?.Version??0))throw new CommerceConflict("RESOURCE_CHANGED");
  var updated=new BuyerCompany(current?.Id??Guid.NewGuid(),actor,Text(x,"name",200),
   CompanyDigits(x,"nationalId",11,11),CompanyDigits(x,"registrationNumber",1,20),
   CompanyDigits(x,"economicCode",1,20,true),CompanyDigits(x,"postalCode",10,10,true),
   (OptionalText(x,"address",500)??"").Trim(),checked((current?.Version??0)+1));
  await Put(updated.Id,actor,CompanyKind,updated,ct);
  return new{saved=true,version=updated.Version};
 }
 private async Task<BuyerName> RequireBuyerName(Guid actor,CancellationToken ct) {
  await VerifiedBuyerPhone(actor,ct);
  return await Owned<BuyerName>(actor,ProfileKind,ct)??throw new CommerceConflict("BUYER_NAME_REQUIRED");
 }
 private async Task<BuyerCompany> RequireBuyerCompany(Guid actor,CancellationToken ct) =>
  await Owned<BuyerCompany>(actor,CompanyKind,ct)??throw new CommerceConflict("BUYER_COMPANY_REQUIRED");

 private async Task<HashSet<(Guid Organization,Guid Household)>> VerifiedSupportIdentities(Guid actor,CancellationToken ct) {
  var result=new HashSet<(Guid Organization,Guid Household)>();
  if(!await ProfileIdentityDb.Accounts.AsNoTracking().AnyAsync(a=>a.Id==actor&&a.PhoneVerifiedAtUtc!=null,ct)) return result;
  var link=await Owned<CommerceHouseholdLink>(actor,"HOUSEHOLD",ct);
  if(link is null||link.AccountId!=actor)return result;
  var rows=await LocalCommerceDb.Documents.AsNoTracking().Where(d=>d.OwnerId==actor&&d.Kind==SupportIdentityKind).ToListAsync(ct);
  var memberships=await LocalCommerceDb.Documents.AsNoTracking().Where(d=>d.OwnerId==actor&&d.Kind=="MEMBERSHIP").ToListAsync(ct);
  var active=memberships.Select(m=>JsonSerializer.Deserialize<OrganizationMembership>(m.Body)!)
   .Where(m=>m.AccountId==actor&&m.Role=="BENEFICIARY").Select(m=>m.OrganizationId).ToHashSet();
  foreach(var row in rows) {
   var proof=JsonSerializer.Deserialize<SupportIdentityProof>(row.Body);
   if(proof==null||proof.Id!=row.Id||proof.AccountId!=actor||proof.HouseholdKey!=link.HouseholdKey||
      proof.OrganizationId==Guid.Empty||!active.Contains(proof.OrganizationId)||
      string.IsNullOrWhiteSpace(proof.VerificationReference)||proof.VerificationReference.Length>160||
      proof.VerifiedAtUtc>TicketNow||proof.ExpiresAtUtc<=TicketNow||proof.ExpiresAtUtc<=proof.VerifiedAtUtc)continue;
   if(await LocalCommerceDb.Documents.AsNoTracking().AnyAsync(d=>d.Kind=="ORGANIZATION"&&d.Id==proof.OrganizationId,ct))
    result.Add((proof.OrganizationId,proof.HouseholdKey));
  }
  return result;
 }
 private async Task<bool> IsSupportCreditVerified(Guid actor,CreditGrant grant,CancellationToken ct) {
  if(grant.AccountId!=actor||grant.HouseholdKey is not Guid household)return false;
  var program=await Get<CreditProgram>(grant.ProgramId,"PROGRAM",ct);
  var proofs=await VerifiedSupportIdentities(actor,ct);
  return proofs.Any(p=>p.Household==household&&(program.OrganizationId==null||p.Organization==program.OrganizationId));
 }
 private async Task RequireSupportCreditIdentity(Guid actor,CreditGrant grant,CancellationToken ct) {
  if(!await IsSupportCreditVerified(actor,grant,ct))throw new CommerceConflict("SUPPORT_IDENTITY_REQUIRED");
 }
 public async Task<object> BuyerProfileAsync(Guid actor,CancellationToken ct) {
  var mobile=await VerifiedBuyerPhone(actor,ct);
  var profile=await Owned<BuyerName>(actor,ProfileKind,ct);
  var company=await Owned<BuyerCompany>(actor,CompanyKind,ct);
  var verified=(await VerifiedSupportIdentities(actor,ct)).Count>0;
  return new{name=profile?.Name??"",version=profile?.Version??0,mobile,
   supportiveCreditIdentity=verified?"VERIFIED":"VERIFICATION_REQUIRED",company=CompanyPublic(company)};
 }
 public async Task<object> BuyerInvoicesAsync(Guid actor,int page,CancellationToken ct) {
  await VerifiedBuyerPhone(actor,ct);
  if(page is <1 or >10000)throw new ArgumentException("Page.");
  var rows=await LocalCommerceDb.Documents.AsNoTracking().Where(d=>d.OwnerId==actor&&d.Kind==InvoiceKind)
   .OrderBy(d=>d.Id).Skip((page-1)*20).Take(20).ToListAsync(ct);
  var items=new List<object>();
  foreach(var row in rows) {
   var r=JsonSerializer.Deserialize<CompanyInvoiceRequest>(row.Body);
   if(r==null||r.Id!=row.Id||r.AccountId!=actor||r.Company.AccountId!=actor)throw new CommerceMissing();
   var orderRow=await LocalCommerceDb.Documents.AsNoTracking().SingleOrDefaultAsync(d=>d.Kind=="ORDER"&&d.OwnerId==actor&&d.Id==r.OrderId,ct)??throw new CommerceMissing();
   var order=JsonSerializer.Deserialize<Order>(orderRow.Body)??throw new CommerceMissing();
   if(order.Id!=r.OrderId||order.BuyerId!=actor||order.PurchaseType!="LEGAL"||order.TotalRial!=r.TotalRial)throw new CommerceMissing();
   // An unissued request is not a valid invoice for a cancelled/refunded order.
   var state=order.State=="CANCELLED"?"CANCELLED":order.RefundState!="NONE"?"REFUND_REVIEW_REQUIRED":r.State;
   items.Add(new{orderId=r.OrderId,companyName=r.Company.Name,totalRial=r.TotalRial,
      requestedAtUtc=r.RequestedAtUtc,state});
  }
  return new{items,page,pageSize=20};
 }
 private async Task SaveInvoiceRequest(Order order,BuyerCompany company,CancellationToken ct) {
  // Company registration data is an immutable order-time private snapshot, not
  // a fiscal receipt. Actual invoice issuance and tax authority acknowledgment
  // are intentionally unavailable without the configured fiscal adapter.
  var invoice=new CompanyInvoiceRequest(Guid.NewGuid(),order.BuyerId,order.Id,company,order.TotalRial,
    TicketNow,"AWAITING_FISCAL_PROVIDER");
  await Put(invoice.Id,order.BuyerId,InvoiceKind,invoice,ct);
 }
}
