import assert from "node:assert/strict";
import {test} from "node:test";
import {parseBuyerTracking,isFreshTrackingPoint,trackingStep,trackingTilePath,fetchTrackingTile} from "../packages/buyer-commerce/live-tracking.ts";
const orderId="01234567-89ab-4def-8123-456789abcdef";
const now=Date.parse("2026-12-29T00:00:00Z");
const location={latitude:35.7,longitude:51.4,accuracyMeters:12,observedAtUtc:new Date(now-1000).toISOString()};
const available={orderId,state:"AVAILABLE",missionStatus:"IN_TRANSIT",location};
test("read-only projection strictly validates current order, stage and point; no contact or ETA allowed",()=>{
 const value=parseBuyerTracking(available,now);
 assert.deepEqual(value,{id:orderId,state:"AVAILABLE",missionStatus:"IN_TRANSIT",location});
 assert.deepEqual(parseBuyerTracking(value,now,true),value);
 for(const x of [{...available,missionStatus:"DELIVERED"},{...available,missionStatus:null},{...available,orderId:"wrong"},{...available,contactPhone:"test"},{...available,location:{...location,route:"fake"}},{...available,location:{...location,accuracyMeters:-1}},{...available,location:{...location,latitude:91}},{...available,location:{...location,longitude:Infinity}}])assert.equal(parseBuyerTracking(x,now),null);
 for(const state of ["DISABLED","NOT_ACTIVE","UNAVAILABLE"]){
  const value={orderId,state,missionStatus:null,location:null};assert.ok(parseBuyerTracking(value,now));assert.equal(parseBuyerTracking({...value,location},now),null);
 }
 assert.equal(parseBuyerTracking({orderId,state:"DISABLED",missionStatus:"IN_TRANSIT",location:null},now),null);
});
test("freshness expires strictly at sixty seconds, future and malformed points fail closed",()=>{
 for(const age of [-1,60000,60001])assert.equal(isFreshTrackingPoint({...location,observedAtUtc:new Date(now-age).toISOString()},now),false);
 assert.equal(isFreshTrackingPoint({...location,observedAtUtc:new Date(now-59999).toISOString()},now),true);
 assert.equal(isFreshTrackingPoint({...location,observedAtUtc:"yesterday"},now),false);
 assert.equal(parseBuyerTracking(available,now+60000),null);
 assert.equal(trackingStep(null),-1);assert.equal(trackingStep("PICKED_UP"),2);assert.equal(trackingStep("IN_TRANSIT"),3);
});
test("map mount is relative to Henna only; no fallback or foreign redirect",async()=>{
 assert.equal(trackingTilePath({zoom:15,x:16000,y:12000}),"/tracking-tiles/15/16000/12000.png");
 for(const tile of [{zoom:19,x:0,y:0},{zoom:4,x:16,y:0},{zoom:4,x:-1,y:0}])assert.throws(()=>trackingTilePath(tile));
 const url="https://henna.invalid/tracking-tiles/15/16000/12000.png",signal=new AbortController().signal;
 const png=new Uint8Array(24);png.set([137,80,78,71,13,10,26,10]);
 let seen=false;
 const fetchFn=async(input,opts)=>{seen=true;assert.equal(input,url);assert.equal(opts.credentials,"omit");assert.equal(opts.redirect,"error");assert.equal(opts.headers.Authorization,undefined);return new Response(png,{headers:{"content-type":"image/png"}});};
 assert.match(await fetchTrackingTile(url,signal,fetchFn),/^data:image\/png;base64,/);assert.ok(seen);
 await assert.rejects(fetchTrackingTile(url,signal,async()=>new Response("bad",{headers:{"content-type":"image/png"}})));
 await assert.rejects(fetchTrackingTile(url,signal,async()=>Response.redirect("https://external.invalid/tile")));
 await assert.rejects(fetchTrackingTile(url,signal,async()=>new Response(png,{headers:{"content-type":"image/png","content-length":"999999"}})));
});

import { buyerDeliveryActive } from "../packages/buyer-commerce/contracts.ts";
test("terminal or refunded customer orders never poll delivery status",()=>{
 const active={fulfillmentMode:"DELIVERY",state:"PAID",refundState:"NONE",deliveryResolution:null};
 assert.equal(buyerDeliveryActive(active),true);
 assert.equal(buyerDeliveryActive({...active,state:"CANCELLED"}),false);
 assert.equal(buyerDeliveryActive({...active,deliveryResolution:"NONDELIVERY_CONFIRMED"}),false);
 assert.equal(buyerDeliveryActive({...active,refundState:"REFUNDED"}),false);
 assert.equal(buyerDeliveryActive({...active,fulfillmentMode:"PICKUP"}),false);
});
