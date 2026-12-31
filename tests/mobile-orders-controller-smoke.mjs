import test from "node:test";
import assert from "node:assert/strict";
import { NativeOrdersController } from "../apps/mobile-consumer/src/buyer-orders-controller.ts";
import { BuyerCommerceError } from "../packages/buyer-commerce/contracts.ts";
const ID="60000000-0000-4000-8000-000000000001";
const order={id:ID,fulfillmentMode:"PICKUP",state:"READY_FOR_PICKUP",refundState:"NONE",version:3,cashPaidRial:1000,creditPaidRial:2500,totalRial:3500};
const wait=async f=>{for(let i=0;i<100;i++){if(f())return;await new Promise(r=>setTimeout(r,1));}throw Error("state not settled");};
function setup(overrides={},selected=ID){let state;const api={orders:async()=>Array.from({length:20},()=>order),order:async()=>order,post:async()=>({...order,state:"COLLECTED",version:4}),...overrides};const c=new NativeOrdersController(api,()=>ID,s=>state=s,selected);c.start();return{c,api,state:()=>state};}
test("collection requires explicit consent; ambiguous response retains exact version and intent",async()=>{const attempts=[];const f=setup({post:async i=>{attempts.push(i);if(attempts.length===1)throw new BuyerCommerceError(503);return {...order,state:"COLLECTED",version:4};}});await wait(()=>f.state()?.order&&!f.state().busy);await f.c.change("pickup-confirmation");assert.equal(attempts.length,0);f.c.consent(true);await f.c.change("pickup-confirmation");assert.ok(f.state().intent);await f.c.open(null);assert.equal(f.state().selectedId,ID);await f.c.refresh();f.c.consent(true);await f.c.retry();assert.equal(attempts[0],attempts[1]);assert.deepEqual(JSON.parse(attempts[1].body),{expectedVersion:3});assert.equal(f.state().order.state,"COLLECTED");assert.equal(f.state().received,false);await f.c.change("cancel");assert.equal(attempts.length,2);f.c.stop();});
test("version conflict reloads current order and clears consent; unauthorized foreground hides data",async()=>{const f=setup({post:async()=>{throw new BuyerCommerceError(409,"ORDER_VERSION_CHANGED");}});await wait(()=>f.state()?.order&&!f.state().busy);f.c.consent(true);f.api.order=async()=>({...order,version:4});await f.c.change("pickup-confirmation");assert.equal(f.state().order.version,4);assert.equal(f.state().received,false);assert.equal(f.state().intent,null);f.api.order=async()=>{throw new BuyerCommerceError(401);};await f.c.refresh();assert.equal(f.state().order,null);assert.equal(f.state().error.status,401);f.c.stop();});
test("pagination stops at short page and does not label outage as empty history",async()=>{const pages=[];const f=setup({orders:async p=>{pages.push(p);return p===1?Array(20).fill(order):[];}},null);await wait(()=>f.state()?.orders&&!f.state().busy);await f.c.page(-1);await f.c.page(1);await f.c.page(1);assert.deepEqual(pages,[1,2]);await f.c.page(-1);f.api.orders=async()=>{throw new BuyerCommerceError(503);};await f.c.refresh();assert.equal(f.state().orders,null);assert.equal(f.state().error.status,503);f.c.stop();});
test("cancellation returns server refund state; stopped view discards late private result",async()=>{const f=setup({post:async()=>({...order,state:"CANCELLED",refundState:"REFUNDED",version:4})});await wait(()=>f.state()?.order&&!f.state().busy);await f.c.change("cancel");assert.equal(f.state().order.refundState,"NONE");f.c.requestCancellation();assert.deepEqual(f.state().cancellation,{orderId:ID,expectedVersion:3,cashRefundRial:1000,creditRefundRial:2500});await f.c.change("cancel");assert.equal(f.state().order.refundState,"REFUNDED");await f.c.change("pickup-confirmation");assert.equal(f.state().intent,null);f.c.stop();let resolve,count=0;const c=new NativeOrdersController({orders:()=>new Promise(r=>resolve=r)},()=>ID,()=>count++);c.start();c.stop();resolve([order]);await new Promise(r=>setTimeout(r,5));assert.equal(count,1);});

test("delivery status is displayed read-only and direct cancellation is not misrepresented",async()=>{
 const delivered={...order,fulfillmentMode:"DELIVERY"};
 let attempts=0;const f=setup({order:async()=>delivered,shipping:async()=>({id:ID,orderState:"PREPARING",shippingState:"IN_TRANSIT"}),post:async()=>{attempts++;return delivered;}});
 await wait(()=>f.state()?.shipping&&!f.state().busy);
 assert.equal(f.state().shipping.shippingState,"IN_TRANSIT");
 await f.c.change("cancel");await f.c.change("pickup-confirmation");assert.equal(attempts,0);f.c.stop();
});

test("ambiguous rate-limited order change retains exact command for retry",async()=>{
 const attempts=[];const f=setup({post:async i=>{attempts.push(i);if(attempts.length===1)throw new BuyerCommerceError(429);return {...order,state:"CANCELLED",refundState:"REFUNDED",version:4};}});
 await wait(()=>f.state()?.order&&!f.state().busy);
 f.c.requestCancellation();await f.c.change("cancel");assert.deepEqual(JSON.parse(attempts[0].body),{expectedVersion:3,confirmCancellation:true,cashRefundRial:1000,creditRefundRial:2500});assert.ok(f.state().intent);await f.c.retry();assert.equal(attempts[0],attempts[1]);assert.equal(f.state().order.state,"CANCELLED");f.c.stop();
});

test("background order status observes seller cancellation, clears shipping and stops further polls",async()=>{
 const active={...order,fulfillmentMode:"DELIVERY",state:"PAID"};
 let reads=0,shippingReads=0,current=active;
 const f=setup({order:async()=>{reads++;return current;},shipping:async()=>{shippingReads++;return {id:ID,orderState:"PAID",shippingState:"IN_TRANSIT"};}});
 await wait(()=>f.state()?.shipping&&!f.state().busy);
 current={...active,state:"CANCELLED",refundState:"REFUNDED",cancelledBy:"SELLER",version:4};
 await f.c.refreshActiveOrder();
 assert.equal(f.state().order.state,"CANCELLED");assert.equal(f.state().shipping,null);
 assert.equal(reads,2);assert.equal(shippingReads,1);
 await f.c.refreshActiveOrder();await f.c.refreshShipping();
 assert.equal(reads,2);assert.equal(shippingReads,1);f.c.stop();
});

test("cancel preview dismisses without mutation and invalidates on changed order version",async()=>{
 let current=order, attempts=0;const f=setup({order:async()=>current,post:async()=>{attempts++;return {...order,state:"CANCELLED",refundState:"REFUNDED",version:5};}});
 await wait(()=>f.state()?.order&&!f.state().busy);
 f.c.requestCancellation();f.c.dismissCancellation();await f.c.change("cancel");assert.equal(attempts,0);
 f.c.requestCancellation();current={...order,version:4};await f.c.refreshActiveOrder();assert.equal(f.state().cancellation,null);
 await f.c.change("cancel");assert.equal(attempts,0);f.c.requestCancellation();await f.c.change("cancel");assert.equal(attempts,1);f.c.stop();
});
