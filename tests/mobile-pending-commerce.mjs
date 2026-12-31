import assert from "node:assert/strict";
import test from "node:test";
import {
  MobilePendingCommerceStore,accountScopedPendingTextStore,
} from "../apps/mobile-consumer/src/pending-commerce.ts";
import {
  mobileCommerceIntent,
} from "../apps/mobile-consumer/src/mobile-commerce.ts";

const KEY="81000000-0000-4000-8000-000000000001";
const KEY2="81000000-0000-4000-8000-000000000002";
const KEY3="81000000-0000-4000-8000-000000000007";
const PRODUCT="81000000-0000-4000-8000-000000000003";
const ORDER="81000000-0000-4000-8000-000000000004";
const ITEM="81000000-0000-4000-8000-000000000005";
const EVIDENCE="81000000-0000-4000-8000-000000000006";
const PHOTO="file:///documents/hana-evidence/evidence.jpg";
const JPEG="/9j/2Q==";

function fixture(initial=null,accountResolver){
  let text=initial;
  const files=new Map([[PHOTO,JPEG],
    ["file:///documents/hana-evidence/orphan.jpg",JPEG]]);
  const store=new MobilePendingCommerceStore({
    read:async()=>text,
    write:async value=>{text=value;},
    remove:async()=>{text=null;},
  },{
    readBase64:async uri=>{
      if(!files.has(uri))throw Error("missing");
      return files.get(uri);
    },
    remove:async uri=>{files.delete(uri);},
    cleanup:async keep=>{
      for(const uri of [...files.keys()])if(uri!==keep)files.delete(uri);
    },
  },accountResolver);
  return {store,raw:()=>text,files};
}

test("pending commerce preserves exact intent and refuses a second unresolved command",async()=>{
  const f=fixture();
  const intent=mobileCommerceIntent("cart-items",{
    productId:PRODUCT,quantity:2,expectedVersion:7,
  },KEY);
  await f.store.save("cart",intent);
  assert.deepEqual(await f.store.route(),{
    screen:"cart",selectedOrderId:null,incidentOrderId:null,
  });
  assert.deepEqual((await f.store.restore("cart"))?.intent,intent);

  const changed=mobileCommerceIntent("cart-items",{
    productId:PRODUCT,quantity:3,expectedVersion:7,
  },KEY2);
  await assert.rejects(()=>f.store.save("cart",changed));
  assert.deepEqual((await f.store.restore("cart"))?.intent,intent);
  assert.equal(await f.store.clear(KEY2),false);
  assert.equal(await f.store.clear(KEY),true);
  assert.equal(f.raw(),null);
});

test("evidence recovery stores no base64 and advances only from the known prior key",async()=>{
  const f=fixture();
  const evidence=mobileCommerceIntent("evidence",{
    contentType:"image/jpeg",contentBase64:JPEG,
  },KEY);
  const context={
    orderId:ORDER,itemId:ITEM,type:"DAMAGED_ITEM",
    quantity:1,photoUri:PHOTO,
  };
  await f.store.save("incidents",evidence,context);
  assert.equal(f.raw().includes(JPEG),false);
  assert.equal(f.raw().includes("contentBase64"),false);
  assert.equal(f.files.has(PHOTO),true);

  await f.store.cleanupPhotos();
  assert.equal(f.files.has(PHOTO),true);
  assert.equal(f.files.size,1);

  const restored=await f.store.restore("incidents");
  assert.equal(restored.intent.key,KEY);
  assert.deepEqual(JSON.parse(restored.intent.body),{
    contentType:"image/jpeg",contentBase64:JPEG,
  });
  assert.deepEqual(restored.incident,context);

  const report=mobileCommerceIntent(`orders/${ORDER}/incidents`,{
    orderItemId:ITEM,type:"DAMAGED_ITEM",quantity:1,evidenceId:EVIDENCE,
  },KEY2);
  await assert.rejects(()=>f.store.advance(KEY2,"incidents",report,context));
  await f.store.advance(KEY,"incidents",report,context);
  const raw=f.raw();
  assert.equal(raw.includes(JPEG),false);
  assert.equal(raw.includes(EVIDENCE),true);
  assert.equal((await f.store.restore("incidents")).intent.key,KEY2);

  const cleanup=mobileCommerceIntent(`evidence/${EVIDENCE}/discard`,{},KEY3);
  await f.store.advance(KEY2,"incidents",cleanup,context);
  const cleanupRestored=await f.store.restore("incidents");
  assert.equal(cleanupRestored.intent.path,`evidence/${EVIDENCE}/discard`);
  assert.equal(cleanupRestored.intent.key,KEY3);
  assert.equal(await f.store.clear(KEY3),true);
  assert.equal(f.files.has(PHOTO),false);
});

