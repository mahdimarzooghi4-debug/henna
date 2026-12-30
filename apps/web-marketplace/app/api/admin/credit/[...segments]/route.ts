import {NextRequest,NextResponse} from "next/server";
import {accessTokenPattern,hanaAuthApiUrl,noStore,sessionCookieName} from "../../../../../lib/server-auth";
import {uuid} from "../../../../../lib/workforce-contract";
import {parseProgram,parseCandidate,parseCreditPage,parseCreditPreview,parseOverview,parseComparisonSet} from "../../../../../lib/admin-credit";
const fail=(status:number)=>NextResponse.json({message:status===403?"دسترسی مدیر لازم است.":status===409?"اطلاعات طرح یا شواهد تغییر کرده است.":"دریافت اطلاعات معتبر ممکن نشد."},{status,headers:noStore});
export async function GET(req:NextRequest,{params}:{params:Promise<{segments:string[]}>}){
 const [kind,...rest]=(await params).segments,q=req.nextUrl.searchParams,token=req.cookies.get(sessionCookieName)?.value;if(!token||!accessTokenPattern.test(token))return fail(401);
 const actor=req.headers.get("X-Hana-Expected-Actor");if(!uuid(actor)||rest.length||new Set(q.keys()).size!==q.size)return fail(400);let path="",parse:(v:unknown)=>unknown=()=>null;
 const raw=q.get("page")??"1",page=Number(raw);if(!/^[1-9][0-9]{0,4}$/.test(raw)||page>10000)return fail(400);
 if(kind==="programs"&&[...q.keys()].every(k=>["page","origin","kind","state"].includes(k))){const origin=q.get("origin")??"ALL",type=q.get("kind")??"SUPPORTIVE",state=q.get("state")??"ALL";
  if(!["ALL","HANA","ORGANIZATION","UNKNOWN"].includes(origin)||!["ALL","SUPPORTIVE","WELFARE"].includes(type)||!["ALL","PREVIEW","FINANCE","CLOSED","REVIEW"].includes(state))return fail(400);
  path="/api/v1/workforce/credit/programs?"+new URLSearchParams({page:raw,origin,kind:type,state});parse=v=>{const p=parseCreditPage(v,page,parseProgram);return p&&p.items.every(x=>(origin==="ALL"||x.fundingOrigin===origin)&&(type==="ALL"||x.programKind===type)&&(state==="ALL"||x.state===state))?p:null;};}
 else if(kind==="candidates"&&[...q.keys()].every(k=>["page","programId"].includes(k))){const id=q.get("programId");if(id!==null&&!uuid(id))return fail(400);path="/api/v1/workforce/credit/candidates?"+new URLSearchParams({page:raw,...(id?{programId:id}:{})});parse=v=>parseCreditPage(v,page,parseCandidate);}
 else if(kind==="preview"&&[...q.keys()].every(k=>["programId","poolRial","memberships"].includes(k))){const id=q.get("programId"),n=q.get("poolRial")??"",pool=Number(n),ids=(q.get("memberships")??"").split(",");if(!uuid(id)||!/^[1-9][0-9]{0,15}$/.test(n)||!Number.isSafeInteger(pool)||ids.length<1||ids.length>20||!ids.every(uuid)||new Set(ids).size!==ids.length)return fail(400);path="/api/v1/workforce/credit/preview?"+new URLSearchParams({programId:id,poolRial:n,memberships:ids.join(",")});parse=v=>parseCreditPreview(v,id,pool,ids);}
 else if(kind==="comparison-sets"&&[...q.keys()].every(k=>k==="page")){path="/api/v1/admin/allocation-proposals/research/comparison-sets?page="+page;parse=v=>parseCreditPage(v,page,parseComparisonSet);}
 else if(kind==="overview"&&!q.size){path="/api/v1/admin/allocation-proposals/research/overview";parse=parseOverview;}
 else return fail(400);
 try{const url=hanaAuthApiUrl(path);if(!url)return fail(503);const r=await fetch(url,{cache:"no-store",redirect:"error",signal:AbortSignal.timeout(25000),headers:{Authorization:"Bearer "+token,"X-Hana-Expected-Actor":actor,Accept:"application/json"}});if(!r.ok)return fail([400,401,403,404,409,429].includes(r.status)?r.status:503);const text=await r.text();if(text.length>256000)return fail(503);const value=parse(JSON.parse(text));return value?NextResponse.json(value,{headers:noStore}):fail(503);}catch{return fail(503);}
}
