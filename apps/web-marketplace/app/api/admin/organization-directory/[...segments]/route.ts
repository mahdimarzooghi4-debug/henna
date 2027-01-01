import {NextRequest,NextResponse} from "next/server";
import {accessTokenPattern,hanaAuthApiUrl,isSameOrigin,noStore,sessionCookieName} from "../../../../../lib/server-auth";
import {row,uuid,parseLead} from "../../../../../lib/workforce-contract";
import {parseOrgDirectoryPage,parseOrgMember,parseOrgProgram,parseOrgAdminPage,orgDirectoryPayload,type DirectoryAction} from "../../../../../lib/organization-admin-directory";
import {parseOnboardingReceipt} from "../../../../../lib/organization-onboarding";
const fail=(status:number)=>NextResponse.json({message:status===409?"وضعیت پرونده تغییر کرده یا تأیید لازم ثبت نشده است.":"دریافت یا ثبت اطلاعات سازمان تأیید نشد."},{status,headers:noStore});
async function text(stream:ReadableStream<Uint8Array>|null,max:number){if(!stream)throw Error();const reader=stream.getReader();let n=0,s="";const d=new TextDecoder("utf-8",{fatal:true});try{for(;;){const part=await reader.read();if(part.done)break;n+=part.value.byteLength;if(n>max){await reader.cancel();throw Error();}s+=d.decode(part.value,{stream:true});}}finally{reader.releaseLock();}return s+d.decode();}
async function forward(request:NextRequest,segments:string[],method:"GET"|"POST"){
 const token=request.cookies.get(sessionCookieName)?.value;if(!token||!accessTokenPattern.test(token))return fail(401);
 const [kind,id]=segments;let path="",page=1,key="",actor="",input:Record<string,unknown>|null=null,action:DirectoryAction|null=null;
 if(method==="GET"){
  const params=request.nextUrl.searchParams;const n=params.get("page")??"1";if(!/^[1-9][0-9]{0,4}$/.test(n)||Number(n)>10000)return fail(400);page=Number(n);
  const search=params.get("search")??"";if(search.length>200||/[\u0000-\u001f\u007f]/.test(search))return fail(400);
  if(kind==="leads"&&segments.length===1){if([...params.keys()].some(k=>!["page","search","type","status"].includes(k)))return fail(400);const type=params.get("type")??"ALL",status=params.get("status")??"ALL";if(!["ALL","SUPPORTIVE","COMMERCIAL","BOTH"].includes(type)||!["ALL","NEW","FOLLOW_UP","AGREED","REJECTED"].includes(status))return fail(400);path="/api/v1/workforce/organization-leads?"+new URLSearchParams({page:n,search,type,status});}
  else if(kind==="list"&&segments.length===1){if([...params.keys()].some(k=>!["page","search","type","managerState"].includes(k)))return fail(400);const type=params.get("type")??"ALL",managerState=params.get("managerState")??"ALL";if(!["ALL","SUPPORTIVE","COMMERCIAL","BOTH","UNCLASSIFIED"].includes(type)||!["ALL","MANAGED","UNMANAGED"].includes(managerState))return fail(400);path="/api/v1/workforce/organization-directory?"+new URLSearchParams({page:n,search,type,managerState});}
  else if(kind==="members"&&segments.length===2&&uuid(id)){if([...params.keys()].some(k=>!["page","search","group","state"].includes(k)))return fail(400);const group=params.get("group")??"ALL",state=params.get("state")??"ALL";if(!["ALL","MANAGER","EMPLOYEE","SUPPORT_RECIPIENT"].includes(group)||!["ALL","ACTIVE","PENDING","REVOKED"].includes(state))return fail(400);path="/api/v1/workforce/organization-members/"+id+"?"+new URLSearchParams({page:n,search,group,state});}
  else if(kind==="programs"&&segments.length===2&&uuid(id)&&[...params.keys()].every(k=>k==="page"))path="/api/v1/workforce/organization-programs/"+id+"?page="+n;
  else return fail(404);
 }else{
  if(!isSameOrigin(request))return fail(403);if(segments.length!==1||request.nextUrl.searchParams.size||!["manual","grant","revoke","classify","lead-status","open"].includes(kind))return fail(404);
  action=kind as DirectoryAction;key=request.headers.get("idempotency-key")??"";actor=request.headers.get("x-hana-expected-actor")??"";if(!uuid(key)||!uuid(actor)||!(request.headers.get("content-type")??"").startsWith("application/json"))return fail(400);
  try{input=orgDirectoryPayload(action,JSON.parse(await text(request.body,16000)));}catch{return fail(400);}if(!input)return fail(400);
  path="/api/v1/commerce/commands/"+({manual:"CREATE_MANUAL_ORGANIZATION_ONBOARDING",grant:"GRANT_ORGANIZATION_MEMBER",revoke:"REVOKE_ORGANIZATION_MEMBER",classify:"CLASSIFY_ORGANIZATION","lead-status":"UPDATE_ORGANIZATION_LEAD",open:"OPEN_ORGANIZATION_ONBOARDING"}[action]);
 }
 const target=hanaAuthApiUrl(path);if(!target)return fail(503);
 try{
  const r=await fetch(target,{method,cache:"no-store",redirect:"error",signal:AbortSignal.timeout(15000),headers:{Authorization:"Bearer "+token,Accept:"application/json",...(input?{"Content-Type":"application/json","Idempotency-Key":key,"X-Hana-Expected-Actor":actor}:{})},...(input?{body:JSON.stringify(input)}:{})});
  if(!r.ok)return fail([400,401,403,404,409,429].includes(r.status)?r.status:503);
  const raw=JSON.parse(await text(r.body,512000));
  if(action==="manual"||action==="open"){const parsed=parseOnboardingReceipt(raw);return parsed?.state==="DRAFT"&&parsed.version===1?NextResponse.json(parsed,{headers:noStore}):fail(503);}
  if(action==="lead-status"){const v=row(raw);return v&&v.leadId===input?.leadId&&v.status===input?.status&&v.version===Number(input?.expectedVersion)+1?NextResponse.json(v,{headers:noStore}):fail(503);}
  if(action==="grant"||action==="revoke"){const v=row(raw);const valid=v&&uuid(v.Id)&&uuid(v.OrganizationId)&&uuid(v.AccountId)&&(action==="revoke"?v.Id===input?.membershipId&&v.Role==="REVOKED":v.OrganizationId===input?.organizationId&&v.AccountId===input?.accountId&&v.Role===input?.role&&(v.Role==="MANAGER"||v.MemberGroup===input?.memberGroup));return valid?NextResponse.json({membershipId:v.Id},{headers:noStore}):fail(503);}
  if(action==="classify"){const v=row(raw);return v&&v.Id===input?.organizationId&&v.CooperationType===input?.cooperationType?NextResponse.json({organizationId:v.Id,cooperationType:v.CooperationType},{headers:noStore}):fail(503);}
  const parsed=kind==="leads"?parseOrgAdminPage(raw,page,parseLead):kind==="list"?parseOrgDirectoryPage(raw,page):kind==="members"?parseOrgAdminPage(raw,page,parseOrgMember,id):parseOrgAdminPage(raw,page,parseOrgProgram,id);
  return parsed?NextResponse.json(parsed,{headers:noStore}):fail(503);
 }catch{return fail(503);}
}
export async function GET(request:NextRequest,{params}:{params:Promise<{segments:string[]}>}){return forward(request,(await params).segments,"GET");}
export async function POST(request:NextRequest,{params}:{params:Promise<{segments:string[]}>}){return forward(request,(await params).segments,"POST");}
