using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Hana.Application.Time;
using Hana.Domain.Credit;
using Hana.Infrastructure.Catalog;
using Hana.Infrastructure.CreditLearning;
using Hana.Infrastructure.Geography;
using Hana.Infrastructure.Identity;
using Hana.Infrastructure.Seller;
using Hana.Infrastructure.External;
using Microsoft.EntityFrameworkCore;
namespace Hana.Infrastructure.Commerce;
public sealed record SupportOrderShipping(Guid OrderId,string OrderState,bool IsPickup,bool Terminal=false);
public sealed partial class CommerceService(HanaCommerceDbContext db,HanaCatalogDbContext catalog,HanaSellerDbContext sellers,
 HanaGeographyDbContext geography,HanaIdentityDbContext identity,RoleAuthorizationService roles,IClock clock,
 IAllocationRuntimeProfileProvider allocationRuntimeProfile,IExternalIbanOwnershipVerifier? ibanVerifier=null,InvoiceIssuerOptions? invoiceIssuer=null,Hana.Infrastructure.Organization.OrganizationRecipientCryptography? recipientCrypto=null,ISponsoredBnplProviderReadiness? sponsoredBnplReadiness=null,IHennaCommercialFundingVerifier? hennaCommercialFunding=null)
{
 private Guid transactionActor,transactionCommand;
 private InvoiceIssuerOptions? InvoiceIssuerProfile=>invoiceIssuer;
 private HanaCommerceDbContext LocalCommerceDb=>db;
 private HanaCatalogDbContext LocalCatalogDb=>catalog;
 private HanaSellerDbContext LocalSellerDb=>sellers;
 private HanaGeographyDbContext LocalGeographyDb=>geography;
 private HanaCommerceDbContext TicketDb=>db;
 private DateTimeOffset TicketNow=>clock.UtcNow;
 private HanaIdentityDbContext ProfileIdentityDb=>identity;
 public async Task<JsonElement> ExecuteAsync(Guid actor,Guid command,string action,JsonElement input,CancellationToken ct=default,string? ticketOrigin=null)
 {
  db.ChangeTracker.Clear();
  if(actor==Guid.Empty || command==Guid.Empty || input.ValueKind!=JsonValueKind.Object) throw new ArgumentException("Command required.");
  var privileged=new[]{"PREVIEW_SPONSORED_BNPL_ALLOCATION","COMMIT_SPONSORED_BNPL_ALLOCATION","SET_ALLOCATION_TRAINING_MODE","SAVE_SUBSTITUTION_GROUP","CREATE_PROGRAM","ALLOCATE_CREDIT","DECIDE_INCIDENT","VERIFY_UNAVAILABILITY","ASSESS_RETURN_SLA","SET_FEE_POLICY","SET_MONO_PARTNERSHIP_POLICY","SET_BNPL_SELLER_POLICY","BUILD_SETTLEMENTS","REPLY_TICKET","SAVE_CONTENT","PUBLISH_CONTENT","SAVE_INVOICE_ISSUER","CREATE_ORGANIZATION","GRANT_ORGANIZATION_MEMBER","REVOKE_ORGANIZATION_MEMBER","SET_WORKFORCE_ACCESS","SET_WORKFORCE_PROFILE_ACCESS","CREATE_ORGANIZATION_FROM_LEAD","CLASSIFY_ORGANIZATION"};
  var finance=new[]{"PREVIEW_ATTESTED_ALLOCATION","COMMIT_ATTESTED_ALLOCATION","PUBLISH_MONTHLY_REPORT","CREATE_PROGRAM","ALLOCATE_CREDIT","ALLOCATE_ORGANIZATION_CREDIT","ALLOCATE_WELFARE_CREDIT","REVIEW_ORGANIZATION_PLAN","FUND_ORGANIZATION_PLAN","REVIEW_ORGANIZATION_ALLOCATION","LINK_HOUSEHOLD","SET_FEE_POLICY","BUILD_SETTLEMENTS","ASSESS_WITHDRAWAL_SLA","SAVE_HENNA_SPECIAL_OFFER","APPROVE_HENNA_SPECIAL_OFFER","DISABLE_HENNA_SPECIAL_OFFER"};
  var support=new[]{"DECIDE_INCIDENT","VERIFY_UNAVAILABILITY","ASSESS_RETURN_SLA","REPLY_TICKET","UPDATE_ORGANIZATION_LEAD","REPLY_ORGANIZATION_TICKET"};
  await AuthorizeOnboardingCommand(actor,action,input,ct);
  if(action=="REVIEW_CATALOG_REQUEST")await RequireReferenceCatalogEditor(actor,ct);
  if(action is "REQUEST_BUYER_RESTRICTION" or "CREATE_SELLER_OVERSIGHT_CASE" or "SUPPORT_CONFIRM_QUALITY_REPLACEMENT" or "RESOLVE_QUALITY_FAILURE")await RequireRestrictionSupport(actor,ct);
  else if(action is "DECIDE_BUYER_RESTRICTION" or "DECIDE_SELLER_OVERSIGHT_CASE" or "RESTORE_SELLER_QUALITY_SALES")await RequireRestrictionManager(actor,ct);
  else if(finance.Contains(action))await Permission(actor,"FINANCE",ct);
  else if(support.Contains(action))await Permission(actor,"SUPPORT",ct);
  else if(privileged.Contains(action)||action=="SET_STAFF_PERMISSION")await Admin(actor,ct);
  if(action is "SAVE_OFFER" or "SAVE_MONO_PACKAGING_PROFILE" or "SELLER_CATALOG_REQUEST")await SellerOffering(actor,"GOOD",ct);
  else if(action=="SAVE_SERVICE_LISTING")await SellerOffering(actor,"SERVICE",ct);
  else if(action=="SET_SELLER_AVAILABILITY")await EnsureApprovedSeller(actor,ct);
  else if(action=="ACCEPT_BNPL_SELLER_POLICY")await Seller(actor,ct);
  else if(new[]{"SELLER_ORDER_STATE","RETURN_CONTACT","RETURN_VISIT","RECORD_QUALITY_REPLACEMENT"}.Contains(action))await Seller(actor,ct);
  transactionActor=actor;transactionCommand=command;
  // Pilot correctness boundary: serialize commerce mutations across API processes. Never an in-memory lock.
  await using var tx=await db.Database.BeginTransactionAsync(ct);
  await db.Database.ExecuteSqlRawAsync("SELECT pg_advisory_xact_lock(48710261004)",ct);
  // Re-read permissions after waiting for another transaction, including cached command replay.
  await AuthorizeOnboardingCommand(actor,action,input,ct);
  if(action=="REVIEW_CATALOG_REQUEST")await RequireReferenceCatalogEditor(actor,ct);
  if(action is "REQUEST_BUYER_RESTRICTION" or "CREATE_SELLER_OVERSIGHT_CASE" or "SUPPORT_CONFIRM_QUALITY_REPLACEMENT" or "RESOLVE_QUALITY_FAILURE")await RequireRestrictionSupport(actor,ct);
  else if(action is "DECIDE_BUYER_RESTRICTION" or "DECIDE_SELLER_OVERSIGHT_CASE" or "RESTORE_SELLER_QUALITY_SALES")await RequireRestrictionManager(actor,ct);
  else if(finance.Contains(action))await Permission(actor,"FINANCE",ct);
  else if(support.Contains(action))await Permission(actor,"SUPPORT",ct);
  else if(privileged.Contains(action)||action=="SET_STAFF_PERMISSION")await Admin(actor,ct);
  if(action is "SAVE_OFFER" or "SAVE_MONO_PACKAGING_PROFILE" or "SELLER_CATALOG_REQUEST")await SellerOffering(actor,"GOOD",ct);
  else if(action=="SAVE_SERVICE_LISTING")await SellerOffering(actor,"SERVICE",ct);
  else if(action=="SET_SELLER_AVAILABILITY")await EnsureApprovedSeller(actor,ct);
  else if(new[]{"SELLER_ORDER_STATE","RETURN_CONTACT","RETURN_VISIT","RECORD_QUALITY_REPLACEMENT"}.Contains(action))await Seller(actor,ct);
  if(action is "SAVE_MONTHLY_SUPPORT" or "CONFIRM_MONTHLY_SUPPORT" or "OPEN_ORGANIZATION_TICKET" or "FOLLOWUP_ORGANIZATION_TICKET" or "READ_ORGANIZATION_NOTIFICATION" or "SAVE_ORGANIZATION_PLAN" or "SUBMIT_ORGANIZATION_PLAN" or "WITHDRAW_ORGANIZATION_PLAN" or "PREVIEW_ORGANIZATION_MODEL_ALLOCATION" or "SUBMIT_ORGANIZATION_MODEL_ALLOCATION" or "SUBMIT_ORGANIZATION_ALLOCATION" or "WITHDRAW_ORGANIZATION_ALLOCATION")await RequireOrganizationRosterManager(actor,Id(input,"organizationId"),ct);
  var fingerprint=Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(action+Canonical(input))));
  var prior=await db.Receipts.SingleOrDefaultAsync(x=>x.ActorId==actor && x.CommandId==command,ct);
  if(prior!=null) { if(prior.Fingerprint!=fingerprint) throw new CommerceConflict("IDEMPOTENCY_PAYLOAD_CHANGED"); return await ReplayOrderIdentityAsync(action,prior.ResultJson,ct); }
  if(await db.Receipts.CountAsync(r=>r.ActorId==actor&&r.CreatedAtUtc>clock.UtcNow.AddMinutes(-1),ct)>=120)
   throw new CommerceConflict("COMMAND_RATE_LIMITED");
  if(action is "SELECT_COMPARISON_SELLER" or "CREATE_QUOTE" or "PLACE_ORDER")await RequireBuyerPurchasesAllowed(actor,ct);
  object result=action switch {
   "SET_ALLOCATION_TRAINING_MODE"=>await SetAllocationTrainingMode(actor,input,ct),
   "SAVE_HENNA_SPECIAL_OFFER"=>await SaveHennaSpecialOffer(actor,input,ct),
   "APPROVE_HENNA_SPECIAL_OFFER"=>await ApproveHennaSpecialOffer(actor,input,ct),
   "DISABLE_HENNA_SPECIAL_OFFER"=>await DisableHennaSpecialOffer(actor,input,ct),
   "PREVIEW_ATTESTED_ALLOCATION"=>await PreviewAttestedAllocation(actor,input,ct),
   "COMMIT_ATTESTED_ALLOCATION"=>await CommitAttestedAllocation(actor,input,ct),
   "PREVIEW_SPONSORED_BNPL_ALLOCATION"=>await PreviewSponsoredBnplAllocation(actor,input,ct),
   "COMMIT_SPONSORED_BNPL_ALLOCATION"=>await CommitSponsoredBnplAllocation(actor,input,ct),
   "SAVE_MONTHLY_SUPPORT"=>await SaveMonthlySupport(actor,input,ct),
   "CONFIRM_MONTHLY_SUPPORT"=>await ConfirmMonthlySupport(actor,input,ct),
   "REVIEW_CATALOG_REQUEST"=>await ReviewCatalogRequest(actor,input,ct),
   "CREATE_MANUAL_ORGANIZATION_ONBOARDING"=>await CreateManualOrganizationOnboarding(actor,input,ct),
   "OPEN_ORGANIZATION_ONBOARDING"=>await OpenOrganizationOnboarding(actor,input,ct),
   "SAVE_ORGANIZATION_ONBOARDING_DETAILS"=>await SaveOrganizationOnboardingDetails(actor,input,ct),
   "UPLOAD_ORGANIZATION_ONBOARDING_FILE"=>await UploadOrganizationOnboardingFile(actor,input,ct),
   "SUBMIT_ORGANIZATION_ONBOARDING"=>await SubmitOrganizationOnboarding(actor,input,ct),
   "DECIDE_ORGANIZATION_ONBOARDING"=>await DecideOrganizationOnboarding(actor,input,ct),
   "SEND_ORGANIZATION_ONBOARDING_MESSAGE"=>await SendOrganizationOnboardingMessage(actor,input,false,ct),
   "REPLY_ORGANIZATION_ONBOARDING"=>await SendOrganizationOnboardingMessage(actor,input,true,ct),
   "REQUEST_BUYER_RESTRICTION"=>await RequestBuyerRestriction(actor,input,ct),
   "CREATE_SELLER_OVERSIGHT_CASE"=>await CreateSellerOversightCase(actor,input,ct),
   "RECORD_QUALITY_REPLACEMENT"=>await RecordQualityReplacement(actor,input,ct),
   "CONFIRM_QUALITY_REPLACEMENT"=>await ConfirmQualityReplacement(actor,input,false,ct),
   "SUPPORT_CONFIRM_QUALITY_REPLACEMENT"=>await ConfirmQualityReplacement(actor,input,true,ct),
   "RESOLVE_QUALITY_FAILURE"=>await ResolveQualityFailure(actor,input,ct),
   "DECIDE_SELLER_OVERSIGHT_CASE"=>await DecideSellerOversightCase(actor,input,ct),
   "RESTORE_SELLER_QUALITY_SALES"=>await RestoreSellerQualitySales(actor,input,ct),
   "DECIDE_BUYER_RESTRICTION"=>await DecideBuyerRestriction(actor,input,ct),
   "SET_SELLER_AVAILABILITY"=>await SetSellerAvailability(actor,input,ct),
   "SAVE_OFFER"=>await SaveOffer(actor,input,ct), "SAVE_SERVICE_LISTING"=>await SaveServiceListing(actor,input,ct), "SAVE_MONO_PACKAGING_PROFILE"=>await SaveMonoPackagingProfile(actor,input,ct), "SET_CART_ITEM"=>await SetCart(actor,input,ct), "SAVE_SUBSTITUTION_GROUP"=>await SaveSubstitutionGroup(actor,input,ct), "REPLACE_CART_ITEM"=>await ReplaceCartItem(actor,input,ct), "COMPARE_CART"=>await CompareCart(actor,input.TryGetProperty("addressId",out _)?Id(input,"addressId"):null,ct,input.TryGetProperty("sort",out _)?Text(input,"sort",16):null),
   "SELECT_COMPARISON_SELLER"=>await SelectComparisonSeller(actor,input,ct),
   "SAVE_BUYER_NAME"=>await SaveBuyerName(actor,input,ct), "SAVE_BUYER_COMPANY"=>await SaveBuyerCompany(actor,input,ct),
   "SAVE_ADDRESS"=>await SaveAddress(actor,input,ct), "SET_DEFAULT_ADDRESS"=>await SetDefaultAddress(actor,input,ct), "DELETE_ADDRESS"=>await DeleteAddress(actor,input,ct), "CREATE_QUOTE"=>await CreateQuote(actor,input,ct),
   "PLACE_ORDER"=>await PlaceOrder(actor,input,ct), "CANCEL_ORDER"=>await Cancel(actor,input,ct),
   "SELLER_ORDER_STATE"=>await SellerState(actor,input,ct), "CONFIRM_PICKUP"=>await ConfirmPickup(actor,input,ct),
   "SAVE_ORGANIZATION_PLAN"=>await SaveOrganizationPlan(actor,input,ct),"SUBMIT_ORGANIZATION_PLAN"=>await SubmitOrganizationPlan(actor,input,false,ct),"WITHDRAW_ORGANIZATION_PLAN"=>await SubmitOrganizationPlan(actor,input,true,ct),"REVIEW_ORGANIZATION_PLAN"=>await ReviewOrganizationPlan(actor,input,ct),"FUND_ORGANIZATION_PLAN"=>await FundOrganizationPlan(actor,input,ct),"PREVIEW_ORGANIZATION_MODEL_ALLOCATION"=>await PreviewOrganizationModelAllocation(actor,input,ct),"SUBMIT_ORGANIZATION_MODEL_ALLOCATION"=>await SubmitOrganizationModelAllocation(actor,input,ct),"SUBMIT_ORGANIZATION_ALLOCATION"=>await SubmitOrganizationAllocation(actor,input,ct),"WITHDRAW_ORGANIZATION_ALLOCATION"=>await WithdrawOrganizationAllocation(actor,input,ct),"REVIEW_ORGANIZATION_ALLOCATION"=>await ReviewOrganizationAllocation(actor,input,ct),
   "CREATE_PROGRAM"=>await CreateProgram(actor,input,ct), "ALLOCATE_CREDIT"=>await Task.FromException<object>(new CommerceConflict("ATTESTED_PREVIEW_REQUIRED")), "ALLOCATE_ORGANIZATION_CREDIT"=>await AllocateOrganizationDefined(actor,input,ct),"ALLOCATE_WELFARE_CREDIT"=>await AllocateWelfareCredit(actor,input,ct),
   "REPORT_INCIDENT"=>await ReportIncident(actor,input,ct), "DECIDE_INCIDENT"=>await DecideIncident(actor,input,ct),
   "RETURN_CONTACT"=>await ReturnContact(actor,input,ct), "RETURN_VISIT"=>await ReturnVisit(actor,input,ct),
   "CONFIRM_RETURN"=>await ConfirmReturn(actor,input,ct), "VERIFY_UNAVAILABILITY"=>await VerifyUnavailable(actor,input,ct),
   "ASSESS_WITHDRAWAL_SLA"=>await AssessWithdrawals(actor,ct),
   "ASSESS_RETURN_SLA"=>await AssessReturns(actor,ct), "SET_FEE_POLICY"=>await SetFee(actor,input,ct), "SET_MONO_PARTNERSHIP_POLICY"=>await SetMonoPartnershipPolicy(actor,input,ct), "SET_BNPL_SELLER_POLICY"=>await SetBnplSellerPolicy(actor,input,ct), "ACCEPT_BNPL_SELLER_POLICY"=>await AcceptBnplSellerPolicy(actor,input,ct),
   "BUILD_SETTLEMENTS"=>await BuildSettlements(actor,ct), "REQUEST_WITHDRAWAL"=>await Withdraw(actor,input,ct), "CANCEL_WITHDRAWAL"=>await CancelWithdrawal(actor,input,ct),
   "SAVE_EVIDENCE"=>await SaveEvidence(actor,input,ct),
   "DELETE_EVIDENCE"=>await DeleteEvidence(actor,input,ct),
   "LINK_HOUSEHOLD"=>await LinkHousehold(actor,input,ct),
   "SET_STAFF_PERMISSION"=>await SetPermission(actor,input,ct),
   "SET_WORKFORCE_ACCESS"=>await SetWorkforceAccess(actor,input,ct),
   "SET_WORKFORCE_PROFILE_ACCESS"=>await SetWorkforceProfileAccess(actor,input,ct),
   "UPDATE_ORGANIZATION_LEAD"=>await UpdateOrganizationLead(actor,input,ct),
   "CREATE_ORGANIZATION_FROM_LEAD"=>await CreateOrganizationFromLead(actor,input,ct),
   "CLASSIFY_ORGANIZATION"=>await ClassifyOrganization(actor,input,ct), "CREATE_ORGANIZATION"=>await CreateOrganization(actor,input,ct), "GRANT_ORGANIZATION_MEMBER"=>await GrantMembership(actor,input,ct), "REVOKE_ORGANIZATION_MEMBER"=>await RevokeMembership(actor,input,ct),
   "SAVE_INVOICE_ISSUER"=>await SaveInvoiceIssuer(actor,input,ct), "SAVE_CONTENT"=>await SaveContent(actor,input,ct), "PUBLISH_MONTHLY_REPORT"=>await PublishMonthlyReport(actor,input,ct), "PUBLISH_CONTENT"=>await PublishContent(actor,input,ct), "READ_NOTIFICATION"=>await MarkNotification(actor,input,ct),
   "OPEN_ORGANIZATION_TICKET"=>await OpenOrganizationTicket(actor,input,ct),"FOLLOWUP_ORGANIZATION_TICKET"=>await FollowOrganizationTicket(actor,input,false,ct),"REPLY_ORGANIZATION_TICKET"=>await FollowOrganizationTicket(actor,input,true,ct),"READ_ORGANIZATION_NOTIFICATION"=>await ReadOrganizationNotice(actor,input,ct),
   "OPEN_TICKET"=>await OpenTicket(actor,input,ct,ticketOrigin), "SELLER_CATALOG_REQUEST"=>await SellerCatalogRequest(actor,input,ct), "REPLY_TICKET"=>await ReplyTicket(actor,input,ct), "FOLLOWUP_TICKET"=>await FollowupTicket(actor,input,ct),
   _=>throw new ArgumentException("Unknown command.") };
  if(result is Order changed) {
   var receiver=action=="SELLER_ORDER_STATE"?changed.BuyerId:changed.SellerId;
   await Notify(receiver,action=="SELLER_ORDER_STATE"&&changed.State=="CANCELLED"?"SELLER_ORDER_CANCELLED":action,changed.Id,ct);
   if(action=="PLACE_ORDER")QueueCustomerSmsIntent("PURCHASE_THANK_YOU",changed.Id,changed.BuyerId);
  }
  if(result is SupportTicket ticket && action=="REPLY_TICKET")await Notify(ticket.AccountId,action,ticket.Id,ct);
  var json=JsonSerializer.Serialize(result);
  db.Receipts.Add(new(){ActorId=actor,CommandId=command,Fingerprint=fingerprint,ResultJson=json,CreatedAtUtc=clock.UtcNow});
  string? actorRole=null;
  if(await roles.HasRoleAsync(actor,HanaRoles.Admin,ct))actorRole="ADMIN";
  else if(finance.Contains(action))actorRole="FINANCE";
  else if(support.Contains(action)||action is "REQUEST_BUYER_RESTRICTION" or "CREATE_SELLER_OVERSIGHT_CASE" or "SUPPORT_CONFIRM_QUALITY_REPLACEMENT" or "RESOLVE_QUALITY_FAILURE")actorRole="SUPPORT";
  else if(action is "DECIDE_BUYER_RESTRICTION" or "DECIDE_SELLER_OVERSIGHT_CASE" or "RESTORE_SELLER_QUALITY_SALES" or "REVIEW_CATALOG_REQUEST")actorRole="OPERATIONS";
  // Transactional outbox/audit event. Delivery integrations consume it later; not an SMS sent flag.
  db.Journal.Add(new(){Id=Guid.NewGuid(),ActorId=actor,CommandId=command,ResourceId=action=="REVIEW_CATALOG_REQUEST"?Id(input,"requestId"):action=="CREATE_MANUAL_ORGANIZATION_ONBOARDING"?JsonSerializer.Deserialize<JsonElement>(json).GetProperty("onboardingId").GetGuid():action is "UPDATE_ORGANIZATION_LEAD" or "CREATE_ORGANIZATION_FROM_LEAD" or "OPEN_ORGANIZATION_ONBOARDING"?Id(input,"leadId"):action.Contains("ORGANIZATION_ONBOARDING")?Id(input,"onboardingId"):action is "SET_WORKFORCE_ACCESS" or "SET_WORKFORCE_PROFILE_ACCESS" or "REQUEST_BUYER_RESTRICTION"?Id(input,"accountId"):action=="DECIDE_BUYER_RESTRICTION"?Id(input,"requestId"):command,Event=action,Body=JsonSerializer.Serialize(new{actorRole,input=action.Contains("ORGANIZATION_ONBOARDING")||action=="UPDATE_ORGANIZATION_LEAD"||action is "SAVE_INVOICE_ISSUER" or "SET_WORKFORCE_PROFILE_ACCESS" or "REQUEST_BUYER_RESTRICTION" or "DECIDE_BUYER_RESTRICTION" or "SAVE_EVIDENCE" or "SAVE_MONTHLY_SUPPORT" or "CONFIRM_MONTHLY_SUPPORT" or "SELLER_CATALOG_REQUEST" or "REVIEW_CATALOG_REQUEST" or "SAVE_BUYER_NAME" or "SAVE_BUYER_COMPANY" or "OPEN_ORGANIZATION_TICKET" or "FOLLOWUP_ORGANIZATION_TICKET" or "REPLY_ORGANIZATION_TICKET"?JsonSerializer.SerializeToElement(new{contentOmitted=true}):input,result}),CreatedAtUtc=clock.UtcNow});
  await db.SaveChangesAsync(ct);
  if(action=="PLACE_ORDER"&&result is Order placed)await ReserveSpecialPlacement(await Get<Quote>(Id(input,"quoteId"),"QUOTE",ct),placed,ct);
  if(action=="SELLER_ORDER_STATE"&&result is Order cancelled&&cancelled.State=="CANCELLED"&&cancelled.CancelledBy=="SELLER")
   await CouponConsumptionLedger.RecordSellerCancellationAsync(db,actor,command,cancelled.Id,clock.UtcNow,ct);
  await tx.CommitAsync(ct);return JsonSerializer.Deserialize<JsonElement>(json);
 }
 // Transactional intent, never a sent receipt. No unnecessary recipient data or
 // unverified social-impact claims are recorded in the notification payload.
 private void QueueCustomerSmsIntent(string purpose,Guid resource,Guid? recipient) {
  db.Journal.Add(new(){Id=Guid.NewGuid(),ActorId=transactionActor,CommandId=transactionCommand,ResourceId=resource,Event="CUSTOMER_SMS_INTENT",
   Body=JsonSerializer.Serialize(new{purpose,recipientAccountId=recipient,resourceId=resource,state="NOT_SENT_PROVIDER_DISABLED",
    template=purpose switch {"PURCHASE_THANK_YOU"=>"ممنون که از حنا خرید کردید. با همراهی شما برای حمایت اجتماعی تلاش می‌کنیم.",
     "SUPPORT_OUTCOME"=>"نتیجه رسیدگی به درخواست شما در حساب حنا ثبت شد.",
     "MONTHLY_REPORT_PUBLISHED"=>"گزارش ماهانه حنا منتشر شد. گزارش را در حساب خود مشاهده کنید.",
     "ORGANIZATION_ONBOARDING_APPROVED"=>"درخواست همکاری سازمان شما تأیید اولیه شد. برای تکمیل مدارک، با همان شماره موبایل تأییدشده وارد پنل حنا شوید: https://hennamarket.ir/organization/onboarding",
     _=>throw new ArgumentException("SMS purpose.")}}),CreatedAtUtc=clock.UtcNow});
 }
 private void Transfer(Guid resource,string debit,string credit,long amount,string fundKind) {
  if(amount==0)return;if(amount<0)throw new ArgumentException("Negative journal amount.");
  db.Journal.Add(new(){Id=Guid.NewGuid(),ActorId=transactionActor,CommandId=transactionCommand,ResourceId=resource,Event="MONEY_TRANSFER",Body=JsonSerializer.Serialize(new{debitAccount=debit,creditAccount=credit,amountRial=amount,currency="IRR",fundKind}),CreatedAtUtc=clock.UtcNow});
 }
 private static string Canonical(JsonElement x)=>x.ValueKind switch {
  JsonValueKind.Object=>"{"+string.Join(",",x.EnumerateObject().OrderBy(p=>p.Name,StringComparer.Ordinal).Select(p=>JsonSerializer.Serialize(p.Name)+":"+Canonical(p.Value)))+"}",
  JsonValueKind.Array=>"["+string.Join(",",x.EnumerateArray().Select(Canonical))+"]",
  _=>x.GetRawText() };
 private static Guid Id(JsonElement x,string key) { if(!x.TryGetProperty(key,out var p)||!p.TryGetGuid(out var id)||id==Guid.Empty) throw new ArgumentException(key);return id; }
 private static string Text(JsonElement x,string key,int max=240) { if(!x.TryGetProperty(key,out var p)||p.ValueKind!=JsonValueKind.String||string.IsNullOrWhiteSpace(p.GetString())||p.GetString()!.Length>max) throw new ArgumentException(key);return p.GetString()!.Trim(); }
 private static long Money(JsonElement x,string key,bool zero=false) { if(!x.TryGetProperty(key,out var p)||!p.TryGetInt64(out var n)||n<(zero?0:1)) throw new ArgumentException(key);return n; }
 private static int Count(JsonElement x,string key,int min=1,int max=999) { if(!x.TryGetProperty(key,out var p)||!p.TryGetInt32(out var n)||n<min||n>max) throw new ArgumentException(key);return n; }
 private static decimal? OptionalDecimal(JsonElement x,string key) { if(!x.TryGetProperty(key,out var p)||p.ValueKind==JsonValueKind.Null)return null;if(!p.TryGetDecimal(out var n))throw new ArgumentException(key);return n; }
 private static bool? OptionalBoolean(JsonElement x,string key) { if(!x.TryGetProperty(key,out var p)||p.ValueKind==JsonValueKind.Null)return null;if(p.ValueKind is not(JsonValueKind.True or JsonValueKind.False))throw new ArgumentException(key);return p.GetBoolean(); }
 private static string? OptionalText(JsonElement x,string key,int max=32) { if(!x.TryGetProperty(key,out var p)||p.ValueKind==JsonValueKind.Null)return null;if(p.ValueKind!=JsonValueKind.String||p.GetString()!.Length>max)throw new ArgumentException(key);return p.GetString(); }
 private static DateTimeOffset Utc(JsonElement x,string key) { if(!x.TryGetProperty(key,out var p)||!p.TryGetDateTimeOffset(out var n)||n.Offset!=TimeSpan.Zero) throw new ArgumentException(key);return n; }
 private async Task Admin(Guid actor,CancellationToken ct) { if(!await roles.HasRoleAsync(actor,HanaRoles.Admin,ct)) throw new CommerceForbidden(); }
 private async Task<object> SaveEvidence(Guid actor,JsonElement x,CancellationToken ct) {
  var mime=Text(x,"contentType",40);if(mime is not("image/png" or "image/jpeg" or "image/webp"))throw new ArgumentException("Evidence image format.");
  var data=Convert.FromBase64String(Text(x,"contentBase64",55000));if(data.Length is <12 or >40000)throw new ArgumentException("Evidence image size.");
  bool valid=mime switch {"image/png"=>data.AsSpan(0,8).SequenceEqual(new byte[]{137,80,78,71,13,10,26,10}),"image/jpeg"=>data[0]==255&&data[1]==216&&data[^2]==255&&data[^1]==217,"image/webp"=>Encoding.ASCII.GetString(data,0,4)=="RIFF"&&Encoding.ASCII.GetString(data,8,4)=="WEBP",_=>false};
  if(!valid)throw new ArgumentException("Evidence file signature.");var e=new CommerceEvidence(Guid.NewGuid(),actor,mime,Convert.ToBase64String(data),Convert.ToHexString(SHA256.HashData(data)),clock.UtcNow);await Put(e.Id,actor,"EVIDENCE",e,ct);return new{evidenceId=e.Id,sha256=e.Sha256,contentType=mime,size=data.Length};
 }
 private async Task<object> DeleteEvidence(Guid actor,JsonElement x,CancellationToken ct) {
  var evidenceId=Id(x,"evidenceId");
  var document=await db.Documents.SingleOrDefaultAsync(d=>d.Id==evidenceId&&d.Kind=="EVIDENCE",ct);
  if(document==null)return new{evidenceId,deleted=true};
  if(document.OwnerId!=actor)throw new CommerceMissing();
  var selector=JsonSerializer.Serialize(new{EvidenceReference=evidenceId.ToString()});
  if(await db.Documents.AsNoTracking().AnyAsync(d=>d.Kind=="INCIDENT"&&EF.Functions.JsonContains(d.Body,selector),ct)||await db.Documents.AsNoTracking().AnyAsync(d=>d.Kind=="TICKET"&&EF.Functions.JsonContains(d.Body,JsonSerializer.Serialize(new{CatalogEvidenceId=evidenceId})),ct))
   throw new CommerceConflict("EVIDENCE_IN_USE");
  db.Documents.Remove(document);
  return new{evidenceId,deleted=true};
 }
 public async Task<CommerceEvidence> EvidenceAsync(Guid actor,Guid id,CancellationToken ct) {
  var e=await Get<CommerceEvidence>(id,"EVIDENCE",ct);if(e.AccountId==actor||await HasPermission(actor,"SUPPORT",ct))return e;
  var referenced=(await All<Incident>("INCIDENT",ct)).Any(i=>i.SellerId==actor&&i.EvidenceReference==id.ToString());if(referenced){await Seller(actor,ct);return e;}throw new CommerceMissing();
 }
 private async Task<object> LinkHousehold(Guid actor,JsonElement x,CancellationToken ct) {
  await Permission(actor,"FINANCE",ct);var account=Id(x,"accountId");if(!await identity.Accounts.AnyAsync(a=>a.Id==account,ct))throw new CommerceMissing();var prior=await Owned<CommerceHouseholdLink>(account,"HOUSEHOLD",ct);
  var link=new CommerceHouseholdLink(prior?.Id??Guid.NewGuid(),account,Id(x,"householdKey"),Text(x,"evidenceReference"));await Put(link.Id,account,"HOUSEHOLD",link,ct);return link;
 }
 private async Task<bool> HasPermission(Guid actor,string permission,CancellationToken ct) {
  if(await roles.HasRoleAsync(actor,HanaRoles.Admin,ct))return true;
  if(!await identity.Accounts.AsNoTracking().AnyAsync(a=>a.Id==actor&&a.PhoneVerifiedAtUtc!=null,ct))return false;
  var selector=JsonSerializer.Serialize(new{Permission=permission,Active=true});
  return await db.Documents.AsNoTracking().AnyAsync(d=>d.Kind=="PERMISSION"&&d.OwnerId==actor&&EF.Functions.JsonContains(d.Body,selector),ct);
 }
 private async Task Permission(Guid actor,string permission,CancellationToken ct) {if(!await HasPermission(actor,permission,ct))throw new CommerceForbidden();}
 public async Task<SupportOrderShipping> SupportOrderShippingAsync(
     Guid actor, Guid orderId, CancellationToken ct) {
  if(!await HasPermission(actor,"SUPPORT",ct)&&!await HasPermission(actor,"OPERATIONS",ct))throw new CommerceForbidden();
  var stored=await db.Documents.AsNoTracking().SingleOrDefaultAsync(
      d=>d.Id==orderId&&d.Kind=="ORDER",ct)??throw new CommerceMissing();
  var order=JsonSerializer.Deserialize<Order>(stored.Body)??throw new CommerceMissing();
  if(order.Id!=orderId)throw new CommerceMissing();
  var state=order.State is "PAID" or "PREPARING" or "READY_FOR_PICKUP"
      or "COLLECTED" or "CANCELLED" ? order.State : "UNKNOWN";
  return new(orderId,state,order.FulfillmentMode=="PICKUP",order.DeliveryResolution is not null||order.RefundState!="NONE"||order.ReceivedAtUtc is not null||order.State is "COLLECTED" or "CANCELLED");
 }
 public async Task<SupportOrderShipping> BuyerOrderShippingAsync(Guid actor,Guid orderId,CancellationToken ct) {
  var stored=await db.Documents.AsNoTracking().SingleOrDefaultAsync(d=>d.Id==orderId&&d.Kind=="ORDER"&&d.OwnerId==actor,ct)??throw new CommerceMissing();
  var order=JsonSerializer.Deserialize<Order>(stored.Body)??throw new CommerceMissing();
  if(order.Id!=orderId||order.BuyerId!=actor)throw new CommerceMissing();
  var state=order.State is "PAID" or "PREPARING" or "READY_FOR_PICKUP" or "COLLECTED" or "CANCELLED"?order.State:"UNKNOWN";
  return new(orderId,state,order.FulfillmentMode=="PICKUP",order.DeliveryResolution is not null||order.RefundState!="NONE"||order.ReceivedAtUtc is not null||order.State is "COLLECTED" or "CANCELLED");
 }
 private async Task<object> SetPermission(Guid actor,JsonElement x,CancellationToken ct) {
  await Admin(actor,ct);var target=Id(x,"accountId");var active=x.GetProperty("active").GetBoolean();await VerifiedStaffTarget(target,ct,active);var permission=Text(x,"permission");if(!WorkforcePermissions.Contains(permission))throw new ArgumentException("Permission.");
  var prior=(await All<CommerceStaffPermission>("PERMISSION",ct)).SingleOrDefault(p=>p.AccountId==target&&p.Permission==permission);var p=new CommerceStaffPermission(prior?.Id??Guid.NewGuid(),target,permission,active);await Put(p.Id,target,"PERMISSION",p,ct);if(permission=="OPERATIONS"&&!active)await ClearOperationsManagerIfRevoked(target,false,ct);return p;
 }
 private async Task Seller(Guid actor,CancellationToken ct) {
  if(!await roles.HasRoleAsync(actor,HanaRoles.Seller,ct)||
   !await sellers.SellerActivations.AnyAsync(x=>x.ApplicationAccountId==actor,ct)||
   await sellers.SellerSuspensions.AnyAsync(x=>x.ApplicationAccountId==actor&&x.RestoredAtUtc==null,ct))
   throw new CommerceForbidden();
 }
 private async Task SellerOffering(Guid actor,string kind,CancellationToken ct) {
  await Seller(actor,ct);
  var offering=await sellers.RegistrationDrafts.AsNoTracking()
   .Where(x=>x.AccountId==actor).Select(x=>x.OfferingType)
   .SingleOrDefaultAsync(ct);
  if(kind=="GOOD"&&offering is not("GOOD" or "BOTH"))throw new CommerceForbidden();
  if(kind=="SERVICE"&&offering is not("SERVICE" or "BOTH"))throw new CommerceForbidden();
 }
 private async Task<T> Get<T>(Guid id,string kind,CancellationToken ct) { var d=await db.Documents.SingleOrDefaultAsync(x=>x.Id==id&&x.Kind==kind,ct)??throw new CommerceMissing();return JsonSerializer.Deserialize<T>(d.Body)!; }
 private async Task<T?> Owned<T>(Guid owner,string kind,CancellationToken ct) where T:class {var d=await db.Documents.SingleOrDefaultAsync(x=>x.OwnerId==owner&&x.Kind==kind,ct);return d==null?null:JsonSerializer.Deserialize<T>(d.Body);}
 private async Task Put(Guid id,Guid owner,string kind,object value,CancellationToken ct) { var d=await db.Documents.SingleOrDefaultAsync(x=>x.Id==id,ct);if(d==null)db.Documents.Add(new(){Id=id,OwnerId=owner,Kind=kind,Body=JsonSerializer.Serialize(value),Revision=1});else {if(d.Kind!=kind||d.OwnerId!=owner)throw new CommerceConflict("RESOURCE_ID_COLLISION");d.Body=JsonSerializer.Serialize(value);d.Revision=checked(d.Revision+1);} }
 private async Task<List<T>> All<T>(string kind,CancellationToken ct) {var rows=await db.Documents.Where(x=>x.Kind==kind).OrderBy(x=>x.Id).ToListAsync(ct);return rows.Select(x=>JsonSerializer.Deserialize<T>(x.Body)!).ToList();}
 private async Task<object> SaveOffer(Guid actor,JsonElement x,CancellationToken ct) {
  await SellerOffering(actor,"GOOD",ct);var product=await catalog.Products.AsNoTracking().SingleOrDefaultAsync(p=>p.Id==Id(x,"productId")&&p.State==PublicationStates.Published&&p.Kind==CatalogProductKinds.Good,ct)??throw new CommerceConflict("PRODUCT_NOT_PUBLISHED");
  if(!await catalog.Categories.AnyAsync(c=>c.Id==product.CategoryId&&c.State==PublicationStates.Published,ct))throw new CommerceConflict("CATEGORY_NOT_PUBLISHED");
  var offerId=Id(x,"offerId");var existing=await All<Offer>("OFFER",ct);
  // An offer ID is bound to its seller and catalog product for its lifetime.
  // Reusing the ID for a different product must not rewrite quotes/order lineage.
  if(existing.Any(o=>o.Id==offerId&&(o.SellerId!=actor||o.ProductId!=product.Id)))
   throw new CommerceConflict("RESOURCE_ID_COLLISION");
  var old=existing.SingleOrDefault(o=>o.SellerId==actor&&o.ProductId==product.Id);
  if(old!=null&&(old.Id!=offerId||old.Version!=Count(x,"expectedVersion",0,int.MaxValue)))throw new CommerceConflict("OFFER_VERSION_CHANGED");
  if(old==null&&Count(x,"expectedVersion",0,int.MaxValue)!=0)throw new CommerceConflict("OFFER_VERSION_CHANGED");
  var offer=new Offer(offerId,actor,product.Id,product.CategoryId,Money(x,"priceRial"),Count(x,"stock",0,1000000),checked((old?.Version??0)+1),true,checked((old?.Version??0)+1));
  await Put(offer.Id,actor,"OFFER",offer,ct);return offer;
 }
 private async Task<object> SaveMonoPackagingProfile(Guid actor,JsonElement x,CancellationToken ct) {
  await SellerOffering(actor,"GOOD",ct);
  var productId=Id(x,"productId");
  var product=await catalog.Products.AsNoTracking().SingleOrDefaultAsync(p=>
   p.Id==productId&&p.State==PublicationStates.Published&&p.Kind==CatalogProductKinds.Good,ct)
   ??throw new CommerceConflict("PRODUCT_NOT_PUBLISHED");
  if(!await catalog.Categories.AsNoTracking().AnyAsync(c=>
   c.Id==product.CategoryId&&c.State==PublicationStates.Published,ct))
   throw new CommerceConflict("CATEGORY_NOT_PUBLISHED");
  var offer=(await All<Offer>("OFFER",ct)).SingleOrDefault(item=>
   item.SellerId==actor&&item.ProductId==productId&&item.Published);
  if(offer is null)throw new CommerceMissing();

  var profiles=await All<MonoSellerProductPackagingProfile>("MONO_PACKAGING_PROFILE",ct);
  var old=profiles.SingleOrDefault(item=>item.SellerId==actor&&item.ProductId==productId);
  var expected=Count(x,"expectedVersion",0,int.MaxValue);
  if((old?.Version??0)!=expected || expected==int.MaxValue)
   throw new CommerceConflict("PACKAGING_PROFILE_VERSION_CHANGED");

  var shipmentModel=Text(x,"shipmentModel",32);
  var bagCount=Count(x,"bagCount",1,int.MaxValue);
  var loadClass=Text(x,"loadClass",1);
  var weight=OptionalDecimal(x,"estimatedWeightKg");
  var fragile=OptionalBoolean(x,"fragile");
  var liquid=OptionalBoolean(x,"liquid");
  var keepUpright=OptionalBoolean(x,"keepUpright");
  int? packageCount=x.TryGetProperty("packageCount",out var packageValue)
   &&packageValue.ValueKind!=JsonValueKind.Null
    ? Count(x,"packageCount",1,int.MaxValue) : null;
  var volume=OptionalDecimal(x,"estimatedVolumeM3");
  var temperature=OptionalText(x,"temperatureClass");
  var profile=new MonoSellerProductPackagingProfile(
   old?.Id??Guid.NewGuid(),actor,productId,shipmentModel,bagCount,loadClass,
   weight,fragile,liquid,keepUpright,packageCount,volume,temperature,
   checked(expected+1),clock.UtcNow);
  if(!new MonoShipment(profile.ShipmentModel,profile.BagCount,profile.LoadClass,
   profile.EstimatedWeightKg,profile.Fragile,profile.Liquid,profile.KeepUpright,
   profile.PackageCount,profile.EstimatedVolumeM3,profile.TemperatureClass).IsValid())
   throw new ArgumentException("Packaging profile is incomplete or invalid.");
  await Put(profile.Id,actor,"MONO_PACKAGING_PROFILE",profile,ct);
  return profile;
 }
 private async Task<object> SaveServiceListing(Guid actor,JsonElement x,CancellationToken ct) {
  await SellerOffering(actor,"SERVICE",ct);
  var product=await catalog.Products.AsNoTracking()
   .SingleOrDefaultAsync(p=>p.Id==Id(x,"productId")&&p.State==PublicationStates.Published&&
    p.Kind==CatalogProductKinds.Service,ct)??throw new CommerceConflict("PRODUCT_NOT_PUBLISHED");
  if(!await catalog.Categories.AnyAsync(c=>c.Id==product.CategoryId&&
    c.State==PublicationStates.Published,ct))throw new CommerceConflict("CATEGORY_NOT_PUBLISHED");
  var listingId=Id(x,"listingId");
  var existing=await All<ServiceListing>("SERVICE_LISTING",ct);
  if(existing.Any(o=>o.Id==listingId&&(o.SellerId!=actor||o.ProductId!=product.Id)))
   throw new CommerceConflict("RESOURCE_ID_COLLISION");
  var old=existing.SingleOrDefault(o=>o.SellerId==actor&&o.ProductId==product.Id);
  var expected=Count(x,"expectedVersion",0,int.MaxValue);
  if(old!=null&&(old.Id!=listingId||old.Version!=expected))
   throw new CommerceConflict("SERVICE_LISTING_VERSION_CHANGED");
  if(old==null&&expected!=0)
   throw new CommerceConflict("SERVICE_LISTING_VERSION_CHANGED");
  var listing=new ServiceListing(listingId,actor,product.Id,product.CategoryId,
   Money(x,"priceRial"),Text(x,"availabilityNote",500),
   checked((old?.Version??0)+1),true);
  await Put(listing.Id,actor,"SERVICE_LISTING",listing,ct);
  return listing;
 }
 private async Task<object> SetCart(Guid actor,JsonElement x,CancellationToken ct) {
  var productId=Id(x,"productId");var quantity=Count(x,"quantity",0);
  if(quantity>0&&!await catalog.Products.AnyAsync(p=>p.Id==productId&&p.State==PublicationStates.Published&&p.Kind==CatalogProductKinds.Good,ct))throw new CommerceMissing();
  var cart=await Owned<Cart>(actor,"CART",ct)??new(Guid.NewGuid(),actor,[]);
  if(x.TryGetProperty("expectedVersion",out _)&&Count(x,"expectedVersion",0,int.MaxValue)!=cart.Version)throw new CommerceConflict("CART_VERSION_CHANGED");
  cart.Items.RemoveAll(i=>i.ProductId==productId);if(quantity>0)cart.Items.Add(new(productId,quantity));if(cart.Items.Count>100)throw new ArgumentException("Cart limit.");cart=cart with{Version=checked(cart.Version+1)};await Put(cart.Id,actor,"CART",cart,ct);return cart;
 }
 private async Task<object> SaveSubstitutionGroup(Guid actor,JsonElement x,CancellationToken ct) {
  await Admin(actor,ct);
  var groupId=Id(x,"groupId");var version=Count(x,"expectedVersion",0,int.MaxValue-1);
  var groupProducts=x.GetProperty("productIds").EnumerateArray().Select(p=>p.GetGuid()).ToList();
  if(groupProducts.Count is <2 or >50||groupProducts.Distinct().Count()!=groupProducts.Count||groupProducts.Contains(Guid.Empty))throw new ArgumentException("Products.");
  var groups=await All<SubstitutionGroup>("SUBSTITUTION_GROUP",ct);var prior=groups.SingleOrDefault(g=>g.Id==groupId);
  if((prior?.Version??0)!=version)throw new CommerceConflict("SUBSTITUTION_GROUP_CHANGED");
  var active=x.GetProperty("active").GetBoolean();
  if(active) {
   var products=await catalog.Products.AsNoTracking().Where(p=>groupProducts.Contains(p.Id)&&p.State==PublicationStates.Published&&p.Kind==CatalogProductKinds.Good&&p.Category.State==PublicationStates.Published).ToListAsync(ct);
   if(products.Count!=groupProducts.Count||products.Select(p=>p.CategoryId).Distinct().Count()!=1||products.Any(p=>string.IsNullOrWhiteSpace(p.UnitName)||p.QuantityScale!=0)||products.Select(p=>p.UnitName).Distinct().Count()!=1)
    throw new CommerceConflict("SUBSTITUTION_GROUP_UNQUALIFIED");
   if(groups.Any(g=>g.Id!=groupId&&g.Active&&g.ProductIds.Any(groupProducts.Contains)))throw new CommerceConflict("SUBSTITUTION_GROUP_CHANGED");
  }
  var group=new SubstitutionGroup(groupId,groupProducts,Text(x,"packLabel",120),Text(x,"reviewReference"),checked(version+1),active);
  await Put(groupId,Guid.Empty,"SUBSTITUTION_GROUP",group,ct);return group;
 }
 private static bool Compatible(ProductRecord original,ProductRecord replacement)=>original.Id!=replacement.Id&&original.CategoryId==replacement.CategoryId&&
  !string.IsNullOrWhiteSpace(original.UnitName)&&original.UnitName==replacement.UnitName&&original.QuantityScale==0&&replacement.QuantityScale==0;
 private static List<SubstituteProposal> Suggest(Guid seller,Cart cart,List<CartItem> missing,List<Offer> offers,List<SubstitutionGroup> groups,Dictionary<Guid,ProductRecord> products) {
  var result=new List<SubstituteProposal>();
  foreach(var item in missing) {
   if(!products.TryGetValue(item.ProductId,out var original))continue;
   var group=groups.SingleOrDefault(g=>g.Active&&g.ProductIds.Contains(item.ProductId));if(group is null)continue;
   foreach(var offer in offers.Where(o=>o.SellerId==seller&&o.Published&&group.ProductIds.Contains(o.ProductId)&&o.ProductId!=item.ProductId).OrderBy(o=>o.PriceRial).ThenBy(o=>o.Id)) {
    if(!products.TryGetValue(offer.ProductId,out var candidate)||!Compatible(original,candidate)||candidate.CategoryId!=offer.CategoryId)continue;
    int requested=checked(item.Quantity+(cart.Items.SingleOrDefault(i=>i.ProductId==candidate.Id)?.Quantity??0));
    if(requested>999||offer.Stock<requested)continue;
    result.Add(new(item.ProductId,new(offer.Id,offer.ProductId,item.Quantity,offer.PriceRial,offer.Version),candidate.Name,candidate.UnitName!,group.PackLabel));
    if(result.Count(p=>p.OriginalProductId==item.ProductId)>=3)break;
   }
  }return result;
 }
 private async Task<object> ReplaceCartItem(Guid actor,JsonElement x,CancellationToken ct) {
  var seller=Id(x,"sellerId");await SellerOffering(seller,"GOOD",ct);await RequireAcceptingOrders(seller,ct);
  var address=await Get<BuyerAddress>(Id(x,"addressId"),"ADDRESS",ct);
  if(address.BuyerId!=actor)throw new CommerceMissing();
  var store=await sellers.RegistrationDrafts.AsNoTracking().SingleAsync(s=>s.AccountId==seller,ct);
  if(NearbyDistance(address,store) is null||store.Pickup!=true)throw new CommerceConflict("PICKUP_COVERAGE_UNAVAILABLE");
  var cart=await Owned<Cart>(actor,"CART",ct)??throw new CommerceConflict("CART_EMPTY");
  if(cart.Version!=Count(x,"expectedVersion",0,int.MaxValue-1))throw new CommerceConflict("CART_VERSION_CHANGED");
  var originalId=Id(x,"originalProductId");
  var original=cart.Items.SingleOrDefault(i=>i.ProductId==originalId)??throw new CommerceConflict("SUBSTITUTE_CHANGED");
  var offers=await All<Offer>("OFFER",ct);
  var replacement=offers.SingleOrDefault(o=>o.Id==Id(x,"offerId")&&o.SellerId==seller&&o.Published)??throw new CommerceConflict("SUBSTITUTE_CHANGED");
  if(offers.Any(o=>o.SellerId==seller&&o.ProductId==originalId&&o.Published&&o.Stock>=original.Quantity))throw new CommerceConflict("SUBSTITUTE_CHANGED");
  var groups=await All<SubstitutionGroup>("SUBSTITUTION_GROUP",ct);
  var related=groups.Where(g=>g.Active&&g.ProductIds.Contains(originalId)).SelectMany(g=>g.ProductIds).ToArray();
  var products=await catalog.Products.AsNoTracking().Where(p=>related.Contains(p.Id)&&p.State==PublicationStates.Published&&p.Kind==CatalogProductKinds.Good&&p.Category.State==PublicationStates.Published).ToDictionaryAsync(p=>p.Id,ct);
  var candidate=Suggest(seller,cart,[original],offers,groups,products).SingleOrDefault(c=>c.Candidate.OfferId==replacement.Id);
  if(candidate is null||replacement.PriceRial!=Money(x,"expectedPriceRial")||replacement.Version!=Count(x,"expectedOfferVersion",1,int.MaxValue)||candidate.PackLabel!=Text(x,"expectedPackLabel",120))
   throw new CommerceConflict("SUBSTITUTE_CHANGED");
  var existing=cart.Items.SingleOrDefault(i=>i.ProductId==replacement.ProductId);
  var quantity=checked(original.Quantity+(existing?.Quantity??0));
  var updated=cart.Items.Where(i=>i.ProductId!=originalId&&i.ProductId!=replacement.ProductId).ToList();
  updated.Add(new(replacement.ProductId,quantity));cart=cart with{Items=updated,Version=checked(cart.Version+1)};
  await Put(cart.Id,actor,"CART",cart,ct);return cart;
 }
 public Task<object> ComparisonAsync(Guid actor,Guid? addressId,CancellationToken ct=default,string? sort=null)=>CompareCart(actor,addressId,ct,sort);
 private static double? NearbyDistance(BuyerAddress address,SellerRegistrationDraft store)=>
  store.ActivityCityId==address.CityId?BuyerNearbyStores.DistanceMeters(address.Latitude,address.Longitude,store.ActivityLatitude,store.ActivityLongitude):null;
 private sealed record StoreComparison(Guid SellerId,string StoreName,bool PickupAvailable,int DistanceMeters,List<QuoteItem> Available,List<CartItem> Unavailable,List<SubstituteProposal> Substitutes,int SellerAvailabilityVersion)
 {
  public long Total=>Available.Aggregate(0L,(n,i)=>checked(n+checked(i.UnitPriceRial*i.Quantity)));
  public BuyerStoreRank Rank=>new(SellerId,PickupAvailable,DistanceMeters,Available,Unavailable,Total);
  public string Fingerprint(Cart cart,BuyerAddress address)=>Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(Canonical(JsonSerializer.SerializeToElement(new{
    cartId=cart.Id,cart.Version,cart.BuyerId,address=address with{IsDefault=false},SellerId,PickupAvailable,DistanceMeters,SellerAvailabilityVersion,
    available=Available.OrderBy(i=>i.ProductId),missing=Unavailable.OrderBy(i=>i.ProductId)
  })))));
  public object Read(Cart cart,BuyerAddress address)=>new{sellerId=SellerId,storeName=StoreName,available=Available,unavailable=Unavailable,
   distanceMeters=DistanceMeters,pickupAvailable=PickupAvailable,deliveryAvailable=false,substitutes=Substitutes,itemsTotalRial=Total,selectionFingerprint=Fingerprint(cart,address)};
 }
 private async Task<StoreComparison> BuildStoreComparison(Cart cart,SellerRegistrationDraft store,double distance,List<Offer> offers,List<SubstitutionGroup> groups,Dictionary<Guid,ProductRecord> products,int availabilityVersion,CancellationToken ct) {
  var seller=store.AccountId;var selectedOffers=new List<(Offer Offer,int Quantity,int CatalogRevision)>();var missing=new List<CartItem>();
  foreach(var item in cart.Items) {
   var offer=offers.SingleOrDefault(o=>o.SellerId==seller&&o.ProductId==item.ProductId&&o.Published&&o.Stock>=item.Quantity&&products.TryGetValue(item.ProductId,out var product)&&product.CategoryId==o.CategoryId);
   if(offer==null)missing.Add(item);else selectedOffers.Add((offer,item.Quantity,products[item.ProductId].Revision));
  }
  var available=(await SpecialPrices(selectedOffers,ct)).ToList();
  return new(seller,store.BusinessName??store.StoreName??"فروشگاه",store.Pickup==true,(int)Math.Floor(distance),available,missing,Suggest(seller,cart,missing,offers,groups,products),availabilityVersion);
 }
 private async Task<Dictionary<Guid,ProductRecord>> ComparisonProductsAsync(Cart cart,List<SubstitutionGroup> groups,CancellationToken ct){
  var productIds=cart.Items.Select(i=>i.ProductId).ToArray();
  var related=groups.Where(g=>g.Active&&g.ProductIds.Any(productIds.Contains)).SelectMany(g=>g.ProductIds).Concat(productIds).Distinct().ToArray();
  return await catalog.Products.AsNoTracking().Where(p=>related.Contains(p.Id)&&p.State==PublicationStates.Published&&p.Kind==CatalogProductKinds.Good&&p.Category.State==PublicationStates.Published).ToDictionaryAsync(p=>p.Id,ct);
 }
 private async Task<object> CompareCart(Guid actor,Guid? addressId,CancellationToken ct,string? sort=null) {
  var mode=BuyerStoreRanking.Validate(sort);
  if(addressId is null)return Array.Empty<object>();
  var address=await Get<BuyerAddress>(addressId.Value,"ADDRESS",ct);
  if(address.BuyerId!=actor)throw new CommerceMissing();
  var cart=await Owned<Cart>(actor,"CART",ct)??new(Guid.NewGuid(),actor,[]);
  if(cart.Items.Count==0)return Array.Empty<object>();
  var offers=(await All<Offer>("OFFER",ct)).ToLookup(o=>o.SellerId);var active=await AcceptingSellers(ct);
  var groups=await All<SubstitutionGroup>("SUBSTITUTION_GROUP",ct);
  var products=await ComparisonProductsAsync(cart,groups,ct);
  var stores=await sellers.RegistrationDrafts.AsNoTracking().Where(s=>active.Contains(s.AccountId)&&s.ActivityCityId==address.CityId&&s.OfferingType!=null&&(s.OfferingType=="GOOD"||s.OfferingType=="BOTH")).ToListAsync(ct);
  // Read availability version in bulk; the selection command checks the exact current version again under the commerce lock.
  var availability=await db.Documents.AsNoTracking().Where(d=>d.Kind==SellerAvailabilityKind&&active.Contains(d.OwnerId)).ToDictionaryAsync(d=>d.OwnerId,d=>d.Revision,ct);
  var candidates=new List<StoreComparison>();
  foreach(var store in stores) {
   var distance=NearbyDistance(address,store);if(distance is null)continue;
   var candidate=await BuildStoreComparison(cart,store,distance.Value,offers[store.AccountId].ToList(),groups,products,availability.GetValueOrDefault(store.AccountId),ct);
   // Replacement-only stores are not eligible. A direct requested good must actually be available.
   if(candidate.Available.Count>0)candidates.Add(candidate);
  }
  var ranked=BuyerStoreRanking.TopThree(candidates.Select(c=>c.Rank),mode);
  return ranked.Select(r=>candidates.Single(c=>c.SellerId==r.SellerId).Read(cart,address)).ToList();
 }
 // This command is called only by explicit selection of a displayed partial store, before issuing a quote.
 // Existing quote/place-order protections continue to demand separate approval of any later changes.
 private async Task<object> SelectComparisonSeller(Guid actor,JsonElement input,CancellationToken ct){
  if(input.EnumerateObject().Count()!=7)throw new ArgumentException("Selection input.");
  var seller=Id(input,"sellerId");await SellerOffering(seller,"GOOD",ct);
  var availability=await RequireAcceptingOrders(seller,ct);
  var address=await Get<BuyerAddress>(Id(input,"addressId"),"ADDRESS",ct);
  if(address.BuyerId!=actor)throw new CommerceMissing();
  var store=await sellers.RegistrationDrafts.AsNoTracking().SingleAsync(s=>s.AccountId==seller,ct);
  var distance=NearbyDistance(address,store);
  if(distance is null||store.Pickup!=true)throw new CommerceConflict("PICKUP_COVERAGE_UNAVAILABLE");
  var cart=await Owned<Cart>(actor,"CART",ct)??throw new CommerceConflict("CART_EMPTY");
  if(cart.Id!=Id(input,"cartId")||cart.Version!=Count(input,"expectedVersion",0,int.MaxValue-1))throw new CommerceConflict("CART_VERSION_CHANGED");
  var fingerprint=Text(input,"selectionFingerprint",64);
  if(fingerprint.Length!=64||fingerprint.Any(c=>!Uri.IsHexDigit(c)))throw new ArgumentException("Selection fingerprint.");
  static List<CartItem> ReadItems(JsonElement array)=>array.EnumerateArray().Select(i=>{
   if(i.EnumerateObject().Count()!=2)throw new ArgumentException("Selection item.");
   return new CartItem(Id(i,"productId"),Count(i,"quantity"));
  }).ToList();
  var expectedMissing=ReadItems(input.GetProperty("expectedMissing"));
  var expectedAvailable=ReadItems(input.GetProperty("expectedAvailable"));
  if(expectedMissing.Count<1||expectedAvailable.Count<1||expectedMissing.Count+expectedAvailable.Count>100||
     expectedMissing.Concat(expectedAvailable).Select(i=>i.ProductId).Distinct().Count()!=expectedMissing.Count+expectedAvailable.Count)throw new ArgumentException("Selection items.");
  var offers=(await All<Offer>("OFFER",ct)).Where(o=>o.SellerId==seller).ToList();var groups=await All<SubstitutionGroup>("SUBSTITUTION_GROUP",ct);
  var products=await ComparisonProductsAsync(cart,groups,ct);
  var comparison=await BuildStoreComparison(cart,store,distance.Value,offers,groups,products,availability.Version,ct);
  if(comparison.Available.Count==0)throw new CommerceConflict("NO_AVAILABLE_ITEMS");
  if(!comparison.Unavailable.OrderBy(i=>i.ProductId).SequenceEqual(expectedMissing.OrderBy(i=>i.ProductId))||
     !comparison.Available.Select(i=>new CartItem(i.ProductId,i.Quantity)).OrderBy(i=>i.ProductId).SequenceEqual(expectedAvailable.OrderBy(i=>i.ProductId))||
     !StringComparer.Ordinal.Equals(comparison.Fingerprint(cart,address),fingerprint))throw new CommerceConflict("COMPARISON_CHANGED");
  var removed=expectedMissing.Select(i=>i.ProductId).ToHashSet();
  var updated=cart with{Items=cart.Items.Where(i=>!removed.Contains(i.ProductId)).ToList(),Version=checked(cart.Version+1)};
  // Persist once under ExecuteAsync's idempotent transaction; no stock reservation, quote, payment or order occurs.
  await Put(updated.Id,actor,"CART",updated,ct);
  var selected=await BuildStoreComparison(updated,store,distance.Value,offers,groups,products,availability.Version,ct);
  return new{cart=updated,comparison=selected.Read(updated,address),acceptedFingerprint=fingerprint};
 }
 private async Task<object> CreateQuote(Guid actor,JsonElement x,CancellationToken ct) {
  var seller=Id(x,"sellerId");await SellerOffering(seller,"GOOD",ct);var availability=await RequireAcceptingOrders(seller,ct);var address=await Get<BuyerAddress>(Id(x,"addressId"),"ADDRESS",ct);if(address.BuyerId!=actor)throw new CommerceForbidden();
  var store=await sellers.RegistrationDrafts.AsNoTracking().SingleAsync(s=>s.AccountId==seller,ct);
  if(store.Pickup!=true||NearbyDistance(address,store) is null)throw new CommerceConflict("PICKUP_COVERAGE_UNAVAILABLE");
  var purchase=Text(x,"purchaseType");if(purchase is not("PERSONAL" or "LEGAL"))throw new ArgumentException("Purchase type.");
  var mode=Text(x,"fulfillmentMode");if(mode!="PICKUP")throw new CommerceConflict("DELIVERY_INTEGRATION_UNCONFIGURED");
  await RequireBuyerName(actor,ct);
  var company=purchase=="LEGAL"?await RequireBuyerCompany(actor,ct):null;
  var cart=await Owned<Cart>(actor,"CART",ct)??throw new CommerceConflict("CART_EMPTY");var offers=(await All<Offer>("OFFER",ct)).Where(o=>o.SellerId==seller&&o.Published).ToList();var selectedOffers=new List<(Offer Offer,int Quantity,int CatalogRevision)>();var missing=new List<CartItem>();
  var productIds=cart.Items.Select(i=>i.ProductId).ToArray();
  var categories=await catalog.Products.AsNoTracking().Where(p=>productIds.Contains(p.Id)&&p.State==PublicationStates.Published&&p.Kind==CatalogProductKinds.Good&&p.Category.State==PublicationStates.Published).ToDictionaryAsync(p=>p.Id,p=>new{p.CategoryId,p.Revision},ct);
  foreach(var item in cart.Items) {var o=offers.SingleOrDefault(o=>o.ProductId==item.ProductId&&o.Stock>=item.Quantity&&categories.TryGetValue(item.ProductId,out var category)&&category.CategoryId==o.CategoryId);if(o==null)missing.Add(item);else selectedOffers.Add((o,item.Quantity,categories[item.ProductId].Revision));}
  var items=(await SpecialPrices(selectedOffers,ct)).ToList();
  if(items.Count==0)throw new CommerceConflict("NO_AVAILABLE_ITEMS");var total=items.Aggregate(0L,(n,i)=>checked(n+checked(i.UnitPriceRial*i.Quantity)));
  var q=new Quote(Guid.NewGuid(),actor,seller,address.Id,purchase,mode,items,missing,total,clock.UtcNow.AddMinutes(5),false,address,cart.Version,company?.Version,availability.Version);await Put(q.Id,actor,"QUOTE",q,ct);return q;
 }
 private async Task<object> CreateProgram(Guid actor,JsonElement x,CancellationToken ct) {
  await Permission(actor,"FINANCE",ct);var expiry=Utc(x,"expiresAtUtc");if(expiry<=clock.UtcNow)throw new ArgumentException("Expiry.");var categories=x.GetProperty("categoryIds").EnumerateArray().Select(p=>p.GetGuid()).Distinct().ToList();if(categories.Count is <1 or >100)throw new ArgumentException("Categories.");
  if(await catalog.Categories.CountAsync(c=>categories.Contains(c.Id)&&c.State==PublicationStates.Published,ct)!=categories.Count)throw new ArgumentException("Categories.");
  var programKind=OptionalText(x,"programKind")??"SUPPORTIVE";if(programKind is not("SUPPORTIVE" or "WELFARE"))throw new ArgumentException("Program kind.");
  Guid? organization=null;if(x.TryGetProperty("organizationId",out var org)&&org.ValueKind!=JsonValueKind.Null){organization=org.GetGuid();var record=await Get<CommerceOrganization>(organization.Value,"ORGANIZATION",ct);if(record.CooperationType is not("SUPPORTIVE" or "COMMERCIAL" or "BOTH"))throw new CommerceConflict("ORGANIZATION_TYPE_REQUIRED");if(programKind=="SUPPORTIVE"&&record.CooperationType is not("SUPPORTIVE" or "BOTH"))throw new CommerceConflict("ORGANIZATION_SUPPORT_NOT_AUTHORIZED");}
  var fundingOrigin=Text(x,"fundingOrigin");var allocationMode=Text(x,"allocationMode");
  if(fundingOrigin is not("HANA" or "ORGANIZATION")||allocationMode is not("HANA_MODEL" or "ORGANIZATION_DEFINED"))throw new ArgumentException("Allocation policy.");
  if(programKind=="WELFARE"&&(organization is null||fundingOrigin!="ORGANIZATION"||allocationMode!="ORGANIZATION_DEFINED"))throw new CommerceConflict("WELFARE_ORGANIZATION_FUNDING_REQUIRED");
  if(fundingOrigin=="HANA"&&allocationMode!="HANA_MODEL")throw new CommerceConflict("HANA_MODEL_REQUIRED");
  if(fundingOrigin=="ORGANIZATION"&&organization is null)throw new CommerceConflict("FUNDING_ORGANIZATION_REQUIRED");
  var fundingReference=Text(x,"fundingReference");var fundingSelector=JsonSerializer.Serialize(new{FundingReference=fundingReference});if(await db.Documents.AsNoTracking().AnyAsync(d=>d.Kind=="PROGRAM"&&EF.Functions.JsonContains(d.Body,fundingSelector),ct))throw new CommerceConflict("PROGRAM_FUNDING_ALREADY_RECORDED");
  var p=new CreditProgram(Guid.NewGuid(),Text(x,"name",120),fundingReference,Money(x,"fundedRial"),Money(x,"fundedRial"),expiry,categories,organization,programKind,fundingOrigin,allocationMode);if(fundingOrigin=="HANA")await ReserveHanaCharity(p,ct);await Put(p.Id,actor,"PROGRAM",p,ct);var fund=CreditLedgerAccounts.ProgramKind(p);Transfer(p.Id,"APPROVED_SOURCE:"+p.FundingReference,CreditLedgerAccounts.Program(p.Id,fund),p.FundedRial,fund);return p;
 }
 private async Task<object> Allocate(Guid actor,JsonElement x,CancellationToken ct) {
  await Permission(actor,"FINANCE",ct);var program=await Get<CreditProgram>(Id(x,"programId"),"PROGRAM",ct);if(program.ExpiresAtUtc<=clock.UtcNow)throw new CommerceConflict("PROGRAM_EXPIRED");
  if(program.ProgramKind is not(null or "SUPPORTIVE"))throw new CommerceConflict("WELFARE_FUNDING_NOT_CONFIGURED");
  if(program.OrganizationId is Guid scopedOrg&&(await Get<CommerceOrganization>(scopedOrg,"ORGANIZATION",ct)).CooperationType is not("SUPPORTIVE" or "BOTH"))throw new CommerceConflict("ORGANIZATION_SUPPORT_NOT_AUTHORIZED");
  if(program.AllocationMode is not(null or "HANA_MODEL")||program.FundingOrigin is not(null or "HANA" or "ORGANIZATION"))throw new CommerceConflict("ALLOCATION_MODE_MISMATCH");
  var runtime=await allocationRuntimeProfile.CurrentAsync(ct);var profile=runtime.Profile;
  var beneficiaries=x.GetProperty("beneficiaries").EnumerateArray().ToArray();if(beneficiaries.Length is <1 or >500)throw new ArgumentException("Beneficiaries.");var pool=Money(x,"poolRial");if(pool>program.UnallocatedRial)throw new CommerceConflict("PROGRAM_FUNDS_INSUFFICIENT");
  var links=await All<CommerceHouseholdLink>("HOUSEHOLD",ct);
  var householdIds=new HashSet<Guid>();
  var existingGrants=await All<CreditGrant>("CREDIT",ct);var (sponsoredAllocations,_)=await SponsoredBnplRecords(ct);
  var weights=new List<(Guid Account,Guid Household,decimal Weight)>();foreach(var b in beneficiaries){var account=Id(b,"accountId");var household=Id(b,"householdKey");if(!links.Any(l=>l.AccountId==account&&l.HouseholdKey==household))throw new CommerceConflict("HOUSEHOLD_LINK_REQUIRED");if(!householdIds.Add(household))throw new ArgumentException("Duplicate household.");if(existingGrants.Any(g=>g.ProgramId==program.Id&&(g.AccountId==account||g.HouseholdKey==household))||sponsoredAllocations.Any(g=>g.ProgramId==program.Id&&(g.AccountId==account||g.HouseholdKey==household)))throw new CommerceConflict("HOUSEHOLD_ALREADY_ALLOCATED");if(program.OrganizationId is Guid orgId && !(await All<OrganizationMembership>("MEMBERSHIP",ct)).Any(m=>m.OrganizationId==orgId&&m.AccountId==account&&m.Role=="BENEFICIARY"&&m.MemberGroup=="SUPPORT_RECIPIENT"))throw new CommerceForbidden();if(!await identity.Accounts.AnyAsync(a=>a.Id==account,ct))throw new CommerceMissing();var s=b.GetProperty("scores");var scores=new HouseholdNeedScores(Count(s,"health",0,3),Count(s,"hardship",0,3),Count(s,"age",0,3),Count(s,"size",0,3),Count(s,"care",0,3),Count(s,"education",0,3));var g=b.GetProperty("geographicFactor").GetDecimal();var (monthly,attestation)=await RequireMonthlyMember(account,household,program.OrganizationId,ct);if(g!=monthly.GeographicFactor||scores!=new HouseholdNeedScores(monthly.Health,monthly.Hardship,monthly.Age,monthly.Size,monthly.Care,monthly.Education))throw new CommerceConflict("ALLOCATION_EVIDENCE_CHANGED");weights.Add((account,household,profile.Factor(scores)*g));}
  if(weights.Select(w=>w.Account).Distinct().Count()!=weights.Count)throw new ArgumentException("Duplicate beneficiary.");var sum=weights.Sum(w=>w.Weight);long assigned=0;var grants=new List<CreditGrant>();
  foreach(var w in weights){var amount=checked((long)decimal.Floor(pool*w.Weight/sum));assigned=checked(assigned+amount);var grant=new CreditGrant(Guid.NewGuid(),w.Account,program.Id,amount,amount,program.ExpiresAtUtc,program.CategoryIds,w.Household);await Put(grant.Id,w.Account,"CREDIT",grant,ct);Transfer(grant.Id,"PROGRAM_AVAILABLE:"+program.Id,"HOUSEHOLD_CREDIT:"+grant.Id,amount,"SUPPORT");grants.Add(grant);}
  var owner=(await db.Documents.SingleAsync(d=>d.Id==program.Id,ct)).OwnerId;await Put(program.Id,owner,"PROGRAM",program with{UnallocatedRial=program.UnallocatedRial-assigned},ct);
  return new{grants,unallocatedRial=pool-assigned,formulaVersion=profile.Version,runtimeProposalId=runtime.ProposalId,runtimeProfileSequence=runtime.Sequence};
 }
 private async Task<object> AllocateOrganizationDefined(Guid actor,JsonElement x,CancellationToken ct) {
  await Permission(actor,"FINANCE",ct);
  var program=await Get<CreditProgram>(Id(x,"programId"),"PROGRAM",ct);
  if(program.ExpiresAtUtc<=clock.UtcNow)throw new CommerceConflict("PROGRAM_EXPIRED");
  // Only an explicitly approved organization-funded supportive program may
  // use the organization's chosen amounts. Unknown historic records and
  // Hena-funded credits can never enter this route.
  if(program.ProgramKind!="SUPPORTIVE"||program.FundingOrigin!="ORGANIZATION"||
     program.AllocationMode!="ORGANIZATION_DEFINED"||program.OrganizationId is not Guid organizationId)
   throw new CommerceConflict("ORGANIZATION_DEFINED_ALLOCATION_NOT_AUTHORIZED");
  if((await Get<CommerceOrganization>(organizationId,"ORGANIZATION",ct)).CooperationType is not("SUPPORTIVE" or "BOTH"))
   throw new CommerceConflict("ORGANIZATION_SUPPORT_NOT_AUTHORIZED");
  var approvalReference=Text(x,"approvalReference",1000);
  var rows=x.GetProperty("beneficiaries").EnumerateArray().ToArray();
  if(rows.Length is <1 or >500)throw new ArgumentException("Beneficiaries.");
  var memberships=(await All<OrganizationMembership>("MEMBERSHIP",ct)).Where(m=>m.OrganizationId==organizationId&&m.Role=="BENEFICIARY"&&m.MemberGroup=="SUPPORT_RECIPIENT").Select(m=>m.AccountId).ToHashSet();
  var links=await All<CommerceHouseholdLink>("HOUSEHOLD",ct);
  var existing=await All<CreditGrant>("CREDIT",ct);
  var accounts=new HashSet<Guid>();var households=new HashSet<Guid>();
  var amounts=new List<(Guid Account,Guid Household,long Amount)>();long assigned=0;
  foreach(var row in rows) {
   var account=Id(row,"accountId");var household=Id(row,"householdKey");var amount=Money(row,"amountRial");
   if(!memberships.Contains(account))throw new CommerceForbidden();
   _=await RequireMonthlyMember(account,household,organizationId,ct);
   if(!accounts.Add(account)||!households.Add(household))throw new ArgumentException("Duplicate beneficiary.");
   if(!links.Any(l=>l.AccountId==account&&l.HouseholdKey==household))throw new CommerceConflict("HOUSEHOLD_LINK_REQUIRED");
   if(existing.Any(g=>g.ProgramId==program.Id&&(g.AccountId==account||g.HouseholdKey==household)))throw new CommerceConflict("HOUSEHOLD_ALREADY_ALLOCATED");
   if(!await identity.Accounts.AnyAsync(a=>a.Id==account,ct))throw new CommerceMissing();
   assigned=checked(assigned+amount);if(assigned>program.UnallocatedRial)throw new CommerceConflict("PROGRAM_FUNDS_INSUFFICIENT");amounts.Add((account,household,amount));
  }
  var grants=new List<CreditGrant>();
  foreach(var item in amounts) {
   var grant=new CreditGrant(Guid.NewGuid(),item.Account,program.Id,item.Amount,item.Amount,program.ExpiresAtUtc,program.CategoryIds,item.Household);
   await Put(grant.Id,item.Account,"CREDIT",grant,ct);Transfer(grant.Id,"PROGRAM_AVAILABLE:"+program.Id,"HOUSEHOLD_CREDIT:"+grant.Id,item.Amount,"SUPPORT");grants.Add(grant);
  }
  var owner=(await db.Documents.SingleAsync(d=>d.Id==program.Id,ct)).OwnerId;
  await Put(program.Id,owner,"PROGRAM",program with{UnallocatedRial=program.UnallocatedRial-assigned},ct);
  return new{grants,unallocatedRial=program.UnallocatedRial-assigned,allocationMode="ORGANIZATION_DEFINED",approvalReference};
 }
 private async Task<(CommerceDocument? Document,CashWallet Wallet)> Wallet(Guid actor,CancellationToken ct) {var d=await db.Documents.SingleOrDefaultAsync(d=>d.Kind=="WALLET"&&d.OwnerId==actor,ct);return(d,d==null?new(actor,0):JsonSerializer.Deserialize<CashWallet>(d.Body)!);}
 private async Task SetWallet(Guid actor,long balance,CancellationToken ct) {if(balance<0)throw new CommerceConflict("WALLET_FUNDS_INSUFFICIENT");var w=await Wallet(actor,ct);await Put(w.Document?.Id??Guid.NewGuid(),actor,"WALLET",new CashWallet(actor,balance),ct);}
 private async Task<object> PlaceOrder(Guid actor,JsonElement x,CancellationToken ct) {
  var q=await Get<Quote>(Id(x,"quoteId"),"QUOTE",ct);if(q.BuyerId!=actor)throw new CommerceForbidden();if(q.Used||q.ExpiresAtUtc<=clock.UtcNow)throw new CommerceConflict("QUOTE_EXPIRED_OR_USED");await SellerOffering(q.SellerId,"GOOD",ct);
  var availability=await RequireAcceptingOrders(q.SellerId,ct);if(availability.Version!=q.SellerAvailabilityVersion)throw new CommerceConflict("QUOTE_CHANGED");
  var buyerName=await RequireBuyerName(actor,ct);
  var company=q.PurchaseType=="LEGAL"?await RequireBuyerCompany(actor,ct):null;
  if(company!=null&&q.CompanyVersion!=company.Version)throw new CommerceConflict("QUOTE_CHANGED");
  var disposition=Text(x,"unavailableDisposition");if(disposition is not("KEEP" or "REMOVE"))throw new ArgumentException("Explicit cart disposition.");
  if(q.Unavailable.Count>0&&(!x.TryGetProperty("confirmUnavailable",out var confirmation)||confirmation.ValueKind!=JsonValueKind.True))throw new CommerceConflict("PARTIAL_BASKET_CONFIRMATION_REQUIRED");
  BuyerAddress address;
  try { address=await Get<BuyerAddress>(q.AddressId,"ADDRESS",ct); }
  catch(CommerceMissing){throw new CommerceConflict("QUOTE_CHANGED");}
  var currentCart=await Owned<Cart>(actor,"CART",ct);
  if(address.BuyerId!=actor||(q.AddressSnapshot is null||(q.AddressSnapshot with{IsDefault=false})!=(address with{IsDefault=false}))||currentCart is null||q.CartVersion!=currentCart.Version)throw new CommerceConflict("QUOTE_CHANGED");
  var store=await sellers.RegistrationDrafts.AsNoTracking().SingleAsync(s=>s.AccountId==q.SellerId,ct);if(store.Pickup!=true||NearbyDistance(address,store) is null)throw new CommerceConflict("PICKUP_COVERAGE_UNAVAILABLE");
  var productNames=new Dictionary<Guid,string>();var actual=new List<(QuoteItem Item,Offer Offer)>();foreach(var item in q.Items){
   var offer=await Get<Offer>(item.OfferId,"OFFER",ct);if(!offer.Published||offer.SellerId!=q.SellerId||offer.ProductId!=item.ProductId||offer.Version!=item.OfferVersion||offer.Stock<item.Quantity)throw new CommerceConflict("QUOTE_CHANGED");
   var product=await catalog.Products.AsNoTracking().SingleOrDefaultAsync(p=>p.Id==item.ProductId&&p.State==PublicationStates.Published&&p.Kind==CatalogProductKinds.Good,ct)??throw new CommerceConflict("PRODUCT_NOT_PUBLISHED");
   if(!await catalog.Categories.AnyAsync(c=>c.Id==product.CategoryId&&c.State==PublicationStates.Published,ct)||product.CategoryId!=offer.CategoryId)throw new CommerceConflict("CATEGORY_NOT_PUBLISHED");
   if(item.CatalogRevision!=product.Revision)throw new CommerceConflict("QUOTE_CHANGED");
   productNames[item.ProductId]=product.Name;actual.Add((item,offer));
  }
  // Requote every selected line against the same funded, approved plan and exact
  // current offer. Disabling/expiry/cap exhaustion requires explicit fresh quote.
  var verifiedPrices=await SpecialPrices(actual.Select(a=>(a.Offer,a.Item.Quantity,a.Item.CatalogRevision)).ToArray(),ct);
  if(!verifiedPrices.SequenceEqual(q.Items))throw new CommerceConflict("QUOTE_CHANGED");
  // External sources are provider-gated; the caller cannot certify funds or a discount.
  // Nonzero requests fail before any mutation until real adapters and ledger reconciliation exist.
  if(OptionalText(x,"discountCode",120) is {Length:>0}||x.TryGetProperty("discountRial",out _))throw new CommerceConflict("DISCOUNT_UNAVAILABLE");
  if(OptionalText(x,"kalabargCode",120) is {Length:>0}||x.TryGetProperty("kalabargAmountRial",out _)&&Money(x,"kalabargAmountRial",true)>0)throw new CommerceConflict("KALABARG_UNAVAILABLE");
  if(x.TryGetProperty("bnplAmountRial",out _)&&Money(x,"bnplAmountRial",true)>0)throw new CommerceConflict("BNPL_UNAVAILABLE");
  CreditGrant? grant=null;long credit=0;
  if(x.TryGetProperty("creditGrantId",out var creditId)&&creditId.ValueKind!=JsonValueKind.Null){
   grant=await Get<CreditGrant>(creditId.GetGuid(),"CREDIT",ct);if(grant.AccountId!=actor)throw new CommerceForbidden();
   if(q.PurchaseType!="PERSONAL"||grant.ExpiresAtUtc<=clock.UtcNow)throw new CommerceConflict("CREDIT_NOT_ELIGIBLE");
   await RequireBuyerCreditEligibility(actor,grant,ct);
   var eligible=actual.Where(i=>grant.CategoryIds.Contains(i.Offer.CategoryId)).Sum(i=>checked(i.Item.UnitPriceRial*i.Item.Quantity));
   if(eligible==0)throw new CommerceConflict("CREDIT_NOT_ELIGIBLE");
   var maximum=Math.Min(grant.AvailableRial,eligible);
   credit=x.TryGetProperty("creditAmountRial",out _)?Money(x,"creditAmountRial",true):maximum;
   if(credit>maximum)throw new CommerceConflict("PAYMENT_SPLIT_INVALID");
  } else if(x.TryGetProperty("creditAmountRial",out _)&&Money(x,"creditAmountRial",true)>0)throw new CommerceConflict("CREDIT_NOT_ELIGIBLE");
  var wallet=await Wallet(actor,ct);var remainingAfterCredit=q.ItemsTotalRial-credit;
  var cash=x.TryGetProperty("walletAmountRial",out _)?Money(x,"walletAmountRial",true):Math.Min(remainingAfterCredit,wallet.Wallet.BalanceRial);
  if(cash>wallet.Wallet.BalanceRial)throw new CommerceConflict("WALLET_FUNDS_INSUFFICIENT");
  var plan=BuyerPaymentPlan.Calculate(q.ItemsTotalRial,0,0,credit,cash,0);
  if(plan.GatewayRial!=0)throw new CommerceConflict("PAYMENT_REQUIRED_PROVIDER_UNCONFIGURED");
  var issuer=await RequireInvoiceIssuerAsync(ct);
  await SetWallet(actor,wallet.Wallet.BalanceRial-cash,ct);if(grant!=null)await Put(grant.Id,actor,"CREDIT",grant with{AvailableRial=grant.AvailableRial-credit},ct);
  var items=new List<OrderItem>();long remaining=credit;foreach(var(a,o)in actual){var value=checked(a.UnitPriceRial*a.Quantity);var part=grant?.CategoryIds.Contains(o.CategoryId)==true?Math.Min(remaining,value):0;remaining-=part;items.Add(new(Guid.NewGuid(),o.Id,o.ProductId,a.Quantity,a.UnitPriceRial,value-part,part,0,productNames[a.ProductId]));await Put(o.Id,o.SellerId,"OFFER",o with{Stock=o.Stock-a.Quantity,Version=checked(o.Version+1),CommercialVersion=HennaSpecialPricing.CommercialVersion(o)},ct);}
  if(remaining!=0)throw new CommerceConflict("PAYMENT_SPLIT_INVALID");
  var order=new Order(Guid.NewGuid(),actor,q.SellerId,q.PurchaseType,q.FulfillmentMode,address,items,q.ItemsTotalRial,cash,credit,grant?.Id,"PAID","NONE",1,clock.UtcNow,null,null,CreditFundKind:grant?.FundKind=="WELFARE"?"WELFARE":null,
    TrackingCode:await AllocateOrderTrackingCodeAsync(ct),InvoiceNumber:await AllocatePurchaseInvoiceNumberAsync(ct));
  Transfer(order.Id,"BUYER_CASH:"+actor,"ORDER_CASH:"+order.Id,cash,"CASH");Transfer(order.Id,CreditLedgerAccounts.Grant(grant?.Id,order.CreditFundKind),CreditLedgerAccounts.Order(order.Id,order.CreditFundKind),credit,CreditLedgerAccounts.Kind(order.CreditFundKind));
  await Put(order.Id,actor,"ORDER",order,ct);await IssuePurchaseInvoice(order,buyerName,company,store,issuer,ct);if(company!=null)await SaveInvoiceRequest(order,company,ct);await Put(q.Id,actor,"QUOTE",q with{Used=true},ct);
  var cart=await Owned<Cart>(actor,"CART",ct);if(cart!=null){foreach(var item in q.Items){var current=cart.Items.Find(i=>i.ProductId==item.ProductId);if(current!=null){cart.Items.Remove(current);if(current.Quantity>item.Quantity)cart.Items.Add(current with{Quantity=current.Quantity-item.Quantity});}}if(disposition=="REMOVE")cart.Items.RemoveAll(i=>q.Unavailable.Any(u=>u.ProductId==i.ProductId));await Put(cart.Id,actor,"CART",cart with{Version=checked(cart.Version+1)},ct);}return order;
 }
 private static void Version(Order o,JsonElement x) {if(o.Version!=Count(x,"expectedVersion",1,int.MaxValue))throw new CommerceConflict("ORDER_VERSION_CHANGED");}
 private async Task Refund(Order o,long cash,long credit,CancellationToken ct) {
  var fund=CreditLedgerAccounts.Kind(o.CreditFundKind);
  if(credit>0){
   if(o.CreditGrantId is not Guid grantId)throw new CommerceConflict("REFUND_FUNDING_UNVERIFIED");
   var g=await Get<CreditGrant>(grantId,"CREDIT",ct);
   if(g.AccountId!=o.BuyerId||CreditLedgerAccounts.Kind(g.FundKind)!=fund||checked(g.AvailableRial+credit)>g.GrantedRial)throw new CommerceConflict("REFUND_FUNDING_UNVERIFIED");
   await Put(g.Id,o.BuyerId,"CREDIT",g with{AvailableRial=checked(g.AvailableRial+credit)},ct);
   Transfer(o.Id,CreditLedgerAccounts.Order(o.Id,fund),CreditLedgerAccounts.Grant(o.CreditGrantId,fund),credit,fund);
  }
  Transfer(o.Id,"ORDER_CASH:"+o.Id,"BUYER_CASH:"+o.BuyerId,cash,"CASH");var wallet=await Wallet(o.BuyerId,ct);await SetWallet(o.BuyerId,checked(wallet.Wallet.BalanceRial+cash),ct);
 }
 private async Task<object> Cancel(Guid actor,JsonElement x,CancellationToken ct) {
  var o=await Get<Order>(Id(x,"orderId"),"ORDER",ct);if(o.BuyerId!=actor)throw new CommerceForbidden();Version(o,x);
  return await CancelBeforeCollection(o,"BUYER",null,ct,x);
 }
 private async Task<Order> CancelBeforeCollection(Order o,string by,string? reason,CancellationToken ct,JsonElement? confirmation=null) {
  if(o.State is not("PAID" or "PREPARING" or "READY_FOR_PICKUP")||o.HandoffAtUtc!=null||o.ReceivedAtUtc!=null)
   throw new CommerceConflict("CANCEL_CUTOFF_PASSED");
  // Only PICKUP is operational. A read-only Mono status cannot atomically cancel a real delivery.
  if(o.FulfillmentMode!="PICKUP")throw new CommerceConflict("DELIVERY_CANCELLATION_UNVERIFIED");
  if(o.RefundState!="NONE"||o.Items.Any(item=>item.RefundedQuantity!=0))
   throw new CommerceConflict("ORDER_ALREADY_REFUNDED");
  if(o.DeliveryResolution!=null)throw new CommerceConflict("CANCEL_CUTOFF_PASSED");
  if(by=="BUYER") {
   if(confirmation is not JsonElement input||OptionalBoolean(input,"confirmCancellation")!=true)
    throw new CommerceConflict("CANCELLATION_CONFIRMATION_REQUIRED");
   if(Money(input,"cashRefundRial",true)!=o.CashPaidRial||Money(input,"creditRefundRial",true)!=o.CreditPaidRial)
    throw new CommerceConflict("CANCELLATION_REFUND_CHANGED");
  }
  // The supported payment path is entirely internal. Never treat a future
  // external payment as refundable wallet funds just because the state is PAID.
  if(o.CashPaidRial<0||o.CreditPaidRial<0||o.TotalRial<0||
     (decimal)o.CashPaidRial+o.CreditPaidRial!=o.TotalRial||o.CreditPaidRial>0&&o.CreditGrantId is null)
   throw new CommerceConflict("CANCELLATION_FUNDING_UNVERIFIED");
  var posted=await db.Journal.AsNoTracking().Where(j=>j.ResourceId==o.Id&&j.Event=="MONEY_TRANSFER").ToListAsync(ct);
  if(posted.Count!=(o.CashPaidRial>0?1:0)+(o.CreditPaidRial>0?1:0)||posted.Any(j=>j.ActorId!=o.BuyerId)||
     !CouponConsumptionLedger.HasExactTransfer(posted,"BUYER_CASH:"+o.BuyerId,"ORDER_CASH:"+o.Id,o.CashPaidRial,"CASH")||
     !CouponConsumptionLedger.HasExactTransfer(posted,CreditLedgerAccounts.Grant(o.CreditGrantId,o.CreditFundKind),CreditLedgerAccounts.Order(o.Id,o.CreditFundKind),o.CreditPaidRial,CreditLedgerAccounts.Kind(o.CreditFundKind)))
   throw new CommerceConflict("CANCELLATION_FUNDING_UNVERIFIED");
  await Refund(o,o.CashPaidRial,o.CreditPaidRial,ct);
  foreach(var item in o.Items){
   var offer=await Get<Offer>(item.OfferId,"OFFER",ct);
   if(offer.SellerId!=o.SellerId||offer.ProductId!=item.ProductId)throw new CommerceConflict("ORDER_OFFER_CHANGED");
   await Put(offer.Id,offer.SellerId,"OFFER",offer with{Stock=checked(offer.Stock+item.Quantity),Version=checked(offer.Version+1),CommercialVersion=HennaSpecialPricing.CommercialVersion(offer)},ct);
  }
  o=o with{State="CANCELLED",RefundState="REFUNDED",Version=checked(o.Version+1),CancelledBy=by,CancellationReason=reason};
  await Put(o.Id,o.BuyerId,"ORDER",o,ct);return o;
 }
 private async Task<object> SellerState(Guid actor,JsonElement x,CancellationToken ct) {
  await Seller(actor,ct);var o=await Get<Order>(Id(x,"orderId"),"ORDER",ct);
  if(o.SellerId!=actor)throw new CommerceForbidden();Version(o,x);var target=Text(x,"state");
  if(o.DeliveryResolution!=null)throw new CommerceConflict("ORDER_TRANSITION_INVALID");
  if(target=="CANCELLED"){
   var reason=Text(x,"reason",40);
   if(reason is not("STORE_CLOSED" or "STOCK_UNAVAILABLE" or "TECHNICAL_ISSUE" or "OTHER"))
    throw new ArgumentException("Cancellation reason.");
   return await CancelBeforeCollection(o,"SELLER",reason,ct);
  }
  if(x.TryGetProperty("reason",out _))throw new ArgumentException("Unexpected cancellation reason.");
  if(!(o.State=="PAID"&&target=="PREPARING"||o.State=="PREPARING"&&target=="READY_FOR_PICKUP"))throw new CommerceConflict("ORDER_TRANSITION_INVALID");
  o=o with{State=target,Version=checked(o.Version+1)};await Put(o.Id,o.BuyerId,"ORDER",o,ct);return o;
 }
 private async Task<object> ConfirmPickup(Guid actor,JsonElement x,CancellationToken ct) {
  var o=await Get<Order>(Id(x,"orderId"),"ORDER",ct);if(o.BuyerId!=actor)throw new CommerceForbidden();Version(o,x);if(o.State!="READY_FOR_PICKUP"||o.FulfillmentMode!="PICKUP")throw new CommerceConflict("ORDER_TRANSITION_INVALID");o=o with{State="COLLECTED",ReceivedAtUtc=clock.UtcNow,Version=checked(o.Version+1)};await Put(o.Id,o.BuyerId,"ORDER",o,ct);return o;
 }
 private async Task<object> ReportIncident(Guid actor,JsonElement x,CancellationToken ct) {
  var o=await Get<Order>(Id(x,"orderId"),"ORDER",ct);if(o.BuyerId!=actor)throw new CommerceForbidden();if(o.ReceivedAtUtc==null||clock.UtcNow>o.ReceivedAtUtc.Value.AddHours(1))throw new CommerceConflict("INCIDENT_WINDOW_EXPIRED");
  var item=o.Items.SingleOrDefault(i=>i.Id==Id(x,"orderItemId"))??throw new CommerceMissing();var quantity=Count(x,"quantity");var type=Text(x,"type");if(type is not("DAMAGED_ITEM" or "MISSING_ITEM" or "EXPIRED_ITEM" or "COUNTERFEIT_ITEM"))throw new ArgumentException("Incident type.");
  var pending=(await All<Incident>("INCIDENT",ct)).Where(i=>i.OrderItemId==item.Id&&(i.State=="UNDER_REVIEW"||i.State=="AWAITING_REPLACEMENT"||i.ReplacementConfirmedAtUtc!=null)).Sum(i=>i.Quantity);
  if(quantity>item.Quantity-item.RefundedQuantity-pending)throw new CommerceConflict("INCIDENT_QUANTITY_EXCEEDED");
  var evidenceId=Id(x,"evidenceId");var evidence=await Get<CommerceEvidence>(evidenceId,"EVIDENCE",ct);if(evidence.AccountId!=actor)throw new CommerceForbidden();
  var incident=new Incident(Guid.NewGuid(),o.Id,item.Id,actor,o.SellerId,type,quantity,evidenceId.ToString(),"UNDER_REVIEW",clock.UtcNow,null,null,null,null,null,false,0);
  await Put(incident.Id,actor,"INCIDENT",incident,ct);return incident;
 }
 private async Task<object> DecideIncident(Guid actor,JsonElement x,CancellationToken ct) {
  await Permission(actor,"SUPPORT",ct);var i=await Get<Incident>(Id(x,"incidentId"),"INCIDENT",ct);if(i.State!="UNDER_REVIEW")throw new CommerceConflict("INCIDENT_ALREADY_DECIDED");var decision=Text(x,"decision");var reason=Text(x,"reason",1000);
  if(QualityIncident(i.Type))return await DecideQualityIncident(actor,i,decision,reason,ct);
  if(decision=="REJECT"){i=i with{State="REJECTED"};await Put(i.Id,i.BuyerId,"INCIDENT",i,ct);QueueCustomerSmsIntent("SUPPORT_OUTCOME",i.Id,i.BuyerId);return new{incident=i,reason};}
  if(decision!="APPROVE")throw new ArgumentException("Decision.");var o=await Get<Order>(i.OrderId,"ORDER",ct);var item=o.Items.Single(t=>t.Id==i.OrderItemId);
  if(i.Quantity>item.Quantity-item.RefundedQuantity)throw new CommerceConflict("REFUND_LIMIT_EXCEEDED");
  // Difference of cumulative fractions makes repeated partial refunds add up exactly.
  var before=decimal.Floor((decimal)item.CreditRial*item.RefundedQuantity/item.Quantity);
  var after=decimal.Floor((decimal)item.CreditRial*(item.RefundedQuantity+i.Quantity)/item.Quantity);
  var credit=checked((long)(after-before));
  var net=checked(item.CashRial+item.CreditRial);
  var gross=checked(item.UnitPriceRial*item.Quantity);
  if(item.CashRial<0||item.CreditRial<0||net>gross)throw new CommerceConflict("REFUND_LIMIT_EXCEEDED");
  // Cumulative paid cash and credit shares never turn the discount into cash.
  var cashBefore=decimal.Floor((decimal)item.CashRial*item.RefundedQuantity/item.Quantity);
  var cashAfter=decimal.Floor((decimal)item.CashRial*(item.RefundedQuantity+i.Quantity)/item.Quantity);
  var cash=net==gross?checked(item.UnitPriceRial*i.Quantity-credit):checked((long)(cashAfter-cashBefore));var amount=checked(cash+credit);await Refund(o,cash,credit,ct);
  var updated=o.Items.Select(t=>t.Id==item.Id?t with{RefundedQuantity=t.RefundedQuantity+i.Quantity}:t).ToList();
  o=o with{Items=updated,RefundState=updated.All(t=>t.RefundedQuantity==t.Quantity)?"REFUNDED":"PARTIAL",Version=checked(o.Version+1)};
  await Put(o.Id,o.BuyerId,"ORDER",o,ct);i=i with{State=i.Type=="DAMAGED_ITEM"?"AWAITING_RETURN":"RESOLVED",ApprovedAtUtc=clock.UtcNow,ReturnDueAtUtc=i.Type=="DAMAGED_ITEM"?clock.UtcNow.AddHours(1):null,RefundRial=amount};await Put(i.Id,i.BuyerId,"INCIDENT",i,ct);QueueCustomerSmsIntent("SUPPORT_OUTCOME",i.Id,i.BuyerId);return new{incident=i,reason};
 }
 private async Task<object> ReturnContact(Guid actor,JsonElement x,CancellationToken ct) {
  await Seller(actor,ct);var i=await Get<Incident>(Id(x,"incidentId"),"INCIDENT",ct);if(i.SellerId!=actor)throw new CommerceForbidden();if(i.State is not("AWAITING_RETURN" or "AWAITING_REPLACEMENT")||i.FirstContactAtUtc!=null)throw new CommerceConflict("RETURN_STATE_INVALID");
  var evidence=Text(x,"evidenceReference");i=i with{FirstContactAtUtc=clock.UtcNow};await Put(i.Id,i.BuyerId,"INCIDENT",i,ct);return new{incident=i,evidence};
 }
 private async Task<object> ReturnVisit(Guid actor,JsonElement x,CancellationToken ct) {
  await Seller(actor,ct);var i=await Get<Incident>(Id(x,"incidentId"),"INCIDENT",ct);if(i.SellerId!=actor)throw new CommerceForbidden();if(i.State is not("AWAITING_RETURN" or "AWAITING_REPLACEMENT")||i.FirstContactAtUtc==null||i.DoorVisitAtUtc!=null)throw new CommerceConflict("RETURN_CONTACT_REQUIRED");
  var evidence=Text(x,"evidenceReference");i=i with{DoorVisitAtUtc=clock.UtcNow};await Put(i.Id,i.BuyerId,"INCIDENT",i,ct);return new{incident=i,evidence};
 }
 private async Task<object> ConfirmReturn(Guid actor,JsonElement x,CancellationToken ct) {
  // Buyer confirms actual physical collection; seller alone cannot fabricate receipt.
  var i=await Get<Incident>(Id(x,"incidentId"),"INCIDENT",ct);if(i.BuyerId!=actor)throw new CommerceForbidden();if(QualityIncident(i.Type))return await ConfirmQualityReplacement(actor,x,false,ct);if(i.State!="AWAITING_RETURN")throw new CommerceConflict("RETURN_STATE_INVALID");
  i=i with{State="COLLECTED",CollectedAtUtc=clock.UtcNow,PenaltyApplied=clock.UtcNow>i.ReturnDueAtUtc};await Put(i.Id,i.BuyerId,"INCIDENT",i,ct);return i;
 }
 private async Task<object> VerifyUnavailable(Guid actor,JsonElement x,CancellationToken ct) {
  await Permission(actor,"SUPPORT",ct);var i=await Get<Incident>(Id(x,"incidentId"),"INCIDENT",ct);if(i.State!="AWAITING_RETURN"||i.FirstContactAtUtc==null||i.DoorVisitAtUtc==null||i.DoorVisitAtUtc>i.ReturnDueAtUtc)throw new CommerceConflict("TIMELY_CALL_AND_DOOR_EVIDENCE_REQUIRED");
  if((await All<Settlement>("SETTLEMENT",ct)).Any(s=>s.OrderId==i.OrderId))throw new CommerceConflict("SETTLEMENT_ALREADY_PREPARED");
  var reason=Text(x,"reason",1000);i=i with{State="CUSTOMER_UNAVAILABLE_VERIFIED",PenaltyApplied=false};await Put(i.Id,i.BuyerId,"INCIDENT",i,ct);return new{incident=i,reason};
 }
 private async Task<object> AssessReturns(Guid actor,CancellationToken ct) {
  await Permission(actor,"SUPPORT",ct);var incidents=await All<Incident>("INCIDENT",ct);int assessed=0;foreach(var i in incidents.Where(i=>i.State=="AWAITING_RETURN"&&i.ReturnDueAtUtc<clock.UtcNow&&!i.PenaltyApplied)){await Put(i.Id,i.BuyerId,"INCIDENT",i with{PenaltyApplied=true},ct);assessed++;}return new{assessed};
 }
 private async Task<object> SetFee(Guid actor,JsonElement x,CancellationToken ct) {
  await Permission(actor,"FINANCE",ct);var fee=new FeePolicy(Guid.NewGuid(),Text(x,"version",120),Money(x,"fixedInvoiceFeeRial",true),Text(x,"approvalReference"));
  if((await All<FeePolicy>("FEE_VERSION",ct)).Any(p=>p.Version==fee.Version))throw new CommerceConflict("FEE_VERSION_ALREADY_EXISTS");
  var historical=fee with{Id=Guid.NewGuid()};await Put(historical.Id,Guid.Empty,"FEE_VERSION",historical,ct);
  var old=await Owned<FeePolicy>(Guid.Empty,"FEE",ct);if(old!=null)fee=fee with{Id=old.Id};await Put(fee.Id,Guid.Empty,"FEE",fee,ct);return fee;
 }
 private async Task<object> BuildSettlements(Guid actor,CancellationToken ct,DateTimeOffset? cutoff=null) {
  await Permission(actor,"FINANCE",ct);var fee=await Owned<FeePolicy>(Guid.Empty,"FEE",ct)??throw new CommerceConflict("FEE_POLICY_UNCONFIGURED");var orders=await All<Order>("ORDER",ct);var incidents=await All<Incident>("INCIDENT",ct);var existing=await All<Settlement>("SETTLEMENT",ct);var result=new List<Settlement>();
  // No bank transfer or delivery charge is fabricated. Only currently eligible
  // pickup orders can enter this internal preparation with the configured fee.
  var now=cutoff??clock.UtcNow;
  var bnplHeld=(await db.Documents.AsNoTracking().Where(d=>d.Kind=="BNPL_PAYMENT_EVIDENCE"||d.Kind=="BNPL_FEE_ASSESSMENT").Select(d=>d.OwnerId).ToListAsync(ct)).ToHashSet();
  foreach(var o in orders.Where(o=>!existing.Any(s=>s.OrderId==o.Id))){
   // External funding remains unavailable. Do not pay a partial or unverified BNPL order or omit its seller fee.
   if((decimal)o.CashPaidRial+o.CreditPaidRial!=o.TotalRial||bnplHeld.Contains(o.Id))continue;
   var cases=incidents.Where(i=>i.OrderId==o.Id).ToList();
   if(SellerSettlementEligibility.Assess(o,cases,true,now)!=SellerSettlementEligibility.AwaitingPreparation)continue;
   long refund=cases.Sum(i=>i.RefundRial),penalty=cases.Where(i=>i.PenaltyApplied).Sum(i=>i.RefundRial);var net=checked(o.TotalRial-refund-penalty-fee.FixedInvoiceFeeRial);
   var reservations=await SpecialReservationsForOrder(o.Id,ct);
   long specialDifference=0;
   if(reservations.Length>0){
    // Conservative reversal policy: no payout or ordinary settlement that would
    // omit the special agreement pending reviewed partial-return reconciliation.
    if(o.RefundState!="NONE"||o.DeliveryResolution!=null||o.Items.Any(i=>i.RefundedQuantity!=0)||refund!=0||penalty!=0)continue;
    foreach(var reservation in reservations)
      specialDifference=checked(specialDifference+(await HennaSpecialOfferLedger.PrepareVerifiedFulfillmentAsync(db,reservation.Id,now,ct)).AmountRial);
   }
   var gross=checked(o.TotalRial+specialDifference);net=checked(gross-refund-penalty-fee.FixedInvoiceFeeRial);
   // Commercial seller differences are prepared as review-only obligations,
   // never bank transfer instructions. A subsequent authorized reconciler is required.
   var s=new Settlement(Guid.NewGuid(),o.Id,o.SellerId,gross,refund,penalty,fee.FixedInvoiceFeeRial,fee.Version,net,
    net<0||specialDifference>0?"FINANCE_REVIEW_REQUIRED":"READY_FOR_BANK_TRANSFER",clock.UtcNow,specialDifference);
   await Put(s.Id,o.SellerId,"SETTLEMENT",s,ct);
   if(specialDifference==0&&s.NetRial>=0&&s.FixedFeeRial>0)AppendHanaFeeRecord(s.Id,HanaFeeAllocation.Recognition,HanaFeeAllocation.Split(s));result.Add(s);
  }return result;
 }
 // The authenticated customer must be the owner of the verified destination.
 // A syntactically valid IBAN, an opaque ID, or a buyer-supplied "reference"
 // does not attest ownership. Fresh trusted evidence is required inside the
 // same serialized financial command before reserving any money.
 private async Task<(bool Available,IReadOnlyList<VerifiedWithdrawalDestination> Destinations)> VerifiedWithdrawalDestinations(Guid actor,CancellationToken ct) {
  if(!await identity.Accounts.AsNoTracking().AnyAsync(a=>a.Id==actor&&a.PhoneVerifiedAtUtc!=null,ct))throw new CommerceForbidden();
  if(ibanVerifier?.IsAvailable!=true)return(false,Array.Empty<VerifiedWithdrawalDestination>());
  IReadOnlyList<VerifiedWithdrawalDestination> destinations;
  try {destinations=await ibanVerifier.CurrentVerifiedDestinationsAsync(actor,ct);}
  catch(Exception)when(!ct.IsCancellationRequested){return(false,Array.Empty<VerifiedWithdrawalDestination>());}
  var now=clock.UtcNow;
  // Ambiguous or malformed provider evidence, including cross-account or
  // duplicate destination IDs, is rejected rather than shown or relied upon.
  if(destinations==null||destinations.Count>20||
     destinations.Any(d=>d==null||d.AccountId!=actor||d.DestinationId==Guid.Empty||d.EvidenceId==Guid.Empty||
       d.IbanLastFour==null||d.IbanLastFour.Length!=4||d.IbanLastFour.Any(c=>c<'0'||c>'9')||
       d.VerifiedAtUtc==default||d.VerifiedAtUtc.Offset!=TimeSpan.Zero||d.ExpiresAtUtc.Offset!=TimeSpan.Zero||
       d.VerifiedAtUtc>now||d.VerifiedAtUtc>=d.ExpiresAtUtc)||
     destinations.Select(d=>d.DestinationId).Distinct().Count()!=destinations.Count||
     destinations.Select(d=>d.EvidenceId).Distinct().Count()!=destinations.Count)
   return(false,Array.Empty<VerifiedWithdrawalDestination>());
  if(!ibanVerifier.IsAvailable)return(false,Array.Empty<VerifiedWithdrawalDestination>());
  return(true,destinations.Where(d=>d.ExpiresAtUtc>now).ToArray());
 }
 public async Task<object> WithdrawalDestinationsAsync(Guid actor,CancellationToken ct=default) {
  var (available,destinations)=await VerifiedWithdrawalDestinations(actor,ct);
  return new{available,destinations=destinations.Select(d=>new{id=d.DestinationId,ibanLastFour=d.IbanLastFour}).ToArray()};
 }
 private async Task<object> Withdraw(Guid actor,JsonElement x,CancellationToken ct) {
  // Permit exact replay of existing receipts via ExecuteAsync, but never accept
  // a new legacy reference, raw IBAN or caller-supplied evidence fields.
  if(x.EnumerateObject().Count()!=2)throw new ArgumentException("Withdrawal input.");
  var amount=Money(x,"amountRial");var destinationId=Id(x,"verifiedDestinationId");
  var (available,destinations)=await VerifiedWithdrawalDestinations(actor,ct);
  if(!available)throw new CommerceConflict("IBAN_OWNERSHIP_UNAVAILABLE");
  var destination=destinations.SingleOrDefault(d=>d.DestinationId==destinationId)
   ??throw new CommerceConflict("IBAN_OWNERSHIP_NOT_VERIFIED");
  // Only CASH wallet balance is spendable/withdrawable; supportive credit is
  // recorded separately and cannot be converted into a withdrawal.
  var wallet=await Wallet(actor,ct);if(wallet.Wallet.BalanceRial<amount)throw new CommerceConflict("WALLET_FUNDS_INSUFFICIENT");
  var now=clock.UtcNow;
  if(destination.ExpiresAtUtc<=now)throw new CommerceConflict("IBAN_OWNERSHIP_NOT_VERIFIED");
  // The actual bank transfer remains inactive: this is a finance-review hold.
  await SetWallet(actor,wallet.Wallet.BalanceRial-amount,ct);
  var w=new Withdrawal(Guid.NewGuid(),actor,amount,destination.EvidenceId.ToString(),"FINANCE_REVIEW_PENDING",now,now.AddHours(72),
   VerifiedDestinationId:destination.DestinationId,IbanLastFour:destination.IbanLastFour,OwnershipVerifiedAtUtc:destination.VerifiedAtUtc);
  Transfer(w.Id,"BUYER_CASH:"+actor,"WITHDRAWAL_HOLD:"+w.Id,amount,"CASH");await Put(w.Id,actor,"WITHDRAWAL",w,ct);return w;
 }
 private static bool WithdrawalPending(Withdrawal w)=>w.State is "OWNERSHIP_VERIFICATION_PENDING" or "FINANCE_REVIEW_PENDING";
 private async Task<object> AssessWithdrawals(Guid actor,CancellationToken ct) {
  await Permission(actor,"FINANCE",ct);var withdrawals=await All<Withdrawal>("WITHDRAWAL",ct);int count=0;
  foreach(var w in withdrawals.Where(w=>WithdrawalPending(w)&&!w.SlaEscalated&&w.DueAtUtc<clock.UtcNow)) {
   await Put(w.Id,w.BuyerId,"WITHDRAWAL",w with{SlaEscalated=true},ct);await Notify(w.BuyerId,"WITHDRAWAL_SLA_BREACHED",w.Id,ct);count++;
  }return new{escalated=count};
 }
 private async Task<object> CancelWithdrawal(Guid actor,JsonElement x,CancellationToken ct) {
  if(x.EnumerateObject().Count()!=1)throw new ArgumentException("Withdrawal cancel input.");
  var w=await Get<Withdrawal>(Id(x,"withdrawalId"),"WITHDRAWAL",ct);if(w.BuyerId!=actor)throw new CommerceForbidden();if(!WithdrawalPending(w))throw new CommerceConflict("WITHDRAWAL_STATE_INVALID");var wallet=await Wallet(actor,ct);await SetWallet(actor,checked(wallet.Wallet.BalanceRial+w.AmountRial),ct);Transfer(w.Id,"WITHDRAWAL_HOLD:"+w.Id,"BUYER_CASH:"+actor,w.AmountRial,"CASH");w=w with{State="CANCELLED"};await Put(w.Id,actor,"WITHDRAWAL",w,ct);return w;
 }
 // New identities and seller-submitted photos remain private support review requests.
 private async Task<object> SellerCatalogRequest(Guid actor,JsonElement x,CancellationToken ct){
  if(x.EnumerateObject().Count() is <4 or >5||x.EnumerateObject().Any(p=>p.Name is not("productId" or "name" or "details" or "photoBase64" or "categoryId")))throw new ArgumentException("Catalog request input.");
  var name=Text(x,"name",120);var details=Text(x,"details",500);
  if(name.Any(char.IsControl)||details.Any(char.IsControl))throw new ArgumentException("Catalog request text.");
  Guid? productId=x.GetProperty("productId").ValueKind==JsonValueKind.Null?null:Id(x,"productId");
  Guid? suggestedCategory=x.TryGetProperty("categoryId",out var rawCategory)&&rawCategory.ValueKind!=JsonValueKind.Null?Id(x,"categoryId"):null;
  if(suggestedCategory is Guid requested&&!await catalog.Categories.AnyAsync(c=>c.Id==requested&&c.State==PublicationStates.Published,ct))throw new CommerceMissing();
  if(productId is Guid pid){
   var p=await catalog.Products.AsNoTracking().SingleOrDefaultAsync(p=>p.Id==pid&&p.State==PublicationStates.Published&&p.Kind==CatalogProductKinds.Good&&p.Category.State==PublicationStates.Published,ct)??throw new CommerceMissing();
   name=p.Name;if(suggestedCategory.HasValue&&suggestedCategory!=p.CategoryId)throw new ArgumentException("Catalog category.");suggestedCategory=p.CategoryId;
  }
  var bytes=Convert.FromBase64String(Text(x,"photoBase64",55000));
  if(bytes.Length is <12 or >40000)throw new ArgumentException("Catalog photo size.");
  try{var decoded=CatalogImageDecodeValidator.Validate(bytes,new(640,640,640*640*4));if(decoded.Integrity.ContentType!="image/jpeg")throw new ArgumentException("Catalog photo format.");}catch(InvalidDataException){throw new ArgumentException("Invalid catalog photo.");}
  var evidence=new CommerceEvidence(Guid.NewGuid(),actor,"image/jpeg",Convert.ToBase64String(bytes),Convert.ToHexString(SHA256.HashData(bytes)),clock.UtcNow);
  await Put(evidence.Id,actor,"EVIDENCE",evidence,ct);
  var subject=productId==null?"درخواست افزودن کالا":"درخواست بررسی تصویر کالا";
  var ticket=new SupportTicket(Guid.NewGuid(),actor,subject,$"نام کالا: {name} | توضیحات: {details}"+(productId==null?"":" | شناسه کالا: "+productId),"OPEN",clock.UtcNow,null,CatalogEvidenceId:evidence.Id,CatalogProductId:productId,CatalogRequestedName:name,CatalogRequestedDetails:details,CatalogCategoryId:suggestedCategory,CatalogReviewState:"PENDING",OriginRole:"SELLER");
  await Put(ticket.Id,actor,"TICKET",ticket,ct);return ticket;
 }
 private async Task<object> OpenTicket(Guid actor,JsonElement x,CancellationToken ct,string? origin) {Guid? orderId=null;if(x.TryGetProperty("orderId",out var orderValue)&&orderValue.ValueKind!=JsonValueKind.Null){orderId=Id(x,"orderId");await BuyerOrderShippingAsync(actor,orderId.Value,ct);}
  if(origin is not(null or "BUYER" or "SELLER"))throw new ArgumentException("Ticket origin.");
  if(origin=="SELLER"){
   if(orderId is not null||!await roles.HasRoleAsync(actor,HanaRoles.Seller,ct)||!await sellers.SellerActivations.AnyAsync(a=>a.ApplicationAccountId==actor,ct))throw new CommerceForbidden();
  }
  var subject=Text(x,"subject",120);var message=Text(x,"message",2000);
  // A repeated opening for the same unresolved topic/order must not create another ticket.
  // Distinct issues remain independently reportable; follow-up is an explicit command.
  var candidates=await db.Documents.AsNoTracking().Where(d=>d.OwnerId==actor&&d.Kind=="TICKET"&&EF.Functions.JsonContains(d.Body,JsonSerializer.Serialize(new{Subject=subject}))).ToListAsync(ct);
  if(candidates.Select(d=>JsonSerializer.Deserialize<SupportTicket>(d.Body)!).Any(t=>t.OrderId==orderId&&!TicketResolved(t)))
   throw new CommerceConflict("TICKET_ALREADY_OPEN");
  var t=new SupportTicket(Guid.NewGuid(),actor,subject,message,"OPEN",clock.UtcNow,null,orderId,OriginRole:origin);await Put(t.Id,actor,"TICKET",t,ct);return t;}
 private async Task<object> ReplyTicket(Guid actor,JsonElement x,CancellationToken ct) {var t=await TicketForThread(actor,Id(x,"ticketId"),true,ct);
  if(t.OrderId is Guid linkedOrder)await BuyerOrderShippingAsync(t.AccountId,linkedOrder,ct);
  var reply=Text(x,"reply",2000);var confirmed=OptionalBoolean(x,"outcomeConfirmed")==true;
  if(TicketResolved(t))throw new CommerceConflict("TICKET_OUTCOME_ALREADY_RECORDED");
  if(x.TryGetProperty("expectedMessageCount",out _)&&Count(x,"expectedMessageCount",1,int.MaxValue)!=(t.ThreadMessageCount==0?LegacyTicketMessages(t).Count:t.ThreadMessageCount))throw new CommerceConflict("TICKET_THREAD_CHANGED");
  if(t.CatalogEvidenceId!=null&&confirmed)throw new CommerceConflict("CATALOG_REQUEST_REVIEW_REQUIRED");
  var nondelivery=OptionalBoolean(x,"confirmNondelivery")==true;
  if(nondelivery) {
   if(!confirmed||t.OrderId is not Guid orderId)throw new CommerceConflict("NONDELIVERY_REVIEW_REQUIRED");
   var evidence=Text(x,"evidenceReference",120);
   if(!System.Text.RegularExpressions.Regex.IsMatch(evidence,@"^[A-Za-z0-9._:-]{1,120}$"))
    throw new ArgumentException("Opaque evidence reference required.");
   await ConfirmNonDelivery(t,orderId,ct);
   t=t with{Resolution="NONDELIVERY_CONFIRMED"};
  } else if(x.TryGetProperty("evidenceReference",out _))throw new ArgumentException("Unexpected evidence.");
  t=await AppendTicketMessage(t,"SUPPORT",reply,ct);
  t=t with{State=confirmed?"RESOLVED":"ANSWERED",Reply=reply,OutcomeSmsQueuedAtUtc=confirmed?clock.UtcNow:t.OutcomeSmsQueuedAtUtc};
  await Put(t.Id,t.AccountId,"TICKET",t,ct);
  if(confirmed)QueueCustomerSmsIntent("SUPPORT_OUTCOME",t.Id,t.AccountId);return t;
 }
 // The support review can only use an authoritative *persisted* handoff.
 // No HTTP command in this pilot fabricates that handoff or a delivery payment.
 // The support evidence reference is audit metadata, not a financial amount.
 private async Task ConfirmNonDelivery(SupportTicket ticket,Guid orderId,CancellationToken ct) {
  var o=await Get<Order>(orderId,"ORDER",ct);
  if(o.BuyerId!=ticket.AccountId||o.FulfillmentMode!="DELIVERY"||o.HandoffAtUtc is null||o.HandoffAtUtc>clock.UtcNow||o.HandoffAtUtc<o.CreatedAtUtc||
     o.ReceivedAtUtc is not null||o.State is "COLLECTED" or "CANCELLED"||
     o.DeliveryResolution is not null||o.RefundState!="NONE"||
     o.Items.Any(i=>i.RefundedQuantity!=0))
   throw new CommerceConflict("NONDELIVERY_NOT_ELIGIBLE");
  if((await All<Settlement>("SETTLEMENT",ct)).Any(x=>x.OrderId==orderId))
   throw new CommerceConflict("SETTLEMENT_ALREADY_PREPARED");
  // Refund only a fully internal, provably posted purchase. External PSP/BNPL/
  // Kalabarg/provider reversals must be reconciled via their own adapters.
  if(o.CashPaidRial<0||o.CreditPaidRial<0||o.TotalRial<=0||
     (decimal)o.CashPaidRial+o.CreditPaidRial!=o.TotalRial||
     o.CreditPaidRial>0&&o.CreditGrantId is null)
   throw new CommerceConflict("NONDELIVERY_FUNDING_UNVERIFIED");
  var transfers=await db.Journal.AsNoTracking().Where(j=>j.ResourceId==orderId&&j.Event=="MONEY_TRANSFER").ToListAsync(ct);
  bool HasExact(string debit,string credit,long amount,string kind) {
   var matches=transfers.Select(j=>JsonSerializer.Deserialize<JsonElement>(j.Body))
     .Where(j=>j.GetProperty("debitAccount").GetString()==debit&&j.GetProperty("creditAccount").GetString()==credit&&
       j.GetProperty("fundKind").GetString()==kind&&j.GetProperty("currency").GetString()=="IRR").ToArray();
   return amount==0?matches.Length==0:matches.Length==1&&matches[0].GetProperty("amountRial").GetInt64()==amount;
  }
  if(transfers.Count!=(o.CashPaidRial>0?1:0)+(o.CreditPaidRial>0?1:0)||
     !HasExact("BUYER_CASH:"+o.BuyerId,"ORDER_CASH:"+o.Id,o.CashPaidRial,"CASH")||
     !HasExact(CreditLedgerAccounts.Grant(o.CreditGrantId,o.CreditFundKind),CreditLedgerAccounts.Order(o.Id,o.CreditFundKind),o.CreditPaidRial,CreditLedgerAccounts.Kind(o.CreditFundKind)))
   throw new CommerceConflict("NONDELIVERY_FUNDING_UNVERIFIED");
  await Refund(o,o.CashPaidRial,o.CreditPaidRial,ct);
  o=o with{DeliveryResolution="NONDELIVERY_CONFIRMED",RefundState="REFUNDED",Version=checked(o.Version+1)};
  await Put(o.Id,o.BuyerId,"ORDER",o,ct);
  await Notify(o.BuyerId,"NONDELIVERY_CONFIRMED",o.Id,ct);
  // No stock restoration: goods were handed to a courier and physical return is unverified.
 }
 private async Task<object> CreateOrganization(Guid actor,JsonElement x,CancellationToken ct) {
  await Admin(actor,ct);
  // All new organizations, including administrator-entered requests, now
  // require preliminary approval, representative documents and final review.
  throw new CommerceConflict("ORGANIZATION_ONBOARDING_REQUIRED");
 }
 private async Task<object> ClassifyOrganization(Guid actor,JsonElement x,CancellationToken ct) {
  await Admin(actor,ct);var current=await Get<CommerceOrganization>(Id(x,"organizationId"),"ORGANIZATION",ct);var type=Text(x,"cooperationType");
  if(type is not("SUPPORTIVE" or "COMMERCIAL" or "BOTH"))throw new ArgumentException("Organization type.");
  // Historical classifications and funding provenance require separate audited review, not a toggle.
  if(current.CooperationType!=null&&current.CooperationType!=type)throw new CommerceConflict("ORGANIZATION_TYPE_ALREADY_CLASSIFIED");
  if(type=="COMMERCIAL"&&(await All<CreditProgram>("PROGRAM",ct)).Any(p=>p.OrganizationId==current.Id))throw new CommerceConflict("ORGANIZATION_LEGACY_PROGRAM_REVIEW_REQUIRED");
  var owner=(await db.Documents.SingleAsync(d=>d.Id==current.Id,ct)).OwnerId;
  var changed=current with{CooperationType=type};await Put(changed.Id,owner,"ORGANIZATION",changed,ct);return changed;
 }
 private async Task<object> GrantMembership(Guid actor,JsonElement x,CancellationToken ct) {
  await Admin(actor,ct);if(x.EnumerateObject().Any(prop=>prop.Name is not("organizationId" or "accountId" or "role" or "memberGroup" or "enrollmentId" or "approvalReference")))throw new ArgumentException("Unexpected membership field.");var orgId=Id(x,"organizationId");var organization=await Get<CommerceOrganization>(orgId,"ORGANIZATION",ct);var account=Id(x,"accountId");if(!await identity.Accounts.AnyAsync(a=>a.Id==account,ct))throw new CommerceMissing();
  var role=Text(x,"role");if(role is not("MANAGER" or "BENEFICIARY"))throw new ArgumentException("Organization role.");
  var group=OptionalText(x,"memberGroup");
  if(role=="MANAGER"&&group!=null||role=="BENEFICIARY"&&group is not("EMPLOYEE" or "SUPPORT_RECIPIENT"))throw new ArgumentException("Member group.");
  if(group=="SUPPORT_RECIPIENT"&&organization.CooperationType is not("SUPPORTIVE" or "BOTH"))throw new CommerceConflict("ORGANIZATION_SUPPORT_NOT_AUTHORIZED");
  if(role=="MANAGER"&&!await identity.Accounts.AsNoTracking().AnyAsync(a=>a.Id==account&&a.PhoneVerifiedAtUtc!=null,ct))throw new CommerceConflict("MANAGER_PHONE_NOT_VERIFIED");var old=(await All<OrganizationMembership>("MEMBERSHIP",ct)).SingleOrDefault(m=>m.OrganizationId==orgId&&m.AccountId==account&&m.Role==role);
  if(old?.MemberGroup!=null&&old.MemberGroup!=group)throw new CommerceConflict("MEMBER_GROUP_ALREADY_CLASSIFIED");var entry=await EnrollmentForMembership(actor,orgId,account,role,group,x,ct);if(entry is not null&&old!=null)throw new CommerceConflict("ENROLLMENT_MEMBER_ALREADY_LINKED");var m=new OrganizationMembership(old?.Id??Guid.NewGuid(),orgId,account,role,group);await Put(m.Id,account,"MEMBERSHIP",m,ct);if(entry!=null)await UpdateEnrollmentMembership(entry,m,ct);return m;
 }
 private async Task<object> RevokeMembership(Guid actor,JsonElement x,CancellationToken ct) {
  await Admin(actor,ct);var m=await Get<OrganizationMembership>(Id(x,"membershipId"),"MEMBERSHIP",ct);await RevokeLinkedEnrollment(m,ct);m=m with{Role="REVOKED"};await Put(m.Id,m.AccountId,"MEMBERSHIP",m,ct);return m;
 }
 private async Task Notify(Guid receiver,string code,Guid resource,CancellationToken ct) {
  var n=new CommerceNotification(Guid.NewGuid(),receiver,code,resource,clock.UtcNow,false);await Put(n.Id,receiver,"NOTIFICATION",n,ct);
 }
 private async Task<object> MarkNotification(Guid actor,JsonElement x,CancellationToken ct) {
  var n=await Get<CommerceNotification>(Id(x,"notificationId"),"NOTIFICATION",ct);if(n.AccountId!=actor)throw new CommerceForbidden();n=n with{Read=true};await Put(n.Id,actor,"NOTIFICATION",n,ct);return n;
 }
 private async Task<object> SaveContent(Guid actor,JsonElement x,CancellationToken ct) {
  await Admin(actor,ct);var slug=Text(x,"slug",100);if(!System.Text.RegularExpressions.Regex.IsMatch(slug,"^[a-z0-9]+(?:-[a-z0-9]+)*$"))throw new ArgumentException("Slug.");
  var old=(await All<CommerceContent>("CONTENT",ct)).SingleOrDefault(c=>c.Slug==slug);
  if(Count(x,"expectedVersion",0,int.MaxValue)!=(old?.Version??0))throw new CommerceConflict("CONTENT_VERSION_CHANGED");
  var c=new CommerceContent(old?.Id??Guid.NewGuid(),slug,Text(x,"title",200),Text(x,"text",10000),false,checked((old?.Version??0)+1),old?.Published==true?old.Title:old?.LiveTitle,old?.Published==true?old.Text:old?.LiveText,old?.Published==true?old.Version:old?.LiveVersion);await Put(c.Id,Guid.Empty,"CONTENT",c,ct);return c;
 }
 private async Task<object> PublishContent(Guid actor,JsonElement x,CancellationToken ct) {
  await Admin(actor,ct);var c=await Get<CommerceContent>(Id(x,"contentId"),"CONTENT",ct);if(Count(x,"expectedVersion",1,int.MaxValue)!=c.Version)throw new CommerceConflict("CONTENT_VERSION_CHANGED");
  var published=x.GetProperty("published").GetBoolean();var next=checked(c.Version+1);c=c with{Published=published,Version=next,LiveTitle=published?c.Title:null,LiveText=published?c.Text:null,LiveVersion=published?(int?)next:null};await Put(c.Id,Guid.Empty,"CONTENT",c,ct);return c;
 }
 private async Task<Guid[]> ActiveSellers(CancellationToken ct) {
  var assigned=await identity.RoleAssignments.AsNoTracking()
   .Where(r=>r.Role==HanaRoles.Seller).Select(r=>r.AccountId).ToArrayAsync(ct);
  var suspended=await sellers.SellerSuspensions.AsNoTracking()
   .Where(x=>x.RestoredAtUtc==null).Select(x=>x.ApplicationAccountId).ToArrayAsync(ct);
  return await sellers.SellerActivations.AsNoTracking()
   .Where(s=>assigned.Contains(s.ApplicationAccountId)&&
    !suspended.Contains(s.ApplicationAccountId))
   .Select(s=>s.ApplicationAccountId).ToArrayAsync(ct);
 }
 public async Task<object> OrganizationDashboardAsync(Guid actor,CancellationToken ct=default) {
  if(!await identity.Accounts.AsNoTracking().AnyAsync(a=>a.Id==actor&&a.PhoneVerifiedAtUtc!=null,ct))throw new CommerceForbidden();
  // Read membership, programs and counts from one database snapshot. Each new
  // request resolves membership again; no authorization or tenant data cache.
  await using var tx=await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.RepeatableRead,ct);
  var ownMembershipRows=await db.Documents.AsNoTracking().Where(d=>d.Kind=="MEMBERSHIP"&&d.OwnerId==actor).ToListAsync(ct);
  static OrganizationMembership Membership(CommerceDocument row) {
   var member=JsonSerializer.Deserialize<OrganizationMembership>(row.Body);
   if(member==null||member.Id!=row.Id||member.AccountId!=row.OwnerId||
      member.OrganizationId==Guid.Empty||member.Role is not("MANAGER" or "BENEFICIARY" or "REVOKED"))
    throw new InvalidOperationException("Invalid organization membership.");
   return member;
  }
  var managed=ownMembershipRows.Select(Membership)
   .Where(m=>m.Role=="MANAGER").Select(m=>m.OrganizationId).Distinct().ToArray();
  if(managed.Length==0)throw new CommerceForbidden();
  var organizationRows=await db.Documents.AsNoTracking().Where(d=>d.Kind=="ORGANIZATION"&&managed.Contains(d.Id)).ToListAsync(ct);
  if(organizationRows.Count!=managed.Length)throw new InvalidOperationException("Organization membership references missing organization.");
  var organizations=organizationRows.Select(d=>{
   var organization=JsonSerializer.Deserialize<CommerceOrganization>(d.Body);
   if(organization==null||organization.Id!=d.Id)throw new InvalidOperationException("Invalid organization identity.");
   return organization;
  }).OrderBy(o=>o.Name,StringComparer.Ordinal).ThenBy(o=>o.Id).ToList();
  // Tenant filtering happens in PostgreSQL before materializing any program
  // or membership documents. Never load other tenants' rows for this view.
  var programs=new List<CreditProgram>();
  var memberships=new List<OrganizationMembership>();
  foreach(var organization in managed) {
   var selector=JsonSerializer.Serialize(new{OrganizationId=organization});
   var programRows=await db.Documents.AsNoTracking().Where(d=>d.Kind=="PROGRAM"&&EF.Functions.JsonContains(d.Body,selector)).ToListAsync(ct);
   foreach(var row in programRows) {
    var program=JsonSerializer.Deserialize<CreditProgram>(row.Body);
    if(program==null||program.Id!=row.Id||program.OrganizationId!=organization||
       program.FundedRial<0||program.UnallocatedRial<0||program.UnallocatedRial>program.FundedRial)
     throw new InvalidOperationException("Invalid organization program.");
    programs.Add(program);
   }
   var membershipRows=await db.Documents.AsNoTracking().Where(d=>d.Kind=="MEMBERSHIP"&&EF.Functions.JsonContains(d.Body,selector)).ToListAsync(ct);
   foreach(var row in membershipRows) {
    var member=Membership(row);
    if(member.OrganizationId!=organization)throw new InvalidOperationException("Invalid organization membership scope.");
    if(member.Role!="REVOKED")memberships.Add(member);
   }
  }
  if(memberships.GroupBy(m=>new{m.OrganizationId,m.AccountId,m.Role}).Any(group=>group.Count()>1))
   throw new InvalidOperationException("Duplicate active organization membership.");
  programs=programs.OrderBy(p=>p.ExpiresAtUtc).ThenBy(p=>p.Name,StringComparer.Ordinal).ThenBy(p=>p.Id).ToList();
  var enrollmentCounts=new Dictionary<Guid,(int Pending,int Linked,int Revoked)>();
  foreach(var org in managed){
   var records=db.Documents.AsNoTracking().Where(d=>d.Kind==EnrollmentKind&&d.OwnerId==org);
   enrollmentCounts[org]=(await records.CountAsync(d=>EF.Functions.JsonContains(d.Body,"{\"State\":\"PENDING_VERIFICATION\"}"),ct),await records.CountAsync(d=>EF.Functions.JsonContains(d.Body,"{\"State\":\"LINKED\"}"),ct),await records.CountAsync(d=>EF.Functions.JsonContains(d.Body,"{\"State\":\"REVOKED\"}"),ct));
  }
  var usage=new Dictionary<Guid,OrganizationProgramUsage?>();
  if(programs.Count<=1000)foreach(var program in programs)usage[program.Id]=await ReadOrganizationProgramUsage(program,ct);
  var orgCounts=await OrganizationSupportCounts(actor,managed,ct);var unreadNotifications=orgCounts.Unread;var openTickets=orgCounts.Open;
  var result=new {
   organizations=organizations.Select(o=>new {
    id=o.Id,name=o.Name,cooperationType=o.CooperationType,
    enrollmentPendingCount=enrollmentCounts[o.Id].Pending,enrollmentLinkedCount=enrollmentCounts[o.Id].Linked,enrollmentRevokedCount=enrollmentCounts[o.Id].Revoked,
    employeeCount=memberships.Count(m=>m.OrganizationId==o.Id&&m.Role=="BENEFICIARY"&&m.MemberGroup=="EMPLOYEE"),
    supportRecipientCount=memberships.Count(m=>m.OrganizationId==o.Id&&m.Role=="BENEFICIARY"&&m.MemberGroup=="SUPPORT_RECIPIENT"),
    managerCount=memberships.Count(m=>m.OrganizationId==o.Id&&m.Role=="MANAGER"),
    beneficiaryCount=memberships.Count(m=>m.OrganizationId==o.Id&&m.Role=="BENEFICIARY"),
    programCount=programs.Count(p=>p.OrganizationId==o.Id)
   }),
   programs=programs.Select(p=>new {
    id=p.Id,organizationId=p.OrganizationId!.Value,name=p.Name,programKind=p.ProgramKind??"SUPPORTIVE",fundingOrigin=p.FundingOrigin,allocationMode=p.AllocationMode,
    fundedRial=p.FundedRial,unallocatedRial=p.UnallocatedRial,usage=usage.GetValueOrDefault(p.Id),
    expiresAtUtc=p.ExpiresAtUtc,categoryCount=p.CategoryIds.Count
   }),
   unreadNotifications,openTickets
  };
  await tx.CommitAsync(ct);
  foreach(var organization in managed)await RequireOrganizationRosterManager(actor,organization,ct);
  return result;
 }
 public async Task<object> PublicOffers(Guid? productId,int page,CancellationToken ct) {
  if(page is <1 or >10000)throw new ArgumentException("Page.");var active=await AcceptingSellers(ct);
  var query=db.Documents.AsNoTracking().Where(d=>d.Kind=="OFFER"&&active.Contains(d.OwnerId)&&EF.Functions.JsonContains(d.Body,"{\"Published\":true}"));
  if(productId!=null){var selector=JsonSerializer.Serialize(new{ProductId=productId});query=query.Where(d=>EF.Functions.JsonContains(d.Body,selector));}
  // An offer can outlive publication of its catalog product. Public browse
  // must never keep exposing that stale commercial row after moderation.
  var candidateRows=await query.OrderBy(d=>d.Id).ToListAsync(ct);
  var candidates=candidateRows.Select(d=>JsonSerializer.Deserialize<Offer>(d.Body)!).ToList();
  var productIds=candidates.Select(o=>o.ProductId).Distinct().ToArray();
  var publishedProducts=await catalog.Products.AsNoTracking()
   .Where(p=>productIds.Contains(p.Id)&&p.State==PublicationStates.Published&&
    p.Kind==CatalogProductKinds.Good&&p.Category.State==PublicationStates.Published)
   .Select(p=>p.Id).ToArrayAsync(ct);
  var offers=candidates.Where(o=>publishedProducts.Contains(o.ProductId))
   .Skip((page-1)*20).Take(20).ToList();
  var sellerIds=offers.Select(o=>o.SellerId).Distinct().ToArray();
  var stores=await sellers.RegistrationDrafts.AsNoTracking().Where(s=>sellerIds.Contains(s.AccountId)).ToDictionaryAsync(s=>s.AccountId,s=>s.BusinessName??s.StoreName,ct);
  var prices=new Dictionary<Guid,QuoteItem>();
  foreach(var offer in offers.Where(o=>o.Stock>0)){
   var price=(await SpecialPrices([(offer,1,0)],ct)).Single();prices[offer.Id]=price;
  }
  return new{items=offers.Select(o=>new{o.Id,o.SellerId,o.ProductId,o.CategoryId,
   PriceRial=prices.GetValueOrDefault(o.Id)?.UnitPriceRial??o.PriceRial,o.Stock,o.Version,o.Published,
   HennaSpecialOffer=prices.GetValueOrDefault(o.Id)?.SpecialPlanVersionId!=null,
   RegularPriceRial=o.PriceRial,StoreName=stores[o.SellerId]}),page,pageSize=20};
 }
 public async Task<object> PublicServiceListings(Guid? productId,int page,CancellationToken ct) {
  if(page is <1 or >10000)throw new ArgumentException("Page.");
  var active=await AcceptingSellers(ct);
  var query=db.Documents.AsNoTracking()
   .Where(d=>d.Kind=="SERVICE_LISTING"&&active.Contains(d.OwnerId)&&
    EF.Functions.JsonContains(d.Body,"{\"Published\":true}"));
  if(productId!=null){
   var selector=JsonSerializer.Serialize(new{ProductId=productId});
   query=query.Where(d=>EF.Functions.JsonContains(d.Body,selector));
  }
  var candidateRows=await query.OrderBy(d=>d.Id).ToListAsync(ct);
  var candidates=candidateRows.Select(d=>JsonSerializer.Deserialize<ServiceListing>(d.Body)!).ToList();
  var productIds=candidates.Select(o=>o.ProductId).Distinct().ToArray();
  var publishedProducts=await catalog.Products.AsNoTracking()
   .Where(p=>productIds.Contains(p.Id)&&p.State==PublicationStates.Published&&
    p.Kind==CatalogProductKinds.Service&&p.Category.State==PublicationStates.Published)
   .Select(p=>p.Id).ToArrayAsync(ct);
  var listings=candidates.Where(o=>publishedProducts.Contains(o.ProductId))
   .Skip((page-1)*20).Take(20).ToList();
  var sellerIds=listings.Select(o=>o.SellerId).Distinct().ToArray();
  var stores=await sellers.RegistrationDrafts.AsNoTracking()
   .Where(x=>sellerIds.Contains(x.AccountId))
   .ToDictionaryAsync(x=>x.AccountId,x=>x.BusinessName??x.StoreName,ct);
  return new{items=listings.Select(o=>new{o.Id,o.SellerId,o.ProductId,o.CategoryId,
   o.PriceRial,o.AvailabilityNote,o.Version,o.Published,StoreName=stores[o.SellerId]}),
   page,pageSize=20};
 }
 public async Task<object> SellerReportAsync(Guid actor,CancellationToken ct=default) {
  await Seller(actor,ct);
  var orderRows=await db.Documents.AsNoTracking()
   .Where(d=>d.Kind=="ORDER"&&EF.Functions.JsonContains(d.Body,JsonSerializer.Serialize(new{SellerId=actor})))
   .ToListAsync(ct);
  var orders=orderRows.Select(d=>JsonSerializer.Deserialize<Order>(d.Body)!).ToList();
  var incidentRows=await db.Documents.AsNoTracking()
   .Where(d=>d.Kind=="INCIDENT"&&EF.Functions.JsonContains(d.Body,JsonSerializer.Serialize(new{SellerId=actor})))
   .ToListAsync(ct);
  var incidents=incidentRows.Select(d=>JsonSerializer.Deserialize<Incident>(d.Body)!).ToList();
  var settlementRows=await db.Documents.AsNoTracking()
   .Where(d=>d.Kind=="SETTLEMENT"&&d.OwnerId==actor).ToListAsync(ct);
  var settlements=settlementRows.Select(d=>JsonSerializer.Deserialize<Settlement>(d.Body)!).ToList();
  // Do not misclassify a malformed special obligation as bank-ready in the seller report.
  if(settlements.Any(x=>x.HennaSpecialDifferenceRial<0||x.HennaSpecialDifferenceRial>x.GrossRial||
      (x.HennaSpecialDifferenceRial>0&&x.State!="FINANCE_REVIEW_REQUIRED")))
   throw new CommerceConflict("HENNA_SPECIAL_SETTLEMENT_INCONSISTENT");
  var preparedOrderIds=settlements.Select(s=>s.OrderId).ToHashSet();
  var feeConfigured=await db.Documents.AsNoTracking().AnyAsync(d=>d.Kind=="FEE"&&d.OwnerId==Guid.Empty,ct);
  var now=clock.UtcNow;
  var waiting=orders.Where(o=>o.State=="COLLECTED"&&!preparedOrderIds.Contains(o.Id))
   .GroupBy(o=>SellerSettlementEligibility.Assess(o,incidents,feeConfigured,now))
   .ToDictionary(g=>g.Key,g=>g.Count());
  int Pending(string reason)=>waiting.GetValueOrDefault(reason);
  var active=orders.Where(o=>o.State!="CANCELLED").ToList();
  return new {
   orders=orders.Count,
   paid=orders.Count(o=>o.State=="PAID"),
   preparing=orders.Count(o=>o.State=="PREPARING"),
   readyForPickup=orders.Count(o=>o.State=="READY_FOR_PICKUP"),
   collected=orders.Count(o=>o.State=="COLLECTED"),
   cancelled=orders.Count(o=>o.State=="CANCELLED"),
   grossRial=active.Aggregate(0L,(total,o)=>checked(total+o.TotalRial)),
   openIncidents=incidents.Count(i=>i.State is "UNDER_REVIEW" or "AWAITING_RETURN"),
   incidentRefundRial=incidents.Aggregate(0L,(total,i)=>checked(total+i.RefundRial)),
   preparedSettlements=settlements.Count,
   settlementGrossRial=settlements.Aggregate(0L,(total,x)=>checked(total+x.GrossRial)),
   settlementRefundRial=settlements.Aggregate(0L,(total,x)=>checked(total+x.RefundRial)),
   settlementPenaltyRial=settlements.Aggregate(0L,(total,x)=>checked(total+x.PenaltyRial)),
   settlementFeeRial=settlements.Aggregate(0L,(total,x)=>checked(total+x.FixedFeeRial)),
   settlementNetRial=settlements.Aggregate(0L,(total,x)=>checked(total+x.NetRial)),
   financeReviewRequired=settlements.Count(x=>x.State=="FINANCE_REVIEW_REQUIRED"),
   hennaSpecialReviewRequired=settlements.Count(x=>x.HennaSpecialDifferenceRial>0&&x.State=="FINANCE_REVIEW_REQUIRED"),
   // The special contribution is already included in GrossRial. Do not add it twice.
   settlementHennaSpecialDifferenceRial=settlements.Aggregate(0L,(total,x)=>checked(total+x.HennaSpecialDifferenceRial)),
   hennaSpecialHeldPositiveNetRial=settlements.Where(x=>x.HennaSpecialDifferenceRial>0&&x.State=="FINANCE_REVIEW_REQUIRED"&&x.NetRial>0)
    .Aggregate(0L,(total,x)=>checked(total+x.NetRial)),
   settlementReadiness=new {
    awaitingIssueWindow=Pending(SellerSettlementEligibility.AwaitingIssueWindow),
    incidentHold=Pending(SellerSettlementEligibility.IncidentHold),
    awaitingDailyCycle=Pending(SellerSettlementEligibility.AwaitingDailyCycle),
    feeUnconfigured=Pending(SellerSettlementEligibility.FeeUnconfigured),
    awaitingPreparation=Pending(SellerSettlementEligibility.AwaitingPreparation),
    deliveryEvidenceMissing=Pending(SellerSettlementEligibility.DeliveryEvidenceMissing),
    receiptEvidenceMissing=Pending(SellerSettlementEligibility.ReceiptEvidenceMissing)
   }
  };
 }
 public async Task<object> IntegrityAsync(Guid actor,CancellationToken ct=default) {
  await Admin(actor,ct);
  var wallets=await All<CashWallet>("WALLET",ct);
  var credits=await All<CreditGrant>("CREDIT",ct);
  var programs=await All<CreditProgram>("PROGRAM",ct);
  var orders=await All<Order>("ORDER",ct);
  var incidents=await All<Incident>("INCIDENT",ct);
  var settlements=await All<Settlement>("SETTLEMENT",ct);
  var withdrawals=await All<Withdrawal>("WITHDRAWAL",ct);
  var evidence=await All<CommerceEvidence>("EVIDENCE",ct);
  var households=await All<CommerceHouseholdLink>("HOUSEHOLD",ct);
  var violations=new List<object>();
  var violationCount=0;
  void Bad(string code,string kind,Guid id) {
   violationCount++;
   if(violations.Count<200)violations.Add(new{code,resourceKind=kind,resourceId=id});
  }

  foreach(var wallet in wallets)
   if(wallet.BalanceRial<0)Bad("WALLET_NEGATIVE","WALLET",wallet.AccountId);

  var (sponsored,sponsoredEvents)=await SponsoredBnplRecords(ct);
  var sponsoredCommitted=sponsored.GroupBy(x=>x.ProgramId).ToDictionary(g=>g.Key,g=>g.Sum(r=>r.MaximumRial-HanaSponsoredBnpl.Project(r,sponsoredEvents.Where(e=>e.ReservationId==r.Id),clock.UtcNow).ReleasedRial));
  var programsById=programs.ToDictionary(x=>x.Id);
  foreach(var program in programs) {
   if(program.FundedRial<=0||program.UnallocatedRial<0||
      program.UnallocatedRial>program.FundedRial)
    Bad("PROGRAM_BALANCE_INVALID","PROGRAM",program.Id);
   var granted=credits.Where(x=>x.ProgramId==program.Id)
    .Aggregate(0m,(sum,x)=>sum+x.GrantedRial);
   if(granted+program.UnallocatedRial+sponsoredCommitted.GetValueOrDefault(program.Id)!=program.FundedRial)
    Bad("PROGRAM_ALLOCATION_MISMATCH","PROGRAM",program.Id);
  }
  var householdKeys=households
   .Select(x=>(x.AccountId,x.HouseholdKey)).ToHashSet();
  foreach(var credit in credits) {
   if(credit.GrantedRial<=0||credit.AvailableRial<0||
      credit.AvailableRial>credit.GrantedRial)
    Bad("CREDIT_BALANCE_INVALID","CREDIT",credit.Id);
   if(!programsById.TryGetValue(credit.ProgramId,out var program))
    Bad("CREDIT_PROGRAM_MISSING","CREDIT",credit.Id);
   else if((credit.FundKind=="WELFARE")!=(program.ProgramKind=="WELFARE")||credit.FundKind is not(null or "SUPPORT" or "WELFARE")||credit.FundKind=="WELFARE"&&credit.HouseholdKey!=null)
    Bad("CREDIT_FUND_KIND_INVALID","CREDIT",credit.Id);
   else if(credit.CategoryIds.Except(program.CategoryIds).Any())
    Bad("CREDIT_CATEGORY_OUTSIDE_PROGRAM","CREDIT",credit.Id);
   if(credit.HouseholdKey is Guid householdKey &&
      !householdKeys.Contains((credit.AccountId,householdKey)))
    Bad("CREDIT_HOUSEHOLD_LINK_MISSING","CREDIT",credit.Id);
  }

  var ordersById=orders.ToDictionary(x=>x.Id);
  foreach(var order in orders) {
   decimal itemTotal=0,cash=0,credit=0;
   foreach(var item in order.Items) {
    if(item.Quantity<=0||item.UnitPriceRial<=0||
       item.RefundedQuantity<0||item.RefundedQuantity>item.Quantity||
       item.CashRial<0||item.CreditRial<0) {
     Bad("ORDER_ITEM_INVALID","ORDER",order.Id);continue;
    }
    var line=(decimal)item.UnitPriceRial*item.Quantity;
    itemTotal+=line;cash+=item.CashRial;credit+=item.CreditRial;
    if((decimal)item.CashRial+item.CreditRial!=line)
     Bad("ORDER_ITEM_FUNDING_MISMATCH","ORDER",order.Id);
   }
   if(order.TotalRial<0||order.CashPaidRial<0||order.CreditPaidRial<0||
      itemTotal!=order.TotalRial||
      (decimal)order.CashPaidRial+order.CreditPaidRial!=order.TotalRial||
      cash!=order.CashPaidRial||credit!=order.CreditPaidRial)
    Bad("ORDER_TOTAL_MISMATCH","ORDER",order.Id);
  }

  var evidenceById=evidence.ToDictionary(x=>x.Id);
  foreach(var incident in incidents) {
   if(!ordersById.TryGetValue(incident.OrderId,out var order)) {
    Bad("INCIDENT_ORDER_MISSING","INCIDENT",incident.Id);continue;
   }
   var matchingItems=order.Items.Where(x=>x.Id==incident.OrderItemId).ToList();
   var item=matchingItems.FirstOrDefault();
   if(matchingItems.Count>1)Bad("ORDER_ITEM_ID_DUPLICATE","ORDER",order.Id);
   if(item is null)Bad("INCIDENT_ITEM_MISSING","INCIDENT",incident.Id);
   else if(incident.Quantity<=0||incident.Quantity>item.Quantity||
      incident.RefundRial<0||
      incident.RefundRial>(decimal)item.UnitPriceRial*incident.Quantity)
    Bad("INCIDENT_AMOUNT_INVALID","INCIDENT",incident.Id);
   if(order.BuyerId!=incident.BuyerId||order.SellerId!=incident.SellerId)
    Bad("INCIDENT_PARTY_MISMATCH","INCIDENT",incident.Id);
   if(!Guid.TryParse(incident.EvidenceReference,out var evidenceId)||
      !evidenceById.TryGetValue(evidenceId,out var proof)||
      proof.AccountId!=incident.BuyerId)
    Bad("INCIDENT_EVIDENCE_INVALID","INCIDENT",incident.Id);
  }

  foreach(var group in settlements.GroupBy(x=>x.OrderId))
   if(group.Count()>1)
    foreach(var duplicate in group)Bad("SETTLEMENT_DUPLICATE_ORDER","SETTLEMENT",duplicate.Id);
  foreach(var settlement in settlements) {
   if(!ordersById.TryGetValue(settlement.OrderId,out var order)) {
    Bad("SETTLEMENT_ORDER_MISSING","SETTLEMENT",settlement.Id);continue;
   }
   var cases=incidents.Where(x=>x.OrderId==order.Id).ToList();
   var refund=cases.Aggregate(0m,(sum,x)=>sum+x.RefundRial);
   var penalty=cases.Where(x=>x.PenaltyApplied)
    .Aggregate(0m,(sum,x)=>sum+x.RefundRial);
   var net=(decimal)settlement.GrossRial-settlement.RefundRial-
    settlement.PenaltyRial-settlement.FixedFeeRial;
   var reservedSpecial=await SpecialReservationsForOrder(order.Id,ct);
   var specialTotal=reservedSpecial.Sum(r=>(decimal)r.AmountRial);
   var payableCount=0;
   foreach(var reservation in reservedSpecial){
    var payable=await db.Documents.AsNoTracking().SingleOrDefaultAsync(d=>d.Kind==HennaSpecialOfferContract.PayableKind&&d.OwnerId==reservation.Id,ct);
    var payableEvidence=payable==null?null:JsonSerializer.Deserialize<HennaSpecialOfferPayable>(payable.Body);
    if(payableEvidence!=null&&payableEvidence.OrderId==order.Id&&payableEvidence.ReservationId==reservation.Id&&payableEvidence.SellerId==order.SellerId&&payableEvidence.AmountRial==reservation.AmountRial)payableCount++;
   }
   if(settlement.SellerId!=order.SellerId||settlement.HennaSpecialDifferenceRial!=specialTotal||payableCount!=reservedSpecial.Length||
      settlement.GrossRial!=(decimal)order.TotalRial+specialTotal||
      settlement.RefundRial!=refund||settlement.PenaltyRial!=penalty||
      settlement.FixedFeeRial<0||settlement.NetRial!=net||
      settlement.State!=(settlement.NetRial<0||specialTotal>0
       ?"FINANCE_REVIEW_REQUIRED":"READY_FOR_BANK_TRANSFER"))
    Bad("SETTLEMENT_FORMULA_MISMATCH","SETTLEMENT",settlement.Id);
  }

  foreach(var withdrawal in withdrawals)
   if(withdrawal.AmountRial<=0||withdrawal.DueAtUtc<withdrawal.RequestedAtUtc||
      withdrawal.State=="FINANCE_REVIEW_PENDING"&&(withdrawal.VerifiedDestinationId==null||withdrawal.VerifiedDestinationId==Guid.Empty||
       withdrawal.IbanLastFour==null||withdrawal.IbanLastFour.Length!=4||withdrawal.IbanLastFour.Any(c=>c<'0'||c>'9')||
       withdrawal.OwnershipVerifiedAtUtc==null||withdrawal.OwnershipVerifiedAtUtc>withdrawal.RequestedAtUtc||
       !Guid.TryParse(withdrawal.IbanVerificationRequestReference,out var proofId)||proofId==Guid.Empty))
    Bad("WITHDRAWAL_INVALID","WITHDRAWAL",withdrawal.Id);

  var catalogEvidence=(await All<SupportTicket>("TICKET",ct)).Where(t=>t.CatalogEvidenceId!=null).Select(t=>t.CatalogEvidenceId!.Value).ToHashSet();
  var oldOrphanEvidence=evidence.Where(proof=>
   proof.CreatedAtUtc<clock.UtcNow.AddHours(-2)&&
   !incidents.Any(i=>i.EvidenceReference==proof.Id.ToString())&&!catalogEvidence.Contains(proof.Id)).ToList();
  foreach(var proof in oldOrphanEvidence)
   Bad("ORPHAN_EVIDENCE_STALE","EVIDENCE",proof.Id);

  return new{
   healthy=violationCount==0,
   checkedAtUtc=clock.UtcNow,
   violationCount,
   truncated=violationCount>violations.Count,
   violations,
   counts=new{
    wallets=wallets.Count,credits=credits.Count,programs=programs.Count,
    orders=orders.Count,incidents=incidents.Count,settlements=settlements.Count,
    withdrawals=withdrawals.Count,evidence=evidence.Count
   }
  };
 }
 private async Task<object> PublishMonthlyReport(Guid actor,JsonElement x,CancellationToken ct) {
  await Permission(actor,"FINANCE",ct);var year=Count(x,"year",1300,1500);var month=Count(x,"month",1,12);
  var (start,end)=BuyerImpactReporting.Period(year,month);
  if(clock.UtcNow<end)throw new CommerceConflict("REPORT_MONTH_NOT_CLOSED");
  var reports=await All<MonthlyImpactReport>("MONTHLY_IMPACT_REPORT",ct);
  if(reports.Any(r=>r.PersianYear==year&&r.PersianMonth==month))throw new CommerceConflict("REPORT_ALREADY_PUBLISHED");
  // Existing aggregate storage is a bounded pilot. Refuse rather than publish a
  // silently truncated monthly total when a scalable aggregate is needed.
  var orderRows=await db.Documents.AsNoTracking().Where(d=>d.Kind=="ORDER").OrderBy(d=>d.Id).Take(10001).ToListAsync(ct);
  if(orderRows.Count>10000)throw new CommerceConflict("REPORT_VOLUME_REQUIRES_AGGREGATION");
  var orders=orderRows.Select(d=>JsonSerializer.Deserialize<Order>(d.Body)!).Where(o=>o.State=="COLLECTED"&&o.ReceivedAtUtc>=start&&o.ReceivedAtUtc<end).ToArray();
  var grantIds=orders.Where(o=>o.CreditGrantId.HasValue).Select(o=>o.CreditGrantId!.Value).Distinct().ToArray();
  var rows=await db.Documents.AsNoTracking().Where(d=>d.Kind=="CREDIT"&&grantIds.Contains(d.Id)).ToListAsync(ct);
  var grants=rows.Select(d=>JsonSerializer.Deserialize<CreditGrant>(d.Body)!).ToDictionary(g=>g.Id);
  var report=BuyerImpactReporting.Build(Guid.NewGuid(),year,month,clock.UtcNow,orders,grants,actor);
  await Put(report.Id,Guid.Empty,"MONTHLY_IMPACT_REPORT",report,ct);
  QueueCustomerSmsIntent("MONTHLY_REPORT_PUBLISHED",report.Id,null);
  return report;
 }
 public async Task<object> PublicMonthlyReports(CancellationToken ct) {
  var rows=await db.Documents.AsNoTracking().Where(d=>d.Kind=="MONTHLY_IMPACT_REPORT"&&d.OwnerId==Guid.Empty).ToListAsync(ct);
  var items=rows.Select(d=>JsonSerializer.Deserialize<MonthlyImpactReport>(d.Body)!).OrderByDescending(r=>r.PersianYear).ThenByDescending(r=>r.PersianMonth).Take(12)
   .Select(r=>new{r.Id,r.PersianYear,r.PersianMonth,r.StartUtc,r.EndUtc,r.PublishedAtUtc,r.CompletedOrders,r.NetPurchasesRial,r.SupportFundedOrders,r.SupportSpentRial,r.VerifiedHouseholds}).ToArray();
  return new{items};
 }
 public async Task<CommerceContent?> PublicContent(string slug,CancellationToken ct) {
  if(slug.Length>100)return null;
  var rows=await db.Documents.AsNoTracking().Where(d=>d.Kind=="CONTENT"&&EF.Functions.JsonContains(d.Body,JsonSerializer.Serialize(new{Slug=slug}))).Take(2).ToListAsync(ct);
  if(rows.Count!=1)return null;var c=JsonSerializer.Deserialize<CommerceContent>(rows[0].Body);if(c is null||c.Id!=rows[0].Id||c.Slug!=slug)return null;
  if(c.Published)return new(c.Id,c.Slug,c.Title,c.Text,true,c.Version);
  return c.LiveVersion is int v&&c.LiveTitle is not null&&c.LiveText is not null?new(c.Id,c.Slug,c.LiveTitle,c.LiveText,true,v):null;
 }
 public async Task<object> ReadAsync(Guid actor,string kind,Guid? id,int page,CancellationToken ct=default,string? view=null) {
  if(page is <1 or >10000)throw new ArgumentException("Page.");
  if(kind=="AUDIT") {
   await Admin(actor,ct);return new{items=await db.Journal.AsNoTracking().OrderByDescending(j=>j.CreatedAtUtc).ThenBy(j=>j.Id).Skip((page-1)*20).Take(20).Select(j=>new{j.Id,j.ActorId,j.CommandId,j.ResourceId,j.Event,j.CreatedAtUtc}).ToListAsync(ct),page};
  }
  if(kind=="SUMMARY") {
   await Admin(actor,ct);var orders=await All<Order>("ORDER",ct);var cases=await All<Incident>("INCIDENT",ct);var settlements=await All<Settlement>("SETTLEMENT",ct);
   return new{orders=orders.Count,cancelled=orders.Count(o=>o.State=="CANCELLED"),collected=orders.Count(o=>o.State=="COLLECTED"),openIncidents=cases.Count(i=>i.State is "UNDER_REVIEW" or "AWAITING_RETURN"),preparedSettlements=settlements.Count,grossRial=orders.Where(o=>o.State!="CANCELLED").Aggregate(0L,(n,o)=>checked(n+o.TotalRial))};
  }
  if(kind==SellerDailyPayoutEngine.Kind) {
   if(view=="SELLER")await Seller(actor,ct);else await Permission(actor,"FINANCE",ct);
   await using var payoutTx=await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.RepeatableRead,ct);
   var payoutQuery=db.Documents.AsNoTracking().Where(d=>d.Kind==SellerDailyPayoutEngine.Kind);
   if(view=="SELLER")payoutQuery=payoutQuery.Where(d=>d.OwnerId==actor);
   if(id is not null)payoutQuery=payoutQuery.Where(d=>d.Id==id);
   var payoutRows=await payoutQuery.OrderBy(d=>d.Id).Skip(id is null?(page-1)*20:0).Take(id is null?20:1).ToListAsync(ct);
   if(id is not null&&payoutRows.Count==0)throw new CommerceMissing();
   var projections=new List<SellerDailyPayout>();
   foreach(var row in payoutRows)projections.Add(await ProjectSellerPayoutAsync(row,ct));
   await payoutTx.CommitAsync(ct);
   if(view=="SELLER")await Seller(actor,ct);else await Permission(actor,"FINANCE",ct);
   if(view=="SELLER")return new{items=projections.Select(p=>JsonSerializer.SerializeToElement(p)).ToArray(),page,pageSize=20};
   var sellerIds=projections.Select(p=>p.SellerId).Distinct().ToArray();
   var names=await sellers.RegistrationDrafts.AsNoTracking().Where(d=>sellerIds.Contains(d.AccountId))
     .Select(d=>new{d.AccountId,Name=d.BusinessName??d.StoreName}).ToListAsync(ct);
   var named=projections.Select(p=>{
     var name=names.SingleOrDefault(n=>n.AccountId==p.SellerId)?.Name;
     var node=JsonSerializer.SerializeToNode(p)!.AsObject();
     node["SellerName"]=string.IsNullOrWhiteSpace(name)?null:name;
     return JsonSerializer.SerializeToElement(node);
   }).ToArray();
   await Permission(actor,"FINANCE",ct);
   return new{items=named,page,pageSize=20};
  }
  if(kind==SellerSettlementCycleEvidence.CycleKind) {
   await Permission(actor,"FINANCE",ct);
   var cycleRows=await All<SellerSettlementCycle>(kind,ct);
   var items=cycleRows.Where(c=>id is null||c.Id==id).OrderByDescending(c=>c.BusinessDate).Skip(id is null?(page-1)*20:0).Take(id is null?20:1).ToArray();
   if(id is not null&&items.Length==0)throw new CommerceMissing();
   return new{items,page,pageSize=20};
  }
  if(kind=="INTEGRITY")return await IntegrityAsync(actor,ct);
  var allowed=new[]{"OFFER","SERVICE_LISTING","MONO_PACKAGING_PROFILE","CART","ADDRESS","QUOTE","ORDER","WALLET","CREDIT","PROGRAM","INCIDENT","SETTLEMENT","WITHDRAWAL","TICKET","NOTIFICATION","CONTENT","ORGANIZATION","MEMBERSHIP","PERMISSION","FEE_VERSION","HOUSEHOLD","SUBSTITUTION_GROUP","MONTHLY_IMPACT_REPORT"};if(!allowed.Contains(kind))throw new ArgumentException("Resource kind.");
  if(view=="SUPPORT")await Permission(actor,"SUPPORT",ct);
  var admin=await roles.HasRoleAsync(actor,HanaRoles.Admin,ct);
  var supportAccess=new[]{"ORDER","INCIDENT","TICKET"}.Contains(kind)&&await HasPermission(actor,"SUPPORT",ct);
  var financeAccess=new[]{"PROGRAM","CREDIT","SETTLEMENT","WITHDRAWAL","FEE_VERSION"}.Contains(kind)&&await HasPermission(actor,"FINANCE",ct);
  admin=admin||supportAccess||financeAccess;
  var query=db.Documents.AsNoTracking().Where(d=>d.Kind==kind);
  if(kind is "OFFER" or "SERVICE_LISTING") {var active=view=="SELLER"||admin?await ActiveSellers(ct):await AcceptingSellers(ct);query=query.Where(d=>active.Contains(d.OwnerId)&&EF.Functions.JsonContains(d.Body,"{\"Published\":true}"));}
  if(id!=null)query=query.Where(d=>d.Id==id);
  if(view=="BUYER")query=query.Where(d=>d.OwnerId==actor);
  if(kind=="CREDIT"&&(view=="BUYER"||!admin)) {
   var creditRows=await query.Where(d=>d.OwnerId==actor).ToListAsync(ct);
   var verifiedIds=new List<Guid>();
   foreach(var creditRow in creditRows) {var grant=JsonSerializer.Deserialize<CreditGrant>(creditRow.Body)!;if(await IsBuyerCreditEligible(actor,grant,ct))verifiedIds.Add(creditRow.Id);}
   query=query.Where(d=>verifiedIds.Contains(d.Id));
  }
  if(view=="SELLER") {await Seller(actor,ct);query=kind is "ORDER" or "INCIDENT"?query.Where(d=>EF.Functions.JsonContains(d.Body,JsonSerializer.Serialize(new{SellerId=actor}))):query.Where(d=>d.OwnerId==actor);}
  var sellerAccess=await roles.HasRoleAsync(actor,HanaRoles.Seller,ct)&&
   await sellers.SellerActivations.AnyAsync(s=>s.ApplicationAccountId==actor,ct)&&
   !await sellers.SellerSuspensions.AnyAsync(s=>s.ApplicationAccountId==actor&&s.RestoredAtUtc==null,ct);
  var memberships=await db.Documents.AsNoTracking().Where(d=>d.Kind=="MEMBERSHIP"&&d.OwnerId==actor).ToListAsync(ct);
  var verified=await identity.Accounts.AsNoTracking().AnyAsync(a=>a.Id==actor&&a.PhoneVerifiedAtUtc!=null,ct);
  var organizations=memberships.Select(d=>JsonSerializer.Deserialize<OrganizationMembership>(d.Body)!).Where(m=>verified&&m.Role=="MANAGER").Select(m=>m.OrganizationId).ToArray();
  if(!admin&&kind!="OFFER") {
   if(kind=="ORDER"||kind=="INCIDENT")query=query.Where(d=>d.OwnerId==actor||sellerAccess&&EF.Functions.JsonContains(d.Body,JsonSerializer.Serialize(new{SellerId=actor})));
   else if(kind=="ORGANIZATION")query=query.Where(d=>d.OwnerId==actor||organizations.Contains(d.Id));
   else if(kind=="PROGRAM") {
    var scoped=query.Where(d=>d.OwnerId==actor);
    foreach(var organization in organizations) {var selector=JsonSerializer.Serialize(new{OrganizationId=organization});scoped=scoped.Union(query.Where(d=>EF.Functions.JsonContains(d.Body,selector)));}
    query=scoped;
   }
   else query=query.Where(d=>d.OwnerId==actor);
  }
  var rows=await query.OrderBy(d=>d.Id).Skip(id==null?(page-1)*20:0).Take(id==null?20:1).ToListAsync(ct);
  var result=new List<JsonElement>();foreach(var d in rows){var body=JsonSerializer.Deserialize<JsonElement>(d.Body);
   bool visible=admin||kind=="PROGRAM"&&organizations.Contains(body.GetProperty("OrganizationId").ValueKind==JsonValueKind.Null?Guid.Empty:body.GetProperty("OrganizationId").GetGuid())||kind=="ORGANIZATION"&&organizations.Contains(d.Id)||d.OwnerId==actor||kind is "OFFER" or "SERVICE_LISTING"||sellerAccess&&kind=="ORDER"&&body.GetProperty("SellerId").GetGuid()==actor||sellerAccess&&kind=="INCIDENT"&&body.GetProperty("SellerId").GetGuid()==actor;
   if(visible)result.Add(body);
  }
  if(id!=null&&result.Count==0)throw new CommerceMissing();return new{items=result,page,pageSize=20};
 }
}
