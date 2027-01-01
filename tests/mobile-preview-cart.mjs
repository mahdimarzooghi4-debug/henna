import test from "node:test";
import assert from "node:assert/strict";
import {changePreviewQuantity,previewCartCount,previewCartTotal,nativePreviewSellerOffers,nativePreviewReplacement,nativePreviewSelectSeller,nativePreviewCheckout,previewCartItems} from "../apps/mobile-consumer/src/preview-cart.ts";
test("preview cart adds multiple products, increments, decrements and deletes",()=>{
 const empty={};
 let cart=changePreviewQuantity(empty,"cheese",1);
 cart=changePreviewQuantity(cart,"cheese",1);
 cart=changePreviewQuantity(cart,"yogurt",1);
 assert.deepEqual(empty,{});
 assert.equal(previewCartCount(cart),3);
 assert.equal(previewCartTotal(cart),156500);
 cart=changePreviewQuantity(cart,"cheese",-1);
 assert.equal(previewCartTotal(cart),102500);
 cart=changePreviewQuantity(cart,"cheese",-99);
 assert.deepEqual(cart,{yogurt:1});
 cart=changePreviewQuantity(cart,"yogurt",-1);
 assert.deepEqual(cart,{});
});
test("preview only accepts known sample keys, integer changes and bounded quantities",()=>{
 const empty={};
 assert.equal(changePreviewQuantity(empty,"unknown",1),empty);
 assert.equal(changePreviewQuantity(empty,"__proto__",1),empty);
 assert.equal(changePreviewQuantity(empty,"tea",0.5),empty);
 assert.deepEqual(changePreviewQuantity(empty,"tea",1000),{tea:99});
 assert.equal(previewCartTotal({tea:99}),12672000);
});

test("same exact web fixture ranking, same-store replacement and explicit selection",()=>{
 const cart={cheese:2,rice:1}; const offers=nativePreviewSellerOffers(cart,"price");assert.deepEqual(offers.map(o=>o.id),["store-2","store-1","store-3"]);assert.equal(offers[2].complete,false);
 assert.equal(nativePreviewReplacement("store-1",cart,"rice","alternative-rice",1),null);assert.equal(nativePreviewReplacement("store-3",cart,"rice","alternative-yogurt",1),null);
 const draft=nativePreviewReplacement("store-3",cart,"rice","alternative-rice",1);assert.deepEqual(draft,{cheese:2,"alternative-rice":1});assert.deepEqual(cart,{cheese:2,rice:1});assert.equal(nativePreviewSellerOffers(cart,"complete",{"store-3":draft}).find(o=>o.id==="store-3").complete,true);assert.deepEqual(nativePreviewSelectSeller("store-3",cart,draft),draft);assert.deepEqual(nativePreviewSelectSeller("store-3",cart),{cheese:2});
 assert.equal(nativePreviewSelectSeller("missing",cart),null);
});
test("sample checkout uses the web payment waterfall; no unknown balance or courier without coordinates",()=>{const cart={cheese:1};const pickup=nativePreviewCheckout(cart,"pickup",false);assert.equal(pickup.gross,65000);assert.equal(pickup.discount,11000);assert.equal(pickup.onlineRemaining,54000);assert.equal(pickup.canSubmit,true);assert.equal(pickup.support+pickup.wallet+pickup.bnpl+pickup.kalabarg,0);assert.equal(nativePreviewCheckout(cart,"courier",false).canSubmit,false);const courier=nativePreviewCheckout(cart,"courier",true);assert.equal(courier.onlineRemaining,79000);assert.equal(courier.canSubmit,true);});
