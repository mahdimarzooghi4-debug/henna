import {NextRequest,NextResponse} from "next/server";
import {accessTokenPattern,hanaAuthApiUrl,isSameOrigin,noStore,sessionCookieName} from "../../../../../lib/server-auth";
import {orgId} from "../../../../../lib/organization-support";
import {creditActions,creditRequestPayload,parseCreditRequests,parseCandidates,parsePlan,parseAllocation,parseOrganizationModelPreview,type CreditAction} from "../../../../../lib/organization-credit-requests";
const fail=(status:number,message="ثبت یا دریافت طرح سازمانی تأیید نشد.")=>NextResponse.json({message},{status,headers:noStore});
async function body(stream:ReadableStream<Uint8Array>|null,max:number){if(!stream)throw Error();const reader=stream.getReader(),decoder=new TextDecoder("utf-8",{fatal:true});let size=0,value="";try{for(;;){const r=await reader.read();if(r.done)break;size+=r.value.byteLength;if(size>max){await reader.cancel();throw Error();}value+=decoder.decode(r.value,{stream:true});}}finally{reader.releaseLock();}return JSON.parse(value+decoder.decode());}
async function forward(request:NextRequest,segments:string[],method:"GET"|"POST"){
 const token=request.cookies.get(sessionCookieName)?.value;if(!token||!accessTokenPattern.test(token))return fail(401);
 const scope=segments[0],org=segments[1],part=segments[2],programId=segments[3];
 if(scope!=="manager"&&scope!=="finance")return fail(404);
 const p=request.nextUrl.searchParams.get("page")??"1";if(!/^[1-9][0-9]{0,4}$/.test(p)||Number(p)>10000||request.nextUrl.searchParams.size>1||request.nextUrl.searchParams.size===1&&!request.nextUrl.searchParams.has("page"))return fail(400);
 const page=Number(p);let path="",action:CreditAction|null=null,input:Record<string,unknown>|null=null,key="";
 if(method==="GET"){
  if(scope==="finance"&&segments.length===2&&org==="list")path="/api/v1/finance/organization-credit-requests?page="+p;
  else if(scope==="manager"&&orgId(org)&&segments.length===3&&part==="list")path="/api/v1/organization/"+org+"/credit-requests?page="+p;
  else if(scope==="manager"&&orgId(org)&&segments.length===4&&part==="candidates"&&orgId(programId))path="/api/v1/organization/"+org+"/allocation-candidates?programId="+programId+"&page="+p;
  else return fail(404);
 }else{
  if(!isSameOrigin(request))return fail(403);
  if(request.nextUrl.searchParams.size||segments.length!==3||!orgId(org)||!(scope==="manager"&&["save","submit","withdraw","allocate","allocateModel","previewModel","withdrawAllocation"].includes(part)||scope==="finance"&&["review","fund","reviewAllocation"].includes(part)))return fail(404);
  action=part as CreditAction;key=request.headers.get("idempotency-key")??"";if(!orgId(key))return fail(400);
  if(!(request.headers.get("content-type")??"").startsWith("application/json"))return fail(400);
  try{input=creditRequestPayload(action,org,await body(request.body,64000));}catch{return fail(400);}if(!input)return fail(400);
  path="/api/v1/commerce/commands/"+creditActions[action];
 }
 const url=hanaAuthApiUrl(path);if(!url)return fail(503);
 try{const r=await fetch(url,{method,cache:"no-store",redirect:"error",signal:AbortSignal.timeout(15000),headers:{Accept:"application/json",Authorization:"Bearer "+token,...(key?{"Idempotency-Key":key,"Content-Type":"application/json"}:{})},...(input?{body:JSON.stringify(input)}:{})});
  if(!r.ok)return fail([400,401,403,404,409,429].includes(r.status)?r.status:503,r.status===409?"وضعیت درخواست یا اعتبار تغییر کرده است. فهرست را تازه‌سازی کنید.":undefined);
  const d=await body(r.body,512000);let parsed:unknown=null;
  if(action==="previewModel")parsed=parseOrganizationModelPreview(d,input?.programId as string);
  else if(action){const item=["allocate","allocateModel","withdrawAllocation","reviewAllocation"].includes(action)?parseAllocation(d,org):parsePlan(d,org);parsed=item&&(!input?.requestId||item.id===input.requestId)?item:null;}
  else if(scope==="finance")parsed=parseCreditRequests(d,null,page);
  else if(part==="list")parsed=parseCreditRequests(d,org,page);
  else parsed=parseCandidates(d,org,programId,page);
  return parsed?NextResponse.json(parsed,{headers:noStore}):fail(503);
 }catch{return fail(503);}
}
export async function GET(request:NextRequest,{params}:{params:Promise<{segments:string[]}>}){return forward(request,(await params).segments,"GET");}
export async function POST(request:NextRequest,{params}:{params:Promise<{segments:string[]}>}){return forward(request,(await params).segments,"POST");}
