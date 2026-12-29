import test from "node:test";
import assert from "node:assert/strict";
import {validCatalogRequest,catalogRequestAcknowledged} from "../packages/seller-commerce/catalog-request.ts";
import {parseSellerPending,SellerCommerceClient} from "../apps/mobile-seller/src/seller-commerce.ts";
import {parseStaffCommerce} from "../apps/web-marketplace/lib/staff-commerce.ts";
import {persistSellerCommerceIntent,restoreSellerCommerceIntent,clearSellerCommerceIntent,sellerCommerceIntentArea} from "../apps/web-marketplace/lib/web-pending-staff-commerce.ts";
const actor="87b90ef6-415e-4485-8c61-4e9311fa6054",id="adcc2c87-328c-4658-a064-9cacdffdf084",item="550e8400-e29b-41d4-a716-446655440000",key="550e8400-e29b-41d4-a716-446655440001";
const photo="/9j/"+ "AAAA".repeat(9000); // Client bound shape only; the server must decode the real JPEG.
const payload={productId:item,name:"شیر",details:"تصویر بسته",photoBase64:photo};
const command={path:"catalog-requests",body:JSON.stringify(payload),accountId:actor,key};
const ticket={Id:id,Subject:"درخواست بررسی تصویر کالا",Message:"نام کالا: شیر | توضیحات: تصویر بسته",State:"OPEN",CreatedAtUtc:"2026-10-05T11:00:00Z",Reply:null,CatalogEvidenceId:key,CatalogProductId:item};
const response=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json"}});
test("request has explicit scope, exact fields and bounded photo; acknowledgement must preserve product and reviewed ticket state",()=>{
 assert.ok(validCatalogRequest(payload));assert.ok(validCatalogRequest({...payload,productId:null}));
 for(const x of [{...payload,sellerId:actor},{...payload,photoBase64:"https://image.test"},{...payload,photoBase64:"/9j/"+"AAAA".repeat(14000)},{...payload,details:"a\nb"},{...payload,productId:"other"}])assert.equal(validCatalogRequest(x),false);
 const parsed=parseStaffCommerce("seller","catalog-requests","POST",ticket);
 assert.ok(catalogRequestAcknowledged(payload,parsed));
 assert.equal(catalogRequestAcknowledged(payload,{...parsed,catalogProductId:id}),false);
 assert.equal(catalogRequestAcknowledged(payload,{...parsed,catalogEvidenceId:undefined}),false);
 assert.equal(catalogRequestAcknowledged(payload,{...parsed,state:"RESOLVED"}),false);
 assert.deepEqual(parseSellerPending(JSON.stringify(command)),command);
 assert.throws(()=>parseSellerPending(JSON.stringify({...command,path:"tickets"})));
});
test("browser stores and recovers exact larger attached-photo command only on seller account",()=>{
 const m=new Map();const win=new EventTarget();win.sessionStorage={getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)};globalThis.window=win;
 assert.equal(sellerCommerceIntentArea(command),"business");
 assert.throws(()=>persistSellerCommerceIntent({...command,accountId:undefined}));persistSellerCommerceIntent(command);
 assert.deepEqual(restoreSellerCommerceIntent(),command);assert.equal(clearSellerCommerceIntent(id),false);assert.equal(clearSellerCommerceIntent(key),true);
 assert.equal(restoreSellerCommerceIntent(),null);delete globalThis.window;
});
test("native actual client submits private review command, preserves retry on missing attachment ack and clears only correct result",async()=>{
 let raw=null,n=0;const api="https://hana.test",token="hn1_"+"A".repeat(43);
 const client=new SellerCommerceClient(api,{read:async()=>token,write:async()=>{},remove:async()=>{}},{read:async()=>raw,write:async x=>{raw=x},remove:async()=>{raw=null}},async(url,opt)=>{
  if(url.endsWith("/auth/session"))return response({accountId:actor});
  if(url.endsWith("/seller/access"))return response({sellerAccess:true,sellerPanelEnabled:true,trackingCode:"HNA-0123456789ABCDEF",activatedAtUtc:"2026-10-05T11:00:00Z",storeName:"فروشگاه آزمایشی",businessName:"آزمایشی",offeringType:"GOOD",capabilities:{dashboard:true,orders:true,listings:true,serviceListings:false,inventory:true,pricing:true,settlements:true,reports:true}});
  assert.equal(url,api+"/api/v1/seller/catalog-requests");assert.equal(opt.body,command.body);assert.equal(opt.headers["Idempotency-Key"],key);
  assert.deepEqual(parseSellerPending(raw),command);n++;return response(n===1?{...ticket,CatalogEvidenceId:null}:ticket);
 });
 assert.equal(client.catalogImage("/api/v1/catalog/media/"+id),api+"/api/v1/catalog/media/"+id);assert.equal(client.catalogImage("https://external.test/photo"),null);
 await assert.rejects(client.submit(command));assert.deepEqual(await client.pendingCommand(),command);
 assert.equal((await client.submit(command)).catalogEvidenceId,key);assert.equal(await client.pendingCommand(),null);
});
