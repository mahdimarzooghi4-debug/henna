import {NextRequest,NextResponse} from "next/server";
import {accessTokenPattern,hanaAuthApiUrl,isSameOrigin,noStore,sessionCookieName} from "../../../../../../../lib/server-auth";
import {uuid} from "../../../../../../../lib/workforce-contract";
import {parseEnrollmentErrors,parseEnrollmentItems,parseEnrollmentPreview} from "../../../../../../../lib/organization-enrollment";
const fail=(status:number,message="ثبت افراد تأیید نشد.")=>NextResponse.json({message},{status,headers:noStore});
async function boundedBody(stream:ReadableStream<Uint8Array>|null,max:number){
 if(!stream)throw Error();const reader=stream.getReader();const parts:Uint8Array[]=[];let total=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>max){await reader.cancel();throw Error();}parts.push(value);}}finally{reader.releaseLock();}
 const body=new Uint8Array(total);let at=0;for(const part of parts){body.set(part,at);at+=part.length;}return body;
}
export async function POST(request:NextRequest,{params}:{params:Promise<{id:string;operation:string}>}){
 const {id,operation}=await params;
 if(!uuid(id)||!(operation==="preview"||operation==="commit")||request.nextUrl.searchParams.size)return fail(400);
 if(!isSameOrigin(request))return fail(403);
 const token=request.cookies.get(sessionCookieName)?.value;if(!token||!accessTokenPattern.test(token))return fail(401);
 const type=request.headers.get("content-type")??"";
 if(!type.startsWith("application/json")&&!type.startsWith("multipart/form-data;"))return fail(400,"فایل یا اطلاعات معتبر لازم است.");
 const key=request.headers.get("idempotency-key");if(operation==="commit"&&!uuid(key))return fail(400);
 const target=hanaAuthApiUrl("/api/v1/organization/"+id+"/enrollments/"+operation);if(!target)return fail(503);
 try{
  const body=await boundedBody(request.body,type.startsWith("application/json")?8192:2162688);
  const r=await fetch(target,{method:"POST",body:body.buffer as ArrayBuffer,cache:"no-store",redirect:"error",signal:AbortSignal.timeout(30000),headers:{Accept:"application/json","Content-Type":type,Authorization:"Bearer "+token,...(key?{"Idempotency-Key":key}:{})}});
  const content=new TextDecoder("utf-8",{fatal:true}).decode(await boundedBody(r.body,512000));const data=JSON.parse(content);
  if(!r.ok){
   const errors=parseEnrollmentErrors(data?.errors);if(errors&&errors.length)return NextResponse.json({message:"فایل نیاز به اصلاح دارد.",errors},{status:400,headers:noStore});
   const message=data?.error==="ORGANIZATION_ROSTER_KEY_NOT_CONFIGURED"?"تنظیم امنیتی ثبت افراد هنوز آماده نیست.":data?.error==="ENROLLMENT_DUPLICATE_OR_CHANGED"?"فهرست تغییر کرده یا فرد تکراری است؛ دوباره بررسی کنید.":data?.error==="ORGANIZATION_SUPPORT_NOT_AUTHORIZED"?"این سازمان مجاز به ثبت مددجو نیست.":"ثبت افراد تأیید نشد.";
   return fail([400,401,403,404,409,429].includes(r.status)?r.status:503,message);
  }
  if(operation==="preview"){const parsed=parseEnrollmentPreview(data,id);return parsed?NextResponse.json(parsed,{headers:noStore}):fail(503);}
  const items=parseEnrollmentItems(data?.items,500);if(!items||data.organizationId!==id||data.createdCount!==items.length||!items.length)return fail(503);
  return NextResponse.json({organizationId:id,createdCount:items.length,items},{headers:noStore});
 }catch{return fail(503);}
}
