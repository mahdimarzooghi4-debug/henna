using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Hana.Infrastructure.Identity;
using Microsoft.EntityFrameworkCore;

namespace Hana.Infrastructure.Commerce;

// No organization or membership is created during preliminary approval.
// The verified representative receives an independent, restricted case only.
public sealed record OrganizationOnboardingSlot(string Kind,Guid? FileId,string State,DateTimeOffset? UploadedAtUtc=null,string? Note=null);
public sealed record OrganizationOnboardingMessage(Guid Id,string Sender,string Message,DateTimeOffset CreatedAtUtc);
public sealed record OrganizationOnboarding(Guid Id,Guid LeadId,Guid RepresentativeId,string OrganizationName,string CooperationType,
 string RepresentativeName,string RepresentativeMobileMasked,string State,int Version,DateTimeOffset CreatedAtUtc,DateTimeOffset UpdatedAtUtc,
 string? NationalIdentifierProtected,string ContactDetails,OrganizationOnboardingSlot[] Documents,bool AdditionalRequired,
 string? ReviewNote,Guid? OrganizationId,OrganizationOnboardingMessage[] Messages);
internal sealed record OrganizationOnboardingFile(Guid Id,Guid OnboardingId,Guid RepresentativeId,string Kind,string ContentType,int Size,string ProtectedContent,DateTimeOffset CreatedAtUtc);
public sealed record OrganizationOnboardingDownload(byte[] Bytes,string ContentType,string FileName);

