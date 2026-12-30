using System.Text.Json;
using Hana.Infrastructure.Identity;
using Microsoft.EntityFrameworkCore;
namespace Hana.Infrastructure.Commerce;
public sealed record InvoiceIssuerSettings(Guid Id,int Version,string LegalName,string? NationalId,string? RegistrationNumber,string? Address,string? EconomicCode,string? Phone,string? TaxInformation,string? StampPngBase64,DateTimeOffset UpdatedAtUtc);
public sealed partial class CommerceService
{
 private const string IssuerSettingsKind="INVOICE_ISSUER_SETTINGS";
 private async Task<InvoiceIssuerSettings?> SavedIssuerSettings(CancellationToken ct)=>await Owned<InvoiceIssuerSettings>(Guid.Empty,IssuerSettingsKind,ct);
 public async Task<object> AdminIssuerSettingsAsync(Guid actor,CancellationToken ct){
  await Admin(actor,ct);var s=await SavedIssuerSettings(ct);PurchaseInvoiceIssuer? env=null;if(s is null){try{env=RequireInvoiceIssuer();}catch(CommerceConflict){}}
  return new{version=s?.Version??0,legalName=s?.LegalName??env?.LegalName,nationalId=s?.NationalId,registrationNumber=s?.RegistrationNumber,address=s?.Address,economicCode=s?.EconomicCode,phone=s?.Phone,taxInformation=s?.TaxInformation,stampConfigured=(s is not null?s.StampPngBase64:env?.StampPngBase64)!=null,updatedAtUtc=s?.UpdatedAtUtc,source=s is null?(env is null?"UNCONFIGURED":"SERVER_CONFIG"):"ADMIN"};
 }
 private static string? OptionalIssuerText(JsonElement input,string key,int max){
  if(!input.TryGetProperty(key,out var value)||value.ValueKind==JsonValueKind.Null)return null;
  var s=value.GetString()?.Trim();if(string.IsNullOrEmpty(s))return null;if(s.Length>max||s.Any(char.IsControl))throw new ArgumentException("Issuer details.");return s;
 }
 private async Task<object> SaveInvoiceIssuer(Guid actor,JsonElement input,CancellationToken ct){
  await Admin(actor,ct);ExactFields(input,"expectedVersion","legalName","nationalId","registrationNumber","address","economicCode","phone","taxInformation","stampAction","stampPngBase64","confirmed");
  if(!input.GetProperty("confirmed").GetBoolean())throw new ArgumentException("Issuer confirmation.");
  var old=await SavedIssuerSettings(ct);var version=Count(input,"expectedVersion",0,int.MaxValue-1);
  if(version!=(old?.Version??0))throw new CommerceConflict("INVOICE_ISSUER_VERSION_CHANGED");
  var name=Text(input,"legalName",240).Trim();if(string.IsNullOrWhiteSpace(name)||name.Any(char.IsControl)||name=="شرکت حنا (آزمایشی)")throw new ArgumentException("Legal issuer name.");
  var national=OptionalIssuerText(input,"nationalId",11);if(national is not null&&(national.Length!=11||national.Any(c=>c<'0'||c>'9')))throw new ArgumentException("Legal national ID.");
  var registration=OptionalIssuerText(input,"registrationNumber",40);var address=OptionalIssuerText(input,"address",500);var economic=OptionalIssuerText(input,"economicCode",40);var phone=OptionalIssuerText(input,"phone",40);var tax=OptionalIssuerText(input,"taxInformation",500);
  var stampAction=Text(input,"stampAction",16);string? stamp=null;
  if(stampAction=="KEEP"){if(input.GetProperty("stampPngBase64").ValueKind!=JsonValueKind.Null)throw new ArgumentException("Unexpected stamp.");if(old is not null)stamp=old.StampPngBase64;else{try{stamp=RequireInvoiceIssuer().StampPngBase64;}catch(CommerceConflict){}}}
  else if(stampAction=="REMOVE"){if(input.GetProperty("stampPngBase64").ValueKind!=JsonValueKind.Null)throw new ArgumentException("Unexpected stamp.");}
  else if(stampAction=="REPLACE"){
   var raw=Text(input,"stampPngBase64",60000);stamp=ValidateIssuerStamp(raw);
  }else throw new ArgumentException("Stamp action.");
  var settings=new InvoiceIssuerSettings(old?.Id??Guid.NewGuid(),checked(version+1),name,national,registration,address,economic,phone,tax,stamp,clock.UtcNow);
  await Put(settings.Id,Guid.Empty,IssuerSettingsKind,settings,ct);
  // Receipt/audit return only readiness, not the reusable image bytes.
  return new{version=settings.Version,legalName=settings.LegalName,nationalId=settings.NationalId,registrationNumber=settings.RegistrationNumber,address=settings.Address,economicCode=settings.EconomicCode,phone=settings.Phone,taxInformation=settings.TaxInformation,stampConfigured=stamp!=null,updatedAtUtc=settings.UpdatedAtUtc,source="ADMIN"};
 }
 private static string ValidateIssuerStamp(string encoded){
  try{
   if(encoded.Length>65536)throw new FormatException();var bytes=Convert.FromBase64String(encoded);
   if(bytes.Length<33||bytes.Length>49152)throw new FormatException();
   var decoded=Hana.Infrastructure.Catalog.CatalogImageDecodeValidator.Validate(bytes,new(1024,1024,1024*1024*4));
   if(decoded.Integrity.ContentType!="image/png")throw new FormatException();
   return Convert.ToBase64String(bytes);
  }catch(Exception e) when(e is FormatException or System.IO.InvalidDataException or ArgumentException){throw new CommerceConflict("INVOICE_STAMP_INVALID");}
 }
 private async Task<PurchaseInvoiceIssuer> RequireInvoiceIssuerAsync(CancellationToken ct){
  var s=await SavedIssuerSettings(ct);if(s is null)return RequireInvoiceIssuer();
  if(string.IsNullOrWhiteSpace(s.LegalName)||s.LegalName.Length>240||s.LegalName.Any(char.IsControl)||s.LegalName=="شرکت حنا (آزمایشی)"||s.Version<1)throw new CommerceConflict("INVOICE_ISSUER_UNCONFIGURED");
  return new(s.LegalName,s.StampPngBase64 is null?null:ValidateIssuerStamp(s.StampPngBase64),s.NationalId,s.RegistrationNumber,s.Address,s.EconomicCode,s.Phone);
 }
 public async Task<object> AdminContentDirectoryAsync(Guid actor,int page,string? search,string state,CancellationToken ct){
  await Admin(actor,ct);if(page is <1 or >10000||state is not("ALL" or "DRAFT" or "PUBLISHED"))throw new ArgumentException("Filters.");
  var term=AdminOrgSearch(search);var like="%"+term.Replace("\\","\\\\").Replace("%","\\%").Replace("_","\\_")+"%";
  var rows=await db.Documents.FromSqlInterpolated($"""
   SELECT * FROM commerce.documents d WHERE d."Kind"='CONTENT'
    AND ({term}='' OR d."Body"->>'Title' ILIKE {like} ESCAPE '\' OR d."Body"->>'Slug' ILIKE {like} ESCAPE '\')
    AND ({state}='ALL' OR ({state}='PUBLISHED')=(d."Body"->>'Published')::boolean)
   ORDER BY d."Body"->>'Slug',d."Id" LIMIT 20 OFFSET {(page-1)*20}
  """).AsNoTracking().ToListAsync(ct);
  var items=rows.Select(r=>{var v=JsonSerializer.Deserialize<CommerceContent>(r.Body);if(v is null||v.Id!=r.Id||r.OwnerId!=Guid.Empty||v.Version<1)throw new CommerceConflict("CONTENT_INCONSISTENT");return new{contentId=v.Id,slug=v.Slug,title=v.Title,text=v.Text,published=v.Published,version=v.Version,liveVersion=v.Published?v.Version:v.LiveVersion};}).ToArray();
  await Admin(actor,ct);return new{items,page,pageSize=20};
 }
 // Journal rows describe committed operations only. Historical roles are
 // explicitly unknown where no role snapshot exists, never inferred from a
 // person's current permissions.
 public async Task<object> AdminAuditDirectoryAsync(Guid actor,int page,int days,string? search,string? role,string? action,CancellationToken ct){
  await Admin(actor,ct);if(page is <1 or >10000||days is not(1 or 7 or 30)||role is not(null or "ALL" or "ADMIN" or "SUPPORT" or "OPERATIONS" or "FINANCE" or "UNKNOWN"))throw new ArgumentException("Filters.");
  var term=AdminOrgSearch(search);var eventCode=action??"ALL";if(eventCode!="ALL"&&(eventCode.Length>80||eventCode.Any(c=>!(c is >= 'A' and <= 'Z' or '_'))))throw new ArgumentException("Action.");
  var now=clock.UtcNow;var local=TimeZoneInfo.ConvertTime(now,TimeZoneInfo.FindSystemTimeZoneById("Asia/Tehran")).Date;var start=TehranStart(local.AddDays(1-days));
  var users=Array.Empty<Guid>();
  if(term.Length>0){
   var pattern="%"+term.Replace("\\","\\\\").Replace("%","\\%").Replace("_","\\_")+"%";
   var matched=await db.Documents.FromSqlInterpolated($"""
    SELECT * FROM commerce.documents WHERE "Kind" IN ('WORKFORCE_PROFILE','BUYER_NAME')
    AND ("Body"->>'Name' ILIKE {pattern} ESCAPE '\' OR concat_ws(' ',"Body"->>'FirstName',"Body"->>'LastName') ILIKE {pattern} ESCAPE '\')
    LIMIT 10001
   """).AsNoTracking().ToListAsync(ct);
   if(matched.Count>10000)throw new CommerceConflict("AUDIT_FILTER_VOLUME");users=matched.Select(x=>x.OwnerId).Distinct().ToArray();
  }
  var r=role??"ALL";var noSearch=term.Length==0;
  var rows=await db.Journal.FromSqlInterpolated($"""
   SELECT * FROM commerce.journal j WHERE j."CreatedAtUtc">={start} AND j."CreatedAtUtc"<={now}
    AND (j."Body"->>'actorRole' IN ('ADMIN','SUPPORT','OPERATIONS','FINANCE') OR j."Event" IN ('SAVE_CONTENT','PUBLISH_CONTENT','SAVE_INVOICE_ISSUER','SET_STAFF_PERMISSION','SET_WORKFORCE_ACCESS','SET_WORKFORCE_PROFILE_ACCESS','REQUEST_BUYER_RESTRICTION','DECIDE_BUYER_RESTRICTION','CREATE_SELLER_OVERSIGHT_CASE','DECIDE_SELLER_OVERSIGHT_CASE','RESTORE_SELLER_QUALITY_SALES','DECIDE_INCIDENT','VERIFY_UNAVAILABILITY','ASSESS_RETURN_SLA','REPLY_TICKET','REPLY_ORGANIZATION_TICKET','REVIEW_CATALOG_REQUEST','SET_FEE_POLICY','BUILD_SETTLEMENTS','CREATE_PROGRAM','ALLOCATE_CREDIT','ALLOCATE_ORGANIZATION_CREDIT','ALLOCATE_WELFARE_CREDIT','REVIEW_ORGANIZATION_PLAN','FUND_ORGANIZATION_PLAN','REVIEW_ORGANIZATION_ALLOCATION','UPDATE_ORGANIZATION_LEAD','CREATE_ORGANIZATION','GRANT_ORGANIZATION_MEMBER','REVOKE_ORGANIZATION_MEMBER'))
    AND ({noSearch} OR j."ActorId"=ANY({users}))
    AND ({r}='ALL' OR COALESCE(j."Body"->>'actorRole','UNKNOWN')={r})
    AND ({eventCode}='ALL' OR j."Event"={eventCode})
   ORDER BY j."CreatedAtUtc" DESC,j."Id" LIMIT 20 OFFSET {(page-1)*20}
  """).AsNoTracking().ToListAsync(ct);
  var items=new List<object>();foreach(var e in rows){var body=JsonSerializer.Deserialize<JsonElement>(e.Body);var captured=body.TryGetProperty("actorRole",out var roleValue)?roleValue.GetString():null;if(captured is not("ADMIN" or "SUPPORT" or "OPERATIONS" or "FINANCE"))captured="UNKNOWN";
   var profile=await ReadWorkforceProfile(e.ActorId,ct);var name=profile is null?await StaffAccountName(e.ActorId,ct):profile.FirstName+" "+profile.LastName;
   items.Add(new{eventId=e.Id,atUtc=e.CreatedAtUtc,actorName=name,role=captured,action=e.Event,result="RECORDED"});
  }
  await Admin(actor,ct);return new{items,page,pageSize=20};
 }
}
