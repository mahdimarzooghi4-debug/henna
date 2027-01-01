import assert from "node:assert/strict";
import test from "node:test";
import {
  clearWebCommerceIntent,
  persistWebCommerceIntent,
  restoreWebCommerceIntent,
} from "../apps/web-marketplace/lib/web-pending-commerce.ts";
const PRODUCT="91000000-0000-4000-8000-000000000001";
const SELLER="91000000-0000-4000-8000-000000000002";
const ADDRESS="91000000-0000-4000-8000-000000000003";
const QUOTE="91000000-0000-4000-8000-000000000004";
const KEY="91000000-0000-4000-8000-000000000005";
const ACTOR="91000000-0000-4000-8000-000000000007";
const OTHER="91000000-0000-4000-8000-000000000008";
const KEY2="91000000-0000-4000-8000-000000000006";

function fakeStorage(){
  const values=new Map();
  return {
    getItem:key=>values.has(key)?values.get(key):null,
    setItem:(key,value)=>values.set(key,String(value)),
    removeItem:key=>values.delete(key),
    clear:()=>values.clear(),
    key:index=>[...values.keys()][index]??null,
    get length(){return values.size;},
    values,
  };
}
function install(){
  const sessionStorage=fakeStorage();
  globalThis.window={sessionStorage};
  return sessionStorage;
}

test("web cart intent survives a simulated reload with exact body and key",()=>{
  install();
  const intent={path:"cart-items",body:JSON.stringify({
    productId:PRODUCT,quantity:2,expectedVersion:3,
  }),key:KEY};
  persistWebCommerceIntent("cart",intent,ACTOR);
  assert.deepEqual(restoreWebCommerceIntent("cart",ACTOR),intent);
  assert.equal(clearWebCommerceIntent(KEY2,ACTOR),false);
  assert.deepEqual(restoreWebCommerceIntent("cart",ACTOR),intent);
  assert.equal(clearWebCommerceIntent(KEY,ACTOR),true);
  assert.equal(restoreWebCommerceIntent("cart",ACTOR),null);
});

test("checkout intent cannot be replaced by a different unresolved command",()=>{
  install();
  const first={path:"quotes",body:JSON.stringify({
    sellerId:SELLER,addressId:ADDRESS,purchaseType:"PERSONAL",
    fulfillmentMode:"PICKUP",
  }),key:KEY};
  persistWebCommerceIntent("checkout",first,ACTOR);
  const second={path:"orders",body:JSON.stringify({
    quoteId:QUOTE,creditGrantId:null,
    unavailableDisposition:"KEEP",confirmUnavailable:true,
  }),key:KEY2};
  assert.throws(()=>persistWebCommerceIntent("checkout",second,ACTOR));
  assert.deepEqual(restoreWebCommerceIntent("checkout",ACTOR),first);
});

test("tampered or cross-scope storage fails closed",()=>{
  const storage=install();
  persistWebCommerceIntent("orders",{
    path:`orders/${QUOTE}/cancel`,
    body:JSON.stringify({expectedVersion:4,confirmCancellation:true,cashRefundRial:1000,creditRefundRial:2500}),
    key:KEY,
  },ACTOR);
  assert.throws(()=>restoreWebCommerceIntent("checkout",ACTOR));

  storage.setItem("hana.buyer.pending-commerce.v1."+ACTOR,JSON.stringify({
    version:2,accountId:ACTOR,scope:"orders",path:`orders/${QUOTE}/cancel`,
    body:JSON.stringify({expectedVersion:4,extra:true}),key:KEY,
  }));
  assert.throws(()=>restoreWebCommerceIntent("orders",ACTOR));
});

test("address recovery validates coordinates and bounded text",()=>{
  install();
  const address={path:"addresses",body:JSON.stringify({
    addressId:ADDRESS,cityId:SELLER,text:"نشانی معتبر",
    latitude:35.7,longitude:51.4,
  }),key:KEY};
  persistWebCommerceIntent("checkout",address,ACTOR);
  assert.deepEqual(restoreWebCommerceIntent("checkout",ACTOR),address);
  assert.equal(clearWebCommerceIntent(KEY,ACTOR),true);
  assert.throws(()=>persistWebCommerceIntent("checkout",{
    ...address,key:KEY2,body:JSON.stringify({
      addressId:ADDRESS,cityId:SELLER,text:"نشانی معتبر",
      latitude:120,longitude:51.4,
    }),
  },ACTOR));
});

test("versioned address edit and create intents preserve the exact label, version and key",()=>{
  install();
  const body={addressId:ADDRESS,cityId:SELLER,text:"نشانی ویرایش‌شده",label:"خانه",latitude:35.7,longitude:51.4,expectedVersion:2};
  const intent={path:"addresses",body:JSON.stringify(body),key:KEY};
  persistWebCommerceIntent("checkout",intent,ACTOR);
  assert.deepEqual(restoreWebCommerceIntent("checkout",ACTOR),intent);
  assert.throws(()=>persistWebCommerceIntent("checkout",{...intent,body:JSON.stringify({...body,expectedVersion:3})},ACTOR));
  assert.equal(clearWebCommerceIntent(KEY,ACTOR),true);
  const create={...intent,key:KEY2,body:JSON.stringify({...body,label:"",expectedVersion:0})};
  persistWebCommerceIntent("checkout",create,ACTOR);
  assert.deepEqual(restoreWebCommerceIntent("checkout",ACTOR),create);
  assert.equal(clearWebCommerceIntent(KEY2,ACTOR),true);
  for(const invalid of [{...body,expectedVersion:-1},{...body,expectedVersion:2147483647},{...body,label:"x".repeat(81)},{...body,label:undefined},{...body,unexpected:true}]){
    assert.throws(()=>persistWebCommerceIntent("checkout",{...intent,body:JSON.stringify(invalid)},ACTOR));
  }
});

