import {NextRequest,NextResponse} from "next/server";
import {accessTokenPattern,hanaAuthApiUrl,isSameOrigin,noStore,sessionCookieName} from "../../../../../lib/server-auth";
import {uuid} from "../../../../../lib/workforce-contract";
import {onboardingPayload,parseOnboardingCase,parseOnboardingPage,parseOnboardingReceipt,type OnboardingAction} from "../../../../../lib/organization-onboarding";
const error=(status:number,message="دریافت یا ثبت پرونده تأیید نشد.")=>NextResponse.json({message},{status,headers:noStore});
async function limited(stream:ReadableStream<Uint8Array>|null,max:number){if(!stream)throw Error();const reader=stream.getReader();let total=0;const chunks:Uint8Array[]=[];try{for(;;){const part=await reader.read();if(part.done)break;total+=part.value.byteLength;if(total>max){await reader.cancel();throw Error("Size limit");}chunks.push(part.value);}}finally{reader.releaseLock();}const bytes=new Uint8Array(total);let offset=0;for(const b of chunks){bytes.set(b,offset);offset+=b.length;}return bytes;}
const json=async(s:ReadableStream<Uint8Array>|null,max:number)=>JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(await limited(s,max)));
async function forward(request:NextRequest,segments:string[],method:"GET"|"POST"){
 const token=request.cookies.get(sessionCookieName)?.value;if(!token||!accessTokenPattern.test(token))return error(401);
 const [scope,part,sub,fileId]=segments;const reviewer=scope==="reviewer";if(!reviewer&&scope!=="representative")return error(404);
 const base=reviewer?"/api/v1/workforce/organization-onboarding":"/api/v1/organization/onboarding";
 let path="",page=1,action:OnboardingAction|null=null,payload:Record<string,unknown>|null=null,key="",actor="",file=false;
 if(method==="GET"){
  const params=request.nextUrl.searchParams;
  if(segments.length===2&&part==="list"){
   const n=params.get("page")??"1";if(!/^[1-9][0-9]{0,4}$/.test(n)||Number(n)>10000||params.size>1||params.size===1&&!params.has("page"))return error(400);page=Number(n);path=base+"?page="+n;
  }else if(!params.size&&uuid(part)&&segments.length===2)path=base+"/"+part;
  else if(!params.size&&uuid(part)&&sub==="files"&&uuid(fileId)&&segments.length===4){path=base+"/"+part+"/files/"+fileId;file=true;}
  else return error(404);
 }else{
  if(!isSameOrigin(request))return error(403);
  if(segments.length!==2||request.nextUrl.searchParams.size||!["details","upload","submit","decide","message"].includes(part))return error(404);
  action=part as OnboardingAction;key=request.headers.get("idempotency-key")??"";actor=request.headers.get("x-hana-expected-actor")??"";
  if(!uuid(key)||!uuid(actor)||!(request.headers.get("content-type")??"").startsWith("application/json"))return error(400);
  try{payload=onboardingPayload(action,reviewer,await json(request.body,action==="upload"?2850000:16000));}catch{return error(400);}
  if(!payload)return error(400);
  const commands={details:"SAVE_ORGANIZATION_ONBOARDING_DETAILS",upload:"UPLOAD_ORGANIZATION_ONBOARDING_FILE",submit:"SUBMIT_ORGANIZATION_ONBOARDING",decide:"DECIDE_ORGANIZATION_ONBOARDING",message:reviewer?"REPLY_ORGANIZATION_ONBOARDING":"SEND_ORGANIZATION_ONBOARDING_MESSAGE"};
  path=action==="upload"?"/api/v1/organization/onboarding/files":"/api/v1/commerce/commands/"+commands[action];
 }
 const url=hanaAuthApiUrl(path);if(!url)return error(503);
 try{
  const r=await fetch(url,{method,cache:"no-store",redirect:"error",signal:AbortSignal.timeout(file||action==="upload"?30000:15000),headers:{Accept:file?"application/pdf,image/png,image/jpeg":"application/json",Authorization:"Bearer "+token,...(payload?{"Content-Type":"application/json","Idempotency-Key":key,"X-Hana-Expected-Actor":actor}:{})},...(payload?{body:JSON.stringify(payload)}:{})});
  if(!r.ok)return error([400,401,403,404,409,429].includes(r.status)?r.status:503,r.status===409?"وضعیت پرونده تغییر کرده یا مدارک کامل نیست. اطلاعات را تازه‌سازی کنید.":undefined);
  if(file){
   const type=r.headers.get("content-type")?.split(";")[0];if(!type||!["application/pdf","image/png","image/jpeg"].includes(type))return error(503);
   const bytes=await limited(r.body,2*1024*1024);if(bytes.length<12)return error(503);
   const ext=type==="application/pdf"?"pdf":type==="image/png"?"png":"jpg";
   return new NextResponse(bytes.buffer as ArrayBuffer,{headers:{...noStore,"Content-Type":type,"Content-Disposition":'attachment; filename="organization-document.'+ext+'"',"X-Content-Type-Options":"nosniff","Content-Security-Policy":"default-src 'none'; sandbox"}});
  }
  const raw=await json(r.body,5*1024*1024);
  if(action){const result=parseOnboardingReceipt(raw);const expectedState=action==="submit"?"SUBMITTED":action==="decide"?payload?.decision==="APPROVE"?"APPROVED":payload?.decision==="REJECT"?"REJECTED":"CORRECTION":null;if(!result||result.onboardingId!==payload?.onboardingId||result.version!==Number(payload?.expectedVersion)+1||expectedState&&result.state!==expectedState)return error(503);return NextResponse.json(result,{headers:noStore});}
  const result=part==="list"?parseOnboardingPage(raw,reviewer,page):parseOnboardingCase(raw,reviewer);
  return result&&("items" in result||result.onboardingId===part)?NextResponse.json(result,{headers:noStore}):error(503);
 }catch{return error(503);}
}
export async function GET(request:NextRequest,{params}:{params:Promise<{segments:string[]}>}){return forward(request,(await params).segments,"GET");}
export async function POST(request:NextRequest,{params}:{params:Promise<{segments:string[]}>}){return forward(request,(await params).segments,"POST");}
