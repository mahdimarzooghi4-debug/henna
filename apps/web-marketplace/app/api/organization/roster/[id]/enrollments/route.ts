import {NextRequest,NextResponse} from "next/server";
import {accessTokenPattern,hanaAuthApiUrl,noStore,sessionCookieName} from "../../../../../../lib/server-auth";
import {uuid} from "../../../../../../lib/workforce-contract";
import {parseEnrollmentItems} from "../../../../../../lib/organization-enrollment";
const fail=(status:number)=>NextResponse.json({message:"دریافت افراد ثبت‌شده تأیید نشد."},{status,headers:noStore});
export async function GET(request:NextRequest,{params}:{params:Promise<{id:string}>}){
 const {id}=await params;const p=request.nextUrl.searchParams.get("page")??"1";
 if(!uuid(id)||!/^[1-9][0-9]{0,4}$/.test(p)||Number(p)>10000||request.nextUrl.searchParams.size>1||request.nextUrl.searchParams.size===1&&!request.nextUrl.searchParams.has("page"))return fail(400);
 const token=request.cookies.get(sessionCookieName)?.value;if(!token||!accessTokenPattern.test(token))return fail(401);
 const target=hanaAuthApiUrl("/api/v1/organization/"+id+"/enrollments?page="+p);if(!target)return fail(503);
 try{
  const r=await fetch(target,{cache:"no-store",redirect:"error",signal:AbortSignal.timeout(15000),headers:{Accept:"application/json",Authorization:"Bearer "+token}});
  if(!r.ok)return fail([401,403,404].includes(r.status)?r.status:503);
  if(!r.body)return fail(503);const reader=r.body.getReader(),decoder=new TextDecoder("utf-8",{fatal:true});let size=0,raw="";try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>32768){await reader.cancel();return fail(503);}raw+=decoder.decode(value,{stream:true});}}finally{reader.releaseLock();}
  const x=JSON.parse(raw+decoder.decode());if(x.organizationId!==id||x.page!==Number(p)||x.pageSize!==20)return fail(503);
  const items=parseEnrollmentItems(x.items);return items?NextResponse.json({organizationId:id,items,page:Number(p),pageSize:20},{headers:noStore}):fail(503);
 }catch{return fail(503);}
}
