import {NextRequest,NextResponse} from "next/server";
import {accessTokenPattern,hanaAuthApiUrl,isSameOrigin,noStore,sessionCookieName} from "../../../../../../lib/server-auth";
import {proposalId} from "../../../../../../lib/allocation-proposals";
const fail=(status:number)=>NextResponse.json({message:"تنظیم آموزش تأیید نشد."},{status,headers:noStore});
async function http(r:NextRequest,write:boolean){
 if(r.nextUrl.searchParams.size)return fail(400);if(write&&!isSameOrigin(r))return fail(403);
 const token=r.cookies.get(sessionCookieName)?.value,actor=r.headers.get("X-Hana-Expected-Actor");if(!token||!accessTokenPattern.test(token))return fail(401);if(!actor||!proposalId(actor))return fail(400);
 const target=hanaAuthApiUrl(write?"/api/v1/commerce/commands/SET_ALLOCATION_TRAINING_MODE":"/api/v1/admin/allocation-proposals/research/training-mode");if(!target)return fail(503);
 try{const headers:Record<string,string>={Authorization:"Bearer "+token,"X-Hana-Expected-Actor":actor};let body:string|undefined;
 if(write){const key=r.headers.get("Idempotency-Key"),value=await r.json();if(!key||!proposalId(key)||!["MANUAL","AUTOMATIC"].includes(value.mode)||!Number.isSafeInteger(value.expectedVersion)||value.expectedVersion<0)return fail(400);headers["Idempotency-Key"]=key;headers["Content-Type"]="application/json";body=JSON.stringify({mode:value.mode,expectedVersion:value.expectedVersion});}
 const res=await fetch(target,{method:write?"POST":"GET",headers,body,cache:"no-store",redirect:"error",signal:AbortSignal.timeout(10000)});if(!res.ok)return fail([400,401,403,409].includes(res.status)?res.status:503);
 const x=await res.json();if(!["MANUAL","AUTOMATIC"].includes(x.mode)||!Number.isSafeInteger(x.version)||x.version<0||!write&&(typeof x.scheduledReady!=="boolean"||x.engine!=="XGBOOST"||x.active!==false))return fail(503);
 return NextResponse.json(x,{headers:noStore});}catch{return fail(503)}
}
export function GET(r:NextRequest){return http(r,false)}
export function POST(r:NextRequest){return http(r,true)}
