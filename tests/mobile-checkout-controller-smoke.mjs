import test from "node:test";
import assert from "node:assert/strict";
import { NativeCheckoutController,nativeCheckoutAmounts } from "../apps/mobile-consumer/src/buyer-checkout-controller.ts";
import { BuyerCommerceError } from "../packages/buyer-commerce/contracts.ts";
const ID="60000000-0000-4000-8000-000000000001",OTHER="60000000-0000-4000-8000-000000000002";
let now=Date.parse("2026-10-04T19:00:00Z");
const quote={id:ID,sellerId:ID,purchaseType:"PERSONAL",fulfillmentMode:"PICKUP",items:[{productId:ID,quantity:2,unitPriceRial:1000}],itemsTotalRial:2000,unavailable:[{productId:OTHER,quantity:1}],expiresAtUtc:"2026-10-04T19:05:00Z",used:false};
const catalog={detail:async id=>({status:"ok",data:{id,name:"کالای آزمون",categoryId:ID}})};
const wait=async fn=>{for(let i=0;i<100;i++){if(fn())return;await new Promise(r=>setTimeout(r,1));}throw Error("state not settled");};
function fixture(post,overrides={},pending){let state,nonce=0;const data={comparison:[{sellerId:ID,storeName:"فروشگاه آزمون",distanceMeters:1000,pickupAvailable:true,deliveryAvailable:false,substitutes:[],available:quote.items,unavailable:quote.unavailable,itemsTotalRial:2000}],addresses:[{id:ID,text:"نشانی آزمون"}],credits:[{id:ID,availableRial:2000,categoryIds:[ID],expiresAtUtc:"2026-10-05T19:00:00Z"}],wallet:{balanceRial:0},...overrides};
 const api={cart:async()=>({id:ID,version:1,items:[{productId:ID,quantity:2},{productId:OTHER,quantity:1}]}),read:async path=>data[path],comparison:async addressId=>{assert.ok(data.addresses.some(a=>a.id===addressId));return data.comparison;},post,order:async()=>({id:ID,state:"PAID"})};const c=new NativeCheckoutController(api,catalog,()=>`60000000-0000-4000-8000-${String(++nonce).padStart(12,"0")}`,s=>state=s,()=>now,pending);c.start();return{c,api,state:()=>state};}
