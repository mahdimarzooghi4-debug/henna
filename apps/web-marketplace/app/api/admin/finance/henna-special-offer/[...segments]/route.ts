import {NextRequest,NextResponse} from "next/server";
import {accessTokenPattern,hanaAuthApiUrl,isSameOrigin,noStore,sessionCookieName} from "../../../../../../lib/server-auth";
import {uuid} from "../../../../../../lib/workforce-contract";
import {parseSpecialPlans,parseSpecialCandidates,specialCommand,specialCommandResult,type SpecialAction} from "../../../../../../lib/henna-special-offer";
const fail=(status:number)=>NextResponse.json({message:status===403?"دسترسی لازم را ندارید.":status===409?"اطلاعات طرح تغییر کرده است؛ دوباره بررسی کنید.":"ثبت یا دریافت طرح ویژه حنا تأیید نشد."},{status,headers:noStore});
const status=(s:number)=>[400,401,403,404,409,429].includes(s)?s:503;
const page=(v:string|null)=>v===null?1:/^[1-9][0-9]{0,4}$/.test(v)&&Number(v)<=10000?Number(v):null;
async function json(source:Request|Response,max:number){if(!source.body)throw Error();const reader=source.body.getReader(),decoder=new TextDecoder("utf-8",{fatal:true});let count=0,out="";try{for(;;){const part=await reader.read();if(part.done)break;count+=part.value.length;if(count>max){await reader.cancel();throw Error();}out+=decoder.decode(part.value,{stream:true});}return JSON.parse(out+decoder.decode()) as unknown;}finally{reader.releaseLock();}}
type Params={params:Promise<{segments:string[]}>};
async function forward(req:NextRequest,{params}:Params,method:"GET"|"POST"){
 const segments=(await params).segments,kind=segments[0],sub=segments[1],q=req.nextUrl.searchParams;
 const token=req.cookies.get(sessionCookieName)?.value;if(!token||!accessTokenPattern.test(token))return fail(401);
 if(segments.length>2||new Set(q.keys()).size!==q.size)return fail(400);
 const headers:Record<string,string>={Authorization:"Bearer "+token,Accept:"application/json"};let path="",body:string|undefined,parse:(v:unknown)=>unknown;
 try {
 if(method==="GET"){
  const p=page(q.get("page"));if(!p||sub)return fail(400);
  if(kind==="plans"&&[...q.keys()].every(k=>k==="page")){path="/api/v1/finance/henna-special-offer-plans?page="+p;parse=v=>parseSpecialPlans(v,p);}
  else if(kind==="candidates"&&[...q.keys()].every(k=>k==="page"||k==="search")){const search=q.get("search")??"";if(search.length>80||/[\x00-\x1f\x7f]/.test(search))return fail(400);path="/api/v1/finance/henna-special-offer-candidates?"+new URLSearchParams({page:String(p),search});parse=v=>parseSpecialCandidates(v,p);}
  else return fail(404);
 }else{
  if(!isSameOrigin(req))return fail(403);
  if(kind!=="plans"||q.size||sub&&sub!=="approve"&&sub!=="disable"||!req.headers.get("Content-Type")?.startsWith("application/json"))return fail(400);
  const key=req.headers.get("Idempotency-Key"),actor=req.headers.get("X-Hana-Expected-Actor");if(!uuid(key)||!uuid(actor))return fail(400);
  const action:SpecialAction=sub==="approve"?"approve":sub==="disable"?"disable":"save";
  const input=specialCommand(action,await json(req,32000));if(!input)return fail(400);
  path="/api/v1/finance/henna-special-offer-plans"+(sub?"/"+sub:"");body=JSON.stringify(input);headers["Content-Type"]="application/json";headers["Idempotency-Key"]=key;headers["X-Hana-Expected-Actor"]=actor;parse=v=>specialCommandResult(action,input,v);
 }
 const target=hanaAuthApiUrl(path);if(!target)return fail(503);
 const r=await fetch(target,{method,body,headers,cache:"no-store",redirect:"error",signal:AbortSignal.timeout(20000)});if(!r.ok)return fail(status(r.status));
 const v=parse(await json(r,2000000));return v?NextResponse.json(v,{headers:noStore}):fail(503);
 }catch{return fail(503);}
}
export const GET=(r:NextRequest,p:Params)=>forward(r,p,"GET");
export const POST=(r:NextRequest,p:Params)=>forward(r,p,"POST");
