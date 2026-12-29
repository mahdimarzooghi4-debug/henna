import {safeApiBaseUrl} from "../../mobile-consumer/src/api-base.ts";
import type {TokenStore} from "../../mobile-consumer/src/mobile-auth.ts";
import {loadSellerDraft,type SellerPreflight} from "../../web-marketplace/lib/seller-draft-preflight.ts";
import {commerceId} from "../../../packages/buyer-commerce/contracts.ts";
import {parseReferenceProvinces,parseReferenceCities,validReferenceId} from "../../web-marketplace/lib/seller-location-reference.ts";
const ROOT="/api/v1/seller/registration";
const tokenPattern=/^hn1_[A-Za-z0-9_-]{43}$/;
const record=(v:unknown):Record<string,unknown>|null=>v&&typeof v==="object"&&!Array.isArray(v)?v as Record<string,unknown>:null;
const text=(v:unknown,max:number)=>typeof v==="string"&&v.length>0&&v.length<=max;
const date=(v:unknown)=>typeof v==="string"&&Number.isFinite(Date.parse(v));
const rev=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=1&&v<2147483647;
const tracking=(v:unknown)=>typeof v==="string"&&/^HNA-[A-F0-9]{16}$/i.test(v);
const equal=(a:unknown,b:unknown)=>typeof a==="string"&&typeof b==="string"&&a.toLowerCase()===b.toLowerCase();
export type RegistrationPending={accountId:string;revision:number;key:string;body:string};
export type RegistrationPendingStore={read:()=>Promise<string|null>;write:(raw:string)=>Promise<void>;remove:()=>Promise<void>};
export type RegistrationStatus={trackingCode:string;overallStatus:"UNDER_REVIEW"|"NEEDS_INFORMATION"|"APPROVED"|"REJECTED";applicantType:"NATURAL"|"LEGAL";identityStatus:"VERIFIED"|"RECORDED";submittedAtUtc:string;accuracyConfirmedAtUtc:string;reviewReason:string|null;reviewedAtUtc:string|null;activatedAtUtc:string|null;sellerAccessEnabled:boolean;sellerPanelEnabled:boolean;steps:{key:string;status:string}[]};
export type RegistrationAmendment={trackingCode:string;revision:number;reviewerReason:string;amendment:null|{id:string;baseRevision:number;responseText:string;referenceUrl:string|null;updatedAtUtc:string}};
export class RegistrationError extends Error{readonly status:number;constructor(status:number){super(status===401?"نشست شما پایان یافته است.":status===409?"نسخه پرونده تغییر کرده؛ ابتدا نسخه ثبت‌شده را بازخوانی کنید.":status===400?"اطلاعات واردشده معتبر یا کامل نیست.":status===403?"این درخواست مجاز نیست.":"نتیجه درخواست قابل تأیید نیست. برای ادامه وضعیت ثبت‌شده را بازخوانی کنید.");this.status=status;}}
export function parseRegistrationPending(raw:string|null):RegistrationPending|null{
 if(raw===null)return null;if(raw.length>1500)throw Error("Pending registration invalid.");
 const p=record(JSON.parse(raw));if(!p||Object.keys(p).sort().join(",")!=="accountId,body,key,revision"||!commerceId(p.accountId)||!rev(p.revision)||!commerceId(p.key)||typeof p.body!=="string"||p.body!==JSON.stringify({revision:p.revision,idempotencyKey:p.key,confirmed:true}))throw Error("Pending registration invalid.");
 return {accountId:p.accountId,revision:p.revision,key:p.key,body:p.body};
}
export function registrationPending(accountId:string,revision:number,key:string):RegistrationPending{return parseRegistrationPending(JSON.stringify({accountId,revision,key,body:JSON.stringify({revision,idempotencyKey:key,confirmed:true})}))!;}
export function parseRegistrationStatus(v:unknown):RegistrationStatus|null{
 const p=record(v);if(!p||!tracking(p.trackingCode)||!["UNDER_REVIEW","NEEDS_INFORMATION","APPROVED","REJECTED"].includes(String(p.overallStatus))||!["NATURAL","LEGAL"].includes(String(p.applicantType))||!["VERIFIED","RECORDED"].includes(String(p.identityStatus))||!date(p.submittedAtUtc)||!date(p.accuracyConfirmedAtUtc)||p.reviewReason!==null&&!text(p.reviewReason,2000)||p.reviewedAtUtc!==null&&!date(p.reviewedAtUtc)||p.activatedAtUtc!==null&&!date(p.activatedAtUtc)||typeof p.sellerAccessEnabled!=="boolean"||p.sellerPanelEnabled!==p.sellerAccessEnabled||p.sellerAccessEnabled&&(p.overallStatus!=="APPROVED"||p.activatedAtUtc===null)||!Array.isArray(p.steps)||p.steps.length!==5)return null;
 const keys=["IDENTITY","BUSINESS","ACTIVITY","ADDITIONAL","REVIEW"];if(!p.steps.every((x,i)=>record(x)?.key===keys[i]&&record(x)?.status===(i===4?p.overallStatus:"COMPLETED")))return null;
 return p as RegistrationStatus;
}
export function parseRegistrationAmendment(v:unknown):RegistrationAmendment|null{
 const p=record(v);if(!p||!tracking(p.trackingCode)||!rev(p.revision)||!text(p.reviewerReason,2000))return null;
 if(p.amendment!==null){const a=record(p.amendment);if(!a||!commerceId(a.id)||a.baseRevision!==p.revision||!text(a.responseText,2000)||a.referenceUrl!==null&&!text(a.referenceUrl,1000)||!date(a.updatedAtUtc))return null;}
 return p as RegistrationAmendment;
}
const stages={initial:{suffix:"",method:"PUT",step:1},type:{suffix:"/applicant-type",method:"PUT",step:2},natural:{suffix:"/identity/natural",method:"POST",step:3},legal:{suffix:"/identity/legal",method:"PUT",step:3},business:{suffix:"/business-information",method:"PUT",step:4},activity:{suffix:"/activity-area",method:"PUT",step:5},additional:{suffix:"/additional-information",method:"PUT",step:6}} as const;
export type RegistrationStage=keyof typeof stages;
export class SellerRegistrationClient{
 private base:string|null;private sending=false;private readonly store:TokenStore;private readonly pending:RegistrationPendingStore;private readonly fetchFn:typeof fetch;
 constructor(apiBase:string|undefined,store:TokenStore,pending:RegistrationPendingStore,fetchFn:typeof fetch=fetch,allowLocalHttp=false){this.base=safeApiBaseUrl(apiBase,allowLocalHttp);this.store=store;this.pending=pending;this.fetchFn=fetchFn;}
 private async request(path:string,token:string|null,method="GET",body?:string){
  if(!this.base)throw new RegistrationError(503);
  const target=this.base+path,c=new AbortController(),timeout=setTimeout(()=>c.abort(),15000);
  try{
   const r=await this.fetchFn(target,{method,headers:{Accept:"application/json",...(token?{Authorization:"Bearer "+token}:{}),...(body===undefined?{}:{"Content-Type":"application/json"})},...(body===undefined?{}:{body}),cache:"no-store",redirect:"error",signal:c.signal});
   if(r.redirected||r.url&&r.url!==target||token&&await this.store.read()!==token)throw new RegistrationError(503);
   if(r.status===401&&token&&await this.store.read()===token)await this.store.remove();
   if(r.status!==200)return {status:r.status,value:null};
   if(!r.headers.get("content-type")?.includes("application/json"))throw new RegistrationError(503);
   const length=r.headers.get("content-length");if(length&&(!/^\d+$/.test(length)||Number(length)>512000))throw new RegistrationError(503);
   const raw=await r.text();if(raw.length>512000)throw new RegistrationError(503);
   return {status:200,value:JSON.parse(raw) as unknown};
  }catch(e){if(e instanceof RegistrationError)throw e;throw new RegistrationError(503);}finally{clearTimeout(timeout);}
 }
 private async token(accountId:string){const token=await this.store.read();if(!commerceId(accountId)||!token||!tokenPattern.test(token))throw new RegistrationError(401);const session=await this.request("/api/v1/auth/session",token);if(session.status!==200||!equal(record(session.value)?.accountId,accountId)||await this.store.read()!==token)throw new RegistrationError(session.status===401?401:403);return token;}
 private async data(path:string,accountId:string,method="GET",body?:string){const r=await this.request(path,await this.token(accountId),method,body);if(r.status!==200)throw new RegistrationError(r.status);return r.value;}
 async draft(accountId:string):Promise<SellerPreflight>{const r=await this.request(ROOT,await this.token(accountId));return loadSellerDraft(async()=>new Response(r.value===null?null:JSON.stringify(r.value),{status:r.status,headers:{"Content-Type":"application/json"}}));}
 async categories(accountId:string){const p=record(await this.data(ROOT+"/business-categories",accountId));if(!p||typeof p.configured!=="boolean"||!Array.isArray(p.items)||p.items.length>2000||p.configured!==(p.items.length>0)||!p.items.every(x=>commerceId(record(x)?.id)&&text(record(x)?.name,180)))throw new RegistrationError(503);return p.items as {id:string;name:string}[];}
 async provinces(){const r=await this.request("/api/v1/geography/provinces",null);const v=parseReferenceProvinces(r.value);if(!v)throw new RegistrationError(503);return v;}
 async cities(id:string){if(!validReferenceId(id))throw new RegistrationError(400);const r=await this.request("/api/v1/geography/cities?provinceId="+encodeURIComponent(id),null);const v=parseReferenceCities(r.value,id);if(!v)throw new RegistrationError(503);return v;}
 async pendingSubmission(){return parseRegistrationPending(await this.pending.read());}
 async save(accountId:string,stage:RegistrationStage,revision:number,input:Record<string,unknown>){
  if(this.sending)throw new RegistrationError(409);this.sending=true;
  try{if(await this.pendingSubmission())throw new RegistrationError(409);if(!Object.hasOwn(stages,stage)||(!rev(revision)&&!(stage==="initial"&&revision===0)))throw new RegistrationError(400);const spec=stages[stage];const p=record(await this.data(ROOT+spec.suffix,accountId,spec.method,JSON.stringify({...input,revision})));
   if(!p||p.status!=="DRAFT"||p.revision!==revision+1||(stage!=="initial"&&p.completedStep!==spec.step)||(stage==="natural"&&p.identityStatus!=="VERIFIED")||(stage==="legal"&&p.identityStatus!=="RECORDED"))throw new RegistrationError(503);
   const restored=await this.draft(accountId);if(restored.status!=="restored"||restored.revision!==revision+1||restored.completedStep!==spec.step)throw new RegistrationError(503);return restored;
  }finally{this.sending=false;}
 }
 async submit(intent:RegistrationPending){
  if(this.sending)throw new RegistrationError(409);this.sending=true;
  try{
   const checked=parseRegistrationPending(JSON.stringify(intent));if(!checked)throw new RegistrationError(400);
   const token=await this.token(checked.accountId);const prior=await this.pendingSubmission();
   if(prior&&JSON.stringify(prior)!==JSON.stringify(checked))throw new RegistrationError(409);
   if(!prior){await this.pending.write(JSON.stringify(checked));const restored=await this.pendingSubmission();if(JSON.stringify(restored)!==JSON.stringify(checked))throw new RegistrationError(503);}
   if(await this.store.read()!==token)throw new RegistrationError(403);
   const raw=await this.request(ROOT,token,"POST",checked.body);
   if(raw.status!==200){
    // Session outages or ambiguous transport retain the original confirmed intent.
    if([400,409].includes(raw.status)&&JSON.stringify(await this.pendingSubmission())===JSON.stringify(checked))await this.pending.remove();
    throw new RegistrationError(raw.status);
   }
   const result=record(raw.value);
   if(!result||result.status!=="SUBMITTED"||!rev(result.revision)||result.revision<checked.revision+1||!tracking(result.trackingCode)||!date(result.submittedAtUtc)||!date(result.accuracyConfirmedAtUtc))throw new RegistrationError(503);
   if(JSON.stringify(await this.pendingSubmission())!==JSON.stringify(checked))throw new RegistrationError(503);await this.pending.remove();
   const restored=await this.draft(checked.accountId);if(restored.status!=="submitted"||restored.trackingCode!==result.trackingCode)throw new RegistrationError(503);return restored;
  }finally{this.sending=false;}
 }
 async status(accountId:string){const s=parseRegistrationStatus(await this.data(ROOT+"/status",accountId));if(!s)throw new RegistrationError(503);return s;}
 async amendment(accountId:string){const a=parseRegistrationAmendment(await this.data(ROOT+"/amendment",accountId));if(!a)throw new RegistrationError(503);return a;}
 async saveAmendment(accountId:string,revision:number,responseText:string,referenceUrl:string|null){
  const result=record(await this.data(ROOT+"/amendment",accountId,"PUT",JSON.stringify({revision,responseText,referenceUrl})));if(!result||!commerceId(result.amendmentId))throw new RegistrationError(503);return this.amendment(accountId);
 }
 async submitAmendment(accountId:string,revision:number,amendmentId:string){
  const result=record(await this.data(ROOT+"/amendment",accountId,"POST",JSON.stringify({revision,amendmentId})));if(!result||result.reviewStatus!=="UNDER_REVIEW")throw new RegistrationError(503);return this.status(accountId);
 }
}
