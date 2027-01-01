import {bnplAcceptanceAcknowledged,parseBnplContracts} from "../../../packages/seller-commerce/bnpl.ts";
import {availabilityAcknowledged,ownAvailability} from "../../../packages/seller-commerce/availability.ts";
import {parseSellerCourier,isCourierOrderId} from "../../../packages/seller-commerce/courier.ts";
import {validCatalogRequest,catalogRequestAcknowledged,catalogRequestBodyLimit,catalogRequestStoredLimit} from "../../../packages/seller-commerce/catalog-request.ts";
import {loadSellerDraft} from "../../web-marketplace/lib/seller-draft-preflight.ts";
import {parseSellerIdentity} from "./seller-access.ts";
import {safeApiBaseUrl} from "../../mobile-consumer/src/api-base.ts";
import type {TokenStore} from "../../mobile-consumer/src/mobile-auth.ts";
import {commerceId,parseStaffCommerce,StaffCommerceError,type StaffIntent} from "../../web-marketplace/lib/staff-commerce.ts";
import {validSellerCommerceCommand} from "../../web-marketplace/lib/web-pending-staff-commerce.ts";
import {parseBuyerPage,parseBuyerProduct,validCatalogImageUrl,type BuyerProduct} from "../../web-marketplace/lib/buyer-catalog.ts";
import {matchesMonoPackagingCommand,parseMonoPackagingCommand,parseMonoPackagingProjection} from "../../web-marketplace/lib/mono-packaging-contract.ts";