test("buyer support retry survives reload but rejects changed ticket text",()=>{
  install();
  const ticket={path:"tickets",body:JSON.stringify({
    subject:"پیگیری سفارش",message:"شرح ثابت",
  }),key:KEY};
  persistWebCommerceIntent("support",ticket,ACTOR);
  assert.deepEqual(restoreWebCommerceIntent("support",ACTOR),ticket);
  assert.throws(()=>persistWebCommerceIntent("support",{
    ...ticket,key:KEY2,body:JSON.stringify({
      subject:"پیگیری سفارش",message:"شرح تغییرکرده",
    }),
  },ACTOR));
  assert.equal(clearWebCommerceIntent(KEY,ACTOR),true);

  const read={path:`notifications/${PRODUCT}/read`,
    body:JSON.stringify({}),key:KEY2};
  persistWebCommerceIntent("support",read,ACTOR);
  assert.deepEqual(restoreWebCommerceIntent("support",ACTOR),read);
});

test("checkout recovery is isolated by account; known-owner legacy migrates, unknown is quarantined",()=>{
  const storage=install(), slot="hana.buyer.pending-commerce.v1", scoped=slot+"."+ACTOR;
  const intent={path:"quotes",body:JSON.stringify({sellerId:SELLER,addressId:ADDRESS,purchaseType:"PERSONAL",fulfillmentMode:"PICKUP"}),key:KEY};
  persistWebCommerceIntent("checkout",intent,ACTOR);
  const same=storage.getItem(scoped);
  assert.throws(()=>restoreWebCommerceIntent("checkout"));
  assert.equal(restoreWebCommerceIntent("checkout",OTHER),null);
  const other={...intent,key:KEY2};
  persistWebCommerceIntent("checkout",other,OTHER);
  assert.deepEqual(restoreWebCommerceIntent("checkout",OTHER),other);
  assert.equal(storage.getItem(scoped),same);
  assert.equal(clearWebCommerceIntent(KEY2,OTHER),true);
  assert.deepEqual(restoreWebCommerceIntent("checkout",ACTOR),intent);
  // A v2 record from the previous checkout-only binding can be migrated exactly.
  storage.removeItem(scoped);storage.setItem(slot,same);
  assert.deepEqual(restoreWebCommerceIntent("checkout",ACTOR),intent);
  assert.equal(storage.getItem(slot),null);assert.equal(storage.getItem(scoped),same);
  assert.equal(clearWebCommerceIntent(KEY,ACTOR),true);
  const legacy=JSON.stringify({version:1,scope:"checkout",...intent});
  storage.setItem(slot,legacy);
  assert.equal(restoreWebCommerceIntent("checkout",ACTOR),null);
  persistWebCommerceIntent("checkout",intent,ACTOR);
  assert.equal(clearWebCommerceIntent(KEY,ACTOR),true);
  assert.equal(storage.getItem(slot),legacy);
});

test("wallet and support pending records are independent of another verified account",()=>{
 const storage=install(),slot="hana.buyer.pending-commerce.v1";
 const withdrawal={path:"withdrawals",body:JSON.stringify({amountRial:1000,verifiedDestinationId:OTHER}),key:KEY};
 persistWebCommerceIntent("wallet",withdrawal,ACTOR);
 const saved=storage.getItem(slot+"."+ACTOR);
 assert.equal(restoreWebCommerceIntent("wallet",OTHER),null);
 const ticket={path:"tickets",body:JSON.stringify({subject:"CI",message:"test"}),key:KEY2};
 persistWebCommerceIntent("support",ticket,OTHER);
 assert.deepEqual(restoreWebCommerceIntent("support",OTHER),ticket);
 assert.equal(clearWebCommerceIntent(KEY2,OTHER),true);
 assert.equal(storage.getItem(slot+"."+ACTOR),saved);
 assert.deepEqual(restoreWebCommerceIntent("wallet",ACTOR),withdrawal);
 assert.equal(clearWebCommerceIntent(KEY,ACTOR),true);
});


test("confirmed cancellation recovers exact body and key; legacy cancellation cannot start anew",()=>{
  const storage=install();
  const legacy={path:`orders/${QUOTE}/cancel`,body:JSON.stringify({expectedVersion:4}),key:KEY};
  assert.throws(()=>persistWebCommerceIntent("orders",legacy,ACTOR));
  const confirmed={...legacy,body:JSON.stringify({expectedVersion:4,confirmCancellation:true,cashRefundRial:1000,creditRefundRial:2500})};
  persistWebCommerceIntent("orders",confirmed,ACTOR);
  assert.deepEqual(restoreWebCommerceIntent("orders",ACTOR),confirmed);
  assert.throws(()=>persistWebCommerceIntent("orders",{...confirmed,body:JSON.stringify({expectedVersion:4,confirmCancellation:true,cashRefundRial:999,creditRefundRial:2500})},ACTOR));
  storage.setItem("hana.buyer.pending-commerce.v1."+ACTOR,JSON.stringify({version:2,accountId:ACTOR,scope:"orders",...legacy}));
  const restored=restoreWebCommerceIntent("orders",ACTOR);
  assert.deepEqual(restored,legacy);
  persistWebCommerceIntent("orders",restored,ACTOR);
});
