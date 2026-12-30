using System.Text.Json;
using Hana.Infrastructure.Identity;
using Hana.Infrastructure.CreditLearning;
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
 private sealed record AuditSource(Guid Id,Guid Actor,DateTimeOffset At,string Action,string Role);
 // Each source is read using its own configured database context, not a
 // cross-database SQL join or an unbounded table dump.
 public async Task<object> AdminAuditDirectoryAsync(Guid actor,int page,int days,string? search,string? role,string? action,CancellationToken ct,HanaAllocationLearningDbContext? learning=null){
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
  if(page>500)throw new CommerceConflict("AUDIT_NARROW_FILTER_REQUIRED");var take=checked(page*20);
  var rows=await db.Journal.FromSqlInterpolated($"""
   SELECT * FROM commerce.journal j WHERE j."CreatedAtUtc">={start} AND j."CreatedAtUtc"<={now}
    AND (j."Body"->>'actorRole' IN ('ADMIN','SUPPORT','OPERATIONS','FINANCE') OR j."Event" IN ('SAVE_CONTENT','PUBLISH_CONTENT','SAVE_INVOICE_ISSUER','SET_STAFF_PERMISSION','SET_WORKFORCE_ACCESS','SET_WORKFORCE_PROFILE_ACCESS','REQUEST_BUYER_RESTRICTION','DECIDE_BUYER_RESTRICTION','CREATE_SELLER_OVERSIGHT_CASE','DECIDE_SELLER_OVERSIGHT_CASE','RESTORE_SELLER_QUALITY_SALES','DECIDE_INCIDENT','VERIFY_UNAVAILABILITY','ASSESS_RETURN_SLA','REPLY_TICKET','REPLY_ORGANIZATION_TICKET','REVIEW_CATALOG_REQUEST','SET_FEE_POLICY','BUILD_SETTLEMENTS','CREATE_PROGRAM','ALLOCATE_CREDIT','ALLOCATE_ORGANIZATION_CREDIT','ALLOCATE_WELFARE_CREDIT','REVIEW_ORGANIZATION_PLAN','FUND_ORGANIZATION_PLAN','REVIEW_ORGANIZATION_ALLOCATION','UPDATE_ORGANIZATION_LEAD','CREATE_ORGANIZATION','GRANT_ORGANIZATION_MEMBER','REVOKE_ORGANIZATION_MEMBER'))
    AND ({noSearch} OR j."ActorId"=ANY({users}))
    AND ({r}='ALL' OR COALESCE(j."Body"->>'actorRole','UNKNOWN')={r})
    AND ({eventCode}='ALL' OR j."Event"={eventCode})
   ORDER BY j."CreatedAtUtc" DESC,j."Id" LIMIT {take}
  """).AsNoTracking().ToListAsync(ct);
  var events=new List<AuditSource>();
  foreach(var e in rows){var body=JsonSerializer.Deserialize<JsonElement>(e.Body);var captured=body.TryGetProperty("actorRole",out var roleValue)?roleValue.GetString():null;
   if(captured is not("ADMIN" or "SUPPORT" or "OPERATIONS" or "FINANCE"))captured="UNKNOWN";
   events.Add(new(e.Id,e.ActorId,e.CreatedAtUtc,e.Event,captured));
  }
  // Legacy receipt stores have authoritative actor and time, but no immutable
  // role snapshot. They are included as UNKNOWN; a current role is not history.
  if(r is "ALL" or "UNKNOWN"){
   bool Wants(string code)=>eventCode=="ALL"||eventCode==code;
   if(Wants("REVIEW_SELLER_APPLICATION"))events.AddRange(await sellers.ApplicationReviews.AsNoTracking().Where(x=>x.CreatedAtUtc>=start&&x.CreatedAtUtc<=now&&(noSearch||users.Contains(x.ReviewerAccountId))).OrderByDescending(x=>x.CreatedAtUtc).ThenBy(x=>x.Id).Take(take).Select(x=>new AuditSource(x.Id,x.ReviewerAccountId,x.CreatedAtUtc,"REVIEW_SELLER_APPLICATION","UNKNOWN")).ToListAsync(ct));
   if(Wants("ACTIVATE_SELLER"))events.AddRange(await sellers.SellerActivations.AsNoTracking().Where(x=>x.CreatedAtUtc>=start&&x.CreatedAtUtc<=now&&(noSearch||users.Contains(x.ActivatedByAccountId))).OrderByDescending(x=>x.CreatedAtUtc).ThenBy(x=>x.Id).Take(take).Select(x=>new AuditSource(x.Id,x.ActivatedByAccountId,x.CreatedAtUtc,"ACTIVATE_SELLER","UNKNOWN")).ToListAsync(ct));
   // A quality decision and a suspension receipt describe distinct committed
   // events (decision and actual sales effect), both are valuable evidence.
   if(Wants("SUSPEND_SELLER")){
    var candidates=await sellers.SellerSuspensions.AsNoTracking().Where(x=>x.CreatedAtUtc>=start&&x.CreatedAtUtc<=now&&(noSearch||users.Contains(x.SuspendedByAccountId))).OrderByDescending(x=>x.CreatedAtUtc).ThenBy(x=>x.Id).Take(take).ToListAsync(ct);
    foreach(var x in candidates)events.Add(new(x.Id,x.SuspendedByAccountId,x.CreatedAtUtc,"SUSPEND_SELLER","UNKNOWN"));
   }
   if(Wants("RESTORE_SELLER")){
    var candidates=await sellers.SellerSuspensions.AsNoTracking().Where(x=>x.RestoredAtUtc>=start&&x.RestoredAtUtc<=now&&x.RestoredByAccountId!=null&&x.RestoreKey!=null&&(noSearch||users.Contains(x.RestoredByAccountId!.Value))).OrderByDescending(x=>x.RestoredAtUtc).ThenBy(x=>x.Id).Take(take).ToListAsync(ct);
    foreach(var x in candidates)events.Add(new(x.RestoreKey!.Value,x.RestoredByAccountId!.Value,x.RestoredAtUtc!.Value,"RESTORE_SELLER","UNKNOWN"));
   }
   if(eventCode=="ALL"||eventCode is "SAVE_REFERENCE_CATEGORY" or "SAVE_REFERENCE_PRODUCT" or "SELECT_REFERENCE_PRODUCT_IMAGE"){
    var receipts=await catalog.AdminReceipts.AsNoTracking().Where(x=>x.CreatedAtUtc>=start&&x.CreatedAtUtc<=now&&(noSearch||users.Contains(x.ActorId))&&(eventCode=="ALL"||x.Action==eventCode)).OrderByDescending(x=>x.CreatedAtUtc).ThenBy(x=>x.CommandId).Take(take).ToListAsync(ct);
    foreach(var x in receipts)events.Add(new(x.CommandId,x.ActorId,x.CreatedAtUtc,x.Action,"UNKNOWN"));
   }
   if(Wants("UPLOAD_CATALOG_MEDIA"))events.AddRange(await catalog.MediaAssets.AsNoTracking().Where(x=>x.UploadedAtUtc>=start&&x.UploadedAtUtc<=now&&(noSearch||users.Contains(x.UploadedByAccountId))).OrderByDescending(x=>x.UploadedAtUtc).ThenBy(x=>x.Id).Take(take).Select(x=>new AuditSource(x.Id,x.UploadedByAccountId,x.UploadedAtUtc,"UPLOAD_CATALOG_MEDIA","UNKNOWN")).ToListAsync(ct));
   if(Wants("REVIEW_CATALOG_MEDIA"))events.AddRange(await catalog.MediaReviews.AsNoTracking().Where(x=>x.ReviewedAtUtc>=start&&x.ReviewedAtUtc<=now&&(noSearch||users.Contains(x.ReviewedByAccountId))).OrderByDescending(x=>x.ReviewedAtUtc).ThenBy(x=>x.Id).Take(take).Select(x=>new AuditSource(x.Id,x.ReviewedByAccountId,x.ReviewedAtUtc,"REVIEW_CATALOG_MEDIA","UNKNOWN")).ToListAsync(ct));
   if(learning is not null){
    if(Wants("RECORD_RESEARCH_ASSESSMENT"))events.AddRange(await learning.Assessments.AsNoTracking().Where(x=>x.RecordedByAccountId!=null&&x.RecordedAtUtc>=start&&x.RecordedAtUtc<=now&&(noSearch||users.Contains(x.RecordedByAccountId!.Value))).OrderByDescending(x=>x.RecordedAtUtc).ThenBy(x=>x.Id).Take(take).Select(x=>new AuditSource(x.Id,x.RecordedByAccountId!.Value,x.RecordedAtUtc,"RECORD_RESEARCH_ASSESSMENT","UNKNOWN")).ToListAsync(ct));
    if(Wants("RECORD_RESEARCH_OUTCOME"))events.AddRange(await learning.Outcomes.AsNoTracking().Where(x=>x.ReviewedByAccountId!=null&&x.RecordedAtUtc>=start&&x.RecordedAtUtc<=now&&(noSearch||users.Contains(x.ReviewedByAccountId!.Value))).OrderByDescending(x=>x.RecordedAtUtc).ThenBy(x=>x.Id).Take(take).Select(x=>new AuditSource(x.Id,x.ReviewedByAccountId!.Value,x.RecordedAtUtc,"RECORD_RESEARCH_OUTCOME","UNKNOWN")).ToListAsync(ct));
    if(Wants("REVIEW_NEED_LABEL"))events.AddRange(await learning.NeedLabels.AsNoTracking().Where(x=>x.ReviewedAtUtc>=start&&x.ReviewedAtUtc<=now&&(noSearch||users.Contains(x.ReviewerAccountId))).OrderByDescending(x=>x.ReviewedAtUtc).ThenBy(x=>x.Id).Take(take).Select(x=>new AuditSource(x.Id,x.ReviewerAccountId,x.ReviewedAtUtc,"REVIEW_NEED_LABEL","UNKNOWN")).ToListAsync(ct));
    if(Wants("TRAIN_ALLOCATION_MODEL"))events.AddRange(await learning.TrainingRuns.AsNoTracking().Where(x=>x.RecordedAtUtc>=start&&x.RecordedAtUtc<=now&&(noSearch||users.Contains(x.RequestedByAccountId))).OrderByDescending(x=>x.RecordedAtUtc).ThenBy(x=>x.Id).Take(take).Select(x=>new AuditSource(x.Id,x.RequestedByAccountId,x.RecordedAtUtc,"TRAIN_ALLOCATION_MODEL","UNKNOWN")).ToListAsync(ct));
    if(Wants("REVIEW_ALLOCATION_PROPOSAL"))events.AddRange(await learning.Reviews.AsNoTracking().Where(x=>x.ReviewedAtUtc>=start&&x.ReviewedAtUtc<=now&&(noSearch||users.Contains(x.ReviewerAccountId))).OrderByDescending(x=>x.ReviewedAtUtc).ThenBy(x=>x.Id).Take(take).Select(x=>new AuditSource(x.Id,x.ReviewerAccountId,x.ReviewedAtUtc,"REVIEW_ALLOCATION_PROPOSAL","UNKNOWN")).ToListAsync(ct));
    if(Wants("SUBMIT_ALLOCATION_PROPOSAL"))events.AddRange(await learning.Proposals.AsNoTracking().Where(x=>x.CreatedAtUtc>=start&&x.CreatedAtUtc<=now&&(noSearch||users.Contains(x.CreatedByAccountId))).OrderByDescending(x=>x.CreatedAtUtc).ThenBy(x=>x.Id).Take(take).Select(x=>new AuditSource(x.Id,x.CreatedByAccountId,x.CreatedAtUtc,"SUBMIT_ALLOCATION_PROPOSAL","UNKNOWN")).ToListAsync(ct));
    if(Wants("BENCHMARK_ALLOCATION")){
     events.AddRange(await learning.ModelBenchmarks.AsNoTracking().Where(x=>x.RecordedAtUtc>=start&&x.RecordedAtUtc<=now&&(noSearch||users.Contains(x.EvaluatedByAccountId))).OrderByDescending(x=>x.RecordedAtUtc).ThenBy(x=>x.Id).Take(take).Select(x=>new AuditSource(x.Id,x.EvaluatedByAccountId,x.RecordedAtUtc,"BENCHMARK_ALLOCATION","UNKNOWN")).ToListAsync(ct));
     events.AddRange(await learning.ShadowModelBenchmarks.AsNoTracking().Where(x=>x.RecordedAtUtc>=start&&x.RecordedAtUtc<=now&&(noSearch||users.Contains(x.EvaluatedByAccountId))).OrderByDescending(x=>x.RecordedAtUtc).ThenBy(x=>x.Id).Take(take).Select(x=>new AuditSource(x.Id,x.EvaluatedByAccountId,x.RecordedAtUtc,"BENCHMARK_ALLOCATION","UNKNOWN")).ToListAsync(ct));
     events.AddRange(await learning.EbmModelBenchmarks.AsNoTracking().Where(x=>x.RecordedAtUtc>=start&&x.RecordedAtUtc<=now&&(noSearch||users.Contains(x.EvaluatedByAccountId))).OrderByDescending(x=>x.RecordedAtUtc).ThenBy(x=>x.Id).Take(take).Select(x=>new AuditSource(x.Id,x.EvaluatedByAccountId,x.RecordedAtUtc,"BENCHMARK_ALLOCATION","UNKNOWN")).ToListAsync(ct));
    }
    if(Wants("REGISTER_EBM_MODEL"))events.AddRange(await learning.EbmArtifacts.AsNoTracking().Where(x=>x.RecordedAtUtc>=start&&x.RecordedAtUtc<=now&&(noSearch||users.Contains(x.RegisteredByAccountId))).OrderByDescending(x=>x.RecordedAtUtc).ThenBy(x=>x.Id).Take(take).Select(x=>new AuditSource(x.Id,x.RegisteredByAccountId,x.RecordedAtUtc,"REGISTER_EBM_MODEL","UNKNOWN")).ToListAsync(ct));
    if(Wants("RESEARCH_RETENTION"))events.AddRange(await learning.RetentionEvents.AsNoTracking().Where(x=>x.RecordedAtUtc>=start&&x.RecordedAtUtc<=now&&(noSearch||users.Contains(x.ActorAccountId))).OrderByDescending(x=>x.RecordedAtUtc).ThenBy(x=>x.Id).Take(take).Select(x=>new AuditSource(x.Id,x.ActorAccountId,x.RecordedAtUtc,"RESEARCH_RETENTION","UNKNOWN")).ToListAsync(ct));
   }
  }
  // Stable global time + ID ordering over bounded source projections. A filter
  // that cannot be served within the bounded window fails explicitly.
  var items=new List<object>();foreach(var e in events.OrderByDescending(x=>x.At).ThenBy(x=>x.Id).ThenBy(x=>x.Action,StringComparer.Ordinal).Skip((page-1)*20).Take(20)){
   var profile=await ReadWorkforceProfile(e.Actor,ct);var name=profile is null?await StaffAccountName(e.Actor,ct):profile.FirstName+" "+profile.LastName;
   items.Add(new{eventId=e.Id,atUtc=e.At,actorName=name,role=e.Role,action=e.Action,result="RECORDED"});
  }
  await Admin(actor,ct);return new{items,page,pageSize=20,learningAuditAvailable=learning is not null};
 }
}