test("partial cart requires explicit choice and consent; ambiguous order retries original key after expiry",async()=>{
 now=Date.parse("2026-10-04T19:00:00Z");let attempts=[];const f=fixture(async intent=>{if(intent.path==="quotes")return quote;attempts.push(intent);if(attempts.length===1)throw new BuyerCommerceError(503);return {id:ID,state:"PAID"};});await wait(()=>f.state()?.data&&!f.state().busy);
 f.c.choose({sellerId:ID,addressId:ID});await f.c.quote();f.c.review({creditId:ID});assert.equal(nativeCheckoutAmounts(f.state(),now).canPlace,false);await f.c.place();assert.equal(attempts.length,0);
 f.c.review({disposition:"KEEP",confirmed:true});assert.equal(nativeCheckoutAmounts(f.state(),now).canPlace,true);await f.c.place();assert.ok(f.state().intent);f.c.review({disposition:"REMOVE"});assert.equal(f.state().disposition,"KEEP");
 now+=600000;await f.c.place();assert.equal(attempts.length,1);await f.c.retry();assert.equal(attempts[0],attempts[1]);assert.deepEqual(JSON.parse(attempts[1].body),{quoteId:ID,creditGrantId:ID,unavailableDisposition:"KEEP",confirmUnavailable:true,creditAmountRial:2000,walletAmountRial:0});assert.equal(f.state().order.id,ID);assert.equal(f.state().intent,null);f.c.stop();
});
test("rate limited recovery keeps a previously ambiguous order even across app restart",async()=>{
 now=Date.parse("2026-10-04T19:00:00Z");
 let saved=null,saves=0,clears=0;
 const pending={
  restore:async()=>saved?{intent:JSON.parse(saved)}:null,
  save:async(_scope,intent)=>{saved=JSON.stringify(intent);saves++;},
  clear:async key=>{assert.equal(JSON.parse(saved).key,key);saved=null;clears++;}
 };
 const attempts=[];
 const post=async intent=>{
  if(intent.path==="quotes")return quote;
  attempts.push(structuredClone(intent));
  if(attempts.length<3)throw new BuyerCommerceError(attempts.length===1?503:429);
  return {id:ID,state:"PAID"};
 };
 const f=fixture(post,{},pending);await wait(()=>f.state()?.data&&!f.state().busy);
 f.c.choose({sellerId:ID,addressId:ID});await f.c.quote();f.c.review({creditId:ID,disposition:"KEEP",confirmed:true});
 await f.c.place();assert.equal(attempts.length,1);assert.ok(saved);
 now+=600000;await f.c.retry();assert.equal(attempts.length,2);
 assert.deepEqual(f.state().intent,attempts[0]);assert.deepEqual(JSON.parse(saved),attempts[0]);
 assert.match(f.state().message,/موقتاً محدود/);assert.equal(clears,1);assert.equal(f.state().order,null);
 f.c.stop();
 const restarted=fixture(post,{},pending);await wait(()=>restarted.state()?.data&&!restarted.state().busy);
 assert.deepEqual(restarted.state().intent,attempts[0]);assert.equal(nativeCheckoutAmounts(restarted.state(),now).canPlace,false);
 await restarted.c.place();assert.equal(attempts.length,2);
 await restarted.c.retry();
 assert.deepEqual(attempts,[attempts[0],attempts[0],attempts[0]]);
 assert.equal(restarted.state().order.id,ID);assert.equal(restarted.state().intent,null);
 assert.equal(saved,null);assert.equal(clears,2);assert.equal(saves,4);restarted.c.stop();
});
test("legal purchase clears support credit, insufficient cash and expired quotes block new orders",async()=>{
 now=Date.parse("2026-10-04T19:00:00Z");let orders=0;const f=fixture(async i=>{if(i.path==="orders")orders++;return {...quote,purchaseType:JSON.parse(i.body).purchaseType};});await wait(()=>f.state()?.data&&!f.state().busy);f.c.choose({sellerId:ID,addressId:ID});await f.c.quote();f.c.review({creditId:ID,disposition:"KEEP",confirmed:true});
 f.c.choose({purchaseType:"LEGAL"});assert.equal(f.state().creditId,"");assert.equal(f.state().quote,null);await f.c.quote();f.c.review({disposition:"KEEP",confirmed:true});assert.equal(nativeCheckoutAmounts(f.state(),now).canPlace,false);await f.c.place();assert.equal(orders,0);f.c.stop();
});
test("address retry retains generated address ID and versioned snapshot",async()=>{
 const created="60000000-0000-4000-8000-000000000003",draft={addressId:created,cityId:ID,text:"نشانی جدید",label:"خانه",latitude:"35",longitude:"51",expectedVersion:0};
 let attempts=[];const f=fixture(async i=>{attempts.push(i);if(attempts.length===1)throw new BuyerCommerceError(503);const b=JSON.parse(i.body);return{id:b.addressId,cityId:b.cityId,text:b.text,label:b.label,latitude:b.latitude,longitude:b.longitude,version:1,isDefault:false};},{addresses:[]});await wait(()=>f.state()?.data&&!f.state().busy);
 f.api.comparison=async()=>[];
 await f.c.saveAddress(draft);assert.ok(f.state().intent);await f.c.saveAddress({...draft,text:"عوض‌شده"});await f.c.retry();
 assert.equal(attempts[0],attempts[1]);assert.deepEqual(JSON.parse(attempts[1].body),{addressId:created,cityId:ID,text:"نشانی جدید",label:"خانه",latitude:35,longitude:51,expectedVersion:0});
 assert.equal(f.state().addressId,created);assert.equal(f.state().data.addresses.length,1);f.api.cart=async()=>{throw new BuyerCommerceError(401);};await f.c.refresh();assert.equal(f.state().data,null);assert.equal(f.state().error.status,401);f.c.stop();
});
test("versioned saved-address edits select default, reject stale input and keep mismatched readback pending",async()=>{
 const own={id:OTHER,cityId:ID,text:"نشانی قبلی",label:"کار",latitude:35,longitude:51,version:4,isDefault:true};
 const different={...own,id:ID,isDefault:false};
 const attempts=[];const compared=[];
 const f=fixture(async i=>{attempts.push(i);const b=JSON.parse(i.body);return{id:attempts.length===1?ID:b.addressId,cityId:b.cityId,text:b.text,label:b.label,latitude:b.latitude,longitude:b.longitude,version:5,isDefault:true};},{addresses:[different,own]});
 await wait(()=>f.state()?.data&&!f.state().busy);assert.equal(f.state().addressId,OTHER);
 f.api.comparison=async id=>{compared.push(id);return [];};
 f.c.choose({sellerId:ID});
 const edit={addressId:OTHER,cityId:ID,text:"نشانی ویرایش‌شده",label:"کار",latitude:"36",longitude:"52",expectedVersion:4};
 await f.c.saveAddress({...edit,expectedVersion:3});assert.equal(attempts.length,0);
 await f.c.saveAddress(edit);assert.ok(f.state().intent);assert.equal(f.state().data.addresses.find(a=>a.id===OTHER).text,"نشانی قبلی");
 await f.c.retry();assert.equal(attempts[0],attempts[1]);assert.equal(f.state().intent,null);assert.equal(f.state().addressId,OTHER);assert.equal(f.state().data.addresses.length,2);assert.equal(f.state().data.addresses.find(a=>a.id===OTHER).version,5);assert.equal(f.state().sellerId,"");assert.equal(f.state().quote,null);assert.deepEqual(compared,[OTHER]);f.c.stop();
});
test("stopped checkout does not publish late results",async()=>{let resolve,count=0;const c=new NativeCheckoutController({cart:()=>new Promise(r=>resolve=r),read:async()=>[]},catalog,()=>ID,()=>count++);c.start();c.stop();resolve({items:[]});await new Promise(r=>setTimeout(r,5));assert.equal(count,1);});

