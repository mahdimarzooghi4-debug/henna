import assert from "node:assert/strict";
import test from "node:test";
import { parseCommerce, parseOffers, parseServiceListings, commerceIntent } from "../apps/web-marketplace/lib/buyer-commerce.ts";
import { safeAuthReturnTo } from "../apps/web-marketplace/lib/auth-return.ts";
const ID = "60000000-0000-4000-8000-000000000001", SELLER = "60000000-0000-4000-8000-000000000002";
const item = { ProductId: ID, Quantity: 2 };
const qi = { OfferId: ID, ProductId: ID, Quantity: 2, UnitPriceRial: 1000, OfferVersion: 1 };
const quote = { Id: ID, SellerId: SELLER, PurchaseType: "PERSONAL", FulfillmentMode: "PICKUP", Items: [qi], Unavailable: [], ItemsTotalRial: 2000, ExpiresAtUtc: "2026-10-04T16:00:00+00:00", Used: false, BuyerId: "SECRET" };
const page = items => ({ items, page: 1, pageSize: 20 });
test("scoped DTOs omit raw owner, address evidence and finance internals", () => {
 assert.deepEqual(parseCommerce("cart", "GET", page([{ Id: ID, BuyerId: "SECRET", Version: 1, Items: [item] }])), { id: ID, version: 1, items: [{ productId: ID, quantity: 2 }] });
 assert.deepEqual(parseCommerce("cart", "GET", page([])), { id: null, version: 0, items: [] });
 assert.equal(parseCommerce("cart", "GET", {}), null);
 assert.equal(parseCommerce("cart", "GET", page([{ Id: ID, Version: 1, Items: [{...item, Quantity: -1}] }])), null);
 assert.equal(JSON.stringify(parseCommerce("quotes", "POST", quote)).includes("SECRET"), false);
 assert.equal(parseCommerce("quotes", "POST", { ...quote, ItemsTotalRial: 1000 }), null);
 assert.equal(parseCommerce("quotes", "POST", { ...quote, ExpiresAtUtc: "1" }), null);
 assert.equal(parseCommerce("quotes", "POST", { ...quote, FulfillmentMode: "DELIVERY" }), null);
 assert.equal(parseCommerce("wallet", "GET", page([{ BalanceRial: 9007199254740992 }])), null);
});
test("published offers require the requested product, active publication and real store name", () => {
 const offer = { id: ID, sellerId: SELLER, productId: ID, priceRial: 1000, stock: 1, version: 1, published: true, storeName: "فروشگاه CI", sellerPhone: "SECRET" };
 assert.equal(parseOffers(page([offer]), ID)?.[0].storeName, "فروشگاه CI");
 assert.equal(JSON.stringify(parseOffers(page([offer]), ID)).includes("SECRET"), false);
 assert.equal(parseOffers(page([{ ...offer, published: false }]), ID), null);
 assert.equal(parseOffers(page([{ ...offer, productId: SELLER }]), ID), null);
 assert.equal(parseOffers(page([{ ...offer, storeName: "" }]), ID), null);
});
test("published service listings are bounded and omit seller-private fields", () => {
 const listing = {
  id: ID, sellerId: SELLER, productId: ID, priceRial: 2500,
  availabilityNote: "شنبه تا چهارشنبه با هماهنگی",
  version: 2, published: true, storeName: "خدمات CI",
  sellerPhone: "SECRET",
 };
 const parsed=parseServiceListings(page([listing]),ID);
 assert.equal(parsed?.[0].availabilityNote,"شنبه تا چهارشنبه با هماهنگی");
 assert.equal(JSON.stringify(parsed).includes("SECRET"),false);
 assert.equal(parseServiceListings(page([{...listing,published:false}]),ID),null);
 assert.equal(parseServiceListings(page([{...listing,productId:SELLER}]),ID),null);
 assert.equal(parseServiceListings(page([{...listing,availabilityNote:""}]),ID),null);
});

test("buyer notifications and tickets omit private account fields", () => {
 const notification={Id:ID,AccountId:"SECRET",Code:"REPLY_TICKET",
  ResourceId:SELLER,CreatedAtUtc:"2026-10-05T09:00:00Z",Read:false};
 const ticket={Id:ID,AccountId:"SECRET",Subject:"پیگیری سفارش",
  Message:"متن درخواست",State:"ANSWERED",
  CreatedAtUtc:"2026-10-05T09:10:00Z",Reply:"پاسخ پشتیبانی"};
 const n=parseCommerce("notifications","GET",page([notification]));
 const t=parseCommerce("tickets","GET",page([ticket]));
 assert.equal(n?.[0].code,"REPLY_TICKET");
 assert.equal(t?.[0].reply,"پاسخ پشتیبانی");
 assert.equal(JSON.stringify(n).includes("SECRET"),false);
 assert.equal(JSON.stringify(t).includes("SECRET"),false);
 assert.equal(parseCommerce("tickets","GET",page([{...ticket,State:"PRIVATE"}])),null);
 const read=parseCommerce(`notifications/${ID}/read`,"POST",
  {...notification,Read:true});
 assert.equal(read?.read,true);
});

