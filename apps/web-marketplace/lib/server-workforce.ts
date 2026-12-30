import { NextRequest,NextResponse } from "next/server";
import {parseAdminDashboard} from "./admin-dashboard";
import {accessTokenPattern,hanaAuthApiUrl,isSameOrigin,noStore,sessionCookieName} from "./server-auth";
import {exact,leadLabels,mobile,parseCapabilities,parseLead,parseLeadInput,parseOpsOrder,parseOpsStore,parseStaff,parseStaffListItem,parseWorkforceCustomer,accountMatchesFilter,accountRoles,accountVerifications,type AccountRole,type AccountVerification,row,uuid,validPermissionList,purchaseStates,type PurchaseState,purchaseMatches,parseRestrictionTarget,parseRestrictionRequest,parseOversightStore,parseOversightCase} from "./workforce-contract";
const fail=(status:number)=>NextResponse.json({message:({
  400:"اطلاعات واردشده معتبر نیست.",401:"برای ادامه وارد حساب کاربری شوید.",403:"دسترسی لازم را ندارید.",
  404:"موردی پیدا نشد.",409:"اطلاعات تغییر کرده است؛ دوباره بررسی کنید.",429:"تعداد درخواست‌ها زیاد است؛ کمی بعد تلاش کنید.",
  503:"ارتباط با سامانه برقرار نشد؛ دوباره تلاش کنید."
} as Record<number,string>)[status]||"درخواست انجام نشد."},{status,headers:noStore});
async function jsonBound(source:Request|Response,max:number){
 if(!source.body)throw Error();
 const reader=source.body.getReader(),decoder=new TextDecoder("utf-8",{fatal:true});let size=0,text="";
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>max){await reader.cancel();throw Error();}text+=decoder.decode(value,{stream:true});}return JSON.parse(text+decoder.decode()) as unknown;}
 finally{reader.releaseLock();}
}
const allowedStatus=(status:number)=>[400,401,403,404,409,429].includes(status)?status:503;
export async function forwardCooperation(request:NextRequest){
 if(!isSameOrigin(request))return fail(403);
 if(request.nextUrl.searchParams.size!==0||!request.headers.get("content-type")?.startsWith("application/json"))return fail(400);
 const key=request.headers.get("Idempotency-Key");if(!uuid(key))return fail(400);
 let input;try{input=parseLeadInput(await jsonBound(request,4096));if(!input)return fail(400);}catch{return fail(400);}
 const target=hanaAuthApiUrl("/api/v1/cooperation-requests");if(!target)return fail(503);
 try{
  const result=await fetch(target,{method:"POST",body:JSON.stringify(input),cache:"no-store",redirect:"error",signal:AbortSignal.timeout(15000),headers:{"Content-Type":"application/json","Idempotency-Key":key,Accept:"application/json"}});
  if(!result.ok)return fail(allowedStatus(result.status));
  const parsed=row(await jsonBound(result,1024));
  return result.status===202&&parsed?.accepted===true?NextResponse.json({accepted:true},{status:202,headers:noStore}):fail(503);
 }catch{return fail(503);}
}
const version=(v:unknown)=>typeof v==="number"&&Number.isSafeInteger(v)&&v>0;
const reference=(v:unknown)=>typeof v==="string"&&v.trim().length>0&&v.length<=1000&&!/[\x00-\x1f\x7f]/.test(v);
function page(request:NextRequest){
 if(!request.nextUrl.searchParams.size)return 1;
 const value=request.nextUrl.searchParams.get("page");
 return request.nextUrl.searchParams.size===1&&value&&/^[1-9][0-9]{0,4}$/.test(value)&&Number(value)<=10000?Number(value):null;
}
function list(raw:unknown,p:number,parser:(v:unknown)=>unknown){
 const r=row(raw);if(!r||r.page!==p||r.pageSize!==20||!Array.isArray(r.items)||r.items.length>20)return null;
 const items=r.items.map(parser);return items.every(Boolean)?{items,page:p,pageSize:20}:null;
}
export async function forwardWorkforce(request:NextRequest,path:string[],method:"GET"|"POST"){
 const token=request.cookies.get(sessionCookieName)?.value;if(!token||!accessTokenPattern.test(token))return fail(401);
 if(path.length!==1)return fail(404);
 const kind=path[0];
 let upstream="",body:string|undefined,key:string|undefined,expectedActor:string|undefined,requestBody:Record<string,unknown>|null=null,p=1,parse:(r:unknown)=>unknown=()=>null;
 if(method==="GET"){
  if(kind==="dashboard"&&request.nextUrl.searchParams.size===0){upstream="/api/v1/workforce/dashboard";parse=parseAdminDashboard;}
  else if(kind==="capabilities"&&request.nextUrl.searchParams.size===0){upstream="/api/v1/workforce/capabilities";parse=parseCapabilities;}
  else if(kind==="accounts"){
   const params=request.nextUrl.searchParams;
   if([...params.keys()].some(k=>!["page","role","verification","purchaseState"].includes(k)||params.getAll(k).length!==1))return fail(400);
   const pRaw=params.get("page")??"1",role=(params.get("role")??"ALL") as AccountRole,verification=(params.get("verification")??"ALL") as AccountVerification,purchaseState=(params.get("purchaseState")??"ALL") as PurchaseState;
   if(!/^[1-9][0-9]{0,4}$/.test(pRaw)||Number(pRaw)>10000||!accountRoles.includes(role)||!accountVerifications.includes(verification)||!purchaseStates.includes(purchaseState))return fail(400);
   p=Number(pRaw);upstream="/api/v1/workforce/accounts?page="+p+"&role="+role+"&verification="+verification+"&purchaseState="+purchaseState;
   parse=raw=>list(raw,p,v=>{const a=parseWorkforceCustomer(v);return a&&accountMatchesFilter(a,role,verification)&&purchaseMatches(a,purchaseState)?a:null;});
  }
  else if(kind==="seller-oversight-stores"||kind==="seller-oversight-cases"){
   const params=request.nextUrl.searchParams,stores=kind==="seller-oversight-stores";
   if([...params.keys()].some(k=>!(stores?["page","search","status","area"]:["page","search","category","status"]).includes(k)||params.getAll(k).length!==1))return fail(400);
   const rawPage=params.get("page")??"1",search=params.get("search")??"",status=params.get("status")??"ALL",area=params.get("area")??"",category=params.get("category")??"ALL";
   if(!/^[1-9][0-9]{0,4}$/.test(rawPage)||Number(rawPage)>10000||search.length>200||area.length>120||[search,area].some(s=>/[\x00-\x1f\x7f]/.test(s))||!(stores?["ALL","ACTIVE","STOPPED","SUSPENDED","PAUSED"]:["ALL","PENDING","WARNING","SUSPEND","DISMISS"]).includes(status)||!["ALL","LOW_RATING","REPEATED_COMPLAINT","VERIFIED_FRAUD","EXPIRED_ITEM","COUNTERFEIT_ITEM"].includes(category))return fail(400);
   p=Number(rawPage);upstream="/api/v1/workforce/"+kind+"?"+new URLSearchParams({page:rawPage,search,status,...(stores?{area}:{category})});
   parse=raw=>{const value=list(raw,p,stores?parseOversightStore:parseOversightCase);if(!value)return null;if(!stores)return value;const x=row(raw),summary=row(x?.summary);if(!summary||![summary.accepting,summary.needsReview,summary.stopped].every(v=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0))return null;return {...value,summary};};
  }else if(kind==="buyer-restrictions"){
   const params=request.nextUrl.searchParams;if([...params.keys()].some(k=>!["page","accountId","view"].includes(k)||params.getAll(k).length!==1))return fail(400);
   const rawPage=params.get("page")??"1",accountId=params.get("accountId"),view=params.get("view")??"ALL";if(!["ALL","PENDING","HISTORY"].includes(view)||!/^[1-9][0-9]{0,4}$/.test(rawPage)||Number(rawPage)>10000||accountId!==null&&!uuid(accountId))return fail(400);p=Number(rawPage);upstream="/api/v1/workforce/buyer-restrictions?page="+p+"&view="+view+(accountId?"&accountId="+accountId:"");parse=raw=>list(raw,p,v=>{const item=parseRestrictionRequest(v);return item&&(!accountId||item.accountId===accountId)&&(view==="ALL"||view==="PENDING"&&item.status==="PENDING"||view==="HISTORY"&&item.status!=="PENDING")?item:null;});
  }
  else if(["staff","organization-leads","orders","stores","shipments"].includes(kind)){
   const n=page(request);if(n===null)return fail(400);p=n;
   upstream="/api/v1/workforce/"+kind+"?page="+p;
   parse=raw=>list(raw,p,kind==="staff"?parseStaffListItem:kind==="organization-leads"?parseLead:kind==="stores"?parseOpsStore:kind==="accounts"?parseWorkforceCustomer:kind==="shipments"?(raw=>{const x=parseOpsOrder(raw);return x?.fulfillmentMode==="DELIVERY"?x:null;}):parseOpsOrder);
  }else return fail(404);
 }else{
  if(!isSameOrigin(request))return fail(403);
  if(request.nextUrl.searchParams.size!==0||!request.headers.get("content-type")?.startsWith("application/json"))return fail(400);
  try{requestBody=row(await jsonBound(request,8192));if(!requestBody)return fail(400);}catch{return fail(400);}
  const x=requestBody;
  if(kind==="find-restriction-target"&&exact(x,["mobile"])&&mobile(x.mobile)){
   body=JSON.stringify({mobile:mobile(x.mobile)});upstream="/api/v1/workforce/find-restriction-target";parse=parseRestrictionTarget;
  }else if(kind==="find-account"&&exact(x,["mobile"])&&mobile(x.mobile)){
   body=JSON.stringify({mobile:mobile(x.mobile)});upstream="/api/v1/workforce/find-account";parse=parseStaff;
  }else if(kind==="find-customer"&&exact(x,["mobile"])&&mobile(x.mobile)){
   body=JSON.stringify({mobile:mobile(x.mobile)});upstream="/api/v1/workforce/find-customer";parse=parseWorkforceCustomer;
  }else{
   const candidate=request.headers.get("Idempotency-Key"),actor=request.headers.get("X-Hana-Expected-Actor");if(!uuid(candidate)||!uuid(actor))return fail(400);key=candidate;expectedActor=actor;
   if(kind==="create-seller-oversight"&&exact(x,["sellerId","category","reason","evidenceReference"])&&uuid(x.sellerId)&&["LOW_RATING","REPEATED_COMPLAINT","VERIFIED_FRAUD"].includes(String(x.category))&&reference(x.reason)&&reference(x.evidenceReference)&&String(x.evidenceReference).length<=240){
    upstream="/api/v1/commerce/commands/CREATE_SELLER_OVERSIGHT_CASE";parse=raw=>{const r=row(raw);return r&&uuid(r.caseId)&&r.sellerId===x.sellerId&&r.state==="PENDING"&&r.version===1?{caseId:r.caseId,sellerId:r.sellerId,state:r.state,version:r.version}:null;};
   }else if(kind==="decide-seller-oversight"&&exact(x,["caseId","expectedVersion","expectedHoldVersion","decision","reason"])&&uuid(x.caseId)&&version(x.expectedVersion)&&Number.isSafeInteger(x.expectedHoldVersion)&&Number(x.expectedHoldVersion)>=0&&["WARNING","SUSPEND","DISMISS"].includes(String(x.decision))&&reference(x.reason)){
    upstream="/api/v1/commerce/commands/DECIDE_SELLER_OVERSIGHT_CASE";parse=raw=>{const r=row(raw);return r&&r.caseId===x.caseId&&uuid(r.sellerId)&&r.state===x.decision&&r.version===Number(x.expectedVersion)+1?{caseId:r.caseId,sellerId:r.sellerId,state:r.state,version:r.version}:null;};
   }else if(kind==="restore-seller-sales"&&exact(x,["sellerId","expectedHoldVersion","reason"])&&uuid(x.sellerId)&&version(x.expectedHoldVersion)&&reference(x.reason)){
    upstream="/api/v1/commerce/commands/RESTORE_SELLER_QUALITY_SALES";parse=raw=>{const r=row(raw);return r&&r.sellerId===x.sellerId&&r.state==="CLEAR"&&r.version===Number(x.expectedHoldVersion)+1?{sellerId:r.sellerId,state:r.state,version:r.version}:null;};
   }else if((kind==="quality-confirm-replacement"||kind==="quality-resolve-failure")&&exact(x,["incidentId","reason"])&&uuid(x.incidentId)&&reference(x.reason)){
    upstream="/api/v1/commerce/commands/"+(kind==="quality-confirm-replacement"?"SUPPORT_CONFIRM_QUALITY_REPLACEMENT":"RESOLVE_QUALITY_FAILURE");parse=raw=>{const r=row(raw);return r&&r.Id===x.incidentId&&r.State==="RESOLVED"?{incidentId:r.Id,state:r.State}:null;};
   }else if(kind==="request-buyer-restriction"&&exact(x,["accountId","kind","durationHours","reason","caseReference","expectedStateVersion"])&&uuid(x.accountId)&&(x.kind==="RESTRICT"||x.kind==="RESTORE")&&typeof x.durationHours==="number"&&Number.isSafeInteger(x.durationHours)&&x.durationHours>=0&&x.durationHours<=8760&&(x.kind==="RESTRICT"?x.durationHours>=1:x.durationHours===0)&&reference(x.reason)&&reference(x.caseReference)&&String(x.caseReference).length<=120&&typeof x.expectedStateVersion==="number"&&Number.isSafeInteger(x.expectedStateVersion)&&x.expectedStateVersion>=0&&x.expectedStateVersion<2147483647){
    upstream="/api/v1/commerce/commands/REQUEST_BUYER_RESTRICTION";parse=raw=>{const r=row(raw);return r&&uuid(r.requestId)&&r.accountId===x.accountId&&r.status==="PENDING"?{requestId:r.requestId,accountId:r.accountId,status:r.status}:null;};
   }else if(kind==="decide-buyer-restriction"&&exact(x,["requestId","decision","reason"])&&uuid(x.requestId)&&(x.decision==="APPROVE"||x.decision==="REJECT")&&reference(x.reason)){
    upstream="/api/v1/commerce/commands/DECIDE_BUYER_RESTRICTION";parse=raw=>{const r=row(raw);return r&&r.requestId===x.requestId&&uuid(r.accountId)&&r.status===(x.decision==="APPROVE"?"APPROVED":"REJECTED")?{requestId:r.requestId,accountId:r.accountId,status:r.status}:null;};
   }else if(kind==="set-profile-access"&&exact(x,["accountId","expectedPermissions","permissions","firstName","lastName","jobTitle","operationsManager","expectedProfileVersion"])&&uuid(x.accountId)&&validPermissionList(x.expectedPermissions)&&validPermissionList(x.permissions)&&typeof x.firstName==="string"&&x.firstName.trim().length>0&&x.firstName.length<=60&&reference(x.firstName)&&typeof x.lastName==="string"&&x.lastName.trim().length>0&&x.lastName.length<=60&&reference(x.lastName)&&typeof x.jobTitle==="string"&&x.jobTitle.trim().length>0&&x.jobTitle.length<=120&&reference(x.jobTitle)&&typeof x.operationsManager==="boolean"&&(!x.operationsManager||x.permissions.includes("OPERATIONS"))&&typeof x.expectedProfileVersion==="number"&&Number.isSafeInteger(x.expectedProfileVersion)&&x.expectedProfileVersion>=0&&x.expectedProfileVersion<2147483647){
    upstream="/api/v1/commerce/commands/SET_WORKFORCE_PROFILE_ACCESS";parse=raw=>{const r=row(raw);return r&&r.accountId===x.accountId&&r.profileVersion===Number(x.expectedProfileVersion)+1&&validPermissionList(r.permissions)&&JSON.stringify([...r.permissions].sort())===JSON.stringify([...(x.permissions as string[])].sort())?{accountId:r.accountId,permissions:r.permissions,profileVersion:r.profileVersion}:null;};
   }else if(kind==="set-access"&&exact(x,["accountId","expectedPermissions","permissions"])&&uuid(x.accountId)&&validPermissionList(x.expectedPermissions)&&validPermissionList(x.permissions)){
    upstream="/api/v1/commerce/commands/SET_WORKFORCE_ACCESS";parse=raw=>{const r=row(raw);return r&&r.accountId===x.accountId&&validPermissionList(r.permissions)&&JSON.stringify([...r.permissions].sort())===JSON.stringify([...(x.permissions as string[])].sort())?{accountId:r.accountId,permissions:r.permissions}:null;};
   }else if(kind==="lead-status"&&exact(x,["leadId","expectedVersion","status"])&&uuid(x.leadId)&&version(x.expectedVersion)&&Object.hasOwn(leadLabels,String(x.status))){
    upstream="/api/v1/commerce/commands/UPDATE_ORGANIZATION_LEAD";parse=raw=>{const r=row(raw);return r&&r.leadId===x.leadId&&r.status===x.status&&r.version===Number(x.expectedVersion)+1?{leadId:r.leadId,status:r.status,version:r.version}:null;};
   }else if(kind==="open-onboarding"&&exact(x,["leadId","expectedVersion"])&&uuid(x.leadId)&&version(x.expectedVersion)){
    upstream="/api/v1/commerce/commands/OPEN_ORGANIZATION_ONBOARDING";parse=raw=>{const r=row(raw);return r&&uuid(r.onboardingId)&&r.state==="DRAFT"&&r.version===1&&r.organizationId===null?{onboardingId:r.onboardingId,state:r.state,version:r.version}:null;};
   }else if(kind==="create-organization"&&exact(x,["leadId","expectedVersion","registrationReference"])&&uuid(x.leadId)&&version(x.expectedVersion)&&reference(x.registrationReference)){
    upstream="/api/v1/commerce/commands/CREATE_ORGANIZATION_FROM_LEAD";parse=raw=>{const r=row(raw);return r&&r.leadId===x.leadId&&uuid(r.organizationId)&&r.version===Number(x.expectedVersion)+1?{leadId:r.leadId,organizationId:r.organizationId,version:r.version}:null;};
   }else if(kind==="appoint-manager"&&exact(x,["organizationId","accountId"])&&uuid(x.organizationId)&&uuid(x.accountId)){
    upstream="/api/v1/commerce/commands/GRANT_ORGANIZATION_MEMBER";x.role="MANAGER";parse=raw=>{const r=row(raw);return r&&r.OrganizationId===x.organizationId&&r.AccountId===x.accountId&&r.Role==="MANAGER"&&uuid(r.Id)?{membershipId:r.Id,organizationId:r.OrganizationId,accountId:r.AccountId}:null;};
   }else return fail(400);
   body=JSON.stringify(x);
  }
 }
 const target=hanaAuthApiUrl(upstream);if(!target)return fail(503);
 try{
  const result=await fetch(target,{method,body,cache:"no-store",redirect:"error",signal:AbortSignal.timeout(15000),headers:{Accept:"application/json",Authorization:"Bearer "+token,...(body?{"Content-Type":"application/json"}:{}),...(key?{"Idempotency-Key":key,"X-Hana-Expected-Actor":expectedActor!}:{})}});
  if(result.status!==200)return fail(allowedStatus(result.status));
  const parsed=parse(await jsonBound(result,256*1024));
  return parsed?NextResponse.json(parsed,{headers:noStore}):fail(503);
 }catch{return fail(503);}
}
