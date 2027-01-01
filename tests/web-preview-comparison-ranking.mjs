import test from "node:test";
import assert from "node:assert/strict";
import {
 eligiblePreviewSellerOffers, sortedPreviewSellerOffers, rankPreviewSellerOffers,
 proposedPreviewSellerReplacement, selectedPreviewSellerCart, previewSellerOffer,
} from "../apps/web-marketplace/lib/landing-preview-seller-offers.ts";
const cart=[{productId:"cheese",quantity:1},{productId:"yogurt",quantity:1},{productId:"rice",quantity:1}];
test("reference cart eligibility excludes sellers with no original requested items, even if alternatives exist",()=>{
 assert.deepEqual(eligiblePreviewSellerOffers([{productId:"yogurt",quantity:1}]).map(row=>row.id),["store-1","store-2"]);
 assert.deepEqual(eligiblePreviewSellerOffers([]),[]);
 assert.equal(eligiblePreviewSellerOffers(cart).length,3);
});
test("rank eligible sellers before taking at most three, complete rows always first",()=>{
 const row=previewSellerOffer("store-1",cart);
 const rows=[
  {...row,id:"partial",complete:false,count:1,price:1,distance:.1,deliveryMinutes:1},
  {...row,id:"slow",price:400,distance:9,deliveryMinutes:49},
  {...row,id:"near",price:300,distance:.3,deliveryMinutes:20},
  {...row,id:"fast",price:250,distance:1,deliveryMinutes:10},
  {...row,id:"cheap",price:200,distance:2,deliveryMinutes:30},
 ];
 assert.deepEqual(rankPreviewSellerOffers(rows,"price").map(x=>x.id),["cheap","fast","near"]);
 assert.deepEqual(rankPreviewSellerOffers(rows,"distance").map(x=>x.id),["near","fast","cheap"]);
 assert.deepEqual(rankPreviewSellerOffers(rows,"delivery").map(x=>x.id),["fast","near","cheap"]);
 assert.equal(rankPreviewSellerOffers(rows,"complete").length,3);
});
test("seller-specific replacement is only applied when that exact seller is selected; unresolved missing items removed at selection",()=>{
 const before=structuredClone(cart);
 assert.equal(proposedPreviewSellerReplacement("store-1",cart,"yogurt","alternative-yogurt",1),null);
 const store3=proposedPreviewSellerReplacement("store-3",cart,"yogurt","alternative-yogurt",1);
 assert.ok(store3);
 assert.deepEqual(cart,before);
 assert.deepEqual(selectedPreviewSellerCart("store-1",cart),cart);
 assert.deepEqual(selectedPreviewSellerCart("store-3",cart,store3),[{productId:"cheese",quantity:1},{productId:"alternative-yogurt",quantity:1}]);
 assert.deepEqual(selectedPreviewSellerCart("store-3",cart),[{productId:"cheese",quantity:1}]);
 assert.equal(selectedPreviewSellerCart("store-3",[{productId:"yogurt",quantity:1}],[{productId:"alternative-yogurt",quantity:1}]),null);
 for(const mode of ["price","complete","distance","delivery"]){const sorted=sortedPreviewSellerOffers(cart,mode,{ "store-3":store3});assert.ok(sorted.length<=3);assert.equal(sorted[0].complete,true);}
});