test("idempotency retry keeps the original key/body; a reviewed changed intent gets a new key", () => {
 const first = commerceIntent(null, "orders", { quoteId: ID, unavailableDisposition: "KEEP" });
 assert.deepEqual(commerceIntent(first, "orders", { quoteId: ID, unavailableDisposition: "KEEP" }), first);
 assert.notEqual(commerceIntent(first, "orders", { quoteId: ID, unavailableDisposition: "REMOVE" }).key, first.key);
});
test("buyer login returns accept implemented paths and reject free redirects", () => {
 for (const path of ["/cart", "/checkout", "/orders", "/account", "/wallet", "/orders/" + ID, "/seller/register", "/admin/workforce", "/organization/roster"]) assert.equal(safeAuthReturnTo(path), path);
 for (const path of ["https://evil.test/cart", "//evil.test", "/cart?next=x", "/cart#x", "/orders/invalid", "/orders/" + ID + "/cancel", "/admin", "/admin/workforce?redirect=x", "/organization/roster/other", "%2Fcart", ["/cart"]]) assert.equal(safeAuthReturnTo(path), null);
});

test("order pages must match the requested bounded page", () => {
 assert.deepEqual(parseCommerce("orders", "GET", {items:[],page:2,pageSize:20}, 2), []);
 assert.equal(parseCommerce("orders", "GET", {items:[],page:1,pageSize:20}, 2), null);
 for (const invalid of [0, -1, 1.5, 10001]) assert.equal(parseCommerce("orders", "GET", {items:[],page:invalid,pageSize:20}, invalid), null);
});

test("comparison only admits bounded nearby stores, explicit unavailable items and honest delivery gate",()=>{
 const A="60000000-0000-4000-8000-000000000001",B="60000000-0000-4000-8000-000000000002";
 const x={sellerId:A,storeName:"test",distanceMeters:4999,pickupAvailable:true,deliveryAvailable:false,available:[],unavailable:[{ProductId:A,Quantity:1}],itemsTotalRial:0,substitutes:[{OriginalProductId:A,Candidate:{OfferId:B,ProductId:B,Quantity:1,UnitPriceRial:1000,OfferVersion:1},ProductName:"test",UnitName:"pack",PackLabel:"12 pack"}]};
 assert.equal(parseCommerce("comparison","GET",[x]),null,"replacement-only seller is not eligible");
 const direct={...x,available:[{OfferId:B,ProductId:B,Quantity:1,UnitPriceRial:1000,OfferVersion:1}],itemsTotalRial:1000};
 assert.ok(parseCommerce("comparison","GET",[direct]));
 assert.equal(parseCommerce("comparison","GET",[{...direct,distanceMeters:5000}]),null);
 assert.equal(parseCommerce("comparison","GET",[{...direct,deliveryAvailable:true}]),null);
 assert.equal(parseCommerce("comparison","GET",[{...direct,unavailable:[]}]),null);
 assert.equal(parseCommerce("comparison","GET",[direct,direct]),null,"duplicate sellers cannot be displayed");
 assert.equal(parseCommerce("comparison","GET",[direct,direct,direct,direct]),null,"server comparison is bounded to three");
});

test("mixed internal payment split uses exact amounts, does not turn a residual into confirmed gateway payment",async()=>{
 const {buyerPaymentSplit,checkoutMoney}=await import("../packages/buyer-commerce/contracts.ts");
 assert.deepEqual(buyerPaymentSplit(5000000,1000000,2000000,700000,1000000),{credit:700000,cash:1000000,gateway:3300000,valid:true});
 assert.equal(buyerPaymentSplit(100,60,60,50,60).valid,false);
 assert.equal(buyerPaymentSplit(100,60,60,-1,null).valid,false);
 assert.equal(buyerPaymentSplit(100,60,60,null,null).gateway,0);
 assert.match(checkoutMoney(1000),/تومان/);
 assert.match(checkoutMoney(1001),/ریال/);
});