public sealed partial class CommerceService
{
 private const string OrgOnboardingKind="ORG_ONBOARDING";
 private const string OrgOnboardingFileKind="ORG_ONBOARDING_FILE";
 private static readonly string[] OrgOnboardingKinds=["REGISTRATION","REPRESENTATIVE","ADDITIONAL"];
 private static readonly string[] OrgOnboardingStates=["DRAFT","SUBMITTED","CORRECTION","APPROVED","REJECTED"];
 private const int OrgOnboardingMaxFileBytes=2*1024*1024;
 private Hana.Infrastructure.Organization.OrganizationRecipientCryptography OnboardingCrypto =>
  recipientCrypto??throw new CommerceConflict("ORGANIZATION_DOCUMENT_KEY_NOT_CONFIGURED");
 private static string OnboardingAssociatedData(Guid id,Guid actor,string purpose)=>id.ToString("N")+":"+actor.ToString("N")+":"+purpose;
 private static OrganizationOnboarding ParseOrganizationOnboarding(CommerceDocument row)
 {
  var item=JsonSerializer.Deserialize<OrganizationOnboarding>(row.Body);
  if(item is null||item.Id!=row.Id||item.RepresentativeId!=row.OwnerId||item.Version!=row.Revision||
   item.CooperationType is not("SUPPORTIVE" or "COMMERCIAL" or "BOTH")||!OrgOnboardingStates.Contains(item.State)||item.Documents is null||
   !item.Documents.Select(x=>x.Kind).Order().SequenceEqual(OrgOnboardingKinds.Order())||
   item.Documents.Any(x=>x.State is not("MISSING" or "PENDING" or "APPROVED" or "CORRECTION")||
    (x.FileId==null)!=(x.State=="MISSING"))||
   item.Messages is null||item.Messages.Length>100||(item.OrganizationId.HasValue)!=(item.State=="APPROVED"))
   throw new CommerceConflict("ORGANIZATION_ONBOARDING_INCONSISTENT");
  return item;
 }
 private async Task<OrganizationOnboarding?> FindOnboardingByLead(Guid lead,CancellationToken ct)
 {
  var selector=JsonSerializer.Serialize(new{LeadId=lead});
  var row=await db.Documents.AsNoTracking().SingleOrDefaultAsync(d=>d.Kind==OrgOnboardingKind&&EF.Functions.JsonContains(d.Body,selector),ct);
  return row is null?null:ParseOrganizationOnboarding(row);
 }
 private async Task<bool> VerifiedOnboardingRepresentative(Guid actor,OrganizationOnboarding item,CancellationToken ct)
 {
  if(actor!=item.RepresentativeId)return false;
  var lead=await Get<OrganizationLead>(item.LeadId,LeadKind,ct);
  return await identity.Accounts.AsNoTracking().AnyAsync(a=>a.Id==actor&&a.PhoneVerifiedAtUtc!=null&&a.NormalizedPhone==lead.RepresentativeMobile,ct);
 }
 private async Task<OrganizationOnboarding> ReadOrganizationOnboarding(Guid actor,Guid id,bool reviewer,CancellationToken ct)
 {
  if(reviewer)await Admin(actor,ct);
  var row=await db.Documents.AsNoTracking().SingleOrDefaultAsync(d=>d.Id==id&&d.Kind==OrgOnboardingKind&&(reviewer||d.OwnerId==actor),ct)??throw new CommerceMissing();
  var item=ParseOrganizationOnboarding(row);
  if(!reviewer&&!await VerifiedOnboardingRepresentative(actor,item,ct))throw new CommerceMissing();
  return item;
 }
 private async Task<OrganizationOnboarding> CurrentOrganizationOnboarding(Guid actor,JsonElement input,bool reviewer,CancellationToken ct)
 {
  var item=await ReadOrganizationOnboarding(actor,Id(input,"onboardingId"),reviewer,ct);
  if(item.Version!=Count(input,"expectedVersion",1,int.MaxValue))throw new CommerceConflict("ORGANIZATION_ONBOARDING_CHANGED");
  return item;
 }
 private static void RequireEditableOnboarding(OrganizationOnboarding item)
 {
  if(item.State is not("DRAFT" or "CORRECTION"))throw new CommerceConflict("ORGANIZATION_ONBOARDING_NOT_EDITABLE");
 }
 private async Task SaveOnboarding(OrganizationOnboarding item,CancellationToken ct)=>await Put(item.Id,item.RepresentativeId,OrgOnboardingKind,item,ct);
 private static object OnboardingReceipt(OrganizationOnboarding item)=>new{onboardingId=item.Id,state=item.State,version=item.Version,organizationId=item.OrganizationId};
 private object OnboardingView(OrganizationOnboarding item,bool reviewer)
 {
  var identifier=reviewer||item.NationalIdentifierProtected is null?null:Encoding.UTF8.GetString(OnboardingCrypto.UnprotectOnboardingContent(item.NationalIdentifierProtected,OnboardingAssociatedData(item.Id,item.RepresentativeId,"nationalIdentifier")));
  return new{onboardingId=item.Id,leadId=item.LeadId,organizationName=item.OrganizationName,cooperationType=item.CooperationType,
   representativeName=item.RepresentativeName,representativeMobileMasked=item.RepresentativeMobileMasked,state=item.State,version=item.Version,createdAtUtc=item.CreatedAtUtc,updatedAtUtc=item.UpdatedAtUtc,
   nationalIdentifier=reviewer?null:identifier,nationalIdentifierRegistered=item.NationalIdentifierProtected is not null,contactDetails=item.ContactDetails,
   documents=item.Documents.Select(s=>new{kind=s.Kind,fileId=s.FileId,state=s.State,uploadedAtUtc=s.UploadedAtUtc,note=s.Note}),
   additionalRequired=item.AdditionalRequired,reviewNote=item.ReviewNote,organizationId=item.OrganizationId,
   messages=item.Messages.Select(m=>new{id=m.Id,sender=m.Sender,message=m.Message,createdAtUtc=m.CreatedAtUtc})};
 }
 public async Task<object> OrganizationOnboardingsAsync(Guid actor,int page,bool reviewer,CancellationToken ct)
 {
  if(page is <1 or >10000)throw new ArgumentException("Page.");
  if(reviewer)await Admin(actor,ct);
  else if(!await identity.Accounts.AsNoTracking().AnyAsync(a=>a.Id==actor&&a.PhoneVerifiedAtUtc!=null,ct))throw new CommerceForbidden();
  var query=db.Documents.AsNoTracking().Where(d=>d.Kind==OrgOnboardingKind&&(reviewer||d.OwnerId==actor));
  var rows=await query.OrderByDescending(d=>d.Revision).ThenBy(d=>d.Id).Skip((page-1)*20).Take(20).ToListAsync(ct);
  var list=new List<object>();
  foreach(var row in rows){
   var item=ParseOrganizationOnboarding(row);
   if(!reviewer&&!await VerifiedOnboardingRepresentative(actor,item,ct))continue;
   list.Add(OnboardingView(item,reviewer));
  }
  if(reviewer)await Admin(actor,ct);
  return new{accountId=actor,items=list,page,pageSize=20};
 }
 public async Task<object> OrganizationOnboardingDetailAsync(Guid actor,Guid id,bool reviewer,CancellationToken ct)
  =>OnboardingView(await ReadOrganizationOnboarding(actor,id,reviewer,ct),reviewer);


