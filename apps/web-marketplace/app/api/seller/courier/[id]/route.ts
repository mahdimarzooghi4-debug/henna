import {NextRequest,NextResponse} from "next/server";
import {accessTokenPattern,hanaAuthApiUrl,noStore,sessionCookieName,isSameOrigin} from "../../../../../lib/server-auth";
import {isCourierOrderId,parseSellerCourier} from "../../../../../../../packages/seller-commerce/courier";
const fail=(status:number)=>NextResponse.json({error:"COURIER_STATUS_UNAVAILABLE"},{status,headers:noStore});
type CourierContext={params:Promise<{id:string}>};
export async function GET(request:NextRequest,context:CourierContext){return relay(request,context,"GET");}
export async function POST(request:NextRequest,context:CourierContext){
 if(!isSameOrigin(request))return fail(403);
 if(request.body!==null)return fail(400);
 return relay(request,context,"POST");
}
async function relay(request:NextRequest,{params}:CourierContext,method:"GET"|"POST"){
 const {id}=await params;
 const actor=request.headers.get("X-Hana-Expected-Account");
 if(!isCourierOrderId(id)||!isCourierOrderId(actor)||request.nextUrl.searchParams.size)return fail(400);
 const token=request.cookies.get(sessionCookieName)?.value;
 if(!token||!accessTokenPattern.test(token))return fail(401);
 const target=hanaAuthApiUrl("/api/v1/seller/orders/"+id+"/courier");
 if(!target)return fail(503);
 try{
  const result=await fetch(target,{method,headers:{Authorization:"Bearer "+token,"X-Hana-Expected-Actor":actor},cache:"no-store",redirect:"error",signal:AbortSignal.timeout(12000)});
  if(!result.ok)return fail([401,403,404,409].includes(result.status)?result.status:503);
  const raw=await result.text();
  if(raw.length>1024||!result.headers.get("content-type")?.includes("application/json"))return fail(503);
  const parsed=parseSellerCourier(JSON.parse(raw),id);
  return parsed?NextResponse.json(parsed,{headers:noStore}):fail(503);
 }catch{return fail(503);}
}