test("social reports contain only published bounded aggregate data",async()=>{
 const {parseBuyerImpactReports}=await import("../packages/buyer-commerce/contracts.ts");
 const raw={Id:ID,PersianYear:1405,PersianMonth:8,StartUtc:"2026-10-23T00:00:00Z",EndUtc:"2026-11-22T00:00:00Z",
 PublishedAtUtc:"2026-11-23T00:00:00Z",CompletedOrders:4,NetPurchasesRial:4000,SupportFundedOrders:2,SupportSpentRial:1000,VerifiedHouseholds:1,PublishedBy:"PRIVATE"};
 const reports=parseBuyerImpactReports({items:[raw]});
 assert.equal(reports[0].supportSpentRial,1000);assert.equal(JSON.stringify(reports).includes("PRIVATE"),false);
 assert.equal(parseBuyerImpactReports({items:[{...raw,SupportSpentRial:5000}]}),null);
 assert.equal(parseBuyerImpactReports({items:[{...raw,PublishedAtUtc:raw.StartUtc}]}),null);
 assert.deepEqual(parseBuyerImpactReports({items:[]}),[]);
});
test("web/native share checkout eligibility, exact amounts, partial confirmation and address coordinates",async()=>{
 const {buyerCheckoutPolicy,buyerAddressPoint}=await import("../packages/buyer-commerce/contracts.ts");
 const id="60000000-0000-4000-8000-000000000001",other="60000000-0000-4000-8000-000000000002",now=Date.parse("2026-12-29T00:00:00Z");
 const quote={id,sellerId:id,purchaseType:"PERSONAL",fulfillmentMode:"PICKUP",items:[{productId:id,quantity:2,unitPriceRial:1000},{productId:other,quantity:1,unitPriceRial:3000}],itemsTotalRial:5000,unavailable:[{productId:other,quantity:1}],used:false,expiresAtUtc:"2027-01-01T00:00:00Z"};
 const base={quote,purchaseType:"PERSONAL",credits:[{id,availableRial:4000,expiresAtUtc:quote.expiresAtUtc,categoryIds:[id]}],products:{[id]:{categoryId:id},[other]:{categoryId:other}},balanceRial:3000,creditId:id,requestedCredit:null,requestedWallet:null,disposition:"KEEP",confirmed:true,now};
 assert.equal(buyerCheckoutPolicy({...base,quoteReviewRequired:true,quoteReviewConfirmed:true}).canPlace,true);
 const valid=buyerCheckoutPolicy(base);assert.equal(valid.credit,2000);assert.equal(valid.cash,3000);assert.equal(valid.canPlace,true);
 for(const patch of [{quoteReviewRequired:true,quoteReviewConfirmed:false},{confirmed:false},{disposition:"OTHER"},{purchaseType:"LEGAL"},{requestedCredit:3000},{balanceRial:2999},{now:Date.parse(quote.expiresAtUtc)},{creditId:other}])assert.equal(buyerCheckoutPolicy({...base,...patch}).canPlace,false);
 for(const pair of [["",""],[" ","51"],["91","51"],["35","Infinity"]])assert.equal(buyerAddressPoint(...pair),null);
 assert.deepEqual(buyerAddressPoint("0","0"),{latitude:0,longitude:0});
 assert.deepEqual(buyerAddressPoint("35.7","51.3"),{latitude:35.7,longitude:51.3});
});
test("credit cards normalize real PascalCase domain document and canonical web DTO identically",async()=>{
 const {parseBuyerCreditsPage}=await import("../packages/buyer-commerce/credit-cards.ts");
 const id="60000000-0000-4000-8000-000000000001";
 const raw={Id:id,ProgramId:id,GrantedRial:2000,AvailableRial:1000,ExpiresAtUtc:"2027-01-01T00:00:00Z",CategoryIds:[id],AccountId:"PRIVATE"};
 const p=parseBuyerCreditsPage({items:[raw],page:1,pageSize:20},1);assert.ok(p);assert.equal(JSON.stringify(p).includes("PRIVATE"),false);
 assert.deepEqual(parseBuyerCreditsPage(p,1),p);
 assert.equal(parseBuyerCreditsPage({items:[{...raw,AvailableRial:3000}],page:1,pageSize:20},1),null);
 assert.equal(parseBuyerCreditsPage({items:[raw],page:2,pageSize:20},1),null);
});