test("expired quote cannot create a new financial command",async()=>{now=Date.parse("2026-10-04T19:00:00Z");let orders=0;const f=fixture(async i=>{if(i.path==="orders")orders++;return quote;});await wait(()=>f.state()?.data&&!f.state().busy);f.c.choose({sellerId:ID,addressId:ID});await f.c.quote();f.c.review({creditId:ID,disposition:"KEEP",confirmed:true});now+=600000;assert.equal(nativeCheckoutAmounts(f.state(),now).canPlace,false);await f.c.place();assert.equal(orders,0);f.c.stop();});


test("terminal quote change rejects repeated payment, retains chosen store, and requires explicit approval of the replacement price",async()=>{
 now=Date.parse("2026-10-04T19:00:00Z");let orderAttempts=[],quoteAttempts=0;
 const revised={...quote,id:OTHER,items:[{...quote.items[0],unitPriceRial:1200}],itemsTotalRial:2400};
 const f=fixture(async i=>{
  if(i.path==="quotes")return ++quoteAttempts===1?quote:revised;
  orderAttempts.push(i);
  if(orderAttempts.length===1){const original=await f.api.comparison(ID);f.api.comparison=async()=>[{...original[0],available:revised.items,itemsTotalRial:2400}];throw new BuyerCommerceError(409,"QUOTE_CHANGED");}
  return {id:ID,state:"PAID"};
 },{wallet:{balanceRial:5000}});
 await wait(()=>f.state()?.data&&!f.state().busy);f.c.choose({sellerId:ID,addressId:ID});await f.c.quote();
 f.c.review({disposition:"REMOVE",confirmed:true});assert.equal(nativeCheckoutAmounts(f.state(),now).canPlace,true);await f.c.place();
 assert.equal(f.state().quote,null);assert.equal(f.state().intent,null);assert.equal(f.state().sellerId,ID);assert.equal(f.state().quoteReviewRequired,true);assert.equal(f.state().previousTotalRial,2000);
 await f.c.place();assert.equal(orderAttempts.length,1);
 await f.c.quote();assert.equal(f.state().quote.id,OTHER);assert.equal(f.state().quote.itemsTotalRial,2400);assert.equal(f.state().quoteReviewConfirmed,false);
 f.c.review({disposition:"REMOVE",confirmed:true});assert.equal(nativeCheckoutAmounts(f.state(),now).canPlace,false);
 await f.c.place();assert.equal(orderAttempts.length,1);f.c.review({quoteReviewConfirmed:true});assert.equal(nativeCheckoutAmounts(f.state(),now).canPlace,true);
 await f.c.place();assert.equal(orderAttempts.length,2);assert.notEqual(orderAttempts[0].key,orderAttempts[1].key);assert.equal(JSON.parse(orderAttempts[1].body).quoteId,OTHER);assert.equal(JSON.parse(orderAttempts[1].body).walletAmountRial,2400);f.c.stop();
});
test("a store with only an available substitute cannot be selected or mutated",async()=>{
 let commands=[];const candidate={originalProductId:OTHER,candidate:{productId:ID,offerId:ID,quantity:1,unitPriceRial:1000,offerVersion:1},packLabel:"آزمون",productName:"آزمون",unitName:"عدد"};
 const c={sellerId:ID,storeName:"فروشگاه آزمایشی",distanceMeters:1000,pickupAvailable:true,deliveryAvailable:false,substitutes:[candidate],available:[],unavailable:[{productId:OTHER,quantity:1}],itemsTotalRial:0};
 const f=fixture(async i=>{commands.push(i);return {id:ID,version:2,items:[{productId:ID,quantity:1}]};},{comparison:[c]});
 await wait(()=>f.state()?.data&&!f.state().busy);f.c.choose({sellerId:ID});await f.c.quote();assert.equal(commands.length,0);assert.equal(f.state().sellerId,"");
 await f.c.substitute({...c,sellerId:OTHER},candidate);assert.equal(commands.length,0);
 await f.c.substitute(c,candidate);assert.equal(commands.length,0);assert.equal(f.state().sellerId,"");f.c.stop();
});


