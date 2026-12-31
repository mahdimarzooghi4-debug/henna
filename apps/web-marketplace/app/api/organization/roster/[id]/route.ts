import {NextRequest,NextResponse} from "next/server";
import {accessTokenPattern,hanaAuthApiUrl,noStore,sessionCookieName} from "../../../../../lib/server-auth";
import {parseRoster,uuid} from "../../../../../lib/workforce-contract";
const fail=(status:number)=>NextResponse.json({message:status===401?"ابتدا وارد حساب کاربری شوید.":status===404||status===403?"دسترسی به این سازمان فعال نیست.":"دریافت فهرست افراد ناموفق بود."},{status,headers:noStore});
export async function GET(request:NextRequest,{params}:{params:Promise<{id:string}>}){
 const {id}=await params;
 if(!uuid(id))return fail(404);
 const p=request.nextUrl.searchParams.get("page")??"1";
 if(request.nextUrl.searchParams.size>1||request.nextUrl.searchParams.size===1&&!request.nextUrl.searchParams.has("page")||!/^[1-9][0-9]{0,4}$/.test(p)||Number(p)>10000)return fail(400);
 const token=request.cookies.get(sessionCookieName)?.value;if(!token||!accessTokenPattern.test(token))return fail(401);
 const target=hanaAuthApiUrl("/api/v1/organization/"+id+"/roster?page="+p);if(!target)return fail(503);
 try{
  const result=await fetch(target,{cache:"no-store",redirect:"error",signal:AbortSignal.timeout(15000),headers:{Accept:"application/json",Authorization:"Bearer "+token}});
  if(result.status!==200)return fail([401,403,404].includes(result.status)?result.status:503);
  // Bounded response; upstream is a paged projected list.
  if(!result.body)return fail(503);
  const reader=result.body.getReader(),decoder=new TextDecoder("utf-8",{fatal:true});let size=0,text="";
  try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>32768){await reader.cancel();return fail(503);}text+=decoder.decode(value,{stream:true});}}
  finally{reader.releaseLock();}
  const roster=parseRoster(JSON.parse(text+decoder.decode()),id,Number(p));return roster?NextResponse.json({organizationId:id,items:roster,page:Number(p),pageSize:20},{headers:noStore}):fail(503);
 }catch{return fail(503);}
}