export type SellerRead = "bnpl-contracts"|"availability"|"orders"|"returns"|"offers"|"service-listings"|"settlements"|"payout-batches"|"notifications"|"tickets"|"report"|"mono-packaging-profiles";
const upstream:Record<SellerRead,string>={"bnpl-contracts":"/seller/bnpl-contracts",availability:"/seller/availability",orders:"/seller/orders",returns:"/seller/incidents",offers:"/seller/offers","service-listings":"/seller/service-listings",settlements:"/seller/settlements","payout-batches":"/seller/payout-batches",notifications:"/seller/notifications",tickets:"/me/tickets",report:"/seller/report","mono-packaging-profiles":"/seller/mono-packaging-profiles"};
const pattern=/^hn1_[A-Za-z0-9_-]{43}$/;
const obj=(x:unknown):Record<string,unknown>|null=>x!==null&&typeof x==="object"&&!Array.isArray(x)?x as Record<string,unknown>:null;
const eq=(a:unknown,b:unknown)=>typeof a==="string"&&typeof b==="string"&&a.toLowerCase()===b.toLowerCase();
export type SellerCommand=StaffIntent&{accountId:string};
export type PendingStore={read:()=>Promise<string|null>;write:(raw:string)=>Promise<void>;remove:()=>Promise<void>};
export function parseSellerPending(raw:string|null):SellerCommand|null {
 if(raw===null)return null;
 if(raw.length>catalogRequestStoredLimit)throw Error("Pending command exceeds limit");
 const p=obj(JSON.parse(raw));if(!p||Object.keys(p).sort().join(",")!=="accountId,body,key,path"||!commerceId(p.accountId)||!commerceId(p.key)||typeof p.path!=="string"||typeof p.body!=="string"||p.body.length>(p.path==="catalog-requests"?catalogRequestBodyLimit:8192)||raw.length>(p.path==="catalog-requests"?catalogRequestStoredLimit:12000))throw Error("Invalid pending command");
 const body=JSON.parse(p.body);if(JSON.stringify(body)!==p.body||!validSellerCommerceCommand(p.path,body))throw Error("Invalid pending command");
 return {path:p.path,body:p.body,key:p.key,accountId:p.accountId};
}
function writePath(path:string){
 if(path==="tickets")return "/seller/tickets";
 if(/^tickets\/[0-9a-f-]+\/messages$/i.test(path)&&commerceId(path.split("/")[1]))return "/me/"+path;
 if(path==="bnpl-contracts"||path==="availability"||path==="catalog-requests"||path==="offers"||path==="service-listings"||path==="mono-packaging-profiles")return "/seller/"+path;
 const match=/^(orders|returns|notifications)\/([^/]+)\/(state|contact|visit|replacement|read)$/.exec(path);
 if(!match||!commerceId(match[2]))throw new StaffCommerceError(400);
 const [,kind,id,action]=match;
 if(kind==="orders"&&action==="state")return "/seller/orders/"+id+"/state";
 if(kind==="returns"&&["contact","visit","replacement"].includes(action))return "/seller/item-returns/"+id+"/"+action;
 if(kind==="notifications"&&action==="read")return "/me/notifications/"+id+"/read";
 throw new StaffCommerceError(400);
}
export function sellerAcknowledges(command:SellerCommand,value:unknown):boolean{
 const p=obj(value),body=obj(JSON.parse(command.body));if(!p||!body)return false;
 const path=command.path;
 if(path==="bnpl-contracts")return bnplAcceptanceAcknowledged(p,body,command.accountId);
 if(path==="availability")return availabilityAcknowledged(p,body,command.accountId);
 if(path==="offers")return eq(p.id,body.offerId)&&eq(p.productId,body.productId)&&p.priceRial===body.priceRial&&p.stock===body.stock&&typeof p.version==="number"&&p.version===Number(body.expectedVersion)+1;
 if(path==="service-listings")return eq(p.id,body.listingId)&&eq(p.productId,body.productId)&&p.priceRial===body.priceRial&&p.availabilityNote===body.availabilityNote&&p.version===Number(body.expectedVersion)+1;
 if(path==="catalog-requests")return validCatalogRequest(body)&&catalogRequestAcknowledged(body,p);
 if(path==="tickets")return p.subject===body.subject&&p.message===body.message&&p.state==="OPEN";
 if(path.startsWith("tickets/"))return eq(p.id,path.split("/")[1])&&p.state==="OPEN";
 if(path==="mono-packaging-profiles"){const c=parseMonoPackagingCommand(body),r=parseMonoPackagingProjection(p);return !!c&&!!r&&matchesMonoPackagingCommand(r,c);}
 const [,id,action]=path.split("/");
 if(path.startsWith("orders/"))return eq(p.id,id)&&p.state===body.state&&p.version===Number(body.expectedVersion)+1&&(body.state!=="CANCELLED"||p.cancelledBy==="SELLER"&&p.cancellationReason===body.reason);
 if(path.startsWith("notifications/"))return eq(p.id,id)&&p.read===true;
 if(path.startsWith("returns/")){const incident=obj(p.incident);return !!incident&&eq(incident.id,id)&&p.evidence===body.evidenceReference&&typeof incident[action==="contact"?"firstContactAtUtc":action==="visit"?"doorVisitAtUtc":"replacementOfferedAtUtc"]==="string";}
 return false;
}
export class SellerCommerceClient{
 readonly reviewOnly:boolean=false;
 private readonly base:string|null;
 private submitting=false;
 private readonly store:TokenStore; private readonly pending:PendingStore;private readonly fetchFn:typeof fetch;
 constructor(apiBase:string|undefined,store:TokenStore,pending:PendingStore,fetchFn:typeof fetch=fetch,allowLocalHttp=false){this.base=safeApiBaseUrl(apiBase,allowLocalHttp);this.store=store;this.pending=pending;this.fetchFn=fetchFn;}
 private async request(path:string,token:string|null,method:"GET"|"POST"="GET",command?:SellerCommand):Promise<unknown>{
  if(!this.base)throw new StaffCommerceError(503);
  const target=this.base+"/api/v1"+path,c=new AbortController(),timeout=setTimeout(()=>c.abort(),15000);
  try{
   const r=await this.fetchFn(target,{method,headers:{Accept:"application/json",...(token?{Authorization:"Bearer "+token}:{}),...(command?{"Content-Type":"application/json","Idempotency-Key":command.key,...((command.path==="availability"||command.path==="bnpl-contracts")?{"X-Hana-Expected-Actor":command.accountId}:{})}:{})},...(command?{body:command.body}:{}),cache:"no-store",redirect:"error",signal:c.signal});
   if(r.redirected||r.url&&r.url!==target)throw new StaffCommerceError(503);
   if(token&&await this.store.read()!==token)throw new StaffCommerceError(503,"PACKAGING_ACCOUNT_CHANGED");
   if(r.status===401){if(token&&await this.store.read()===token)await this.store.remove();throw new StaffCommerceError(401);}
   if(!r.ok){const t=await r.text();const body=t.length<=4096?obj(JSON.parse(t)):null;throw new StaffCommerceError([400,403,404,409,429].includes(r.status)?r.status:503,typeof body?.error==="string"?body.error:"");}
   if(r.status!==200||!r.headers.get("content-type")?.includes("application/json"))throw new StaffCommerceError(503);
   const length=r.headers.get("content-length");if(length&&(!/^\d+$/.test(length)||Number(length)>512000))throw new StaffCommerceError(503);
   const raw=await r.text();if(raw.length>512000)throw new StaffCommerceError(503);return JSON.parse(raw);
  }catch(e){if(e instanceof StaffCommerceError)throw e;throw new StaffCommerceError(503);}finally{clearTimeout(timeout);}
 }
 private async tokenFor(accountId:string){
  const token=await this.store.read();if(!token||!pattern.test(token))throw new StaffCommerceError(401);
  const session=obj(await this.request("/auth/session",token));
  if(!session||!eq(session.accountId,accountId)||await this.store.read()!==token)throw new StaffCommerceError(503,"PACKAGING_ACCOUNT_CHANGED");
  const access=parseSellerIdentity(await this.request("/seller/access",token));
  if(!access||await this.store.read()!==token)throw new StaffCommerceError(403);
  return token;
 }
 async get<T>(accountId:string,path:SellerRead,page=1):Promise<T>{
  if(!commerceId(accountId)||!Number.isInteger(page)||page<1||page>10000||!Object.hasOwn(upstream,path))throw new StaffCommerceError(400);
  const token=await this.tokenFor(accountId);
  const value=await this.request(upstream[path]+(path==="report"||path==="availability"?"":"?page="+page),token);
  const parsed=parseStaffCommerce("seller",path,"GET",value,page);if(parsed===null||(path==="availability"&&!ownAvailability(parsed,accountId)))throw new StaffCommerceError(503);
  if(path==="bnpl-contracts"&&(parseBnplContracts(parsed,page,true)?.sellerId?.toLowerCase()!==accountId.toLowerCase()||await this.store.read()!==token))throw new StaffCommerceError(503);
  if(path==="payout-batches"&&(!Array.isArray(parsed)||parsed.some(v=>!v||typeof v!=="object"||!("sellerId" in v)||String(v.sellerId).toLowerCase()!==accountId.toLowerCase())||await this.store.read()!==token))throw new StaffCommerceError(503);
  return parsed as T;
 }
 catalogImage(value:unknown){return this.base&&validCatalogImageUrl(value)?this.base+value:null;}
 async catalog(search:string,page=1){
  if(!search.trim()||search.trim().length>80||!Number.isInteger(page)||page<1||page>10000)throw new StaffCommerceError(400);
  const value=parseBuyerPage(await this.request("/catalog/products?page="+page+"&pageSize=20&search="+encodeURIComponent(search.trim()),null),page);
  if(!value)throw new StaffCommerceError(503);return value;
 }
 async product(id:string):Promise<BuyerProduct|null>{if(!commerceId(id))throw new StaffCommerceError(400);const raw=await this.request("/catalog/products/"+id,null);return parseBuyerProduct(raw,id);}
 async profile(accountId:string){
  const token=await this.tokenFor(accountId);
  const raw=await this.request("/seller/registration",token);
  const result=await loadSellerDraft(async()=>new Response(JSON.stringify(raw),{status:200,headers:{"Content-Type":"application/json"}}));
  if(result.status!=="submitted"||await this.store.read()!==token)throw new StaffCommerceError(503);
  return result;
 }
 async ticketThread(accountId:string,id:string,cursor:string|null=null){
  if(!commerceId(id)||!commerceId(accountId)||cursor!==null&&!commerceId(cursor))throw new StaffCommerceError(400);
  const path="tickets/"+id+"/messages";
  const parsed=parseStaffCommerce("seller",path,"GET",await this.request("/me/"+path+(cursor?"?cursor="+encodeURIComponent(cursor):""),await this.tokenFor(accountId)));
  if(parsed===null)throw new StaffCommerceError(503);
  return parsed as import("../../../packages/buyer-commerce/contracts.ts").BuyerTicketThread;
 }
 async courierStatus(accountId:string,orderId:string){
  if(!commerceId(accountId)||!isCourierOrderId(orderId))throw new StaffCommerceError(400);
  const token=await this.tokenFor(accountId);
  const result=parseSellerCourier(await this.request("/seller/orders/"+orderId+"/courier",token,"POST"),orderId);
  if(!result||await this.store.read()!==token)throw new StaffCommerceError(503);
  return result;
 }
 async purchaseInvoice(accountId:string,orderId:string){
  if(!commerceId(orderId)||!commerceId(accountId))throw new StaffCommerceError(400);
  const path="orders/"+orderId+"/invoice";
  const parsed=parseStaffCommerce("seller",path,"GET",await this.request("/seller/"+path,await this.tokenFor(accountId)));
  if(parsed===null)throw new StaffCommerceError(503);
  return parsed;
 }
 async verifyAccount(accountId:string){await this.tokenFor(accountId);}
 async pendingCommand(){return parseSellerPending(await this.pending.read());}
 async submit(command:SellerCommand){
  if(this.submitting)throw new StaffCommerceError(503);this.submitting=true;
  try{return await this.submitLocked(command);}finally{this.submitting=false;}
 }
 private async submitLocked(command:SellerCommand){
  const checked=parseSellerPending(JSON.stringify(command));if(!checked)throw new StaffCommerceError(400);
  const existing=await this.pendingCommand();if(existing&&JSON.stringify(existing)!==JSON.stringify(checked))throw new StaffCommerceError(503);
  const token=await this.tokenFor(checked.accountId);
  if(!existing){await this.pending.write(JSON.stringify(checked));const restored=await this.pendingCommand();if(!restored||JSON.stringify(restored)!==JSON.stringify(checked))throw new StaffCommerceError(503);}
  if(await this.store.read()!==token)throw new StaffCommerceError(503,"PACKAGING_ACCOUNT_CHANGED");
  try{
   const raw=await this.request(writePath(checked.path),token,"POST",checked);
   const value=parseStaffCommerce("seller",checked.path,"POST",raw);if(value===null||!sellerAcknowledges(checked,value))throw new StaffCommerceError(503);
   if((await this.pendingCommand())?.key!==checked.key)throw new StaffCommerceError(503);
   await this.pending.remove();return value;
  }catch(e){
   if(e instanceof StaffCommerceError&&[400,403,404,409].includes(e.status)&&(await this.pendingCommand())?.key===checked.key)await this.pending.remove();
   throw e;
  }
 }
}
