import {NextRequest,NextResponse} from "next/server";
import {accessTokenPattern,hanaAuthApiUrl,isSameOrigin,noStore,sessionCookieName} from "../../../../../lib/server-auth";
import {row,uuid,exact} from "../../../../../lib/workforce-contract";
import {parseProduct,parseCategory,parseRequest,parseMedia,parsePage,publication,requestStates,mediaStates,validCommand,commandResult,bounded,number} from "../../../../../lib/admin-catalog";
const fail=(s:number)=>NextResponse.json({message:s===403?"دسترسی لازم را ندارید.":s===409?"اطلاعات تغییر کرده یا با قواعد کتابخانه سازگار نیست.":s===503?"اطلاعات یا سرویس تصاویر در دسترس نیست.":"درخواست تأیید نشد."},{status:s,headers:noStore});
const status=(s:number)=>[400,401,403,404,409,413,415,429].includes(s)?s:503;
async function bytes(stream:ReadableStream<Uint8Array>|null,max:number){if(!stream)throw Error();const r=stream.getReader();const chunks:Uint8Array[]=[];let n=0;try{for(;;){const v=await r.read();if(v.done)break;n+=v.value.length;if(n>max){await r.cancel();throw Error();}chunks.push(v.value);}}finally{r.releaseLock();}if(!n)throw Error();const output=new Uint8Array(n);let offset=0;for(const c of chunks){output.set(c,offset);offset+=c.length;}return output;}
const json=async(s:Request|Response,m=512000)=>JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(await bytes(s.body,m))) as unknown;
const pageNumber=(v:string|null)=>v===null?1:/^[1-9][0-9]{0,4}$/.test(v)&&Number(v)<=10000?Number(v):null;
type Params={params:Promise<{segments:string[]}>};
async function forward(req:NextRequest,{params}:Params,method:"GET"|"POST"){
 const [kind,id,sub,...extra]=(await params).segments;const q=req.nextUrl.searchParams;
 if(extra.length||new Set(q.keys()).size!==q.size)return fail(400);
 const tok=req.cookies.get(sessionCookieName)?.value;if(!tok||!accessTokenPattern.test(tok))return fail(401);
 const headers:Record<string,string>={Authorization:"Bearer "+tok,Accept:"application/json"};
 let urlPath="",body:string|Uint8Array<ArrayBuffer>|undefined,binary=false,parse:(v:unknown)=>unknown=()=>null;
 try{
 if(method==="GET"){
  if(["products","categories","requests"].includes(kind)&&!id){
   const page=pageNumber(q.get("page")),state=q.get("state")??"ALL",search=q.get("search")??"",categoryId=q.get("categoryId");
   const keys=kind==="products"?["page","state","search","categoryId"]:kind==="categories"?["page","state","search"]:["page","state"];
   if([...q.keys()].some(k=>!keys.includes(k))||!page||state!=="ALL"&&!Object.hasOwn(kind==="requests"?requestStates:publication,state)||!bounded(search,200,true)||categoryId!==null&&!uuid(categoryId))return fail(400);
   urlPath="/api/v1/workforce/catalog/"+kind+"?"+new URLSearchParams({page:String(page),state,...(kind!=="requests"?{search}:{}),...(categoryId?{categoryId}:{})});
   parse=v=>kind==="products"?parsePage(v,page,parseProduct):kind==="categories"?parsePage(v,page,parseCategory):parsePage(v,page,parseRequest);
  }else if(kind==="products"&&uuid(id)&&sub==="media"&&[...q.keys()].every(k=>k==="page")){
   const page=pageNumber(q.get("page"));if(!page)return fail(400);urlPath="/api/v1/workforce/catalog/products/"+id+"/media?page="+page;
   parse=v=>row(v)?.productId===id?parsePage(v,page,parseMedia):null;
  }else if(kind==="requests"&&uuid(id)&&sub==="evidence"&&!q.size){
   urlPath="/api/v1/workforce/catalog/requests/"+id+"/evidence";binary=true;
  }else if(kind==="media"&&uuid(id)&&sub==="preview"&&q.size===1&&q.has("revision")&&/^[1-9][0-9]{0,9}$/.test(q.get("revision")!)){
   urlPath="/api/v1/admin/catalog/media/"+id+"/preview?revision="+q.get("revision");binary=true;
  }else return fail(404);
 }else{
  if(!isSameOrigin(req))return fail(403);if(q.size)return fail(400);
  const key=req.headers.get("Idempotency-Key"),actor=req.headers.get("X-Hana-Expected-Actor"),type=req.headers.get("Content-Type")??"";
  if(!uuid(key)||!uuid(actor))return fail(400);headers["Idempotency-Key"]=key;headers["X-Hana-Expected-Actor"]=actor;
  if(kind==="commands"&&id&&!sub&&type.startsWith("application/json")){
   const input=await json(req,12000);if(!validCommand(id,input))return fail(400);
   urlPath=id==="REVIEW_CATALOG_REQUEST"?"/api/v1/commerce/commands/"+id:"/api/v1/workforce/catalog/commands/"+id;headers["Content-Type"]="application/json";
   body=JSON.stringify(input);parse=v=>commandResult(id,input,v);
  }else if(kind==="products"&&uuid(id)&&sub==="media"&&type.startsWith("multipart/form-data;")){
   urlPath="/api/v1/admin/catalog/products/"+id+"/media";headers["Content-Type"]=type;body=await bytes(req.body,5*1024*1024+65536);
   parse=v=>{const r=row(v);return r&&r.productId===id&&uuid(r.assetId)&&number(r.revision,1)&&Object.hasOwn(mediaStates,String(r.reviewStatus))?{productId:id,assetId:r.assetId,revision:r.revision,reviewStatus:r.reviewStatus}:null;};
  }else if(kind==="media"&&uuid(id)&&sub==="review"&&type.startsWith("application/json")){
   const x=row(await json(req,4096));if(!x||!exact(x,["revision","decision","reason"])||!number(x.revision,1)||!["APPROVED","REJECTED"].includes(String(x.decision))||!(x.reason===null||bounded(x.reason,1000))||x.decision==="REJECTED"&&!x.reason)return fail(400);
   urlPath="/api/v1/admin/catalog/media/"+id+"/review";headers["Content-Type"]="application/json";body=JSON.stringify(x);
   parse=v=>{const r=row(v);return r&&r.assetId===id&&uuid(r.productId)&&r.revision===Number(x.revision)+1&&r.reviewStatus===x.decision?{assetId:id,productId:r.productId,revision:r.revision,reviewStatus:r.reviewStatus}:null;};
  }else return fail(400);
 }
 const url=hanaAuthApiUrl(urlPath);if(!url)return fail(503);
 if(binary)headers.Accept="image/jpeg,image/png,image/webp";
 const r=await fetch(url,{method,body,headers,cache:"no-store",redirect:"error",signal:AbortSignal.timeout(20000)});
 if(!r.ok)return fail(status(r.status));
 if(binary){const type=r.headers.get("Content-Type")??"";if(!["image/jpeg","image/png","image/webp"].includes(type)||kind==="requests"&&type!=="image/jpeg")return fail(503);const data=await bytes(r.body,5*1024*1024);return new NextResponse(data,{headers:{...noStore,"Content-Type":type,"X-Content-Type-Options":"nosniff","Content-Security-Policy":"default-src 'none'; sandbox","Content-Disposition":kind==="requests"?'attachment; filename="catalog-request.jpg"':'inline'}});}
 const v=parse(await json(r));return v?NextResponse.json(v,{headers:noStore}):fail(503);
 }catch{return fail(503);}
}
export const GET=(r:NextRequest,p:Params)=>forward(r,p,"GET");
export const POST=(r:NextRequest,p:Params)=>forward(r,p,"POST");
