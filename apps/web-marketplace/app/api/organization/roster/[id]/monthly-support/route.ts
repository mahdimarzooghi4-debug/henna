import {NextRequest,NextResponse} from "next/server";
import {accessTokenPattern,hanaAuthApiUrl,isSameOrigin,noStore,sessionCookieName} from "../../../../../../lib/server-auth";
import {uuid} from "../../../../../../lib/workforce-contract";
const fail=(status:number)=>NextResponse.json({message:"اطلاعات ماهانه تأیید نشد؛ مجدداً بررسی کنید."},{status,headers:noStore});
async function send(request:NextRequest,id:string,action?:string){
 const summary=request.nextUrl.searchParams.get("summary");if(!uuid(id)||(action&&request.nextUrl.searchParams.size)||(!action&&request.nextUrl.searchParams.size&&(request.nextUrl.searchParams.size!==1||summary!=="true")))return fail(400);
 const token=request.cookies.get(sessionCookieName)?.value;if(!token||!accessTokenPattern.test(token))return fail(401);
 if(action&&!isSameOrigin(request))return fail(403);
 const target=hanaAuthApiUrl(action?"/api/v1/commerce/commands/"+action:"/api/v1/organization/"+id+"/monthly-support"+(summary==="true"?"?summary=true":""));
 if(!target)return fail(503);
 try{
  let body:string|undefined;const headers:Record<string,string>={Authorization:"Bearer "+token,Accept:"application/json"};
  if(action){const key=request.headers.get("idempotency-key");if(!uuid(key))return fail(400);headers["Idempotency-Key"]=key;headers["Content-Type"]="application/json";
   const raw=await request.text();if(raw.length>64000)return fail(400);const x=JSON.parse(raw);if(!x||x.organizationId!==id)return fail(400);body=JSON.stringify(x);}
  const response=await fetch(target,{method:action?"POST":"GET",cache:"no-store",redirect:"error",headers,body,signal:AbortSignal.timeout(30000)});
  if(!response.ok)return fail([400,401,403,404,409,429].includes(response.status)?response.status:503);
  const data=await response.text();if(data.length>8000000)return fail(503);
  return NextResponse.json(JSON.parse(data),{headers:noStore});
 }catch{return fail(503)}
}
export async function GET(r:NextRequest,{params}:{params:Promise<{id:string}>}){return send(r,(await params).id)}
export async function POST(r:NextRequest,{params}:{params:Promise<{id:string}>}){return send(r,(await params).id,"SAVE_MONTHLY_SUPPORT")}
export async function PUT(r:NextRequest,{params}:{params:Promise<{id:string}>}){return send(r,(await params).id,"CONFIRM_MONTHLY_SUPPORT")}