 private async Task<object> CreateManualOrganizationOnboarding(Guid actor,JsonElement input,CancellationToken ct)
 {
  await Admin(actor,ct);_ = OnboardingCrypto;ExactFields(input,"organizationName","cooperationType","coveredPeople","representativeName","representativeMobile","agreementReference");
  var name=LeadText(input,"organizationName",200);var type=LeadText(input,"cooperationType",16);
  if(type is not("SUPPORTIVE" or "COMMERCIAL" or "BOTH"))throw new ArgumentException("Organization type.");
  if(!Hana.Domain.Identity.IranianMobileNumber.TryParse(LeadText(input,"representativeMobile",32),out var phone)||phone is null)throw new ArgumentException("Representative mobile.");
  var representative=LeadText(input,"representativeName",120);var reference=LeadText(input,"agreementReference",1000);
  var covered=Count(input,"coveredPeople",1,1000000);
  var existing=JsonSerializer.Serialize(new{OrganizationName=name,RepresentativeMobile=phone.Value});
  if(await db.Documents.AsNoTracking().AnyAsync(d=>d.Kind==LeadKind&&EF.Functions.JsonContains(d.Body,existing)&&!EF.Functions.JsonContains(d.Body,"{\"Status\":\"REJECTED\"}"),ct))
   throw new CommerceConflict("ORGANIZATION_LEAD_ALREADY_EXISTS");
  var organizationNameSelector=JsonSerializer.Serialize(new{Name=name});
  if(await db.Documents.AsNoTracking().AnyAsync(d=>d.Kind=="ORGANIZATION"&&EF.Functions.JsonContains(d.Body,organizationNameSelector),ct))
   throw new CommerceConflict("ORGANIZATION_ALREADY_EXISTS");
  var now=clock.UtcNow;
  var lead=new OrganizationLead(Guid.NewGuid(),name,type,covered,representative,phone.Value,"AGREED",1,now,now,AgreementReference:reference,FollowUpNote:reference,History:[new OrganizationLeadReview("AGREED",reference,now)]);
  await Put(lead.Id,Guid.Empty,LeadKind,lead,ct);
  // Write within the same serialized transaction so the exact lead can be read
  // by the common preliminary workflow. Any later failure rolls everything back.
  await db.SaveChangesAsync(ct);
  return await OpenOrganizationOnboarding(actor,JsonSerializer.SerializeToElement(new{leadId=lead.Id,expectedVersion=1}),ct);
 }
 private async Task<object> OpenOrganizationOnboarding(Guid actor,JsonElement input,CancellationToken ct)
 {
  await Admin(actor,ct);_ = OnboardingCrypto;ExactFields(input,"leadId","expectedVersion");
  var lead=await Get<OrganizationLead>(Id(input,"leadId"),LeadKind,ct);
  if(lead.CooperationType is not("SUPPORTIVE" or "COMMERCIAL" or "BOTH")||lead.Status!="AGREED"||lead.OrganizationId!=null||lead.Version!=Count(input,"expectedVersion",1,int.MaxValue)||
   await FindOnboardingByLead(lead.Id,ct)!=null)throw new CommerceConflict("LEAD_NOT_AGREED_OR_CHANGED");
  var account=await identity.Accounts.AsNoTracking().SingleOrDefaultAsync(a=>a.NormalizedPhone==lead.RepresentativeMobile&&a.PhoneVerifiedAtUtc!=null,ct)??throw new CommerceConflict("REPRESENTATIVE_PHONE_NOT_VERIFIED");
  if(account.Id==actor||await roles.HasRoleAsync(account.Id,HanaRoles.Admin,ct))throw new CommerceConflict("REPRESENTATIVE_NOT_ELIGIBLE");
  var now=clock.UtcNow;var item=new OrganizationOnboarding(Guid.NewGuid(),lead.Id,account.Id,lead.OrganizationName,lead.CooperationType,
   lead.RepresentativeName,lead.RepresentativeMobile[..3]+"••••"+lead.RepresentativeMobile[^4..],"DRAFT",1,now,now,null,"",OrgOnboardingKinds.Select(k=>new OrganizationOnboardingSlot(k,null,"MISSING")).ToArray(),false,null,null,[]);
  await SaveOnboarding(item,ct);
  QueueCustomerSmsIntent("ORGANIZATION_ONBOARDING_APPROVED",item.Id,item.RepresentativeId);
  await Put(lead.Id,Guid.Empty,LeadKind,lead with{Version=checked(lead.Version+1),UpdatedAtUtc=now},ct);
  return OnboardingReceipt(item);
 }
 private async Task<object> SaveOrganizationOnboardingDetails(Guid actor,JsonElement input,CancellationToken ct)
 {
  ExactFields(input,"onboardingId","expectedVersion","organizationName","representativeName","nationalIdentifier","contactDetails");
  var item=await CurrentOrganizationOnboarding(actor,input,false,ct);RequireEditableOnboarding(item);
  var legal=LeadText(input,"organizationName",200);var person=LeadText(input,"representativeName",120);var rawContact=input.GetProperty("contactDetails");if(rawContact.ValueKind!=JsonValueKind.String)throw new ArgumentException("Contact details.");var contact=rawContact.GetString()!.Trim();if(contact.Length>1000||contact.Any(char.IsControl))throw new ArgumentException("Contact details.");
  var national=input.GetProperty("nationalIdentifier");
  if(national.ValueKind is not(JsonValueKind.String or JsonValueKind.Null))throw new ArgumentException("National identifier.");
  var digits=national.ValueKind==JsonValueKind.Null?null:RosterDigits(national.GetString()!);
  if(digits=="")digits=null;
  if(digits is not null&&(digits.Length!=11||digits.Any(c=>c is <'0' or >'9')))throw new ArgumentException("National identifier.");
  var aad=OnboardingAssociatedData(item.Id,item.RepresentativeId,"nationalIdentifier");
  var previous=item.NationalIdentifierProtected is null?null:Encoding.UTF8.GetString(OnboardingCrypto.UnprotectOnboardingContent(item.NationalIdentifierProtected,aad));
  var slots=item.Documents.Select(s=>s.FileId!=null&&s.State=="APPROVED"&&
   (s.Kind=="REGISTRATION"&&(legal!=item.OrganizationName||digits!=previous)||s.Kind=="REPRESENTATIVE"&&person!=item.RepresentativeName)
   ?s with{State="PENDING",Note=null}:s).ToArray();
  var changed=item with{OrganizationName=legal,RepresentativeName=person,ContactDetails=contact,NationalIdentifierProtected=digits==previous?item.NationalIdentifierProtected:digits is null?null:OnboardingCrypto.ProtectOnboardingContent(Encoding.UTF8.GetBytes(digits),aad),
   Documents=slots,Version=checked(item.Version+1),UpdatedAtUtc=clock.UtcNow};
  await SaveOnboarding(changed,ct);return OnboardingReceipt(changed);
 }
 private async Task<object> UploadOrganizationOnboardingFile(Guid actor,JsonElement input,CancellationToken ct)
 {
  ExactFields(input,"onboardingId","expectedVersion","kind","contentType","contentBase64");
  var item=await CurrentOrganizationOnboarding(actor,input,false,ct);RequireEditableOnboarding(item);
  var kind=LeadText(input,"kind",32);var slot=item.Documents.SingleOrDefault(s=>s.Kind==kind)??throw new ArgumentException("Document kind.");
  if(slot.State=="APPROVED")throw new CommerceConflict("ORGANIZATION_DOCUMENT_ALREADY_APPROVED");
  var mime=LeadText(input,"contentType",40);
  if(mime is not("application/pdf" or "image/png" or "image/jpeg"))throw new ArgumentException("File format.");
  var data=Convert.FromBase64String(Text(input,"contentBase64",2800000));
  if(data.Length is <12 or >OrgOnboardingMaxFileBytes)throw new ArgumentException("File size.");
  bool valid=mime switch{
   "application/pdf"=>data.AsSpan(0,5).SequenceEqual("%PDF-"u8)&&Encoding.ASCII.GetString(data,Math.Max(0,data.Length-1024),Math.Min(1024,data.Length)).Contains("%%EOF"),
   "image/png"=>data.AsSpan(0,8).SequenceEqual(new byte[]{137,80,78,71,13,10,26,10}),
   "image/jpeg"=>data[0]==255&&data[1]==216&&data[^2]==255&&data[^1]==217,_=>false};
  if(!valid)throw new ArgumentException("File signature.");
  var id=Guid.NewGuid();var file=new OrganizationOnboardingFile(id,item.Id,actor,kind,mime,data.Length,
   OnboardingCrypto.ProtectOnboardingContent(data,OnboardingAssociatedData(item.Id,actor,kind+":"+id.ToString("N"))),clock.UtcNow);
  await Put(id,actor,OrgOnboardingFileKind,file,ct);
  if(slot.FileId is Guid obsolete){var old=await db.Documents.SingleOrDefaultAsync(d=>d.Id==obsolete&&d.Kind==OrgOnboardingFileKind&&d.OwnerId==actor,ct)??throw new CommerceConflict("ORGANIZATION_DOCUMENT_INCONSISTENT");db.Documents.Remove(old);}
  var changed=item with{Documents=item.Documents.Select(s=>s.Kind==kind?s with{FileId=id,State="PENDING",UploadedAtUtc=clock.UtcNow,Note=null}:s).ToArray(),
   Version=checked(item.Version+1),UpdatedAtUtc=clock.UtcNow};
  await SaveOnboarding(changed,ct);return OnboardingReceipt(changed);
 }
 public async Task<OrganizationOnboardingDownload> DownloadOrganizationOnboardingFileAsync(Guid actor,Guid id,Guid fileId,bool reviewer,CancellationToken ct)
 {
  var item=await ReadOrganizationOnboarding(actor,id,reviewer,ct);
  var slot=item.Documents.SingleOrDefault(s=>s.FileId==fileId)??throw new CommerceMissing();
  var row=await db.Documents.AsNoTracking().SingleOrDefaultAsync(d=>d.Id==fileId&&d.Kind==OrgOnboardingFileKind&&d.OwnerId==item.RepresentativeId,ct)??throw new CommerceMissing();
  var file=JsonSerializer.Deserialize<OrganizationOnboardingFile>(row.Body);
  if(file is null||file.Id!=row.Id||file.RepresentativeId!=item.RepresentativeId||file.OnboardingId!=id||file.Kind!=slot.Kind)
   throw new CommerceConflict("ORGANIZATION_DOCUMENT_INCONSISTENT");
  var bytes=OnboardingCrypto.UnprotectOnboardingContent(file.ProtectedContent,OnboardingAssociatedData(id,item.RepresentativeId,file.Kind+":"+fileId.ToString("N")));
  if(bytes.Length!=file.Size||bytes.Length is <12 or >OrgOnboardingMaxFileBytes)throw new CommerceConflict("ORGANIZATION_DOCUMENT_INCONSISTENT");
  var ext=file.ContentType switch {"application/pdf"=>".pdf","image/png"=>".png","image/jpeg"=>".jpg",_=>throw new CommerceConflict("ORGANIZATION_DOCUMENT_INCONSISTENT")};
  // Reauthorize after decryption, before handing bytes to the endpoint.
  var current=await ReadOrganizationOnboarding(actor,id,reviewer,ct);
  if(!current.Documents.Any(s=>s.FileId==fileId))throw new CommerceMissing();
  return new(bytes,file.ContentType,slot.Kind.ToLowerInvariant()+ext);
 }
 private async Task<object> SubmitOrganizationOnboarding(Guid actor,JsonElement input,CancellationToken ct)
 {
  ExactFields(input,"onboardingId","expectedVersion");var item=await CurrentOrganizationOnboarding(actor,input,false,ct);RequireEditableOnboarding(item);
  if(string.IsNullOrWhiteSpace(item.ContactDetails)||item.Documents.Any(s=>(s.Kind!="ADDITIONAL"||item.AdditionalRequired)&&s.FileId==null)||item.Documents.Any(s=>s.State=="CORRECTION"))
   throw new CommerceConflict("ORGANIZATION_DOCUMENTS_INCOMPLETE");
  var changed=item with{State="SUBMITTED",Version=checked(item.Version+1),UpdatedAtUtc=clock.UtcNow};
  await SaveOnboarding(changed,ct);return OnboardingReceipt(changed);
 }
 private async Task<object> DecideOrganizationOnboarding(Guid actor,JsonElement input,CancellationToken ct)
 {
  await Admin(actor,ct);ExactFields(input,"onboardingId","expectedVersion","decision","note","additionalRequired","documentDecisions");
  var item=await CurrentOrganizationOnboarding(actor,input,true,ct);
  if(item.State!="SUBMITTED"||item.RepresentativeId==actor)throw new CommerceConflict("ORGANIZATION_ONBOARDING_NOT_SUBMITTED");
  var decision=LeadText(input,"decision",20);var note=LeadText(input,"note",1000);
  if(decision is not("APPROVE" or "CORRECTION" or "REJECT"))throw new ArgumentException("Review decision.");
  var required=input.GetProperty("additionalRequired").GetBoolean();
  var x=input.GetProperty("documentDecisions");if(x.ValueKind!=JsonValueKind.Array||x.GetArrayLength()>3)throw new ArgumentException("Document reviews.");
  var updates=new Dictionary<string,OrganizationOnboardingSlot>();
  foreach(var review in x.EnumerateArray()){
   ExactFields(review,"kind","fileId","decision","note");var kind=LeadText(review,"kind",32);
   var slot=item.Documents.SingleOrDefault(s=>s.Kind==kind&&s.FileId==Id(review,"fileId"))??throw new CommerceConflict("ORGANIZATION_DOCUMENT_CHANGED");
   var verdict=LeadText(review,"decision",20);if(verdict is not("APPROVE" or "CORRECTION")||slot.State=="APPROVED"&&verdict!="APPROVE")throw new ArgumentException("Document decision.");
   var reason=LeadText(review,"note",1000);
   if(!updates.TryAdd(kind,slot with{State=verdict=="APPROVE"?"APPROVED":"CORRECTION",Note=reason}))throw new ArgumentException("Duplicate document decision.");
  }
  var slots=item.Documents.Select(s=>updates.GetValueOrDefault(s.Kind,s)).ToArray();
  Guid? orgId=null;var state=decision=="APPROVE"?"APPROVED":decision=="REJECT"?"REJECTED":"CORRECTION";
  if(decision=="CORRECTION"&&!slots.Any(s=>s.State=="CORRECTION")&&!(required&&slots.Any(s=>s.Kind=="ADDITIONAL"&&s.FileId==null)))
   throw new CommerceConflict("ORGANIZATION_CORRECTION_NOT_SPECIFIED");
  if(decision=="APPROVE"){
   if(slots.Any(s=>(s.Kind!="ADDITIONAL"||required||s.FileId!=null)&&s.State!="APPROVED"))
    throw new CommerceConflict("ORGANIZATION_DOCUMENTS_NOT_APPROVED");
   if(!await VerifiedOnboardingRepresentative(item.RepresentativeId,item,ct))throw new CommerceConflict("REPRESENTATIVE_PHONE_NOT_VERIFIED");
   var lead=await Get<OrganizationLead>(item.LeadId,LeadKind,ct);
   if(lead.Status!="AGREED"||lead.OrganizationId!=null||lead.CooperationType!=item.CooperationType)throw new CommerceConflict("LEAD_CHANGED");
   var org=new CommerceOrganization(Guid.NewGuid(),item.OrganizationName,"مدرک ثبت یا مجوز فعالیت تأیید شده",item.CooperationType,lead.Id);orgId=org.Id;
   await Put(org.Id,actor,"ORGANIZATION",org,ct);
   var manager=new OrganizationMembership(Guid.NewGuid(),org.Id,item.RepresentativeId,"MANAGER",null);await Put(manager.Id,item.RepresentativeId,"MEMBERSHIP",manager,ct);
   await Put(lead.Id,Guid.Empty,LeadKind,lead with{OrganizationId=org.Id,Version=checked(lead.Version+1),UpdatedAtUtc=clock.UtcNow},ct);
  }
  var changed=item with{Documents=slots,AdditionalRequired=required,ReviewNote=note,State=state,OrganizationId=orgId,Version=checked(item.Version+1),UpdatedAtUtc=clock.UtcNow};
  await SaveOnboarding(changed,ct);return OnboardingReceipt(changed);
 }
 private async Task<object> SendOrganizationOnboardingMessage(Guid actor,JsonElement input,bool reviewer,CancellationToken ct)
 {
  ExactFields(input,"onboardingId","expectedVersion","message");var item=await CurrentOrganizationOnboarding(actor,input,reviewer,ct);
  if(item.State=="APPROVED"||item.Messages.Length>=100)throw new CommerceConflict("ORGANIZATION_ONBOARDING_THREAD_CLOSED");
  var message=new OrganizationOnboardingMessage(Guid.NewGuid(),reviewer?"HANA":"REPRESENTATIVE",LeadText(input,"message",2000),clock.UtcNow);
  var changed=item with{Messages=[..item.Messages,message],Version=checked(item.Version+1),UpdatedAtUtc=clock.UtcNow};
  await SaveOnboarding(changed,ct);return OnboardingReceipt(changed);
 }