test("full baskets precede cheaper partial offers in every sorting mode; only equivalent coverage is price-compared",async()=>{
 const {rankBuyerComparisons,buyerComparisonLabel,buyerQuoteChanged,checkoutInvalidatesQuote,BuyerCommerceError}=await import("../packages/buyer-commerce/contracts.ts");
 const a={productId:ID,quantity:2,unitPriceRial:1000,offerVersion:1,offerId:ID};
 const b={productId:SELLER,quantity:1,unitPriceRial:5000,offerVersion:1,offerId:SELLER};
 const base={sellerId:ID,storeName:"آزمون",distanceMeters:4000,pickupAvailable:true,deliveryAvailable:false,substitutes:[]};
 const full={...base,available:[a,b],unavailable:[],itemsTotalRial:7000};
 const partial={...base,sellerId:SELLER,distanceMeters:10,available:[a],unavailable:[{productId:SELLER,quantity:1}],itemsTotalRial:2000};
 const cheaperFull={...full,sellerId:"other",distanceMeters:3000,available:[a,{...b,unitPriceRial:4000}],itemsTotalRial:6000};
 for(const mode of ["CHEAPEST","COMPLETE","NEAREST","FASTEST"]){const ranked=rankBuyerComparisons([partial,full,cheaperFull],mode);assert.equal(ranked.at(-1),partial);assert.equal(buyerComparisonLabel(partial,0,mode),"جمع اقلام موجود");}
 assert.equal(rankBuyerComparisons([partial,full,cheaperFull])[0],cheaperFull);
 assert.equal(buyerComparisonLabel(cheaperFull,0,"CHEAPEST"),"ارزان‌ترین سبد کامل");
 const q={items:[a,b],unavailable:[],itemsTotalRial:7000};assert.equal(buyerQuoteChanged(q,{...q,items:[b,a]}),false);assert.equal(buyerQuoteChanged(q,{...q,items:[a,{...b,unitPriceRial:4000}]}),true);assert.equal(buyerQuoteChanged(q,{...q,items:[a],unavailable:[{productId:SELLER,quantity:1}]}),true);
 assert.equal(checkoutInvalidatesQuote(new BuyerCommerceError(409,"QUOTE_CHANGED")),true);assert.equal(checkoutInvalidatesQuote(new BuyerCommerceError(503,"QUOTE_CHANGED")),false);
});


test("shared quote response binding rejects a different store, purchase type or fulfillment mode",async()=>{
 const {checkoutQuoteMatchesRequest}=await import("../packages/buyer-commerce/contracts.ts");
 const request={sellerId:SELLER,purchaseType:"PERSONAL",fulfillmentMode:"PICKUP"};const q={id:ID,...request};assert.equal(checkoutQuoteMatchesRequest(q,request),true);
 for(const mismatch of [{id:"invalid"},{sellerId:ID},{purchaseType:"LEGAL"},{fulfillmentMode:"DELIVERY"}])assert.equal(checkoutQuoteMatchesRequest({...q,...mismatch},request),false);
});

test("partial selection receipt binds exact cart, seller, missing and remaining quantities and comparison fingerprint",async()=>{
 const {buyerComparisonQuery,buyerStoreSelectionInput,buyerStoreSelectionMatchesIntent,validBuyerStoreSelectionInput}=await import("../packages/buyer-commerce/contracts.ts");
 const raw={sellerId:SELLER,storeName:"test",distanceMeters:999,pickupAvailable:true,deliveryAvailable:false,available:[qi],unavailable:[{ProductId:SELLER,Quantity:1}],itemsTotalRial:2000,substitutes:[],selectionFingerprint:"A".repeat(64)};
 const c=parseCommerce("comparison","GET",[raw])[0];
 const original={id:ID,version:1,items:[{productId:ID,quantity:2},{productId:SELLER,quantity:1}]};
 const input=buyerStoreSelectionInput(original,ID,c);
 assert.ok(validBuyerStoreSelectionInput(input));assert.equal(buyerStoreSelectionInput({...original,items:original.items.slice(0,1)},ID,c),null);
 assert.equal(buyerComparisonQuery(ID,"NEAREST"),"addressId="+ID+"&sort=NEAREST");
 assert.throws(()=>buyerComparisonQuery(ID,"FASTEST"));
 const receipt={cart:{Id:ID,BuyerId:"SECRET",Version:2,Items:[item]},comparison:{...raw,unavailable:[],selectionFingerprint:"B".repeat(64)},acceptedFingerprint:input.selectionFingerprint};
 const result=parseCommerce("select-store","POST",receipt);
 assert.ok(buyerStoreSelectionMatchesIntent(result,input));assert.equal(JSON.stringify(result).includes("SECRET"),false);
 assert.equal(buyerStoreSelectionMatchesIntent({...result,acceptedFingerprint:"C".repeat(64)},input),false);
 assert.equal(buyerStoreSelectionMatchesIntent({...result,cart:{...result.cart,version:3}},input),false);
 assert.equal(buyerStoreSelectionMatchesIntent({...result,comparison:{...result.comparison,sellerId:ID}},input),false);
 assert.equal(buyerStoreSelectionMatchesIntent({...result,cart:{...result.cart,items:[{productId:ID,quantity:3}]}},input),false);
 assert.equal(validBuyerStoreSelectionInput({...input,expectedMissing:[{productId:ID,quantity:1}]}),false);
});
