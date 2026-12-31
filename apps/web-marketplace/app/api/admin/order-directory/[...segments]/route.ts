import {NextRequest,NextResponse} from "next/server";
import {accessTokenPattern,hanaAuthApiUrl,noStore,sessionCookieName} from "../../../../../lib/server-auth";
import {uuid} from "../../../../../lib/workforce-contract";
import {parseAdminOrderPage,parseAdminOrderDetail} from "../../../../../lib/admin-order-directory";
import {parsePurchaseInvoice} from "../../../../../../../packages/buyer-commerce/purchase-invoice";
const fail=(status:number)=>NextResponse.json({message:"دریافت اطلاعات سفارش تأیید نشد."},{status,headers:noStore});
async function bounded(stream:ReadableStream<Uint8Array>|null,max:number){if(!stream)throw Error();const reader=stream.getReader();let n=0,out="";const decoder=new TextDecoder("utf-8",{fatal:true});try{for(;;){const part=await reader.read();if(part.done)break;n+=part.value.byteLength;if(n>max){await reader.cancel();throw Error();}out+=decoder.decode(part.value,{stream:true});}}finally{reader.releaseLock();}return JSON.parse(out+decoder.decode());}
export async function GET(request:NextRequest,{params}:{params:Promise<{segments:string[]}>}){
 const segments=(await params).segments,[kind,id,sub]=segments;
 const token=request.cookies.get(sessionCookieName)?.value;if(!token||!accessTokenPattern.test(token))return fail(401);
 let path="",page=1,mode="ALL";
 const q=request.nextUrl.searchParams;
 if(kind==="list"&&segments.length===1){
  if([...q.keys()].some(k=>!["page","search","sellerSearch","state","mode"].includes(k))||new Set(q.keys()).size!==q.size)return fail(400);
  const n=q.get("page")??"1",search=q.get("search")??"",sellerSearch=q.get("sellerSearch")??"",state=q.get("state")??"ALL";mode=q.get("mode")??"ALL";
  if(!/^[1-9][0-9]{0,4}$/.test(n)||Number(n)>10000||search.length>36||!/^[0-9a-fA-F۰-۹٠-٩-]*$/.test(search)||sellerSearch.length>200||/[\u0000-\u001f\u007f]/.test(sellerSearch)||!["ALL","PAID","PREPARING","READY_FOR_PICKUP","COLLECTED","CANCELLED"].includes(state)||!["ALL","DELIVERY","PICKUP"].includes(mode))return fail(400);
  page=Number(n);path="/api/v1/workforce/order-directory?"+new URLSearchParams({page:n,search,sellerSearch,state,mode});
 }else if(kind==="detail"&&uuid(id)&&segments.length===2&&!q.size)path="/api/v1/workforce/order-directory/"+id;
 else if(kind==="detail"&&uuid(id)&&sub==="invoice"&&segments.length===3&&!q.size)path="/api/v1/workforce/order-directory/"+id+"/invoice";
 else return fail(404);
 const url=hanaAuthApiUrl(path);if(!url)return fail(503);
 try{const r=await fetch(url,{cache:"no-store",redirect:"error",signal:AbortSignal.timeout(15000),headers:{Authorization:"Bearer "+token,Accept:"application/json"}});
 if(!r.ok)return fail([400,401,403,404,409,429].includes(r.status)?r.status:503);
 const raw=await bounded(r.body,512000);const result=kind==="list"?parseAdminOrderPage(raw,page,mode):sub==="invoice"?parsePurchaseInvoice(raw,id):parseAdminOrderDetail(raw,id);
 return result?NextResponse.json(result,{headers:noStore}):fail(503);
 }catch{return fail(503);}
}
