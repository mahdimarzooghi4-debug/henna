import {NextRequest,NextResponse} from "next/server";
import {accessTokenPattern,hanaAuthApiUrl,isSameOrigin,noStore,sessionCookieName} from "../../../../../../../lib/server-auth";
import {uuid} from "../../../../../../../lib/workforce-contract";
const fail=(status:number)=>NextResponse.json({message:"فایل ماهانه معتبر نیست یا نیازمند اصلاح است."},{status,headers:noStore});
export async function POST(r:NextRequest,{params}:{params:Promise<{id:string}>}){
 const {id}=await params;if(!uuid(id)||r.nextUrl.searchParams.size)return fail(400);if(!isSameOrigin(r))return fail(403);
 const token=r.cookies.get(sessionCookieName)?.value;if(!token||!accessTokenPattern.test(token))return fail(401);
 const target=hanaAuthApiUrl("/api/v1/organization/"+id+"/monthly-support/import");if(!target)return fail(503);
 try{const type=r.headers.get("content-type");if(!type?.startsWith("multipart/form-data;"))return fail(400);
  const reader=r.body?.getReader();if(!reader)return fail(400);let size=0;const chunks:Uint8Array[]=[];
  for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>2162688){await reader.cancel();return fail(400)}chunks.push(value)}
  const bytes=new Uint8Array(size);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length}
  const res=await fetch(target,{method:"POST",cache:"no-store",redirect:"error",body:bytes.buffer,headers:{Authorization:"Bearer "+token,"Content-Type":type},signal:AbortSignal.timeout(30000)});
  if(!res.ok)return fail([400,401,403,404,409].includes(res.status)?res.status:503);
  const data=await res.text();if(data.length>100000)return fail(503);return NextResponse.json(JSON.parse(data),{headers:noStore});
 }catch{return fail(503)}
}
