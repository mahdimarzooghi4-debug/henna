using System.Text.Json;
using Hana.Infrastructure.Commerce;
using Hana.Infrastructure.Identity;
using Hana.Infrastructure.External;
using Microsoft.EntityFrameworkCore;
namespace Hana.Api;
internal static class CommerceEndpoints
{
 internal static void MapCommerce(this WebApplication app,bool configured) {
 app.MapPost("/api/v1/cooperation-requests",async(JsonElement input,HttpContext http,IServiceProvider services,CancellationToken ct)=>{
  http.Response.Headers.CacheControl="no-store";
  if(!http.Request.IsHttps&&!app.Environment.IsDevelopment())return Results.StatusCode(503);
  if(!configured)return Results.StatusCode(503);
  if(!Guid.TryParse(http.Request.Headers["Idempotency-Key"].ToString(),out var key)||key==Guid.Empty)return Results.BadRequest();
  try{await services.GetRequiredService<CommerceService>().SubmitOrganizationLeadAsync(key,input,ct);
   return Results.Accepted(value:new{accepted=true});}
  catch(CommerceConflict e){return e.Message=="LEAD_RATE_LIMITED"?Results.StatusCode(429):Results.Conflict();}
  catch(Exception e)when(e is ArgumentException or FormatException or InvalidOperationException or OverflowException){return Results.BadRequest();}
  catch(Exception)when(!ct.IsCancellationRequested){return Results.StatusCode(503);}
 }).WithMetadata(new Microsoft.AspNetCore.Mvc.RequestSizeLimitAttribute(4096));
 app.MapGet("/api/v1/social/reports",async(HttpContext http,IServiceProvider services,CancellationToken ct)=>{
  http.Response.Headers.CacheControl="no-store";if(!configured)return Results.StatusCode(503);
  try{return Results.Ok(JsonSerializer.SerializeToElement(await services.GetRequiredService<CommerceService>().PublicMonthlyReports(ct)));}
  catch(Exception)when(!ct.IsCancellationRequested){return Results.StatusCode(503);}
 });
 app.MapGet("/api/v1/content/{slug}",async(string slug,HttpContext http,IServiceProvider services,CancellationToken ct)=>{
  http.Response.Headers.CacheControl="no-store";if(!configured)return Results.StatusCode(503);
  try {var content=await services.GetRequiredService<CommerceService>().PublicContent(slug,ct);return content==null?Results.NotFound():Results.Ok(content);}catch(Exception)when(!ct.IsCancellationRequested){return Results.StatusCode(503);}
 });
 app.MapGet("/api/v1/service-listings",async(Guid? productId,int? page,HttpContext http,IServiceProvider services,CancellationToken ct)=>{
  http.Response.Headers.CacheControl="no-store";if(!configured)return Results.StatusCode(503);
  try{return Results.Ok(await services.GetRequiredService<CommerceService>().PublicServiceListings(productId,page??1,ct));}
  catch(ArgumentException){return Results.BadRequest();}catch(Exception)when(!ct.IsCancellationRequested){return Results.StatusCode(503);}
 });
 app.MapGet("/api/v1/offers",async(Guid? productId,int? page,HttpContext http,IServiceProvider services,CancellationToken ct)=>{
  http.Response.Headers.CacheControl="no-store";if(!configured)return Results.StatusCode(503);
  try{return Results.Ok(await services.GetRequiredService<CommerceService>().PublicOffers(productId,page??1,ct));}
  catch(ArgumentException){return Results.BadRequest();}catch(Exception)when(!ct.IsCancellationRequested){return Results.StatusCode(503);}
 });
 var group=app.MapGroup("/api/v1/commerce").WithTags("Commerce");
 Func<EndpointFilterInvocationContext,EndpointFilterDelegate,ValueTask<object?>> guard=async(context,next)=>{
 var http=context.HttpContext;http.Response.Headers.CacheControl="no-store";
 if(!http.Request.IsHttps&&!app.Environment.IsDevelopment())return Results.StatusCode(503);
 var header=http.Request.Headers.Authorization.ToString();if(!header.StartsWith("Bearer ",StringComparison.OrdinalIgnoreCase)||!SessionTokenCodec.TryComputeDigest(header[7..],out _))return Results.Unauthorized();
 if(!configured)return Results.StatusCode(503);
 try {var actor=await http.RequestServices.GetRequiredService<AuthSessionService>().ResolveAccountAsync(header[7..],http.RequestAborted);if(actor==null)return Results.Unauthorized();
  if(http.Request.Headers.TryGetValue("X-Hana-Expected-Actor",out var expectedActor)&&
     (!Guid.TryParse(expectedActor.ToString(),out var wanted)||wanted!=actor.Value))return Results.Conflict();
  http.Items["CommerceActor"]=actor.Value;return await next(context);}
 catch(CommerceForbidden){return Results.StatusCode(403);}catch(CommerceMissing){return Results.NotFound();}
 catch(CommerceConflict e){return e.Message=="COMMAND_RATE_LIMITED"?Results.Json(new{error=e.Message},statusCode:429):Results.Conflict(new{error=e.Message});}
 catch(Exception e) when(e is ArgumentException or InvalidOperationException or KeyNotFoundException or FormatException or OverflowException){return Results.BadRequest(new{error="INVALID_COMMERCE_INPUT"});}
 catch(DbUpdateConcurrencyException){return Results.Conflict(new{error="RESOURCE_CHANGED"});}
 catch(Exception) when(!http.RequestAborted.IsCancellationRequested){return Results.StatusCode(503);}
 };
 group.AddEndpointFilter(guard);
 group.MapPost("/commands/{action}",async(string action,JsonElement input,HttpContext http,IServiceProvider services,CancellationToken ct)=>{
 if(!Guid.TryParse(http.Request.Headers["Idempotency-Key"].ToString(),out var key)||key==Guid.Empty)return Results.BadRequest(new{error="IDEMPOTENCY_KEY_REQUIRED"});
 return Results.Ok(await services.GetRequiredService<CommerceService>().ExecuteAsync((Guid)http.Items["CommerceActor"]!,key,action,input,ct));
 }).WithMetadata(new Microsoft.AspNetCore.Mvc.RequestSizeLimitAttribute(65536));
 group.MapGet("/resources/{kind}",async(string kind,Guid? id,int? page,HttpContext http,IServiceProvider services,CancellationToken ct)=>Results.Ok(await services.GetRequiredService<CommerceService>().ReadAsync((Guid)http.Items["CommerceActor"]!,kind,id,page??1,ct)));
 var rest=app.MapGroup("/api/v1").WithTags("InternalCommerce").WithMetadata(new Microsoft.AspNetCore.Mvc.RequestSizeLimitAttribute(65536));rest.AddEndpointFilter(guard);
 async Task<IResult> SendCommand(HttpContext http,IServiceProvider services,string action,JsonElement input,CancellationToken ct,string? ticketOrigin=null) {
  if(!Guid.TryParse(http.Request.Headers["Idempotency-Key"].ToString(),out var key)||key==Guid.Empty)return Results.BadRequest(new{error="IDEMPOTENCY_KEY_REQUIRED"});
  return Results.Ok(await services.GetRequiredService<CommerceService>().ExecuteAsync((Guid)http.Items["CommerceActor"]!,key,action,input,ct,ticketOrigin));
 }
 foreach(var (path,action) in new (string,string)[]{
  ("/carts/current/items","SET_CART_ITEM"),("/carts/current/substitution","REPLACE_CART_ITEM"),("/carts/current/select-store","SELECT_COMPARISON_SELLER"),("/quotes","CREATE_QUOTE"),("/orders","PLACE_ORDER"),
  ("/me/addresses","SAVE_ADDRESS"),("/me/addresses/default","SET_DEFAULT_ADDRESS"),("/me/addresses/remove","DELETE_ADDRESS"),("/seller/availability","SET_SELLER_AVAILABILITY"),("/seller/bnpl-contracts","ACCEPT_BNPL_SELLER_POLICY"),("/seller/offers","SAVE_OFFER"),("/seller/catalog-requests","SELLER_CATALOG_REQUEST"),("/seller/service-listings","SAVE_SERVICE_LISTING"),("/seller/mono-packaging-profiles","SAVE_MONO_PACKAGING_PROFILE"),("/me/withdrawals","REQUEST_WITHDRAWAL"),
  ("/me/profile","SAVE_BUYER_NAME"),("/me/company","SAVE_BUYER_COMPANY"),("/me/evidence","SAVE_EVIDENCE"),("/support/tickets","OPEN_TICKET")}) {
   var commandAction=action;
   rest.MapPost(path,(JsonElement input,HttpContext http,IServiceProvider services,CancellationToken ct)=>SendCommand(http,services,commandAction,input,ct));
 }
 // The same command body/action/key preserve receipt replay across old
 // and new clients; the authenticated route supplies origin metadata only.
 rest.MapPost("/me/tickets",(JsonElement input,HttpContext http,IServiceProvider services,CancellationToken ct)=>SendCommand(http,services,"OPEN_TICKET",input,ct,"BUYER"));
 rest.MapPost("/seller/tickets",(JsonElement input,HttpContext http,IServiceProvider services,CancellationToken ct)=>SendCommand(http,services,"OPEN_TICKET",input,ct,"SELLER"));
 foreach(var (path,action,keyName) in new (string,string,string)[]{
  ("/orders/{id:guid}/cancel","CANCEL_ORDER","orderId"),("/orders/{id:guid}/pickup-confirmation","CONFIRM_PICKUP","orderId"),
  ("/seller/orders/{id:guid}/state","SELLER_ORDER_STATE","orderId"),("/orders/{id:guid}/incidents","REPORT_INCIDENT","orderId"),
  ("/support/incidents/{id:guid}/decision","DECIDE_INCIDENT","incidentId"),("/seller/item-returns/{id:guid}/contact","RETURN_CONTACT","incidentId"),
  ("/seller/item-returns/{id:guid}/visit","RETURN_VISIT","incidentId"),("/seller/item-returns/{id:guid}/replacement","RECORD_QUALITY_REPLACEMENT","incidentId"),("/item-returns/{id:guid}/confirm-collection","CONFIRM_RETURN","incidentId"),
  ("/support/item-returns/{id:guid}/unavailability-decision","VERIFY_UNAVAILABILITY","incidentId"),
  ("/me/withdrawals/{id:guid}/cancel","CANCEL_WITHDRAWAL","withdrawalId"),("/me/notifications/{id:guid}/read","READ_NOTIFICATION","notificationId"),
  ("/me/evidence/{id:guid}/discard","DELETE_EVIDENCE","evidenceId"),
  ("/support/tickets/{id:guid}/reply","REPLY_TICKET","ticketId"),("/me/tickets/{id:guid}/messages","FOLLOWUP_TICKET","ticketId")}) {
   var commandAction=action;var resourceKey=keyName;
   rest.MapPost(path,(Guid id,JsonElement input,HttpContext http,IServiceProvider services,CancellationToken ct)=>{
    if(input.ValueKind!=JsonValueKind.Object)return Task.FromResult<IResult>(Results.BadRequest());
    if(input.TryGetProperty(resourceKey,out var supplied)&&(!supplied.TryGetGuid(out var given)||given!=id))return Task.FromResult<IResult>(Results.BadRequest());
    var node=System.Text.Json.Nodes.JsonNode.Parse(input.GetRawText())!;node[resourceKey]=id;
    return SendCommand(http,services,commandAction,JsonSerializer.SerializeToElement(node),ct);
   });
 }
 foreach(var (path,kind) in new (string,string)[]{("/carts/current","CART"),("/orders","ORDER"),("/seller/orders","ORDER"),("/seller/incidents","INCIDENT"),("/seller/offers","OFFER"),("/seller/service-listings","SERVICE_LISTING"),("/seller/mono-packaging-profiles","MONO_PACKAGING_PROFILE"),
  ("/me/addresses","ADDRESS"),("/me/credits","CREDIT"),("/me/wallet","WALLET"),("/me/withdrawals","WITHDRAWAL"),
  ("/me/incidents","INCIDENT"),("/me/notifications","NOTIFICATION"),("/me/tickets","TICKET"),("/support/tickets","TICKET"),("/support/incidents","INCIDENT"),("/seller/settlements","SETTLEMENT"),("/seller/payout-batches","SELLER_DAILY_PAYOUT")}) {
   var resourceKind=kind;
   var view=path.StartsWith("/me/",StringComparison.Ordinal)||path=="/carts/current"||path=="/orders"?"BUYER":path.StartsWith("/seller/",StringComparison.Ordinal)?"SELLER":path.StartsWith("/support/",StringComparison.Ordinal)?"SUPPORT":null;
   rest.MapGet(path,(int? page,HttpContext http,IServiceProvider services,CancellationToken ct)=>services.GetRequiredService<CommerceService>().ReadAsync((Guid)http.Items["CommerceActor"]!,resourceKind,null,page??1,ct,view));
 }
 rest.MapGet("/me/local-catalog",(Guid addressId,Guid? categoryId,string? search,long? minRial,long? maxRial,bool? inStock,string? sort,int? page,HttpContext http,IServiceProvider services,CancellationToken ct)=>
  services.GetRequiredService<CommerceService>().LocalCatalogAsync((Guid)http.Items["CommerceActor"]!,addressId,categoryId,search,minRial,maxRial,inStock??false,sort,page??1,ct));
 // Conversation reads are explicit buyer-owner and support-permission scopes.
 foreach(var (path,supportScope) in new (string,bool)[]{("/me/tickets/{id:guid}/messages",false),("/support/tickets/{id:guid}/messages",true)}) {
  var support=supportScope;
  rest.MapGet(path,async(Guid id,Guid? cursor,HttpContext http,IServiceProvider services,CancellationToken ct)=>{
   if(id==Guid.Empty||http.Request.Query.Count>(cursor is null?0:1)||cursor is not null&&(!http.Request.Query.TryGetValue("cursor",out var values)||values.Count!=1))return Results.BadRequest();
   return Results.Ok(await services.GetRequiredService<CommerceService>().TicketThreadAsync((Guid)http.Items["CommerceActor"]!,id,cursor,support,ct));
  });
 }
 // No user-supplied verification reference can create a trusted destination.
 rest.MapGet("/me/withdrawal-destinations",(HttpContext http,IServiceProvider s,CancellationToken ct)=>
  s.GetRequiredService<CommerceService>().WithdrawalDestinationsAsync((Guid)http.Items["CommerceActor"]!,ct));
 rest.MapGet("/me/profile",(HttpContext http,IServiceProvider s,CancellationToken ct)=>s.GetRequiredService<CommerceService>().BuyerProfileAsync((Guid)http.Items["CommerceActor"]!,ct));
 rest.MapGet("/me/company-invoices",(int? page,HttpContext http,IServiceProvider s,CancellationToken ct)=>s.GetRequiredService<CommerceService>().BuyerInvoicesAsync((Guid)http.Items["CommerceActor"]!,page??1,ct));
 // Workforce reads are scoped separately from generic admin resources.
 rest.MapGet("/workforce/dashboard",(HttpContext http,IServiceProvider s,CancellationToken ct)=>
  s.GetRequiredService<CommerceService>().AdminDashboardAsync((Guid)http.Items["CommerceActor"]!,ct));
 rest.MapGet("/workforce/capabilities",(HttpContext http,IServiceProvider s,CancellationToken ct)=>
  s.GetRequiredService<CommerceService>().WorkforceCapabilitiesAsync((Guid)http.Items["CommerceActor"]!,ct));
 rest.MapGet("/workforce/staff",(int? page,HttpContext http,IServiceProvider s,CancellationToken ct)=>
  s.GetRequiredService<CommerceService>().WorkforceStaffAsync((Guid)http.Items["CommerceActor"]!,page??1,ct));
 rest.MapGet("/workforce/accounts",(int? page,string? role,string? verification,string? purchaseState,HttpContext http,IServiceProvider s,CancellationToken ct)=>
  s.GetRequiredService<CommerceService>().WorkforceAccountsAsync((Guid)http.Items["CommerceActor"]!,page??1,ct,role??"ALL",verification??"ALL",purchaseState??"ALL"));
 rest.MapPost("/workforce/find-customer",(JsonElement input,HttpContext http,IServiceProvider s,CancellationToken ct)=>
  s.GetRequiredService<CommerceService>().FindWorkforceAccountAsync((Guid)http.Items["CommerceActor"]!,input,ct));
 rest.MapGet("/workforce/seller-oversight-stores",(int? page,string? search,string? status,string? area,HttpContext http,IServiceProvider svc,CancellationToken ct)=>
  svc.GetRequiredService<CommerceService>().SellerOversightStoresAsync((Guid)http.Items["CommerceActor"]!,page??1,ct,search,status??"ALL",area));
 rest.MapGet("/workforce/seller-oversight-cases",(int? page,string? search,string? category,string? status,HttpContext http,IServiceProvider svc,CancellationToken ct)=>
  svc.GetRequiredService<CommerceService>().SellerOversightCasesAsync((Guid)http.Items["CommerceActor"]!,page??1,ct,search,category??"ALL",status??"ALL"));
 rest.MapGet("/workforce/buyer-restrictions",(int? page,Guid? accountId,string? view,HttpContext http,IServiceProvider svc,CancellationToken ct)=>
  svc.GetRequiredService<CommerceService>().BuyerRestrictionRequestsAsync((Guid)http.Items["CommerceActor"]!,page??1,accountId,view??"ALL",ct));
 rest.MapPost("/workforce/find-restriction-target",(JsonElement input,HttpContext http,IServiceProvider svc,CancellationToken ct)=>
  svc.GetRequiredService<CommerceService>().FindBuyerRestrictionTargetAsync((Guid)http.Items["CommerceActor"]!,input,ct));
 rest.MapGet("/workforce/shipments",(int? page,HttpContext http,IServiceProvider s,CancellationToken ct)=>
  s.GetRequiredService<CommerceService>().OperationsOrdersAsync((Guid)http.Items["CommerceActor"]!,page??1,ct,true));
 rest.MapPost("/workforce/find-account",(JsonElement input,HttpContext http,IServiceProvider s,CancellationToken ct)=>
  s.GetRequiredService<CommerceService>().FindVerifiedWorkforceAccountAsync((Guid)http.Items["CommerceActor"]!,input,ct));
 rest.MapGet("/workforce/organization-directory",(int? page,string? search,string? type,string? managerState,HttpContext http,IServiceProvider svc,CancellationToken ct)=>
  svc.GetRequiredService<CommerceService>().OrganizationAdminDirectoryAsync((Guid)http.Items["CommerceActor"]!,page??1,search,type??"ALL",managerState??"ALL",ct));
 rest.MapGet("/workforce/organization-members/{id:guid}",(Guid id,int? page,string? group,string? state,string? search,HttpContext http,IServiceProvider svc,CancellationToken ct)=>
  svc.GetRequiredService<CommerceService>().OrganizationAdminMembersAsync((Guid)http.Items["CommerceActor"]!,id,page??1,group??"ALL",state??"ALL",search,ct));
 rest.MapGet("/workforce/organization-programs/{id:guid}",(Guid id,int? page,HttpContext http,IServiceProvider svc,CancellationToken ct)=>
  svc.GetRequiredService<CommerceService>().OrganizationAdminProgramsAsync((Guid)http.Items["CommerceActor"]!,id,page??1,ct));
 rest.MapGet("/workforce/organization-leads",(int? page,string? search,string? type,string? status,HttpContext http,IServiceProvider s,CancellationToken ct)=>
  s.GetRequiredService<CommerceService>().OrganizationLeadsAsync((Guid)http.Items["CommerceActor"]!,page??1,ct,search,type??"ALL",status??"ALL"));
 rest.MapGet("/organization/identity",(HttpContext http,IServiceProvider s,CancellationToken ct)=>
  s.GetRequiredService<CommerceService>().OrganizationManagerIdentityAsync((Guid)http.Items["CommerceActor"]!,ct));
 rest.MapGet("/organization/onboarding",(int? page,HttpContext http,IServiceProvider s,CancellationToken ct)=>
  s.GetRequiredService<CommerceService>().OrganizationOnboardingsAsync((Guid)http.Items["CommerceActor"]!,page??1,false,ct));
 rest.MapGet("/workforce/organization-onboarding",(int? page,HttpContext http,IServiceProvider s,CancellationToken ct)=>
  s.GetRequiredService<CommerceService>().OrganizationOnboardingsAsync((Guid)http.Items["CommerceActor"]!,page??1,true,ct));
 rest.MapGet("/organization/onboarding/{id:guid}",(Guid id,HttpContext http,IServiceProvider s,CancellationToken ct)=>
  s.GetRequiredService<CommerceService>().OrganizationOnboardingDetailAsync((Guid)http.Items["CommerceActor"]!,id,false,ct));
 rest.MapGet("/workforce/organization-onboarding/{id:guid}",(Guid id,HttpContext http,IServiceProvider s,CancellationToken ct)=>
  s.GetRequiredService<CommerceService>().OrganizationOnboardingDetailAsync((Guid)http.Items["CommerceActor"]!,id,true,ct));
 rest.MapPost("/organization/onboarding/files",(JsonElement input,HttpContext http,IServiceProvider s,CancellationToken ct)=>
  SendCommand(http,s,"UPLOAD_ORGANIZATION_ONBOARDING_FILE",input,ct))
  .WithMetadata(new Microsoft.AspNetCore.Mvc.RequestSizeLimitAttribute(2850000));
 rest.MapGet("/organization/onboarding/{id:guid}/files/{fileId:guid}",async(Guid id,Guid fileId,HttpContext http,IServiceProvider s,CancellationToken ct)=>{
  var file=await s.GetRequiredService<CommerceService>().DownloadOrganizationOnboardingFileAsync((Guid)http.Items["CommerceActor"]!,id,fileId,false,ct);
  http.Response.Headers["X-Content-Type-Options"]="nosniff";http.Response.Headers["Content-Security-Policy"]="default-src 'none'; sandbox";return Results.File(file.Bytes,file.ContentType,fileDownloadName:file.FileName);
 });
 rest.MapGet("/workforce/organization-onboarding/{id:guid}/files/{fileId:guid}",async(Guid id,Guid fileId,HttpContext http,IServiceProvider s,CancellationToken ct)=>{
  var file=await s.GetRequiredService<CommerceService>().DownloadOrganizationOnboardingFileAsync((Guid)http.Items["CommerceActor"]!,id,fileId,true,ct);
  http.Response.Headers["X-Content-Type-Options"]="nosniff";http.Response.Headers["Content-Security-Policy"]="default-src 'none'; sandbox";return Results.File(file.Bytes,file.ContentType,fileDownloadName:file.FileName);
 });
 rest.MapGet("/finance/henna-special-offer-plans",(int? page,HttpContext http,IServiceProvider svc,CancellationToken ct)=>
  svc.GetRequiredService<CommerceService>().FinanceHennaSpecialOffersAsync((Guid)http.Items["CommerceActor"]!,page??1,ct));
 rest.MapGet("/finance/henna-special-offer-candidates",(int? page,string? search,HttpContext http,IServiceProvider svc,CancellationToken ct)=>
  svc.GetRequiredService<CommerceService>().FinanceHennaSpecialOfferCandidatesAsync((Guid)http.Items["CommerceActor"]!,page??1,search,ct));
 rest.MapPost("/finance/henna-special-offer-plans",(JsonElement input,HttpContext http,IServiceProvider svc,CancellationToken ct)=>SendCommand(http,svc,"SAVE_HENNA_SPECIAL_OFFER",input,ct));
 rest.MapPost("/finance/henna-special-offer-plans/approve",(JsonElement input,HttpContext http,IServiceProvider svc,CancellationToken ct)=>SendCommand(http,svc,"APPROVE_HENNA_SPECIAL_OFFER",input,ct));
 rest.MapPost("/finance/henna-special-offer-plans/disable",(JsonElement input,HttpContext http,IServiceProvider svc,CancellationToken ct)=>SendCommand(http,svc,"DISABLE_HENNA_SPECIAL_OFFER",input,ct));
 rest.MapGet("/finance/sponsored-bnpl-contracts",(HttpContext http,IServiceProvider svc,CancellationToken ct)=>svc.GetRequiredService<CommerceService>().AdminSponsoredBnplContractsAsync((Guid)http.Items["CommerceActor"]!,ct));
 rest.MapGet("/finance/sponsored-bnpl",(int? page,HttpContext http,IServiceProvider svc,CancellationToken ct)=>svc.GetRequiredService<CommerceService>().FinanceSponsoredBnplAsync((Guid)http.Items["CommerceActor"]!,page??1,ct));
 rest.MapGet("/finance/overview",(int? days,HttpContext http,IServiceProvider svc,CancellationToken ct)=>svc.GetRequiredService<CommerceService>().FinanceOverviewAsync((Guid)http.Items["CommerceActor"]!,days??1,ct));
 rest.MapGet("/finance/payout-directory",(int? page,string? sellerSearch,string? businessDate,string? state,HttpContext http,IServiceProvider svc,CancellationToken ct)=>svc.GetRequiredService<CommerceService>().FinancePayoutsAsync((Guid)http.Items["CommerceActor"]!,page??1,sellerSearch,businessDate,state??"ALL",ct));
 rest.MapGet("/finance/unbatched-review",(int? page,HttpContext http,IServiceProvider svc,CancellationToken ct)=>svc.GetRequiredService<CommerceService>().FinanceUnbatchedReviewAsync((Guid)http.Items["CommerceActor"]!,page??1,ct));
 rest.MapGet("/finance/payout-directory/{id:guid}",(Guid id,int? page,HttpContext http,IServiceProvider svc,CancellationToken ct)=>svc.GetRequiredService<CommerceService>().FinancePayoutDetailAsync((Guid)http.Items["CommerceActor"]!,id,page??1,ct));
 rest.MapGet("/finance/cases",(int? page,string? search,string? kind,string? state,HttpContext http,IServiceProvider svc,CancellationToken ct)=>svc.GetRequiredService<CommerceService>().FinanceCaseListAsync((Guid)http.Items["CommerceActor"]!,page??1,search,kind??"ALL",state??"ALL",ct));
 rest.MapGet("/finance/cases/{id:guid}/withdrawal",(Guid id,HttpContext http,IServiceProvider svc,CancellationToken ct)=>svc.GetRequiredService<CommerceService>().FinanceWithdrawalDetailAsync((Guid)http.Items["CommerceActor"]!,id,ct));
 rest.MapGet("/finance/cases/{id:guid}/refund",(Guid id,HttpContext http,IServiceProvider svc,CancellationToken ct)=>svc.GetRequiredService<CommerceService>().FinanceRefundDetailAsync((Guid)http.Items["CommerceActor"]!,id,ct));
 rest.MapGet("/finance/organization-directory",(int? page,string? organizationSearch,string? kind,string? state,HttpContext http,IServiceProvider svc,CancellationToken ct)=>svc.GetRequiredService<CommerceService>().FinanceOrganizationListAsync((Guid)http.Items["CommerceActor"]!,page??1,organizationSearch,kind??"ALL",state??"ALL",ct));
 rest.MapGet("/finance/organization-directory/{id:guid}",(Guid id,HttpContext http,IServiceProvider svc,CancellationToken ct)=>svc.GetRequiredService<CommerceService>().FinanceOrganizationDetailAsync((Guid)http.Items["CommerceActor"]!,id,ct));
 rest.MapGet("/finance/mono-partnership",(int? page,HttpContext http,IServiceProvider svc,CancellationToken ct)=>svc.GetRequiredService<CommerceService>().FinanceMonoPartnershipAsync((Guid)http.Items["CommerceActor"]!,page??1,ct));
 rest.MapGet("/finance/policy",(HttpContext http,IServiceProvider svc,CancellationToken ct)=>svc.GetRequiredService<CommerceService>().FinancePolicyReadAsync((Guid)http.Items["CommerceActor"]!,ct));
 rest.MapGet("/workforce/catalog/requests",(int? page,string? state,HttpContext http,IServiceProvider s,CancellationToken ct)=>
  s.GetRequiredService<CommerceService>().AdminCatalogRequestsAsync((Guid)http.Items["CommerceActor"]!,page??1,state??"ALL",ct));
 rest.MapGet("/workforce/catalog/requests/{id:guid}/evidence",async(Guid id,HttpContext http,IServiceProvider s,CancellationToken ct)=>{
  var e=await s.GetRequiredService<CommerceService>().AdminCatalogRequestEvidenceAsync((Guid)http.Items["CommerceActor"]!,id,ct);
  http.Response.Headers["X-Content-Type-Options"]="nosniff";http.Response.Headers["Content-Security-Policy"]="default-src 'none'; sandbox";
  return Results.File(Convert.FromBase64String(e.ContentBase64),e.ContentType,fileDownloadName:"catalog-request.jpg");
 });
 rest.MapGet("/workforce/catalog/products",(int? page,string? search,Guid? categoryId,string? state,HttpContext http,IServiceProvider s,CancellationToken ct)=>
  s.GetRequiredService<CommerceService>().AdminCatalogProductsAsync((Guid)http.Items["CommerceActor"]!,page??1,search,categoryId,state??"ALL",ct));
 rest.MapGet("/workforce/catalog/categories",(int? page,string? search,string? state,HttpContext http,IServiceProvider s,CancellationToken ct)=>
  s.GetRequiredService<CommerceService>().AdminCatalogCategoriesAsync((Guid)http.Items["CommerceActor"]!,page??1,search,state??"ALL",ct));
 rest.MapGet("/workforce/catalog/products/{id:guid}/media",(Guid id,int? page,HttpContext http,IServiceProvider s,CancellationToken ct)=>
  s.GetRequiredService<CommerceService>().AdminCatalogMediaAsync((Guid)http.Items["CommerceActor"]!,id,page??1,ct));
 rest.MapPost("/workforce/catalog/commands/{action}",async(string action,JsonElement input,HttpContext http,IServiceProvider s,CancellationToken ct)=>{
  if(!Guid.TryParse(http.Request.Headers["Idempotency-Key"].ToString(),out var key)||key==Guid.Empty)return Results.BadRequest();
  return Results.Ok(await s.GetRequiredService<CommerceService>().ExecuteReferenceCatalogAsync((Guid)http.Items["CommerceActor"]!,key,action,input,ct));
 });
 rest.MapGet("/workforce/settings/issuer",(HttpContext http,IServiceProvider s,CancellationToken ct)=>
  s.GetRequiredService<CommerceService>().AdminIssuerSettingsAsync((Guid)http.Items["CommerceActor"]!,ct));
 rest.MapGet("/workforce/settings/audit",(int? page,int? days,string? search,string? role,string? action,HttpContext http,IServiceProvider s,CancellationToken ct)=>
  s.GetRequiredService<CommerceService>().AdminAuditDirectoryAsync((Guid)http.Items["CommerceActor"]!,page??1,days??1,search,role,action,ct,s.GetService<Hana.Infrastructure.CreditLearning.HanaAllocationLearningDbContext>()));
 rest.MapGet("/workforce/content",(int? page,string? search,string? state,HttpContext http,IServiceProvider s,CancellationToken ct)=>
  s.GetRequiredService<CommerceService>().AdminContentDirectoryAsync((Guid)http.Items["CommerceActor"]!,page??1,search,state??"ALL",ct));
 rest.MapGet("/workforce/credit/programs",(int? page,string? origin,string? kind,string? state,HttpContext http,IServiceProvider s,CancellationToken ct)=>
  s.GetRequiredService<CommerceService>().AdminCreditProgramsAsync((Guid)http.Items["CommerceActor"]!,page??1,origin??"ALL",kind??"SUPPORTIVE",state??"ALL",ct));
 rest.MapGet("/workforce/credit/candidates",async(Guid? programId,int? page,HttpContext http,IServiceProvider s,CancellationToken ct)=>{
  var learning=s.GetService<Hana.Infrastructure.CreditLearning.HanaAllocationLearningDbContext>();if(learning is null)return Results.StatusCode(503);
  return Results.Ok(await s.GetRequiredService<CommerceService>().AdminCreditCandidatesAsync((Guid)http.Items["CommerceActor"]!,programId,page??1,learning,ct));});
 rest.MapGet("/workforce/credit/preview",async(Guid programId,long poolRial,string memberships,HttpContext http,IServiceProvider s,CancellationToken ct)=>{
  var learning=s.GetService<Hana.Infrastructure.CreditLearning.HanaAllocationLearningDbContext>();if(learning is null)return Results.StatusCode(503);
  return Results.Ok(await s.GetRequiredService<CommerceService>().AdminCreditPreviewAsync((Guid)http.Items["CommerceActor"]!,programId,poolRial,memberships.Split(',').Select(Guid.Parse).ToArray(),learning,ct));});
 rest.MapGet("/workforce/order-directory",(int? page,string? search,string? sellerSearch,string? state,string? mode,HttpContext http,IServiceProvider svc,CancellationToken ct)=>
  svc.GetRequiredService<CommerceService>().OperationsOrderListAsync((Guid)http.Items["CommerceActor"]!,page??1,search,sellerSearch,state??"ALL",mode??"ALL",ct));
 rest.MapGet("/workforce/order-directory/{id:guid}",(Guid id,HttpContext http,IServiceProvider svc,CancellationToken ct)=>
  svc.GetRequiredService<CommerceService>().OperationsOrderDetailAsync((Guid)http.Items["CommerceActor"]!,id,ct));
 rest.MapGet("/workforce/order-directory/{id:guid}/invoice",(Guid id,HttpContext http,IServiceProvider svc,CancellationToken ct)=>
  svc.GetRequiredService<CommerceService>().OperationsPurchaseInvoiceAsync((Guid)http.Items["CommerceActor"]!,id,ct));
 rest.MapGet("/workforce/orders",(int? page,HttpContext http,IServiceProvider s,CancellationToken ct)=>
  s.GetRequiredService<CommerceService>().OperationsOrdersAsync((Guid)http.Items["CommerceActor"]!,page??1,ct));
 rest.MapGet("/workforce/stores",(int? page,HttpContext http,IServiceProvider s,CancellationToken ct)=>
  s.GetRequiredService<CommerceService>().OperationsStoresAsync((Guid)http.Items["CommerceActor"]!,page??1,ct));
 rest.MapGet("/organization/{id:guid}/roster",(Guid id,int? page,HttpContext http,IServiceProvider s,CancellationToken ct)=>
  s.GetRequiredService<CommerceService>().OrganizationRosterAsync((Guid)http.Items["CommerceActor"]!,id,page??1,ct));
 rest.MapGet("/organization/{id:guid}/enrollments",(Guid id,int? page,bool? all,HttpContext http,IServiceProvider services,CancellationToken ct)=>
  services.GetRequiredService<CommerceService>().OrganizationEnrollmentsAsync((Guid)http.Items["CommerceActor"]!,id,page??1,ct,all??false));
 rest.MapPost("/organization/{id:guid}/enrollments/{operation}",async(Guid id,string operation,HttpContext http,IServiceProvider services,CancellationToken ct)=>{
  if(operation is not("preview" or "commit"))return Results.NotFound();
  var service=services.GetRequiredService<CommerceService>();var actor=(Guid)http.Items["CommerceActor"]!;
  await service.EnsureOrganizationEnrollmentAccessAsync(actor,id,ct);
  var max=OrganizationRecipientImportParser.MaxFileBytes+64*1024;if(http.Request.ContentLength>max)return Results.BadRequest();
  string group;string? previewToken;List<OrganizationEnrollmentInput> rows;
  if(http.Request.HasFormContentType)
  {
   var form=await http.Request.ReadFormAsync(ct);
   if(form.Files.Count!=1||form.Keys.Any(k=>k!="memberGroup"&&k!="previewToken")||form["memberGroup"].Count!=1||form["previewToken"].Count>1)return Results.BadRequest();
   group=form["memberGroup"].ToString();previewToken=form["previewToken"].ToString();
   var parsed=await OrganizationRecipientImportParser.ParseAsync(form.Files[0],ct);
   if(parsed.Errors.Count>0)return Results.BadRequest(new{errors=parsed.Errors});
   rows=parsed.Rows.Select(r=>new OrganizationEnrollmentInput(r.RowNumber,r.DisplayName.Value,r.ExternalReference.Value,r.Phone.Value)).ToList();
  }
  else
  {
   if(http.Request.ContentLength>8192)return Results.BadRequest();
   var x=await http.Request.ReadFromJsonAsync<JsonElement>(cancellationToken:ct);
   if(x.ValueKind!=JsonValueKind.Object||x.EnumerateObject().Any(p=>p.Name is not("memberGroup" or "displayName" or "reference" or "mobile" or "previewToken")))return Results.BadRequest();
   group=x.GetProperty("memberGroup").GetString()??"";previewToken=x.TryGetProperty("previewToken",out var token)?token.GetString():null;
   rows=[new(1,x.GetProperty("displayName").GetString()??"",x.GetProperty("reference").GetString()??"",x.GetProperty("mobile").GetString()??"")];
  }
  if(operation=="preview")return Results.Ok(await service.PreviewOrganizationEnrollmentsAsync(actor,id,group,rows,ct));
  if(!Guid.TryParse(http.Request.Headers["Idempotency-Key"].ToString(),out var command)||command==Guid.Empty||string.IsNullOrWhiteSpace(previewToken))return Results.BadRequest();
  return Results.Ok(await service.CommitOrganizationEnrollmentsAsync(actor,id,group,rows,previewToken,command,ct));
 }).WithMetadata(new Microsoft.AspNetCore.Mvc.RequestSizeLimitAttribute(2162688)).DisableAntiforgery();
 rest.MapGet("/organization/{id:guid}/support",(Guid id,int? page,HttpContext http,IServiceProvider services,CancellationToken ct)=>services.GetRequiredService<CommerceService>().OrganizationSupportWorkspaceAsync((Guid)http.Items["CommerceActor"]!,id,page??1,ct));
 rest.MapGet("/organization/{id:guid}/support/{ticketId:guid}/messages",(Guid id,Guid ticketId,int? page,HttpContext http,IServiceProvider services,CancellationToken ct)=>services.GetRequiredService<CommerceService>().OrganizationTicketMessagesAsync((Guid)http.Items["CommerceActor"]!,id,ticketId,page??1,false,ct));
 rest.MapGet("/support/organization-tickets",(int? page,HttpContext http,IServiceProvider services,CancellationToken ct)=>services.GetRequiredService<CommerceService>().OrganizationSupportQueueAsync((Guid)http.Items["CommerceActor"]!,page??1,ct));
 rest.MapGet("/support/organization-tickets/{id:guid}/{ticketId:guid}/messages",(Guid id,Guid ticketId,int? page,HttpContext http,IServiceProvider services,CancellationToken ct)=>services.GetRequiredService<CommerceService>().OrganizationTicketMessagesAsync((Guid)http.Items["CommerceActor"]!,id,ticketId,page??1,true,ct));
 rest.MapGet("/organization/{id:guid}/credit-requests",(Guid id,int? page,HttpContext http,IServiceProvider services,CancellationToken ct)=>services.GetRequiredService<CommerceService>().OrganizationCreditRequestsAsync((Guid)http.Items["CommerceActor"]!,id,page??1,ct));
 rest.MapGet("/finance/organization-credit-requests",(int? page,HttpContext http,IServiceProvider services,CancellationToken ct)=>services.GetRequiredService<CommerceService>().OrganizationCreditRequestsAsync((Guid)http.Items["CommerceActor"]!,null,page??1,ct));
 rest.MapPost("/organization/{id:guid}/monthly-support/import",async(Guid id,HttpContext http,IServiceProvider services,CancellationToken ct)=>{
  var service=services.GetRequiredService<CommerceService>();var actor=(Guid)http.Items["CommerceActor"]!;
  await service.EnsureOrganizationEnrollmentAccessAsync(actor,id,ct);
  if(!http.Request.HasFormContentType||http.Request.ContentLength>2162688)return Results.BadRequest();
  var form=await http.Request.ReadFormAsync(ct);if(form.Files.Count!=1||form.Keys.Count!=0)return Results.BadRequest();
  var parsed=await OrganizationRecipientImportParser.ParseMonthlyAsync(form.Files[0],ct);
  if(parsed.Errors.Count>0)return Results.BadRequest(new{errors=parsed.Errors});
  return Results.Ok(await service.PreviewMonthlySupportImportAsync(actor,id,parsed.Rows,ct));
 }).WithMetadata(new Microsoft.AspNetCore.Mvc.RequestSizeLimitAttribute(2162688)).DisableAntiforgery();
 rest.MapGet("/organization/{id:guid}/monthly-support",(Guid id,bool? summary,HttpContext http,IServiceProvider services,CancellationToken ct)=>services.GetRequiredService<CommerceService>().MonthlySupportAsync((Guid)http.Items["CommerceActor"]!,id,ct,summary??false));
 rest.MapGet("/organization/{id:guid}/allocation-candidates",(Guid id,Guid programId,int? page,HttpContext http,IServiceProvider services,CancellationToken ct)=>services.GetRequiredService<CommerceService>().OrganizationAllocationCandidatesAsync((Guid)http.Items["CommerceActor"]!,id,programId,page??1,ct));
 rest.MapGet("/organization/{id:guid}/member-usage/{programId:guid}",(Guid id,Guid programId,int? page,bool? all,HttpContext http,IServiceProvider services,CancellationToken ct)=>services.GetRequiredService<CommerceService>().OrganizationMemberUsageAsync((Guid)http.Items["CommerceActor"]!,id,programId,page??1,all??false,ct));
 rest.MapGet("/organization/dashboard",(HttpContext http,IServiceProvider services,CancellationToken ct)=>
  services.GetRequiredService<CommerceService>().OrganizationDashboardAsync((Guid)http.Items["CommerceActor"]!,ct));
 rest.MapSellerCourier(app);
 rest.MapGet("/seller/availability",async(HttpContext http,IServiceProvider services,CancellationToken ct)=>
  Results.Ok(JsonSerializer.SerializeToElement(await services.GetRequiredService<CommerceService>().SellerAvailabilityAsync((Guid)http.Items["CommerceActor"]!,ct))));
 rest.MapGet("/seller/bnpl-contracts",(int? page,HttpContext http,IServiceProvider svc,CancellationToken ct)=>svc.GetRequiredService<CommerceService>().SellerBnplContractsAsync((Guid)http.Items["CommerceActor"]!,page??1,ct));
 rest.MapGet("/finance/bnpl-contracts",(int? page,HttpContext http,IServiceProvider svc,CancellationToken ct)=>svc.GetRequiredService<CommerceService>().FinanceBnplContractsAsync((Guid)http.Items["CommerceActor"]!,page??1,ct));
 rest.MapGet("/seller/report",(HttpContext http,IServiceProvider services,CancellationToken ct)=>
  services.GetRequiredService<CommerceService>().SellerReportAsync((Guid)http.Items["CommerceActor"]!,ct));
 rest.MapGet("/evidence/{id:guid}",async(Guid id,HttpContext http,IServiceProvider services,CancellationToken ct)=>{
  var e=await services.GetRequiredService<CommerceService>().EvidenceAsync((Guid)http.Items["CommerceActor"]!,id,ct);
  http.Response.Headers["X-Content-Type-Options"]="nosniff";http.Response.Headers["Content-Security-Policy"]="default-src 'none'; sandbox";
  return Results.File(Convert.FromBase64String(e.ContentBase64),e.ContentType,fileDownloadName:id+".image");
 });

 rest.MapGet("/support/directory/tickets",(int? page,string? search,string? origin,string? subject,string? state,HttpContext http,IServiceProvider services,CancellationToken ct)=>
  services.GetRequiredService<CommerceService>().AdminSupportTicketsAsync((Guid)http.Items["CommerceActor"]!,page??1,search,origin??"ALL",subject,state??"ALL",ct));
 rest.MapGet("/support/directory/incidents",(int? page,string? search,string? type,string? state,bool? returnsOnly,HttpContext http,IServiceProvider services,CancellationToken ct)=>
  services.GetRequiredService<CommerceService>().AdminSupportIncidentsAsync((Guid)http.Items["CommerceActor"]!,page??1,search,type??"ALL",state??"ALL",returnsOnly??false,ct));
 rest.MapGet("/support/directory/orders",(int? page,string? search,HttpContext http,IServiceProvider services,CancellationToken ct)=>
  services.GetRequiredService<CommerceService>().AdminSupportOrdersAsync((Guid)http.Items["CommerceActor"]!,page??1,search,ct));
 rest.MapGet("/support/orders/{id:guid}/shipping",async(
     Guid id,HttpContext http,IServiceProvider services,CancellationToken ct)=>{
  if(id==Guid.Empty)return Results.BadRequest();
  var actor=(Guid)http.Items["CommerceActor"]!;
  var commerce=services.GetRequiredService<CommerceService>();
  var order=await commerce.SupportOrderShippingAsync(actor,id,ct);
  var shippingState=order.IsPickup?"PICKUP":"UNVERIFIED";
  if(!order.IsPickup&&app.Configuration.GetValue<bool>("MonoLogistics:SupportOrderStatusEnabled")) {
   try {
    var status=await services.GetRequiredService<MonoDeliveryStatusReader>().InspectAsync(id,ct);
    shippingState=status.ProviderStatus switch {
     null=>"NOT_CONFIRMED",
     _ when status.MissionStatus is "PROMISED" or "SEARCHING_COURIER" or "COURIER_ASSIGNED"
        or "ARRIVED_PICKUP" or "HANDED_TO_COURIER" or "PICKED_UP" or "IN_TRANSIT"
        or "ARRIVED_DROPOFF" or "DELIVERED" or "CANCELLED" or "FAILED"=>status.MissionStatus!,
     "RECEIVED" when status.MissionStatus is null=>"RECEIVED",
     _=>"UNAVAILABLE"
    };
   } catch(MonoDeliveryCorrelationException error) when(!ct.IsCancellationRequested) {
    shippingState=error.Code=="CORRELATION_NOT_FOUND"?"NOT_RECORDED":"UNAVAILABLE";
   } catch(MonoLogisticsException) when(!ct.IsCancellationRequested) {
    shippingState="UNAVAILABLE";
   }
   // Revocation and fulfillment changes during provider IO must not disclose stale status.
   var current=await commerce.SupportOrderShippingAsync(actor,id,ct);
   if(current!=order)return Results.Conflict();
  }
  return Results.Ok(new{orderId=order.OrderId,orderState=order.OrderState,shippingState});
 });

 // The authenticated buyer can inspect only their exact order and its linked
 // provider mission. No provider payload, address, courier identity or promise is invented.
 rest.MapGet("/orders/{id:guid}/shipping",async(Guid id,HttpContext http,IServiceProvider services,CancellationToken ct)=>{
  if(id==Guid.Empty)return Results.BadRequest();
  var actor=(Guid)http.Items["CommerceActor"]!;
  var commerce=services.GetRequiredService<CommerceService>();
  var order=await commerce.BuyerOrderShippingAsync(actor,id,ct);
  var shippingState=order.IsPickup?"PICKUP":"UNVERIFIED";
  if(!order.IsPickup&&!order.Terminal&&app.Configuration.GetValue<bool>("MonoLogistics:BuyerOrderStatusEnabled")) {
   try {
    var status=await services.GetRequiredService<MonoDeliveryStatusReader>().InspectAsync(id,ct);
    shippingState=status.ProviderStatus switch {
     null=>"NOT_CONFIRMED",
     _ when status.MissionStatus is "PROMISED" or "SEARCHING_COURIER" or "COURIER_ASSIGNED"
        or "ARRIVED_PICKUP" or "HANDED_TO_COURIER" or "PICKED_UP" or "IN_TRANSIT"
        or "ARRIVED_DROPOFF" or "DELIVERED" or "CANCELLED" or "FAILED"=>status.MissionStatus!,
     "RECEIVED" when status.MissionStatus is null=>"RECEIVED",
     _=>"UNAVAILABLE"
    };
   } catch(MonoDeliveryCorrelationException error) when(!ct.IsCancellationRequested) {
    shippingState=error.Code=="CORRELATION_NOT_FOUND"?"NOT_RECORDED":"UNAVAILABLE";
   } catch(MonoLogisticsException) when(!ct.IsCancellationRequested) {shippingState="UNAVAILABLE";}
   var current=await commerce.BuyerOrderShippingAsync(actor,id,ct);
   if(current!=order)return Results.Conflict();
  }
  return Results.Ok(new{orderId=order.OrderId,orderState=order.OrderState,shippingState});
 });
 // Buyer-only precise location. Never accept a mission id or peer coordinates from the browser.
 rest.MapGet("/orders/{id:guid}/tracking",async(Guid id,HttpContext http,IServiceProvider services,CancellationToken ct)=>{
  if(id==Guid.Empty||http.Request.Query.Count!=0)return Results.BadRequest();
  var actor=(Guid)http.Items["CommerceActor"]!;
  var db=services.GetRequiredService<HanaCommerceDbContext>();
  var order=await BuyerCourierTrackingScope.ReadAsync(db,actor,id,ct);
  if(!order.Active)
   return Results.Ok(new BuyerCourierTrackingRead(id,"NOT_ACTIVE",null,null));
  if(!app.Configuration.GetValue<bool>("MonoLogistics:BuyerCourierTrackingEnabled"))
   return Results.Ok(new BuyerCourierTrackingRead(id,"DISABLED",null,null));
  MonoActiveCourierTracking? snapshot;
  try {
   snapshot=await services.GetRequiredService<MonoCourierLocationReader>().ReadTrackingAsync(id,ct);
  } catch(MonoDeliveryCorrelationException error) when(!ct.IsCancellationRequested) {
   snapshot=null;
   if(error.Code!="CORRELATION_NOT_FOUND")return Results.Ok(new BuyerCourierTrackingRead(id,"UNAVAILABLE",null,null));
  } catch(MonoLogisticsException) when(!ct.IsCancellationRequested) {
   return Results.Ok(new BuyerCourierTrackingRead(id,"UNAVAILABLE",null,null));
  }
  // Do not release location if the buyer/order/session changed while the provider was read.
  var current=await BuyerCourierTrackingScope.ReadAsync(db,actor,id,ct);
  if(current!=order)return Results.Conflict();
  var header=http.Request.Headers.Authorization.ToString();
  var currentActor=await services.GetRequiredService<AuthSessionService>().ResolveAccountAsync(header[7..],ct);
  if(currentActor!=actor)return Results.Unauthorized();
  if(snapshot is null)return Results.Ok(new BuyerCourierTrackingRead(id,"NOT_ACTIVE",null,null));
  var location=snapshot.Location;
  if(location is null||!location.IsValidAt(services.GetRequiredService<TimeProvider>().GetUtcNow()))
   return Results.Ok(new BuyerCourierTrackingRead(id,"UNAVAILABLE",snapshot.MissionStatus,null));
  // Deliberate projection: never return provider payloads, identifiers, address, contact or ETA.
  var point=new BuyerCourierPoint(location.Latitude,location.Longitude,location.AccuracyMeters,location.ObservedAt.ToUniversalTime());
  return Results.Ok(new BuyerCourierTrackingRead(id,"AVAILABLE",snapshot.MissionStatus,point));
 });
 rest.MapGet("/orders/{id:guid}/invoice",(Guid id,HttpContext http,IServiceProvider services,CancellationToken ct)=>services.GetRequiredService<CommerceService>().PurchaseInvoiceAsync((Guid)http.Items["CommerceActor"]!,id,ct));
 rest.MapGet("/seller/orders/{id:guid}/invoice",(Guid id,HttpContext http,IServiceProvider services,CancellationToken ct)=>services.GetRequiredService<CommerceService>().SellerPurchaseInvoiceAsync((Guid)http.Items["CommerceActor"]!,id,ct));
 rest.MapGet("/orders/{id:guid}",async(Guid id,HttpContext http,IServiceProvider services,CancellationToken ct)=>{
  var result=await services.GetRequiredService<CommerceService>().ReadAsync((Guid)http.Items["CommerceActor"]!,"ORDER",id,1,ct,view:"BUYER");
  return Results.Ok(JsonSerializer.SerializeToElement(result).GetProperty("items")[0]);
 });
 rest.MapGet("/carts/current/comparison",async(Guid? addressId,string? sort,HttpContext http,IServiceProvider services,CancellationToken ct)=>{
  if(http.Request.Query.Any(p=>p.Key is not ("addressId" or "sort")||p.Value.Count!=1))return Results.BadRequest();
  return Results.Ok(JsonSerializer.SerializeToElement(await services.GetRequiredService<CommerceService>().ComparisonAsync((Guid)http.Items["CommerceActor"]!,addressId,ct,sort)));
 });

 }
}

internal sealed record BuyerCourierPoint(double Latitude,double Longitude,double? AccuracyMeters,DateTimeOffset ObservedAtUtc);
internal sealed record BuyerCourierTrackingRead(Guid OrderId,string State,string? MissionStatus,BuyerCourierPoint? Location);