 public async Task<object> OrganizationManagerIdentityAsync(Guid actor,CancellationToken ct)
 {
  if(!await identity.Accounts.AsNoTracking().AnyAsync(a=>a.Id==actor&&a.PhoneVerifiedAtUtc!=null,ct))throw new CommerceForbidden();
  var managerSelector=JsonSerializer.Serialize(new{AccountId=actor,Role="MANAGER"});
  var rows=await db.Documents.AsNoTracking().Where(d=>d.Kind=="MEMBERSHIP"&&d.OwnerId==actor&&EF.Functions.JsonContains(d.Body,managerSelector)).ToListAsync(ct);
  var ids=rows.Select(row=>JsonSerializer.Deserialize<OrganizationMembership>(row.Body)!).Where(m=>m!=null&&m.AccountId==actor&&m.Role=="MANAGER").Select(m=>m.OrganizationId).Distinct().ToArray();
  if(ids.Length==0)throw new CommerceForbidden();
  var name=await StaffAccountName(actor,ct);
  if(name is null){
   var completed=await db.Documents.AsNoTracking().Where(d=>d.Kind==OrgOnboardingKind&&d.OwnerId==actor).ToListAsync(ct);
   var confirmed=completed.Select(ParseOrganizationOnboarding).Where(m=>m.State=="APPROVED"&&m.OrganizationId.HasValue&&ids.Contains(m.OrganizationId.Value)).Select(m=>m.RepresentativeName).Distinct().ToArray();
   if(confirmed.Length==1)name=confirmed[0];
  }
  foreach(var id in ids)await RequireOrganizationRosterManager(actor,id,ct);
  return new{accountId=actor,displayName=name,jobTitle="مدیر سازمان"};
 }
 // Checks execute before receipt replay and after acquiring the global transaction lock.
 private async Task AuthorizeOnboardingCommand(Guid actor,string action,JsonElement input,CancellationToken ct)
 {
  if(action is "CREATE_MANUAL_ORGANIZATION_ONBOARDING" or "OPEN_ORGANIZATION_ONBOARDING" or "DECIDE_ORGANIZATION_ONBOARDING" or "REPLY_ORGANIZATION_ONBOARDING"){
   await Admin(actor,ct);return;
  }
  if(action is "SAVE_ORGANIZATION_ONBOARDING_DETAILS" or "UPLOAD_ORGANIZATION_ONBOARDING_FILE" or "SUBMIT_ORGANIZATION_ONBOARDING" or "SEND_ORGANIZATION_ONBOARDING_MESSAGE")
   _=await ReadOrganizationOnboarding(actor,Id(input,"onboardingId"),false,ct);
 }
}
