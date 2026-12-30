import assert from "node:assert/strict";
import test from "node:test";
import { parseTicketThread,parseCommerce,BuyerCommerceError } from "../packages/buyer-commerce/contracts.ts";
import { NativeBuyerSupportController } from "../apps/mobile-consumer/src/buyer-support-controller.ts";
import { MobilePendingCommerceStore } from "../apps/mobile-consumer/src/pending-commerce.ts";
import { MobileCommerceClient } from "../apps/mobile-consumer/src/mobile-commerce.ts";
import { parseStaffCommerce } from "../apps/web-marketplace/lib/staff-commerce.ts";
const ticketId="80000000-0000-4000-8000-000000000001";
const messageId="80000000-0000-4000-8000-000000000002";
const key="80000000-0000-4000-8000-000000000003";
const time="2026-10-05T10:00:00Z";
const item={id:messageId,sender:"SUPPORT",message:"پیام",createdAtUtc:null};
const thread={ticketId,state:"ANSWERED",items:[item],nextCursor:null};
const rawTicket={Id:ticketId,Subject:"پیگیری",Message:"شرح",State:"OPEN",OrderId:null,CreatedAtUtc:time,Reply:"پاسخ"};
test("thread page projection rejects wrong ticket, duplicate or invalid cursor, and excludes untrusted fields",()=>{
 const path="tickets/"+ticketId+"/messages";
 const raw={...thread,items:[{...item,accountId:"SECRET"}],accountId:"SECRET"};
 assert.deepEqual(parseTicketThread(raw,ticketId),thread);
 assert.deepEqual(parseStaffCommerce("support",path,"GET",raw),thread);
 assert.deepEqual(parseCommerce(path,"GET",raw),thread);
 assert.equal(parseTicketThread(raw,key),null);
 assert.equal(parseTicketThread({...raw,nextCursor:key},ticketId),null);
 assert.equal(parseTicketThread({...raw,items:[item,item]},ticketId),null);
 assert.equal(parseCommerce(path,"POST",{...rawTicket,Id:key}),null);
 assert.equal(parseCommerce("tickets","POST",{...rawTicket,State:"ANSWERED",OutcomeSmsQueuedAtUtc:time}).state,"RESOLVED");
});
test("native transport uses exact scoped conversation endpoint and denies mismatched response",async()=>{
 const token="hn1_"+"a".repeat(43),calls=[];
 const api=new MobileCommerceClient("https://henna.example",{read:async()=>token,remove:async()=>{}},async(url,init)=>{
   calls.push({url,method:init.method});
   return new Response(JSON.stringify({...thread,ticketId:key}),{status:200,headers:{"Content-Type":"application/json"}});
 });
 await assert.rejects(api.ticketThread(ticketId,messageId),e=>e.status===503);
 assert.equal(calls[0].url,"https://henna.example/api/v1/me/tickets/"+ticketId+"/messages?cursor="+messageId);
});
test("native buyer replies on existing ticket; ambiguous reply survives restart and reuses exact key",async()=>{
 let raw=null,state,postCount=0,calls=[];
 const pending=new MobilePendingCommerceStore({read:async()=>raw,write:async data=>{raw=data},remove:async()=>{raw=null}},
 {readBase64:async()=>"",remove:async()=>{},cleanup:async()=>{}});
 const ticket={id:ticketId,subject:"پیگیری",message:"شرح",state:"ANSWERED",createdAtUtc:time,reply:"پاسخ",orderId:null};
 const api={notifications:async()=>[],tickets:async()=>[ticket],ticketThread:async()=>thread,
 post:async intent=>{calls.push(intent);if(++postCount===1)throw new BuyerCommerceError(503);return{...ticket,state:"OPEN"}}};
 const pause=()=>new Promise(r=>setTimeout(r,0));
 const first=new NativeBuyerSupportController(api,()=>key,s=>{state=s},pending);
 first.start();await pause();await pause();await first.loadThread(ticketId);
 first.editThread("هنوز حل نشده");assert.equal(first.canFollowup(),true);
 await first.followup();assert.ok(raw);assert.equal(state.intent.path,"tickets/"+ticketId+"/messages");
 first.stop();
 const second=new NativeBuyerSupportController(api,()=>messageId,s=>{state=s},pending);
 second.start();await pause();await pause();assert.equal(state.intent.key,key);
 await second.retry();assert.equal(state.intent,null);assert.equal(raw,null);
 assert.deepEqual(calls[0],calls[1]);assert.equal(state.thread.ticketId,ticketId);
 second.stop();
});
