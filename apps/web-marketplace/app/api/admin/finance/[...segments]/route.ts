import {parseBnplContracts} from "../../../../../../../packages/seller-commerce/bnpl.ts";
import {NextRequest,NextResponse} from "next/server";
import {accessTokenPattern,hanaAuthApiUrl,isSameOrigin,noStore,sessionCookieName} from "../../../../../lib/server-auth";
import {row,uuid} from "../../../../../lib/workforce-contract";
import {parseSponsoredContracts,parseSponsoredBnpl,parseOverview,parseUnbatched,parsePayout,parsePayoutDetail,parseCase,parseRefund,parseWithdrawal,parseOrg,parseOrgDetail,parsePolicy,parseMonoFinance,parsePage,financeCommand,financeResult,financeActions,payoutStates,caseStates,orgStates,text} from "../../../../../lib/admin-finance";
const fail=(status:number)=>NextResponse.json({message:status===403?"دسترسی لازم را ندارید.":status===409?"اطلاعات مالی تغییر کرده یا نیازمند بررسی است.":"دریافت یا ثبت اطلاعات مالی تأیید نشد."},{status,headers:noStore});
const status=(s:number)=>[400,401,403,404,409,429].includes(s)?s:503;
const page=(v:string|null)=>v===null?1:/^[1-9][0-9]{0,4}$/.test(v)&&Number(v)<=10000?Number(v):null;
async function json(source:Request|Response,max:number){if(!source.body)throw Error();const reader=source.body.getReader(),decoder=new TextDecoder("utf-8",{fatal:true});let count=0,out="";try{for(;;){const part=await reader.read();if(part.done)break;count+=part.value.length;if(count>max){await reader.cancel();throw Error();}out+=decoder.decode(part.value,{stream:true});}return JSON.parse(out+decoder.decode()) as unknown;}finally{reader.releaseLock();}}
type Params={params:Promise<{segments:string[]}>};
async function forward(req:NextRequest,{params}:Params,method:"GET"|"POST"){
 const [kind,id,sub,...extra]=(await params).segments,q=req.nextUrl.searchParams;
 const token=req.cookies.get(sessionCookieName)?.value;if(!token||!accessTokenPattern.test(token))return fail(401);
 if(extra.length||new Set(q.keys()).size!==q.size)return fail(400);
 const headers:Record<string,string>={Authorization:"Bearer "+token,Accept:"application/json"};let path="",body:string|undefined,parse:(v:unknown)=>unknown=()=>null;
 try{
 if(method==="GET"){
  if(kind==="overview"&&!id&&[...q.keys()].every(k=>k==="days")){const days=Number(q.get("days")??"1");if(![1,7,30].includes(days))return fail(400);path="/api/v1/finance/overview?days="+days;parse=v=>parseOverview(v,days);}
  else if(kind==="sponsored-bnpl-contracts"&&!id&&!q.size){path="/api/v1/finance/sponsored-bnpl-contracts";parse=parseSponsoredContracts;}
  else if(kind==="sponsored-bnpl"&&!id&&[...q.keys()].every(k=>k==="page")){const p=page(q.get("page"));if(!p)return fail(400);path="/api/v1/finance/sponsored-bnpl?page="+p;parse=v=>parseSponsoredBnpl(v,p);}
  else if(kind==="unbatched-review"&&!id&&[...q.keys()].every(k=>k==="page")){const p=page(q.get("page"));if(!p)return fail(400);path="/api/v1/finance/unbatched-review?page="+p;parse=v=>parsePage(v,p,parseUnbatched);}
  else if(kind==="payouts"&&!id&&[...q.keys()].every(k=>["page","sellerSearch","businessDate","state"].includes(k))){
   const p=page(q.get("page")),sellerSearch=q.get("sellerSearch")??"",businessDate=q.get("businessDate")??"",state=q.get("state")??"ALL";if(!p||!text(sellerSearch,200,true)||businessDate&&!/^\d{4}-\d{2}-\d{2}$/.test(businessDate)||state!=="ALL"&&!Object.hasOwn(payoutStates,state))return fail(400);
   path="/api/v1/finance/payout-directory?"+new URLSearchParams({page:String(p),sellerSearch,businessDate,state});parse=v=>{const r=parsePage(v,p,parsePayout);return r&&r.items.every(b=>(!businessDate||b.businessDate===businessDate)&&(state==="ALL"||b.bankStatus===state))?r:null;};}
  else if(kind==="payouts"&&uuid(id)&&!sub&&[...q.keys()].every(k=>k==="page")){const p=page(q.get("page"));if(!p)return fail(400);path="/api/v1/finance/payout-directory/"+id+"?page="+p;parse=v=>parsePayoutDetail(v,id,p);}
  else if(kind==="cases"&&!id&&[...q.keys()].every(k=>["page","search","kind","state"].includes(k))){const p=page(q.get("page")),search=q.get("search")??"",caseKind=q.get("kind")??"ALL",state=q.get("state")??"ALL";if(!p||!/^[0-9a-fA-F۰-۹٠-٩-]{0,36}$/.test(search)||!["ALL","WITHDRAWAL","REFUND"].includes(caseKind)||state!=="ALL"&&!Object.hasOwn(caseStates,state))return fail(400);
   path="/api/v1/finance/cases?"+new URLSearchParams({page:String(p),search,kind:caseKind,state});parse=v=>{const r=parsePage(v,p,parseCase);return r&&r.items.every(x=>(caseKind==="ALL"||x.kind===caseKind)&&(state==="ALL"||x.state===state))?r:null;};}
  else if(kind==="cases"&&uuid(id)&&["refund","withdrawal"].includes(sub)&&!q.size){path="/api/v1/finance/cases/"+id+"/"+sub;parse=v=>sub==="refund"?parseRefund(v,id):parseWithdrawal(v,id);}
  else if(kind==="organizations"&&!id&&[...q.keys()].every(k=>["page","organizationSearch","kind","state"].includes(k))){const p=page(q.get("page")),organizationSearch=q.get("organizationSearch")??"",requestKind=q.get("kind")??"ALL",state=q.get("state")??"ALL";if(!p||!text(organizationSearch,200,true)||!["ALL","PLAN","ALLOCATION"].includes(requestKind)||state!=="ALL"&&!Object.hasOwn(orgStates,state))return fail(400);
   path="/api/v1/finance/organization-directory?"+new URLSearchParams({page:String(p),organizationSearch,kind:requestKind,state});parse=v=>{const r=parsePage(v,p,parseOrg);return r&&r.items.every(x=>(requestKind==="ALL"||x.kind===requestKind)&&(state==="ALL"||x.state===state))?r:null;};}
  else if(kind==="organizations"&&uuid(id)&&!sub&&!q.size){path="/api/v1/finance/organization-directory/"+id;parse=v=>parseOrgDetail(v,id);}
  else if(kind==="mono-partnership"&&!id&&[...q.keys()].every(k=>k==="page")){const p=page(q.get("page"));if(!p)return fail(400);path="/api/v1/finance/mono-partnership?page="+p;parse=v=>parseMonoFinance(v,p);}
  else if(kind==="bnpl-contracts"&&!id&&[...q.keys()].every(k=>k==="page")){const p=page(q.get("page"));if(!p)return fail(400);path="/api/v1/finance/bnpl-contracts?page="+p;parse=v=>parseBnplContracts(v,p,false);}
  else if(kind==="policy"&&!id&&!q.size){path="/api/v1/finance/policy";parse=parsePolicy;}
  else return fail(404);
 }else{
  if(!isSameOrigin(req))return fail(403);
  if(kind!=="commands"||!financeActions.includes(id)||sub||q.size||!req.headers.get("Content-Type")?.startsWith("application/json"))return fail(400);
  const key=req.headers.get("Idempotency-Key"),actor=req.headers.get("X-Hana-Expected-Actor");if(!uuid(key)||!uuid(actor))return fail(400);
  const x=await json(req,12000);if(!financeCommand(id,x))return fail(400);
  if(id==="SET_FEE_POLICY"){const gate=hanaAuthApiUrl("/api/v1/finance/policy");if(!gate)return fail(503);const checked=await fetch(gate,{headers,cache:"no-store",redirect:"error",signal:AbortSignal.timeout(15000)});if(!checked.ok)return fail(status(checked.status));if(!parsePolicy(await json(checked,12000)))return fail(503);}
  path="/api/v1/commerce/commands/"+id;body=JSON.stringify(x);headers["Content-Type"]="application/json";headers["Idempotency-Key"]=key;headers["X-Hana-Expected-Actor"]=actor;parse=v=>financeResult(id,x,v);
 }
 const target=hanaAuthApiUrl(path);if(!target)return fail(503);const r=await fetch(target,{method,body,headers,cache:"no-store",redirect:"error",signal:AbortSignal.timeout(20000)});
 if(!r.ok)return fail(status(r.status));const v=parse(await json(r,512000));return v?NextResponse.json(v,{headers:noStore}):fail(503);
 }catch{return fail(503);}
}
export const GET=(r:NextRequest,p:Params)=>forward(r,p,"GET");
export const POST=(r:NextRequest,p:Params)=>forward(r,p,"POST");
