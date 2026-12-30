import {NextRequest,NextResponse} from "next/server";
import {accessTokenPattern,hanaAuthApiUrl,isSameOrigin,noStore,sessionCookieName} from "../../../../../lib/server-auth";
import {orgId,orgSupportPayload,parseOrgTicket,parseOrgThread,parseOrgWorkspace,parseOrgQueue,type OrgSupportAction} from "../../../../../lib/organization-support";
const fail=(status:number,message="دریافت یا ثبت درخواست سازمانی تأیید نشد.")=>NextResponse.json({message},{status,headers:noStore});
async function body(stream:ReadableStream<Uint8Array>|null,max:number){if(!stream)throw Error();const reader=stream.getReader(),decoder=new TextDecoder("utf-8",{fatal:true});let size=0,value="";try{for(;;){const r=await reader.read();if(r.done)break;size+=r.value.byteLength;if(size>max){await reader.cancel();throw Error();}value+=decoder.decode(r.value,{stream:true});}}finally{reader.releaseLock();}return JSON.parse(value+decoder.decode());}
async function forward(request:NextRequest,segments:string[],method:"GET"|"POST"){
 const token=request.cookies.get(sessionCookieName)?.value;if(!token||!accessTokenPattern.test(token))return fail(401);
 const scope=segments[0],org=segments[1],part=segments[2],ticketId=segments[3];
 if(scope!=="manager"&&scope!=="support")return fail(404);
 const p=request.nextUrl.searchParams.get("page")??"1";if(!/^[1-9][0-9]{0,4}$/.test(p)||Number(p)>10000||request.nextUrl.searchParams.size>1||request.nextUrl.searchParams.size===1&&!request.nextUrl.searchParams.has("page"))return fail(400);
 const page=Number(p);let path="",action:OrgSupportAction|null=null,input:Record<string,unknown>|null=null,key="";
 if(method==="GET"){
  if(scope==="support"&&segments.length===2&&org==="list")path="/api/v1/support/organization-tickets?page="+p;
  else if(orgId(org)&&scope==="manager"&&segments.length===3&&part==="list")path="/api/v1/organization/"+org+"/support?page="+p;
  else if(orgId(org)&&segments.length===5&&part==="tickets"&&orgId(ticketId)&&segments[4]==="messages"&&page<=500)path=(scope==="manager"?"/api/v1/organization/"+org+"/support/":"/api/v1/support/organization-tickets/"+org+"/")+ticketId+"/messages?page="+p;
  else return fail(404);
 }else{
  if(!isSameOrigin(request))return fail(403);
  if(request.nextUrl.searchParams.size||segments.length!==3||!orgId(org)||!(scope==="manager"&&["open","followup","read"].includes(part)||scope==="support"&&part==="reply"))return fail(404);
  action=part as OrgSupportAction;key=request.headers.get("idempotency-key")??"";if(!orgId(key))return fail(400);
  if(!(request.headers.get("content-type")??"").startsWith("application/json"))return fail(400);
  try{input=orgSupportPayload(action,org,await body(request.body,16000));}catch{return fail(400);}
  if(!input)return fail(400);
  const commands={open:"OPEN_ORGANIZATION_TICKET",followup:"FOLLOWUP_ORGANIZATION_TICKET",reply:"REPLY_ORGANIZATION_TICKET",read:"READ_ORGANIZATION_NOTIFICATION"};
  path="/api/v1/commerce/commands/"+commands[action];
 }
 const url=hanaAuthApiUrl(path);if(!url)return fail(503);
 try{
  const r=await fetch(url,{method,cache:"no-store",redirect:"error",signal:AbortSignal.timeout(15000),headers:{Accept:"application/json",Authorization:"Bearer "+token,...(key?{"Idempotency-Key":key,"Content-Type":"application/json"}:{})},...(input?{body:JSON.stringify(input)}:{})});
  if(!r.ok)return fail([400,401,403,404,409,429].includes(r.status)?r.status:503,r.status===409?"درخواست تغییر کرده یا قبلاً ثبت شده است. فهرست را تازه‌سازی کنید.":undefined);
  const d=await body(r.body,512000);let parsed:unknown=null;
  if(action==="read")parsed=d?.organizationId===org&&d?.noticeId===input?.noticeId&&d?.read===true?{organizationId:org,noticeId:d.noticeId,read:true}:null;
  else if(action)parsed=parseOrgTicket(d,org,typeof input?.ticketId==="string"?input.ticketId:undefined);
  else if(scope==="support"&&org==="list")parsed=parseOrgQueue(d,page);
  else if(part==="list")parsed=parseOrgWorkspace(d,org,page);
  else parsed=parseOrgThread(d,org,ticketId,page);
  return parsed?NextResponse.json(parsed,{headers:noStore}):fail(503);
 }catch{return fail(503);}
}
export async function GET(request:NextRequest,{params}:{params:Promise<{segments:string[]}>}){return forward(request,(await params).segments,"GET");}
export async function POST(request:NextRequest,{params}:{params:Promise<{segments:string[]}>}){return forward(request,(await params).segments,"POST");}
