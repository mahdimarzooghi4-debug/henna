import {NextRequest,NextResponse} from "next/server";
import {accessTokenPattern,hanaAuthApiUrl,noStore,sessionCookieName} from "../../../../../../../lib/server-auth";
import {orgId} from "../../../../../../../lib/organization-support";
import {parseMemberUsage} from "../../../../../../../lib/organization-member-usage";
const fail=(status:number)=>NextResponse.json({message:"گزارش افراد قابل تأیید نیست."},{status,headers:noStore});
export async function GET(request:NextRequest,{params}:{params:Promise<{id:string;program:string}>}){
 const {id,program}=await params;const p=request.nextUrl.searchParams.get("page")??"1",a=request.nextUrl.searchParams.get("all"),all=a==="true";
 if(!orgId(id)||!orgId(program)||!/^[1-9][0-9]{0,4}$/.test(p)||Number(p)>10000||a!==null&&!all||request.nextUrl.searchParams.size>1||request.nextUrl.searchParams.size===1&&!request.nextUrl.searchParams.has("page")&&!request.nextUrl.searchParams.has("all")||all&&p!=="1")return fail(400);
 const token=request.cookies.get(sessionCookieName)?.value;if(!token||!accessTokenPattern.test(token))return fail(401);
 const url=hanaAuthApiUrl("/api/v1/organization/"+id+"/member-usage/"+program+"?"+(all?"all=true":"page="+p));if(!url)return fail(503);
 try{const r=await fetch(url,{cache:"no-store",redirect:"error",signal:AbortSignal.timeout(30000),headers:{Accept:"application/json",Authorization:"Bearer "+token}});if(!r.ok)return fail([400,401,403,404,409].includes(r.status)?r.status:503);if(!r.body)return fail(503);
 const reader=r.body.getReader(),decoder=new TextDecoder("utf-8",{fatal:true});let raw="",size=0;try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>(all?8*1024*1024:128000)){await reader.cancel();return fail(503);}raw+=decoder.decode(value,{stream:true});}}finally{reader.releaseLock();}
 const d=parseMemberUsage(JSON.parse(raw+decoder.decode()),id,program,Number(p),all);return d?NextResponse.json(d,{headers:noStore}):fail(503);}catch{return fail(503);}
}