test("a mismatched quote response never becomes payable or completes the exact pending request",async()=>{
 now=Date.parse("2026-10-04T19:00:00Z");let attempted=[];
 const f=fixture(async i=>{attempted.push(i);return attempted.length===1?{...quote,sellerId:OTHER}:quote;});
 await wait(()=>f.state()?.data&&!f.state().busy);f.c.choose({sellerId:ID});await f.c.quote();assert.equal(f.state().quote,null);assert.ok(f.state().intent);await f.c.place();assert.equal(attempted.length,1);await f.c.retry();assert.deepEqual(attempted[0],attempted[1]);assert.equal(f.state().quote.sellerId,ID);assert.equal(f.state().intent,null);f.c.stop();
});

test("native partial selection commits exact command before quote, survives ambiguous reply and refreshes the cart",async()=>{
 const comparison={sellerId:ID,storeName:"فروشگاه آزمون",distanceMeters:100,pickupAvailable:true,deliveryAvailable:false,substitutes:[],available:[{...quote.items[0],offerId:ID,offerVersion:1}],unavailable:quote.unavailable,itemsTotalRial:2000,selectionFingerprint:"A".repeat(64)};
 const selected={cart:{id:ID,version:2,items:[{productId:ID,quantity:2}]},comparison:{...comparison,unavailable:[],selectionFingerprint:"B".repeat(64)},acceptedFingerprint:comparison.selectionFingerprint};
 const commands=[],sorts=[];
 const f=fixture(async i=>{commands.push(i);if(commands.length===1)throw new BuyerCommerceError(503);f.api.cart=async()=>selected.cart;return selected;},{comparison:[comparison]});
 await wait(()=>f.state()?.data&&!f.state().busy);
 f.api.comparison=async (_address,mode)=>{sorts.push(mode);return[comparison];};f.c.changeComparisonSort("NEAREST");await wait(()=>!f.state().busy);
 assert.deepEqual(sorts,["NEAREST"]);f.c.changeComparisonSort("FASTEST");assert.equal(f.state().sortMode,"NEAREST");
 await f.c.selectStore(comparison);assert.ok(f.state().intent);assert.equal(f.state().sellerId,"");await f.c.quote();assert.equal(commands.length,1);
 await f.c.retry();assert.deepEqual(commands[0],commands[1]);
 assert.equal(commands[0].path,"select-store");assert.equal(f.state().sellerId,ID);assert.deepEqual(f.state().data.cart,selected.cart);assert.deepEqual(f.state().data.comparisons,[selected.comparison]);assert.equal(f.state().intent,null);assert.equal(f.state().quote,null);
 f.c.stop();
});
