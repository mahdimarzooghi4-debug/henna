import {NextRequest,NextResponse} from "next/server";
import {accessTokenPattern,hanaAuthApiUrl,isSameOrigin,noStore,sessionCookieName} from "../../../../../../lib/server-auth";
import {uuid} from "../../../../../../lib/workforce-contract";
const fail=(status:number)=>NextResponse.json({message:"نتیجه تخصیص تأیید نشد."},{status,headers:noStore});
export async function POST(r:NextRequest,{params}:{params:Promise<{action:string}>}){
 const {action}=await params;if(!["preview","commit"].includes(action)||r.nextUrl.searchParams.size)return fail(400);
 if(!isSameOrigin(r))return fail(403);
 const token=r.cookies.get(sessionCookieName)?.value;if(!token||!accessTokenPattern.test(token))return fail(401);
 const actor=r.headers.get("X-Hana-Expected-Actor"),key=r.headers.get("Idempotency-Key");if(!uuid(actor)||!uuid(key))return fail(400);
 const target=hanaAuthApiUrl("/api/v1/commerce/commands/"+(action==="preview"?"PREVIEW_ATTESTED_ALLOCATION":"COMMIT_ATTESTED_ALLOCATION"));if(!target)return fail(503);
 try{const text=await r.text();if(text.length>64000)return fail(400);const body=JSON.parse(text);
  const res=await fetch(target,{method:"POST",cache:"no-store",redirect:"error",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json","Idempotency-Key":key,"X-Hana-Expected-Actor":actor},body:JSON.stringify(body),signal:AbortSignal.timeout(30000)});
  if(!res.ok)return fail([400,401,403,404,409,429].includes(res.status)?res.status:503);const data=await res.text();if(data.length>500000)return fail(503);return NextResponse.json(JSON.parse(data),{headers:noStore});
 }catch{return fail(503)}
}
