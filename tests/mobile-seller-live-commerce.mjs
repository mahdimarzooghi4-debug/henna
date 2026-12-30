import test from "node:test";
import assert from "node:assert/strict";
import {SellerCommerceClient,parseSellerPending,sellerAcknowledges} from "../apps/mobile-seller/src/seller-commerce.ts";
const actor="87b90ef6-415e-4485-8c61-4e9311fa6054",id="adcc2c87-328c-4658-a064-9cacdffdf084",item="550e8400-e29b-41d4-a716-446655440000",key="550e8400-e29b-41d4-a716-446655440001";
const original="hn1_"+"A".repeat(43),next="hn1_"+"B".repeat(43),api="https://hana.test";
const response=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json"}});
function memory(v=null){return{read:async()=>v,write:async x=>{v=x},remove:async()=>{v=null}}}
const order={Id:id,State:"PREPARING",RefundState:"NONE",Version:2,FulfillmentMode:"PICKUP",TotalRial:60000,CreatedAtUtc:"2026-10-05T11:00:00Z",Items:[{ProductId:item,ProductName:"کالای منتشرشده",Quantity:2,UnitPriceRial:30000,RefundedQuantity:0}]};
const command={path:"orders/"+id+"/state",body:JSON.stringify({expectedVersion:1,state:"PREPARING"}),key,accountId:actor};
function mocked(store,pending,route){return new SellerCommerceClient(api,store,pending,async(url,opt)=>{
 assert.ok(url.startsWith(api+"/api/v1/"));assert.equal(opt.redirect,"error");
 if(url===api+"/api/v1/auth/session")return response({accountId:actor});
 if(url===api+"/api/v1/seller/access")return response({sellerAccess:true,sellerPanelEnabled:true,trackingCode:"HNA-0123456789ABCDEF",activatedAtUtc:"2026-10-05T11:00:00Z",storeName:"فروشگاه آزمایشی",businessName:"آزمایشی",offeringType:"GOOD",capabilities:{dashboard:true,orders:true,listings:true,serviceListings:false,inventory:true,pricing:true,settlements:true,reports:true}});
 return route(url,opt);
})}
test("live seller reads scope exact endpoint and page, never false empty",async()=>{
 const store=memory(original),pending=memory();const client=mocked(store,pending,(url,opt)=>{
  assert.equal(url,api+"/api/v1/seller/orders?page=2");assert.equal(opt.headers.Authorization,"Bearer "+original);
  return response({page:2,pageSize:20,items:[order]});
 });
 assert.equal((await client.get(actor,"orders",2))[0].id,id);
 await assert.rejects(client.get(item,"orders",2),/حساب/);
 const broken=mocked(store,pending,()=>response({page:1,items:[]}));
 await assert.rejects(broken.get(actor,"orders",2));
});
test("durable same-account exact retry across restart, wrong acknowledgement remains pending",async()=>{
 const store=memory(original),pending=memory();let n=0;
 const route=async(url,opt)=>{assert.equal(url,api+"/api/v1/seller/"+command.path);assert.equal(opt.headers["Idempotency-Key"],key);assert.equal(opt.body,command.body);assert.deepEqual(parseSellerPending(await pending.read()),command);n++;return n===1?response({},503):n===2?response({...order,Id:item}):response(order);};
 const c=mocked(store,pending,route);
 await assert.rejects(c.submit(command));assert.deepEqual(await c.pendingCommand(),command);
 const resumed=mocked(store,pending,route);
 await assert.rejects(resumed.submit({...command,key:item}));assert.equal(n,1);
 await assert.rejects(resumed.submit(command));assert.equal(n,2);assert.deepEqual(await resumed.pendingCommand(),command);
 assert.equal((await resumed.submit(command)).state,"PREPARING");assert.equal(await pending.read(),null);assert.equal(n,3);
});
test("account switch, no verified seller, malformed local command and rejected storage block writes",async()=>{
 const store=memory(original),pending=memory();let writes=0;const c=new SellerCommerceClient(api,store,pending,async(url,opt)=>{
  if(url.endsWith("/auth/session"))return response({accountId:item});
  writes++;return response(order);
 });
 await assert.rejects(c.submit(command));assert.equal(writes,0);assert.equal(await pending.read(),null);
 const noSave={...pending,write:async()=>{throw Error("disk")}};
 await assert.rejects(mocked(store,noSave,()=>{writes++;return response(order)}).submit(command));assert.equal(writes,0);
 assert.throws(()=>parseSellerPending(JSON.stringify({...command,path:"../../admin"})));
 assert.throws(()=>parseSellerPending(JSON.stringify({...command,body:JSON.stringify({expectedVersion:1,state:"COLLECTED"})})));
});
test("seller cancellation and offer ack guard exact command and outcome",()=>{
 const cancel={...command,body:JSON.stringify({expectedVersion:1,state:"CANCELLED",reason:"STORE_CLOSED"})};
 assert.equal(sellerAcknowledges(cancel,{id,state:"CANCELLED",version:2,cancelledBy:"SELLER",cancellationReason:"STORE_CLOSED"}),true);
 assert.equal(sellerAcknowledges(cancel,{id,state:"CANCELLED",version:2,cancelledBy:"BUYER",cancellationReason:"STORE_CLOSED"}),false);
 const offer={...command,path:"offers",body:JSON.stringify({offerId:id,productId:item,priceRial:10000,stock:12,expectedVersion:0})};
 assert.equal(sellerAcknowledges(offer,{id,productId:item,priceRial:10000,stock:12,version:1}),true);
 assert.equal(sellerAcknowledges(offer,{id,productId:item,priceRial:10000,stock:13,version:1}),false);
});
test("seller invoice uses exact seller-only path and rejects a different order",async()=>{
 const store=memory(original),pending=memory();const invoice={orderId:id,invoiceId:key,number:12,issuedAtUtc:"2026-12-29T10:00:00Z",buyerName:"مشتری نمونه",sellerName:"فروشگاه نمونه",purchaseType:"PERSONAL",issuer:{legalName:"شرکت حنا (آزمایشی)",stampPngBase64:null},seller:{applicantType:"NATURAL",name:"فروشنده نمونه",storeName:"فروشگاه نمونه",legalNationalId:null,registrationNumber:null,economicCode:null,address:"نشانی فروشگاه نمونه",postalCode:"1234567890",businessPhone:"02112345678"},buyerAddress:"نشانی خریدار نمونه",company:null,items:[{productName:"پنیر",quantity:2,unitPriceRial:250000}],totalRial:500000,cashPaidRial:400000,creditPaidRial:100000,state:"ISSUED",taxRegistrationState:"NOT_RECORDED"};
 let payload=invoice;
 const client=mocked(store,pending,(url,opt)=>{assert.equal(url,api+"/api/v1/seller/orders/"+id+"/invoice");assert.equal(opt.headers.Authorization,"Bearer "+original);return response(payload);});
 assert.deepEqual(await client.purchaseInvoice(actor,id),invoice);
 payload={...invoice,orderId:item};await assert.rejects(client.purchaseInvoice(actor,id));
});
test("seller ticket thread cursors and followup are exact account and ticket scoped",async()=>{
 const store=memory(original),pending=memory();const thread={ticketId:id,state:"OPEN",items:[{id:item,sender:"SUPPORT",message:"پیگیری",createdAtUtc:null}],nextCursor:null};
 let posted=0;
 const ticket={Id:id,Subject:"موضوع",Message:"متن اولیه",State:"OPEN",CreatedAtUtc:"2026-10-05T11:00:00Z",Reply:null};
 const client=mocked(store,pending,(url,opt)=>{
  assert.ok(url.startsWith(api+"/api/v1/me/tickets/"+id+"/messages"));
  if(opt.method==="POST"){posted++;assert.equal(opt.headers["Idempotency-Key"],key);assert.equal(opt.body,'{"message":"پیام جدید"}');return response(ticket);}
  return response(thread);
 });
 assert.equal((await client.ticketThread(actor,id)).items[0].message,"پیگیری");
 const c={path:"tickets/"+id+"/messages",body:'{"message":"پیام جدید"}',key,accountId:actor};
 assert.equal((await client.submit(c)).id,id);assert.equal(posted,1);
 assert.equal(await pending.read(),null);
});
test("web/native seller price conversion keeps existing odd Rials exactly and enters new prices in Toman",async()=>{
 const {sellerMoney,sellerPriceRial,sellerPriceText,sellerPriceUnit}=await import("../packages/seller-commerce/money.ts");
 assert.equal(sellerPriceRial("۱٬۹۰۰"),19000);
 assert.equal(sellerPriceRial("۱۹۰",1800),1900);
 assert.equal(sellerPriceRial("۱۸۰۱",1801),1801);
 assert.equal(sellerPriceText(1801),"1801");assert.equal(sellerPriceUnit(1801),"ریال");
 assert.equal(sellerMoney(1800),"۱۸۰ تومان");assert.equal(sellerPriceRial("12.5"),null);
});
test("courier refresh is bodyless and seller-scoped; durable notices use seller route",async()=>{
 const store=memory(original),pending=memory();let refreshCount=0;
 const client=mocked(store,pending,(url,opt)=>{
  if(url===api+"/api/v1/seller/orders/"+id+"/courier"){
   assert.equal(opt.method,"POST");assert.equal(opt.body,undefined);
   refreshCount++;
   return response({orderId:id,state:"COURIER_ASSIGNED"});
  }
  assert.equal(url,api+"/api/v1/seller/notifications?page=1");
  return response({page:1,pageSize:20,items:[{Id:key,AccountId:actor,Code:"MONO_COURIER_ASSIGNED",ResourceId:id,Read:false,CreatedAtUtc:"2026-10-05T11:00:00Z"}]});
 });
 assert.equal((await client.courierStatus(actor,id)).state,"COURIER_ASSIGNED");
 assert.equal((await client.get(actor,"notifications",1))[0].resourceId,id);
 await assert.rejects(client.courierStatus(item,id));
 assert.equal(refreshCount,1);
 assert.equal(await pending.read(),null);
});
test("seller intake availability uses exact own account, durable same-command retry and version acknowledgement",async()=>{
 const store=memory(original),pending=memory();let writes=0,mode="normal";
 const initial={SellerId:actor,AcceptingOrders:true,Version:0,UpdatedAtUtc:null};
 const paused={SellerId:actor,AcceptingOrders:false,Version:1,UpdatedAtUtc:"2026-12-29T10:00:00Z"};
 const command={path:"availability",body:'{"acceptingOrders":false,"expectedVersion":0}',key,accountId:actor};
 const client=mocked(store,pending,(url,opt)=>{
  assert.equal(url,api+"/api/v1/seller/availability");
  if(opt.method==="GET")return response(mode==="foreign"?{...initial,SellerId:item}:initial);
  writes++;assert.equal(opt.headers["X-Hana-Expected-Actor"],actor);assert.equal(opt.headers["Idempotency-Key"],key);assert.equal(opt.body,command.body);
  return writes===1?response({},503):writes===2?response({...paused,SellerId:item}):response(paused);
 });
 assert.deepEqual(await client.get(actor,"availability"),{sellerId:actor,acceptingOrders:true,version:0,updatedAtUtc:null});
 mode="foreign";await assert.rejects(client.get(actor,"availability"));
 assert.throws(()=>parseSellerPending(JSON.stringify({...command,body:'{"acceptingOrders":false,"expectedVersion":0,"sellerId":"bad"}'})));
 await assert.rejects(client.submit(command));assert.deepEqual(await client.pendingCommand(),command);
 await assert.rejects(client.submit(command));assert.deepEqual(await client.pendingCommand(),command);
 const resumed=await client.submit(command);assert.equal(resumed.acceptingOrders,false);assert.equal(resumed.version,1);assert.equal(await client.pendingCommand(),null);
});

test("daily payout read binds every batch to the authenticated seller and validates exact line sums",async()=>{
 const store=memory(original),pending=memory();const a={GrossRial:2000,RefundRial:100,PenaltyRial:50,FixedFeeRial:100,NetRial:1750};
 const batch={...a,Id:key,CycleId:item,SellerId:actor,BusinessDate:"2026-10-05",CutoffUtc:"2026-10-05T20:30:00Z",PreparedAtUtc:"2026-10-05T20:31:00Z",State:"AWAITING_VERIFIED_BANK_DESTINATION",Lines:[{...a,SettlementId:item,OrderId:id,FeeVersion:"ci"}]};
 let value=batch;
 const client=mocked(store,pending,(url)=>{assert.equal(url,api+"/api/v1/seller/payout-batches?page=1");return response({items:[value],page:1,pageSize:20});});
 assert.equal((await client.get(actor,"payout-batches"))[0].lines[0].netRial,1750);
 value={...batch,SellerId:item};await assert.rejects(client.get(actor,"payout-batches"));
 value={...batch,NetRial:1751};await assert.rejects(client.get(actor,"payout-batches"));
 value={...batch,State:"PAID"};await assert.rejects(client.get(actor,"payout-batches"));
});
