import {NextRequest,NextResponse} from "next/server";
import {accessTokenPattern,hanaAuthApiUrl,isSameOrigin,noStore,sessionCookieName} from "../../../../../lib/server-auth";
import {uuid} from "../../../../../lib/workforce-contract";
import {parseContent,parseIssuer,parseAudit,parsePage,settingsActions,settingsCommand,settingsResult} from "../../../../../lib/admin-settings";
import {parseExternalIntegrationStatus} from "../../../../../lib/external-integration-status";
const fail=(status:number)=>NextResponse.json({message:status===403?"دسترسی مدیر لازم است.":status===409?"اطلاعات تغییر کرده است؛ دوباره بررسی کنید.":"دریافت یا ثبت اطلاعات تأیید نشد."},{status,headers:noStore});
async function bounded(source:Request|Response,max:number){if(!source.body)throw Error();const rd=source.body.getReader(),dec=new TextDecoder("utf-8",{fatal:true});let n=0,out="";try{for(;;){const p=await rd.read();if(p.done)break;n+=p.value.length;if(n>max){await rd.cancel();throw Error();}out+=dec.decode(p.value,{stream:true});}return JSON.parse(out+dec.decode()) as unknown;}finally{rd.releaseLock();}}
type Params={params:Promise<{segments:string[]}>};
async function forward(req:NextRequest,{params}:Params,method:"GET"|"POST"){const [kind,action,...rest]=(await params).segments,q=req.nextUrl.searchParams,token=req.cookies.get(sessionCookieName)?.value;
 if(!token||!accessTokenPattern.test(token))return fail(401);const actor=req.headers.get("X-Hana-Expected-Actor");if(!uuid(actor)||rest.length||new Set(q.keys()).size!==q.size)return fail(400);
 const headers:Record<string,string>={Authorization:"Bearer "+token,"X-Hana-Expected-Actor":actor,Accept:"application/json"};let path="",body:string|undefined,parse:(x:unknown)=>unknown=()=>null;
 try{
 if(method==="GET"){if(action)return fail(400);const raw=q.get("page")??"1",page=Number(raw),search=q.get("search")??"";if(!/^[1-9][0-9]{0,4}$/.test(raw)||page>10000||search.length>200||/[\x00-\x1f\x7f]/.test(search))return fail(400);
  if(kind==="issuer"&&!q.size){path="/api/v1/workforce/settings/issuer";parse=parseIssuer;}
  else if(kind==="integrations"&&!q.size){path="/api/v1/admin/integrations/status";parse=parseExternalIntegrationStatus;}
  else if(kind==="content"&&[...q.keys()].every(k=>["page","search","state"].includes(k))){const state=q.get("state")??"ALL";if(!["ALL","DRAFT","PUBLISHED"].includes(state))return fail(400);path="/api/v1/workforce/content?"+new URLSearchParams({page:raw,search,state});parse=x=>{const p=parsePage(x,page,parseContent);return p&&p.items.every(v=>state==="ALL"||v.published===(state==="PUBLISHED"))?p:null;};}
  else if(kind==="audit"&&[...q.keys()].every(k=>["page","days","search","role","action"].includes(k))){const days=q.get("days")??"1",role=q.get("role")??"ALL",event=q.get("action")??"ALL";if(!["1","7","30"].includes(days)||!["ALL","ADMIN","SUPPORT","OPERATIONS","FINANCE","UNKNOWN"].includes(role)||!/^[A-Z_]{1,80}$/.test(event))return fail(400);path="/api/v1/workforce/settings/audit?"+new URLSearchParams({page:raw,days,search,role,action:event});parse=x=>{const p=parsePage(x,page,parseAudit);return p&&p.items.every(v=>(role==="ALL"||v.role===role)&&(event==="ALL"||v.action===event))?p:null;};}
  else return fail(400);
 }else{if(!isSameOrigin(req))return fail(403);const key=req.headers.get("Idempotency-Key");if(kind!=="commands"||!settingsActions.some(x=>x===action)||q.size||!uuid(key)||!req.headers.get("Content-Type")?.startsWith("application/json"))return fail(400);const input=await bounded(req,65000);if(!settingsCommand(action,input))return fail(400);path="/api/v1/commerce/commands/"+action;headers["Content-Type"]="application/json";headers["Idempotency-Key"]=key;body=JSON.stringify(input);parse=x=>settingsResult(action,input,x);}
 const url=hanaAuthApiUrl(path);if(!url)return fail(503);const r=await fetch(url,{method,body,headers,cache:"no-store",redirect:"error",signal:AbortSignal.timeout(20000)});if(!r.ok)return fail([400,401,403,404,409,429].includes(r.status)?r.status:503);const result=parse(await bounded(r,512000));return result?NextResponse.json(result,{headers:noStore}):fail(503);
 }catch{return fail(503);}
}
export const GET=(r:NextRequest,p:Params)=>forward(r,p,"GET");export const POST=(r:NextRequest,p:Params)=>forward(r,p,"POST");
