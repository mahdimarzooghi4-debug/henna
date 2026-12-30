import test from "node:test";
import assert from "node:assert/strict";
import { MobileCommerceClient, mobileCommerceIntent } from "../apps/mobile-consumer/src/mobile-commerce.ts";
import { NativeWalletController } from "../apps/mobile-consumer/src/buyer-wallet-controller.ts";
import { parseCommerce,withdrawalInput,withdrawalResponseMatchesIntent } from "../packages/buyer-commerce/contracts.ts";
const ID="60000000-0000-4000-8000-000000000001";
const DEST="60000000-0000-4000-8000-000000000002";
const OTHER="60000000-0000-4000-8000-000000000003";
const token="hn1_"+Buffer.alloc(32,8).toString("base64url");
const json=(x,status=200)=>new Response(JSON.stringify(x),{status,headers:{"Content-Type":"application/json"}});
const list=items=>({items,page:1,pageSize:20});
const verified={available:true,destinations:[{id:DEST,ibanLastFour:"0042",privateEvidence:"PRIVATE"}]};
const raw={Id:ID,AmountRial:70,State:"FINANCE_REVIEW_PENDING",RequestedAtUtc:"2026-10-05T10:00:00Z",DueAtUtc:"2026-10-08T10:00:00Z",SlaEscalated:false,VerifiedDestinationId:DEST,IbanLastFour:"0042",OwnershipVerifiedAtUtc:"2026-10-05T09:00:00Z",IbanVerificationRequestReference:"PRIVATE"};
async function flush(){for(let i=0;i<5;i++)await new Promise(r=>setImmediate(r));}
function setup(destinations,reply){
 let state,posts=[],withdrawals=[];
 const store={read:async()=>token,write:async()=>{},remove:async()=>{}};
 const api=new MobileCommerceClient("https://api.henna.test",store,async(url,o)=>{
  assert.equal(o.headers.Authorization,"Bearer "+token);
  if(url.endsWith("/me/wallet"))return json(list([{BalanceRial:100}]));
  if(url.endsWith("/me/withdrawals?page=1"))return json(list(withdrawals));
  if(url.endsWith("/me/withdrawal-destinations"))return json(destinations);
  if(url.endsWith("/me/withdrawals")&&o.method==="POST"){
   posts.push({body:o.body,key:o.headers["Idempotency-Key"]});
   const result=reply(posts.length);if(result.State==="FINANCE_REVIEW_PENDING"&&result.VerifiedDestinationId===DEST)withdrawals=[result];
   return result.error?json(result,409):json(result);
  }
  if(url.endsWith("/me/withdrawals/"+ID+"/cancel")&&o.method==="POST"){
   withdrawals=[{...raw,State:"CANCELLED"}];return json(withdrawals[0]);
  }
  throw Error(url);
 });
 const c=new NativeWalletController(api,()=>ID,s=>state=s);
 c.start();return{api,c,posts,state:()=>state};
}
test("native wallet shows available cash and never sends an unverified destination",async()=>{
 const x=setup({available:false,destinations:[]},()=>{throw Error("must not send");});
 await flush();assert.equal(x.state().wallet.balanceRial,100);
 x.c.edit({amountRial:"70",verifiedDestinationId:DEST});
 assert.equal(x.c.canRequest(),false);await x.c.request();assert.equal(x.posts.length,0);x.c.stop();
});
test("native wallet selects an actual masked destination, enforces cash-only amount, retries exact command after wrong response",async()=>{
 const x=setup(verified,n=>n===1?{...raw,VerifiedDestinationId:OTHER}:raw);
 await flush();
 assert.deepEqual(x.state().destinations,{available:true,destinations:[{id:DEST,ibanLastFour:"0042"}]});
 x.c.edit({amountRial:"101",verifiedDestinationId:DEST});assert.equal(x.c.canRequest(),false);
 x.c.edit({amountRial:"70",verifiedDestinationId:OTHER});assert.equal(x.c.canRequest(),false);
 x.c.edit({verifiedDestinationId:DEST});assert.equal(x.c.canRequest(),true);
 await x.c.request();assert.equal(x.posts.length,1);assert.ok(x.state().intent);
 assert.deepEqual(JSON.parse(x.posts[0].body),{amountRial:70,verifiedDestinationId:DEST});
 await x.c.retry();assert.deepEqual(x.posts[0],x.posts[1]);assert.equal(x.state().intent,null);
 assert.equal(x.state().withdrawals[0].state,"FINANCE_REVIEW_PENDING");
 assert.equal(JSON.stringify(x.state().withdrawals).includes("PRIVATE"),false);
 await x.c.cancel(ID);assert.equal(x.state().withdrawals[0].state,"CANCELLED");x.c.stop();
});
test("stale verified destination rejection ends intent and does not report a transfer",async()=>{
 const x=setup(verified,()=>({error:"IBAN_OWNERSHIP_NOT_VERIFIED"}));await flush();
 x.c.edit({amountRial:"70",verifiedDestinationId:DEST});await x.c.request();
 assert.equal(x.state().intent,null);assert.match(x.state().message,/کسر نشد/);x.c.stop();
});
test("shared contract rejects false readiness, duplicate IDs, raw bank data and malformed finance receipts",()=>{
 assert.equal(parseCommerce("withdrawal-destinations","GET",{available:false,destinations:verified.destinations}),null);
 assert.equal(parseCommerce("withdrawal-destinations","GET",{available:true,destinations:[...verified.destinations,...verified.destinations]}),null);
 assert.equal(parseCommerce("withdrawal-destinations","GET",{available:true,destinations:[{id:DEST,ibanLastFour:"IR00120345"}]}),null);
 assert.equal(parseCommerce("withdrawals","POST",{...raw,VerifiedDestinationId:null}),null);
 const normalized=parseCommerce("withdrawals","POST",raw);
 assert.ok(normalized);
 assert.equal(withdrawalResponseMatchesIntent(normalized,"withdrawals",JSON.stringify({amountRial:71,verifiedDestinationId:DEST})),false);
 assert.equal(withdrawalResponseMatchesIntent(normalized,"withdrawals",JSON.stringify({amountRial:70,verifiedDestinationId:DEST})),true);
 assert.equal(withdrawalInput({amountRial:70,ibanVerificationRequestReference:"fake"}),false);
 assert.equal(withdrawalInput({amountRial:70,verifiedDestinationId:DEST,proof:"forged"}),false);
});
test("buyer legacy hold stays readable and cancellable, not new verified payout evidence",()=>{
 const legacy={...raw,State:"OWNERSHIP_VERIFICATION_PENDING"};delete legacy.VerifiedDestinationId;delete legacy.IbanLastFour;delete legacy.OwnershipVerifiedAtUtc;
 const result=parseCommerce("withdrawals","GET",list([legacy]));
 assert.equal(result[0].state,"OWNERSHIP_VERIFICATION_PENDING");
 assert.equal(result[0].verifiedDestinationId,null);
 assert.equal(withdrawalResponseMatchesIntent(result[0],"withdrawals",JSON.stringify({amountRial:70,verifiedDestinationId:DEST})),false);
 assert.equal(withdrawalResponseMatchesIntent(result[0],"withdrawals",JSON.stringify({amountRial:70,ibanVerificationRequestReference:"legacy"})),true);
});