test("corrupted persisted state fails closed instead of being treated as empty",async()=>{
  const f=fixture('{"version":1,"scope":"checkout","path":"orders","key":"bad"}');
  await assert.rejects(()=>f.store.route());
  const next=mobileCommerceIntent("orders",{
    quoteId:ORDER,creditGrantId:null,
    unavailableDisposition:"KEEP",confirmUnavailable:true,
  },KEY);
  await assert.rejects(()=>f.store.save("checkout",next));
  assert.notEqual(f.raw(),null);
});

test("bound pending records cannot be read, retried, overwritten or cleared by a switched account",async()=>{
 let account=PRODUCT;const f=fixture(null,async()=>account);
 const intent=mobileCommerceIntent("quotes",{sellerId:PRODUCT,addressId:ITEM,purchaseType:"PERSONAL",fulfillmentMode:"PICKUP"},KEY);
 assert.equal(await f.store.save("checkout",intent),PRODUCT);
 const saved=f.raw();assert.equal(JSON.parse(saved).accountId,PRODUCT);
 account=ORDER;
 await assert.rejects(()=>f.store.route());
 await assert.rejects(()=>f.store.restore("checkout"));
 await assert.rejects(()=>f.store.save("checkout",intent));
 await assert.rejects(()=>f.store.clear(KEY));
 assert.equal(f.raw(),saved);
 account=PRODUCT;
 assert.deepEqual((await f.store.restore("checkout")).intent,intent);
 assert.equal(await f.store.clear(KEY),true);
});

test("bound production store refuses ambiguous legacy record and concurrent conflicting fresh writes",async()=>{
 const legacy=fixture();const first=mobileCommerceIntent("cart-items",{productId:PRODUCT,quantity:1,expectedVersion:0},KEY);
 await legacy.store.save("cart",first);
 const migrated=fixture(legacy.raw(),async()=>PRODUCT);
 await assert.rejects(()=>migrated.store.restore("cart"));
 assert.equal(migrated.raw(),legacy.raw());
 const f=fixture(null,async()=>PRODUCT);const second=mobileCommerceIntent("cart-items",{productId:PRODUCT,quantity:2,expectedVersion:0},KEY2);
 const concurrently=await Promise.allSettled([f.store.save("cart",first),f.store.save("cart",second)]);
 assert.equal(concurrently.filter(r=>r.status==="fulfilled").length,1);
 assert.equal(concurrently.filter(r=>r.status==="rejected").length,1);
 assert.equal((await f.store.restore("cart")).intent.key,KEY);
});

test("native account-specific key adapter migrates only proven legacy, isolates new account and retains previous evidence",async()=>{
 const base="hana.native.pending";const values=new Map();
 const rawStore={get:async k=>values.get(k)??null,set:async(k,v)=>{values.set(k,v);},remove:async k=>{values.delete(k);}};
 let actor=PRODUCT,removedPhotos=0;
 const photos={readBase64:async()=>JPEG,remove:async()=>{removedPhotos++;},cleanup:async()=>{}};
 const store=new MobilePendingCommerceStore(accountScopedPendingTextStore(rawStore,base),photos,async()=>actor);
 const first=mobileCommerceIntent("cart-items",{productId:PRODUCT,quantity:1,expectedVersion:0},KEY);
 const second=mobileCommerceIntent("cart-items",{productId:PRODUCT,quantity:2,expectedVersion:0},KEY2);
 await store.save("cart",first);
 const aKey=base+"."+PRODUCT,saved=values.get(aKey);
 actor=ORDER;
 assert.equal(await store.route(),null);
 await store.save("cart",second);
 assert.deepEqual((await store.restore("cart")).intent,second);
 assert.equal(await store.clear(KEY2),true);assert.equal(values.get(aKey),saved);
 actor=PRODUCT;
 assert.deepEqual((await store.restore("cart")).intent,first);
 // Migrate old bound global record exactly, no replay or loss.
 values.delete(aKey);values.set(base,saved);
 assert.deepEqual((await store.restore("cart")).intent,first);
 assert.equal(values.get(base),undefined);assert.equal(values.get(aKey),saved);
 assert.equal(await store.clear(KEY),true);
 const legacy=JSON.stringify({version:1,scope:"cart",...first});
 values.set(base,legacy);
 assert.equal(await store.route(),null);
 await store.save("cart",first);
 assert.equal(await store.clear(KEY),true);
 assert.equal(values.get(base),legacy);
 assert.equal(removedPhotos,0);
});
