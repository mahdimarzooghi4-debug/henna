import {NextRequest,NextResponse} from "next/server";
import {accessTokenPattern,hanaAuthApiUrl,noStore,sessionCookieName} from "../../../../../../lib/server-auth";
import {uuid} from "../../../../../../lib/workforce-contract";
import {parseEnrollmentItems} from "../../../../../../lib/organization-enrollment";
const fail=(status:number)=>NextResponse.json({message:"دریافت افراد ثبت‌شده تأیید نشد."},{status,headers:noStore});
export async function GET(request:NextRequest,{params}:{params:Promise<{id:string}>}){
 const {id}=await params;const p=request.nextUrl.searchParams.get("page")??"1",a=request.nextUrl.searchParams.get("all"),all=a==="true";
 if(!uuid(id)||!/^[1-9][0-9]{0,4}$/.test(p)||Number(p)>10000||a!==null&&!all||request.nextUrl.searchParams.size>1||request.nextUrl.searchParams.size===1&&!request.nextUrl.searchParams.has("page")&&!request.nextUrl.searchParams.has("all")||all&&p!=="1")return fail(400);
 const token=request.cookies.get(sessionCookieName)?.value;if(!token||!accessTokenPattern.test(token))return fail(401);
 const target=hanaAuthApiUrl("/api/v1/organization/"+id+"/enrollments?"+(all?"all=true":"page="+p));if(!target)return fail(503);
 try{
  const r=await fetch(target,{cache:"no-store",redirect:"error",signal:AbortSignal.timeout(all?30000:15000),headers:{Accept:"application/json",Authorization:"Bearer "+token}});
  if(!r.ok)return fail([401,403,404,409].includes(r.status)?r.status:503);
  if(!r.body)return fail(503);const reader=r.body.getReader(),decoder=new TextDecoder("utf-8",{fatal:true});let size=0,raw="";try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>(all?8*1024*1024:32768)){await reader.cancel();return fail(503);}raw+=decoder.decode(value,{stream:true});}}finally{reader.releaseLock();}
  const x=JSON.parse(raw+decoder.decode());if(x.organizationId!==id||x.page!==Number(p)||x.pageSize!==(all?x.total:20)||all&&(x.all!==true||!Number.isSafeInteger(x.total)||x.total<0||x.total>10000))return fail(503);
  const items=parseEnrollmentItems(x.items,all?10000:20);return items&&(!all||items.length===x.total)?NextResponse.json({organizationId:id,items,page:Number(p),pageSize:all?x.total:20,...(all?{all:true,total:x.total}:{})},{headers:noStore}):fail(503);
 }catch{return fail(503);}
}
