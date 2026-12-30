import {NextRequest,NextResponse} from "next/server";
import {accessTokenPattern,hanaAuthApiUrl,isSameOrigin,noStore,sessionCookieName} from "../../../../../lib/server-auth";
import {parseTicketThread} from "../../../../../../../packages/buyer-commerce/contracts.ts";
import {parseOrgThread} from "../../../../../lib/organization-support";
import {parseSupportShipping} from "../../../../../lib/support-shipping";
import {uuid} from "../../../../../lib/workforce-contract";
import {parseTicketPage,parseIncidentPage,parseOrderPage,supportActions,supportCommand,supportResult,ticketOrigins,ticketStates,incidentTypes,incidentStates,normalizeRef} from "../../../../../lib/admin-support";
const fail=(s:number)=>NextResponse.json({message:s===403?"دسترسی لازم را ندارید.":s===409?"پرونده تغییر کرده یا نیازمند بررسی است.":"دریافت یا ثبت اطلاعات پشتیبانی تأیید نشد."},{status:s,headers:noStore});
const status=(s:number)=>[400,401,403,404,409,429].includes(s)?s:503;
const own=(o:object,s:string)=>s==="ALL"||Object.prototype.hasOwnProperty.call(o,s);
async function bounded(source:Request|Response,max:number){if(!source.body)throw Error();const rd=source.body.getReader(),dec=new TextDecoder("utf-8",{fatal:true});let n=0,out="";try{for(;;){const p=await rd.read();if(p.done)break;n+=p.value.length;if(n>max){await rd.cancel();throw Error();}out+=dec.decode(p.value,{stream:true});}return JSON.parse(out+dec.decode()) as unknown;}finally{rd.releaseLock();}}
type Params={params:Promise<{segments:string[]}>};
async function forward(req:NextRequest,{params}:Params,method:"GET"|"POST"){
 const [kind,action,sub,...extra]=(await params).segments,q=req.nextUrl.searchParams,token=req.cookies.get(sessionCookieName)?.value;
 if(!token||!accessTokenPattern.test(token))return fail(401);
 const actor=req.headers.get("X-Hana-Expected-Actor");if(!uuid(actor)||extra.length||new Set(q.keys()).size!==q.size)return fail(400);
 const headers:Record<string,string>={Authorization:"Bearer "+token,Accept:"application/json","X-Hana-Expected-Actor":actor};let path="",body:string|undefined,parse:(v:unknown)=>unknown=()=>null;
 try{
 if(method==="GET"){
  if(kind==="thread"&&uuid(action)&&!sub&&[...q.keys()].every(k=>k==="cursor")&&(!q.has("cursor")||uuid(q.get("cursor")))){
   path="/api/v1/support/tickets/"+action+"/messages"+(q.size?"?"+q:"");parse=v=>parseTicketThread(v,action);
  }else if(kind==="organization-thread"&&uuid(action)&&uuid(sub)&&[...q.keys()].every(k=>k==="page")&&/^[1-9][0-9]{0,2}$/.test(q.get("page")??"1")&&Number(q.get("page")??"1")<=500){
   const n=Number(q.get("page")??"1");path="/api/v1/support/organization-tickets/"+action+"/"+sub+"/messages?page="+n;parse=v=>parseOrgThread(v,action,sub,n);
  }else if(kind==="shipping"&&uuid(action)&&!sub&&!q.size){path="/api/v1/support/orders/"+action+"/shipping";parse=v=>parseSupportShipping(v,action);}
  else {
  if(action||sub)return fail(404);
  const raw=q.get("page")??"1",page=Number(raw),search=q.get("search")??"",ref=normalizeRef(search);
  if(!/^[1-9][0-9]{0,4}$/.test(raw)||page>10000||!/^[a-fA-F0-9۰-۹٠-٩-]{0,36}$/.test(search)||!/^[A-F0-9]{0,32}$/.test(ref))return fail(400);
  if(kind==="tickets"&&[...q.keys()].every(k=>["page","search","origin","subject","state"].includes(k))){
   const origin=q.get("origin")??"ALL",subject=q.get("subject")??"",state=q.get("state")??"ALL";if(!own(ticketOrigins,origin)||!own(ticketStates,state)||subject.length>120||/[\x00-\x1f\x7f]/.test(subject))return fail(400);
   path="/api/v1/support/directory/tickets?"+new URLSearchParams({page:raw,search,origin,subject,state});parse=v=>{const d=parseTicketPage(v,page);return d&&d.items.every(t=>(origin==="ALL"||t.origin===origin)&&(state==="ALL"||t.state===state)&&(!ref||t.ticketId.replace(/-/g,"").toUpperCase().startsWith(ref)||t.orderId?.replace(/-/g,"").toUpperCase().startsWith(ref)))?d:null;};
  }else if(kind==="incidents"&&[...q.keys()].every(k=>["page","search","type","state","returnsOnly"].includes(k))){
   const type=q.get("type")??"ALL",state=q.get("state")??"ALL",returnsOnly=q.get("returnsOnly")??"false";if(!own(incidentTypes,type)||!own(incidentStates,state)||!["true","false"].includes(returnsOnly))return fail(400);
   path="/api/v1/support/directory/incidents?"+new URLSearchParams({page:raw,search,type,state,returnsOnly});parse=v=>{const d=parseIncidentPage(v,page);return d&&d.items.every(t=>(type==="ALL"||t.type===type)&&(state==="ALL"||t.state===state)&&(returnsOnly==="false"||t.returnDueAtUtc!==null)&&(!ref||t.orderId.replace(/-/g,"").toUpperCase().startsWith(ref)))?d:null;};
  }else if(kind==="orders"&&[...q.keys()].every(k=>["page","search"].includes(k))&&ref.length>=4){path="/api/v1/support/directory/orders?"+new URLSearchParams({page:raw,search});parse=v=>{const d=parseOrderPage(v,page);return d&&d.items.every(o=>o.orderId.replace(/-/g,"").toUpperCase().startsWith(ref))?d:null;};}
  else return fail(400);
 }
 }else{
  if(!isSameOrigin(req))return fail(403);
  const key=req.headers.get("Idempotency-Key");if(kind!=="commands"||sub||!supportActions.some(a=>a===action)||q.size||!uuid(key)||!req.headers.get("Content-Type")?.startsWith("application/json"))return fail(400);
  const input=await bounded(req,12000);if(!supportCommand(action,input))return fail(400);
  path="/api/v1/commerce/commands/"+action;body=JSON.stringify(input);headers["Content-Type"]="application/json";headers["Idempotency-Key"]=key;parse=v=>supportResult(action,input,v);
 }
 const target=hanaAuthApiUrl(path);if(!target)return fail(503);const response=await fetch(target,{method,body,headers,cache:"no-store",redirect:"error",signal:AbortSignal.timeout(20000)});
 if(!response.ok)return fail(status(response.status));const result=parse(await bounded(response,512000));return result?NextResponse.json(result,{headers:noStore}):fail(503);
 }catch{return fail(503);}
}
export const GET=(r:NextRequest,p:Params)=>forward(r,p,"GET");
export const POST=(r:NextRequest,p:Params)=>forward(r,p,"POST");
