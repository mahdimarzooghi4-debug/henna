/** CI-only HTTPS upstream double; tests the shipping cookie BFF, not bank/SMS readiness. */
import assert from "node:assert/strict";
import { createServer } from "node:https";
import { spawn, spawnSync } from "node:child_process";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const temp = mkdtempSync(join(tmpdir(), "henna-commerce-gateway-"));
const base = "http://127.0.0.1:3021", ID = "60000000-0000-4000-8000-000000000001", token = "hn1_" + Buffer.alloc(32, 8).toString("base64url");
const ORDER_ID = "60000000-0000-4000-8000-0000000000a1";
const OTHER_ORDER_ID = "60000000-0000-4000-8000-0000000000b1";
const OTHER_ITEM = "UNRELATED_ORDER_FIXTURE";
let server, web, logs = "", mode = "ok", calls = [];
async function main() {
 const cert = join(temp, "tls.crt"), key = join(temp, "tls.key");
 assert.equal(spawnSync("openssl", ["req","-x509","-newkey","rsa:2048","-nodes","-keyout",key,"-out",cert,"-days","1","-subj","/CN=127.0.0.1","-addext","subjectAltName=IP:127.0.0.1"], {stdio:"ignore"}).status, 0);
 server = createServer({ key:readFileSync(key), cert:readFileSync(cert) }, async (req,res) => {
  let body = ""; for await (const chunk of req) body += chunk;
  calls.push({url:req.url,method:req.method,key:req.headers["idempotency-key"],body});
  assert.equal(req.headers.cookie, undefined); res.setHeader("Content-Type","application/json");
  if (req.url.startsWith("/api/v1/offers?")) {
   assert.equal(req.headers.authorization, undefined);
   return res.end(JSON.stringify({items:[{id:ID,sellerId:ID,productId:ID,categoryId:ID,priceRial:1000,stock:2,version:1,published:true,storeName:"فروشگاه CI",privateNote:"SECRET"}],page:1,pageSize:20}));
  }
  if (req.url.startsWith("/api/v1/service-listings?")) {
   assert.equal(req.headers.authorization, undefined);
   return res.end(JSON.stringify({items:[{
    id:ID,sellerId:ID,productId:ID,categoryId:ID,priceRial:2500,
    availabilityNote:"CI weekdays",version:1,published:true,
    storeName:"خدمات CI",privateNote:"SECRET"
   }],page:1,pageSize:20}));
  }
  assert.equal(req.headers.authorization, "Bearer " + token);
  if (req.url === "/api/v1/auth/session") {if(mode==="identity-unavailable"){res.statusCode=503;return res.end("{}");}return res.end(JSON.stringify({accountId:ID}));}
  if (req.url === "/api/v1/me/addresses" && req.method==="POST") return res.end(JSON.stringify({Id:ID,CityId:ID,Text:"نشانی ساختگی CI",Latitude:35,Longitude:51}));
  if (mode === "redirect") {res.writeHead(302,{Location:"https://evil.test/"});return res.end();}
  if (mode === "conflict") {res.statusCode=409;return res.end(JSON.stringify({error:"CART_VERSION_CHANGED",privateDetail:"SECRET"}));}
  if (mode === "broken") return res.end(JSON.stringify({items:[{Id:"invalid"}],page:1,pageSize:20}));
  if (mode === "large") return res.end(JSON.stringify({value:"x".repeat(513000)}));
  if(req.url==="/api/v1/me/withdrawal-destinations")
   return res.end(JSON.stringify(mode==="disabled-destinations"?{available:false,destinations:[]}:{
    available:true,destinations:[{id:OTHER_ORDER_ID,ibanLastFour:"0042",privateEvidence:"SECRET"}]
   }));
  if(req.url==="/api/v1/me/withdrawals"&&req.method==="POST"){
   const input=JSON.parse(body);
   if(mode==="unverified-destination"){res.statusCode=409;return res.end(JSON.stringify({error:"IBAN_OWNERSHIP_NOT_VERIFIED"}));}
   return res.end(JSON.stringify({
    Id:ID,AmountRial:input.amountRial,State:"FINANCE_REVIEW_PENDING",RequestedAtUtc:"2026-10-05T10:00:00Z",
    DueAtUtc:"2026-10-08T10:00:00Z",SlaEscalated:false,VerifiedDestinationId:mode==="wrong-destination"?ORDER_ID:OTHER_ORDER_ID,
    IbanLastFour:"0042",OwnershipVerifiedAtUtc:"2026-10-05T09:00:00Z",IbanVerificationRequestReference:"SECRET"
   }));
  }
  if(req.url.startsWith("/api/v1/carts/current/comparison?")){
   assert.equal(req.method,"GET");
   return res.end(JSON.stringify([{sellerId:ID,storeName:"فروشگاه CI",distanceMeters:100,pickupAvailable:true,deliveryAvailable:false,available:[{OfferId:ID,ProductId:ID,Quantity:2,UnitPriceRial:1000,OfferVersion:1}],unavailable:[{ProductId:OTHER_ORDER_ID,Quantity:1}],substitutes:[],itemsTotalRial:2000,selectionFingerprint:"A".repeat(64),privateOwner:"SECRET"}]));
  }
  if(req.url==="/api/v1/carts/current/select-store"&&req.method==="POST"){
   const input=JSON.parse(body);
   return res.end(JSON.stringify({cart:{Id:ID,BuyerId:"SECRET",Version:2,Items:[{ProductId:ID,Quantity:2}]},comparison:{sellerId:mode==="wrong-selection"?OTHER_ORDER_ID:ID,storeName:"فروشگاه CI",distanceMeters:100,pickupAvailable:true,deliveryAvailable:false,available:[{OfferId:ID,ProductId:ID,Quantity:2,UnitPriceRial:1000,OfferVersion:1}],unavailable:[],substitutes:[],itemsTotalRial:2000,selectionFingerprint:"B".repeat(64)},acceptedFingerprint:input.selectionFingerprint}));
  }
  const trackingRoute=req.url.match(/^\/api\/v1\/orders\/([^/]+)\/tracking$/);
  if(trackingRoute&&trackingRoute[1].toLowerCase()===ORDER_ID){
   assert.equal(req.method,"GET");assert.equal(req.headers["idempotency-key"],undefined);
   const payload={orderId:mode==="mismatched-tracking"?OTHER_ORDER_ID:ORDER_ID,state:"AVAILABLE",missionStatus:"IN_TRANSIT",location:{latitude:35.7,longitude:51.4,accuracyMeters:null,observedAtUtc:new Date(Date.now()-(mode==="stale-tracking"?61000:1000)).toISOString()}};
   return res.end(JSON.stringify(mode==="extra-tracking"?{...payload,courierPhone:"PRIVATE_FIXTURE"}:payload));
  }
  const orderRoute = req.url.match(/^\/api\/v1\/orders\/([^/]+)(?:\/(cancel|pickup-confirmation))?$/);
  if (orderRoute && orderRoute[1].toLowerCase() === ORDER_ID) {
   const action = orderRoute[2];
   assert.equal(req.method, action ? "POST" : "GET");
   const mismatched = mode === "mismatched-order";
   return res.end(JSON.stringify({
    Id:mismatched ? OTHER_ORDER_ID : ORDER_ID, SellerId:ID,
    State:action === "cancel" ? "CANCELLED" : action === "pickup-confirmation" ? "COLLECTED" : "READY_FOR_PICKUP",
    FulfillmentMode:"PICKUP",RefundState:action === "cancel" ? "REFUNDED" : "NONE", Version:action ? 4 : 3,
    TotalRial:2000,CashPaidRial:2000,CreditPaidRial:0,CreatedAtUtc:"2026-10-05T10:00:00Z",
    Items:[{ProductId:ID, ProductName:mismatched ? OTHER_ITEM : "کالای آزمایشی", Quantity:2, UnitPriceRial:1000}]
   }));
  }
  if (req.url==="/api/v1/me/addresses?page=2")
   return res.end(JSON.stringify({items:[{
    Id:ID,CityId:ID,Text:"نشانی ساختگی CI",Latitude:35,Longitude:51,
    BuyerId:"PRIVATE_OWNER_FIXTURE",
   }],page:2,pageSize:20}));
  if (req.url.startsWith("/api/v1/orders?page=")) return res.end(JSON.stringify({items:[],page:Number(new URL(req.url,"https://fixture.test").searchParams.get("page")),pageSize:20}));
  if (req.url.startsWith("/api/v1/me/notifications?page="))
   return res.end(JSON.stringify({items:[{
    Id:ID,AccountId:"SECRET",Code:"REPLY_TICKET",ResourceId:ID,
    CreatedAtUtc:"2026-10-05T10:00:00Z",Read:false
   }],page:Number(new URL(req.url,"https://fixture.test").searchParams.get("page")),pageSize:20}));
  if(req.url.startsWith("/api/v1/me/tickets/"+ID+"/messages")&&req.method==="GET")
   return res.end(JSON.stringify({ticketId:mode==="ticket-mismatch"?OTHER_ORDER_ID:ID,state:"ANSWERED",items:[{id:ORDER_ID,sender:"SUPPORT",message:"پیام",createdAtUtc:null,accountId:"SECRET"}],nextCursor:null}));
  if(req.url==="/api/v1/me/tickets/"+ID+"/messages"&&req.method==="POST")
   return res.end(JSON.stringify({Id:mode==="ticket-mismatch"?OTHER_ORDER_ID:ID,Subject:"پیگیری",Message:"شرح",State:"OPEN",CreatedAtUtc:"2026-10-05T10:05:00Z",Reply:"پاسخ",AccountId:"SECRET"}));
  if (req.url.startsWith("/api/v1/me/tickets?page="))
   return res.end(JSON.stringify({items:[{
    Id:ID,AccountId:"SECRET",Subject:"پیگیری",Message:"شرح",
    State:"ANSWERED",CreatedAtUtc:"2026-10-05T10:05:00Z",Reply:"پاسخ"
   }],page:Number(new URL(req.url,"https://fixture.test").searchParams.get("page")),pageSize:20}));
  if (req.url===`/api/v1/me/notifications/${ID}/read`&&req.method==="POST")
   return res.end(JSON.stringify({
    Id:ID,AccountId:"SECRET",Code:"REPLY_TICKET",ResourceId:ID,
    CreatedAtUtc:"2026-10-05T10:00:00Z",Read:true
   }));
  if (req.url==="/api/v1/me/tickets"&&req.method==="POST")
   return res.end(JSON.stringify({
    Id:ID,AccountId:"SECRET",Subject:"پیگیری",Message:"شرح",
    State:"OPEN",CreatedAtUtc:"2026-10-05T10:05:00Z",Reply:null
   }));
  const cart = {Id:ID,BuyerId:"SECRET",Items:[{ProductId:ID,Quantity:2}],Version:2};
  res.end(JSON.stringify(req.method === "GET" ? {items:[cart],page:1,pageSize:20} : cart));
 });
 await new Promise(r=>server.listen(3449,"127.0.0.1",r));
 web=spawn("npm",["run","start","--workspace","@hana/web-marketplace","--","-p","3021","-H","127.0.0.1"],{detached:true,stdio:["ignore","pipe","pipe"],env:{...process.env,NEXT_TELEMETRY_DISABLED:"1",HANA_API_BASE_URL:"https://127.0.0.1:3449",NODE_EXTRA_CA_CERTS:cert}});
 web.stdout.on("data",b=>logs+=b);web.stderr.on("data",b=>logs+=b);
 for(let i=0;i<45;i++){if(web.exitCode!==null)throw Error(logs);try{if((await fetch(base+"/auth")).ok)break;}catch{}await new Promise(r=>setTimeout(r,500));}
 const cookie={Cookie:"__Host-hana_session="+token};
 const get=path=>fetch(base+"/api/buyer/commerce/"+path,{headers:cookie});
 const post=(extra={})=>fetch(base+"/api/buyer/commerce/cart-items",{method:"POST",headers:{...cookie,Origin:base,"Content-Type":"application/json","Idempotency-Key":ID,"X-Hana-Expected-Account":ID,...extra},body:JSON.stringify({productId:ID,quantity:2,expectedVersion:1})});
 assert.equal((await fetch(base+"/api/buyer/commerce/cart")).status,401);assert.equal(calls.length,0);
 assert.equal((await post({Origin:"https://evil.test"})).status,403);assert.equal(calls.length,0);
 assert.equal((await post({"Idempotency-Key":"invalid"})).status,400);assert.equal(calls.length,0);
 for (const unknown of ["admin", "constructor", "toString", "__proto__"]) assert.equal((await get(unknown)).status,404,unknown);assert.equal((await get("cart?page=2")).status,400);assert.equal(calls.length,0);
 for (const query of ["page=0", "page=-1", "page=01", "page=1.5", "page=10001", "page=2&page=3", "page=2&actor=x"]) { const before=calls.length; assert.equal((await get("orders?"+query)).status,400); assert.equal(calls.length,before); }
 const comparison=await get("comparison?addressId="+ID+"&sort=NEAREST");
 assert.equal(comparison.status,200);assert.equal(calls.at(-1).url,"/api/v1/carts/current/comparison?addressId="+ID+"&sort=NEAREST");assert.equal((await comparison.json())[0].selectionFingerprint,"A".repeat(64));
 let comparisonCalls=calls.length;
 for(const query of ["addressId="+ID+"&sort=bogus","addressId="+ID+"&sort=NEAREST&sort=COMPLETE","addressId="+ID+"&sellerId="+OTHER_ORDER_ID])assert.equal((await get("comparison?"+query)).status,400);
 assert.equal((await get("comparison?addressId="+ID+"&sort=FASTEST")).status,409);assert.equal(calls.length,comparisonCalls);
 const selectInput={sellerId:ID,addressId:ID,cartId:ID,expectedVersion:1,selectionFingerprint:"A".repeat(64),expectedMissing:[{productId:OTHER_ORDER_ID,quantity:1}],expectedAvailable:[{productId:ID,quantity:2}]};
 const select=()=>fetch(base+"/api/buyer/commerce/select-store",{method:"POST",headers:{...cookie,Origin:base,"Content-Type":"application/json","Idempotency-Key":ID,"X-Hana-Expected-Account":ID},body:JSON.stringify(selectInput)});
 const selected=await select();assert.equal(selected.status,200);assert.deepEqual((await selected.json()).cart,{id:ID,version:2,items:[{productId:ID,quantity:2}]});
 mode="wrong-selection";assert.equal((await select()).status,503);mode="ok";
 const secondPage=await get("orders?page=2");assert.equal(secondPage.status,200);assert.deepEqual(await secondPage.json(),[]);assert.equal(calls.at(-1).url,"/api/v1/orders?page=2");
 const publicOffers=await get("offers?productId="+ID);assert.equal(publicOffers.status,200);assert.equal(JSON.stringify(await publicOffers.json()).includes("SECRET"),false);
 assert.equal((await get("offers?productId="+ID+"&productId="+ID)).status,400);
 const publicServices=await get("service-listings?productId="+ID);
 assert.equal(publicServices.status,200);
 const servicesBody=await publicServices.json();
 assert.equal(servicesBody[0].availabilityNote,"CI weekdays");
 assert.equal(JSON.stringify(servicesBody).includes("SECRET"),false);
 assert.equal((await get("service-listings?productId="+ID+"&x=1")).status,400);
 const anon=await fetch(base+"/api/buyer/commerce/addresses?page=2");
 assert.equal(anon.status,401);
 assert.equal(anon.headers.get("cache-control"),"no-store");
 const addressPage=await get("addresses?page=2");
 assert.equal(addressPage.status,200);
 assert.equal(addressPage.headers.get("cache-control"),"no-store");
 assert.deepEqual(await addressPage.json(),[{id:ID,cityId:ID,text:"نشانی ساختگی CI",latitude:35,longitude:51}]);
 const own=await get("cart");assert.equal(own.status,200);assert.deepEqual(await own.json(),{id:ID,version:2,items:[{productId:ID,quantity:2}]});assert.equal(own.headers.get("cache-control"),"no-store");
 const beforeWrongAccount=calls.length;
 const wrongCart=await post({"X-Hana-Expected-Account":OTHER_ORDER_ID});
 assert.equal(wrongCart.status,409);
 assert.equal((await wrongCart.json()).code,"CHECKOUT_ACCOUNT_CHANGED");
 assert.deepEqual(calls.slice(beforeWrongAccount).map(x=>x.url),["/api/v1/auth/session"]);
 const beforeWrongWallet=calls.length;
 const wrongWallet=await fetch(base+"/api/buyer/commerce/withdrawals",{method:"POST",headers:{...cookie,Origin:base,"Content-Type":"application/json","Idempotency-Key":ID,"X-Hana-Expected-Account":OTHER_ORDER_ID},body:JSON.stringify({amountRial:100,verifiedDestinationId:OTHER_ORDER_ID})});
 assert.equal(wrongWallet.status,409);
 assert.deepEqual(calls.slice(beforeWrongWallet).map(x=>x.url),["/api/v1/auth/session"]);
 const changed=await post();assert.equal(changed.status,200);assert.equal(calls.at(-1).key,ID);assert.deepEqual(JSON.parse(calls.at(-1).body),{productId:ID,quantity:2,expectedVersion:1});
 const notifications=await get("notifications?page=2");
 assert.equal(notifications.status,200);
 const notificationBody=await notifications.json();
 assert.equal(notificationBody[0].code,"REPLY_TICKET");
 assert.equal(JSON.stringify(notificationBody).includes("SECRET"),false);
 assert.equal(calls.at(-1).url,"/api/v1/me/notifications?page=2");
 const tickets=await get("tickets?page=3");
 assert.equal(tickets.status,200);
 const ticketBody=await tickets.json();
 assert.equal(ticketBody[0].reply,"پاسخ");
 assert.equal(JSON.stringify(ticketBody).includes("SECRET"),false);
 const supportPost=(path,body)=>fetch(base+"/api/buyer/commerce/"+path,{
  method:"POST",headers:{...cookie,Origin:base,"Content-Type":"application/json",
   "Idempotency-Key":ID,"X-Hana-Expected-Account":ID},body:JSON.stringify(body)
 });
 const ticketPath="tickets/"+ID+"/messages";
 const conversation=await get(ticketPath+"?cursor="+ORDER_ID);
 assert.equal(conversation.status,200);assert.equal(conversation.headers.get("cache-control"),"no-store");
 assert.equal(calls.at(-1).url,"/api/v1/me/"+ticketPath+"?cursor="+ORDER_ID);
 assert.equal(JSON.stringify(await conversation.json()).includes("SECRET"),false);
 const beforeInvalidCursor=calls.length;
 assert.equal((await get(ticketPath+"?cursor=bad")).status,400);
 assert.equal(calls.length,beforeInvalidCursor);
 const continuation=await supportPost(ticketPath,{message:"ادامه گفتگو"});assert.equal(continuation.status,200);
 assert.equal((await continuation.json()).id,ID);assert.equal(calls.at(-1).url,"/api/v1/me/"+ticketPath);
 mode="ticket-mismatch";assert.equal((await get(ticketPath)).status,503);assert.equal((await supportPost(ticketPath,{message:"ادامه گفتگو"})).status,503);mode="ok";
 const missingDestinations=await fetch(base+"/api/buyer/commerce/withdrawal-destinations");
 assert.equal(missingDestinations.status,401);
 const destinations=await get("withdrawal-destinations");
 assert.equal(destinations.status,200);assert.equal(destinations.headers.get("cache-control"),"no-store");
 assert.deepEqual(await destinations.json(),{available:true,destinations:[{id:OTHER_ORDER_ID,ibanLastFour:"0042"}]});
 mode="disabled-destinations";
 assert.deepEqual(await (await get("withdrawal-destinations")).json(),{available:false,destinations:[]});
 const requestWithdrawal=()=>supportPost("withdrawals",{amountRial:100,verifiedDestinationId:OTHER_ORDER_ID});
 mode="unverified-destination";const rejectedWithdrawal=await requestWithdrawal();
 assert.equal(rejectedWithdrawal.status,409);assert.equal((await rejectedWithdrawal.json()).code,"IBAN_OWNERSHIP_NOT_VERIFIED");
 mode="wrong-destination";assert.equal((await requestWithdrawal()).status,503);
 mode="ok";const approvedWithdrawal=await requestWithdrawal();
 assert.equal(approvedWithdrawal.status,200);const receipt=await approvedWithdrawal.json();
 assert.equal(receipt.verifiedDestinationId,OTHER_ORDER_ID);assert.equal(receipt.state,"FINANCE_REVIEW_PENDING");
 assert.equal(JSON.stringify(receipt).includes("SECRET"),false);
 // A valid but unrelated order is never exposed by the real Next gateway.
 // Mixed hex case on the URL still identifies the same UUID.
 const orderPath="orders/"+ORDER_ID.toUpperCase();
 for (const [action,state] of [[null,"READY_FOR_PICKUP"],["cancel","CANCELLED"],["pickup-confirmation","COLLECTED"]]) {
  const path=action ? orderPath+"/"+action : orderPath;
  const command={expectedVersion:3};
  const requestOrder=()=>action ? supportPost(path,command) : get(path);
  const proper=await requestOrder(); assert.equal(proper.status,200);
  assert.equal(proper.headers.get("cache-control"),"no-store");
  const valid=await proper.json();assert.equal(valid.id,ORDER_ID);assert.equal(valid.state,state);
  assert.equal(calls.at(-1).url,"/api/v1/"+path);
  if(action) { assert.equal(calls.at(-1).key,ID);assert.deepEqual(JSON.parse(calls.at(-1).body),command); }
  mode="mismatched-order";
  const before=calls.length;
  const blocked=await requestOrder();
  assert.equal(blocked.status,503);assert.equal(blocked.headers.get("cache-control"),"no-store");
  assert.equal(calls.length,before+(action?2:1),"the gateway checks identity once and must not replay a possibly executed command");
  const sanitized=await blocked.json();
  assert.deepEqual(Object.keys(sanitized).sort(),["code","message"]);
  assert.equal(JSON.stringify(sanitized).includes(OTHER_ORDER_ID),false);
  assert.equal(JSON.stringify(sanitized).includes(OTHER_ITEM),false);
  if(action) {assert.equal(calls.at(-1).key,ID);assert.deepEqual(JSON.parse(calls.at(-1).body),command);}
  mode="ok";
 }
 const trackingPath=orderPath+"/tracking";
 const beforeTracking=calls.length;
 assert.equal((await fetch(base+"/api/buyer/commerce/"+trackingPath)).status,401);
 assert.equal((await get(trackingPath+"?missionId=foreign")).status,400);
 assert.equal(calls.length,beforeTracking);
 const tracking=await get(trackingPath);assert.equal(tracking.status,200);assert.equal(tracking.headers.get("cache-control"),"no-store");
 const projected=await tracking.json();assert.equal(projected.id,ORDER_ID);assert.equal(projected.location.latitude,35.7);
 for(const variant of ["mismatched-tracking","stale-tracking","extra-tracking"]){
  mode=variant;const blocked=await get(trackingPath);assert.equal(blocked.status,503);assert.equal(blocked.headers.get("cache-control"),"no-store");
  const body=await blocked.text();assert.equal(body.includes(OTHER_ORDER_ID),false);assert.equal(body.includes("PRIVATE_FIXTURE"),false);
 }
 mode="ok";
 const marked=await supportPost(`notifications/${ID}/read`,{});
 assert.equal(marked.status,200);
 assert.equal((await marked.json()).read,true);
 assert.equal(calls.at(-1).url,`/api/v1/me/notifications/${ID}/read`);
 const opened=await supportPost("tickets",{subject:"پیگیری",message:"شرح"});
 assert.equal(opened.status,200);
 assert.equal((await opened.json()).state,"OPEN");
 assert.equal(calls.at(-1).url,"/api/v1/me/tickets");
 assert.deepEqual(JSON.parse(calls.at(-1).body),{subject:"پیگیری",message:"شرح"});
  mode="conflict";const conflict=await post();assert.equal(conflict.status,409);const conflictBody=await conflict.json();assert.equal(conflictBody.code,"CART_VERSION_CHANGED");assert.equal(JSON.stringify(conflictBody).includes("SECRET"),false);
 for(const broken of ["broken","large","redirect"]){mode=broken;assert.equal((await get("cart")).status,503);}
 
 const placeAddress=(expected)=>fetch(base+"/api/buyer/commerce/addresses",{method:"POST",headers:{...cookie,Origin:base,"Content-Type":"application/json","Idempotency-Key":ID,...(expected?{"X-Hana-Expected-Account":expected}:{})},body:JSON.stringify({addressId:ID,cityId:ID,text:"نشانی ساختگی CI",latitude:35,longitude:51})});
 let initial=calls.length;
 assert.equal((await placeAddress()).status,409);
 assert.equal(calls.length,initial);
 const changedCheckoutAccount=await placeAddress(OTHER_ORDER_ID);
 assert.equal(changedCheckoutAccount.status,409);
 assert.equal(changedCheckoutAccount.headers.get("cache-control"),"no-store");
 assert.equal((await changedCheckoutAccount.json()).code,"CHECKOUT_ACCOUNT_CHANGED");
 assert.deepEqual(calls.slice(initial).map(x=>x.url),["/api/v1/auth/session"]);
 initial=calls.length;mode="identity-unavailable";
 assert.equal((await placeAddress(ID)).status,503);
 assert.deepEqual(calls.slice(initial).map(x=>x.url),["/api/v1/auth/session"]);
 initial=calls.length;mode="ok";
 assert.equal((await placeAddress(ID)).status,200);
 assert.deepEqual(calls.slice(initial).map(x=>x.url),["/api/v1/auth/session","/api/v1/me/addresses"]);
 console.log("Shipping buyer BFF passed: cookie isolation, CSRF, route allowlist, bounded DTOs, order response binding, idempotency and upstream redirects.");
}
try {await main();} finally {if(web?.pid){try{process.kill(-web.pid,"SIGTERM");}catch{}}if(server)await new Promise(r=>server.close(r));rmSync(temp,{recursive:true,force:true});}
