import assert from "node:assert/strict";
import test from "node:test";
import {
  parseStaffCommerce,
  staffIntent,
  supportEvidenceUrl,
} from "../apps/web-marketplace/lib/staff-commerce.ts";
import {
  clearSellerCommerceIntent,
  persistSellerCommerceIntent,
  restoreSellerCommerceIntent,
  sellerCommerceIntentArea,
} from "../apps/web-marketplace/lib/web-pending-staff-commerce.ts";
import {
  clearSupportDecisionIntent,
  persistSupportDecisionIntent,
  restoreSupportDecisionIntent,
  supportDecisionIntentDetails,
} from "../apps/web-marketplace/lib/web-pending-support-decision.ts";
import {
  clearSupportOperationIntent,
  persistSupportOperationIntent,
  restoreSupportOperationIntent,
  supportOperationIntentDetails,
} from "../apps/web-marketplace/lib/web-pending-support-operations.ts";

const ID = "60000000-0000-4000-8000-000000000001";
const ORDER = "60000000-0000-4000-8000-000000000002";
const ITEM = "60000000-0000-4000-8000-000000000003";
const PRODUCT = "60000000-0000-4000-8000-000000000004";
const page = items => ({ items, page: 1, pageSize: 20 });
const order = {
  Id: ORDER,
  BuyerId: "SECRET-BUYER",
  SellerId: "SECRET-SELLER",
  State: "PAID",
  RefundState: "NONE",
  Version: 1,
  TotalRial: 2000,
  CreatedAtUtc: "2026-10-05T03:00:00Z",
  Items: [{
    Id: ITEM,
    OfferId: ID,
    ProductId: PRODUCT,
    ProductName: "کالای تست",
    Quantity: 2,
    UnitPriceRial: 1000,
    RefundedQuantity: 0,
    CashRial: 0,
    CreditRial: 2000,
  }],
};
const incident = {
  Id: ID,
  OrderId: ORDER,
  OrderItemId: ITEM,
  BuyerId: "SECRET-BUYER",
  SellerId: "SECRET-SELLER",
  Type: "DAMAGED_ITEM",
  Quantity: 1,
  EvidenceReference: PRODUCT,
  State: "UNDER_REVIEW",
  ReportedAtUtc: "2026-10-05T03:10:00Z",
  ApprovedAtUtc: null,
  ReturnDueAtUtc: null,
  FirstContactAtUtc: null,
  DoorVisitAtUtc: null,
  CollectedAtUtc: null,
  PenaltyApplied: false,
  RefundRial: 0,
};
const offer = {
  Id: ID, SellerId: "SECRET-SELLER", ProductId: PRODUCT,
  CategoryId: ITEM, PriceRial: 1500, Stock: 4, Version: 2, Published: true,
};
const serviceListing = {
  Id: ORDER, SellerId: "SECRET-SELLER", ProductId: PRODUCT,
  CategoryId: ITEM, PriceRial: 2500,
  AvailabilityNote: "شنبه تا چهارشنبه با هماهنگی",
  Version: 3, Published: true,
};
const settlement = {
  Id: ID, OrderId: ORDER, SellerId: "SECRET-SELLER",
  GrossRial: 1000, RefundRial: 0, PenaltyRial: 1000,
  FixedFeeRial: 500, FeeVersion: "fee-v1", NetRial: -500,
  State: "FINANCE_REVIEW_REQUIRED",
  CreatedAtUtc: "2026-10-05T03:30:00Z",
};
const notification = {
  Id: ID, AccountId: "SECRET-SELLER", Code: "SELLER_ORDER_STATE",
  ResourceId: ORDER, CreatedAtUtc: "2026-10-05T03:40:00Z", Read: false,
};
const ticket = {
  Id: ID, AccountId: "SECRET-SELLER", Subject: "کمک",
  Message: "متن درخواست", State: "OPEN",
  CreatedAtUtc: "2026-10-05T03:50:00Z", Reply: null,
};

test("staff DTOs are bounded and omit private owner fields", () => {
  const orders = parseStaffCommerce("seller", "orders", "GET", page([order]));
  assert.equal(JSON.stringify(orders).includes("SECRET"), false);
  assert.equal(orders?.[0].version, 1);
  const incidents = parseStaffCommerce(
    "support", "incidents", "GET", page([incident]));
  assert.equal(JSON.stringify(incidents).includes("SECRET"), false);
  assert.equal(incidents?.[0].evidenceId, PRODUCT);
  assert.equal(parseStaffCommerce(
    "seller", "orders", "GET", {...page([order]), page: 2}), null);
  assert.equal(parseStaffCommerce(
    "seller", "orders", "GET",
    page([{...order, TotalRial: 1}])), null);

  const offers = parseStaffCommerce("seller", "offers", "GET", page([offer]));
  assert.equal(offers?.[0].stock, 4);
  const services = parseStaffCommerce(
    "seller", "service-listings", "GET", page([serviceListing]));
  assert.equal(services?.[0].availabilityNote,
    "شنبه تا چهارشنبه با هماهنگی");
  assert.equal(JSON.stringify(services).includes("SECRET"), false);
  assert.equal(JSON.stringify(offers).includes("SECRET"), false);
  const settlements = parseStaffCommerce(
    "seller", "settlements", "GET", page([settlement]));
  assert.equal(settlements?.[0].netRial, -500);
  const notifications = parseStaffCommerce(
    "seller", "notifications", "GET", page([notification]));
  assert.equal(notifications?.[0].read, false);
  const tickets = parseStaffCommerce(
    "seller", "tickets", "GET", page([ticket]));
  assert.equal(tickets?.[0].subject, "کمک");
  assert.equal(JSON.stringify(tickets).includes("SECRET"), false);

  const report = parseStaffCommerce("seller", "report", "GET", {
    orders: 5, paid: 1, preparing: 1, readyForPickup: 1, collected: 1,
    cancelled: 1, grossRial: 9000, openIncidents: 1,
    incidentRefundRial: 1000, preparedSettlements: 2,
    settlementGrossRial: 7000, settlementRefundRial: 1000,
    settlementPenaltyRial: 500, settlementFeeRial: 200,
    settlementNetRial: 5300, financeReviewRequired: 1,
    buyerIds: ["SECRET-BUYER"],
  });
  assert.equal(report?.settlementNetRial, 5300);
  assert.equal(JSON.stringify(report).includes("SECRET"), false);
  assert.equal(parseStaffCommerce("seller", "report", "GET", {
    orders: 1, paid: 1, preparing: 1, readyForPickup: 0, collected: 0,
    cancelled: 0, grossRial: 1, openIncidents: 0, incidentRefundRial: 0,
    preparedSettlements: 0, settlementGrossRial: 0, settlementRefundRial: 0,
    settlementPenaltyRial: 0, settlementFeeRial: 0,
    settlementNetRial: 0, financeReviewRequired: 0,
  }), null);
});

test("staff command responses validate the exact shipping shapes", () => {
  const moved = parseStaffCommerce(
    "seller", `orders/${ORDER}/state`, "POST",
    {...order, State: "PREPARING", Version: 2});
  assert.equal(moved?.state, "PREPARING");

  const contacted = parseStaffCommerce(
    "seller", `returns/${ID}/contact`, "POST",
    { incident: {...incident, State: "AWAITING_RETURN",
      FirstContactAtUtc: "2026-10-05T03:20:00Z"}, evidence: "call-log" });
  assert.equal(contacted?.incident.firstContactAtUtc,
    "2026-10-05T03:20:00Z");

  const decision = parseStaffCommerce(
    "support", `incidents/${ID}/decision`, "POST",
    { incident: {...incident, State: "REJECTED"}, reason: "بررسی شد" });
  assert.equal(decision?.incident.state, "REJECTED");
  assert.equal(parseStaffCommerce(
    "support", `incidents/${ID}/decision`, "POST",
    { incident: {...incident, State: "REJECTED"}, reason: "" }), null);

  assert.equal(parseStaffCommerce(
    "seller", "offers", "POST", {...offer, Version: 3})?.version, 3);
  assert.equal(parseStaffCommerce(
    "seller", "service-listings", "POST",
    {...serviceListing, Version: 4})?.version, 4);
  assert.equal(parseStaffCommerce(
    "seller", "tickets", "POST", {...ticket, State: "ANSWERED",
      Reply: "پاسخ"})?.state, "ANSWERED");
  assert.equal(parseStaffCommerce(
    "seller", `notifications/${ID}/read`, "POST",
    {...notification, Read: true})?.read, true);

  assert.deepEqual(parseStaffCommerce(
    "support", "return-sla", "POST", { assessed: 3 }),
    { assessed: 3 });
  assert.equal(parseStaffCommerce(
    "support", "return-sla", "POST", { assessed: -1 }), null);
  assert.equal(parseStaffCommerce(
    "support", "return-sla", "POST", { assessed: 1.5 }), null);
});

test("ambiguous retry intent preserves key and body until input changes", () => {
  const first = staffIntent(null, `orders/${ORDER}/state`,
    { expectedVersion: 1, state: "PREPARING" });
  const same = staffIntent(first, `orders/${ORDER}/state`,
    { expectedVersion: 1, state: "PREPARING" });
  assert.deepEqual(same, first);
  const changed = staffIntent(first, `orders/${ORDER}/state`,
    { expectedVersion: 1, state: "READY_FOR_PICKUP" });
  assert.notEqual(changed.key, first.key);
  assert.equal(supportEvidenceUrl(PRODUCT),
    `/api/support/commerce/evidence/${PRODUCT}`);
  assert.throws(() => supportEvidenceUrl("invalid"));
});


function memorySessionStorage() {
  const values = new Map();
  const events = new EventTarget();
  return {
    get length() { return values.size; },
    clear() { values.clear(); },
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    key(index) { return [...values.keys()][index] ?? null; },
    removeItem(key) { values.delete(key); },
    setItem(key, value) { values.set(String(key), String(value)); },
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    dispatchEvent: events.dispatchEvent.bind(events),
  };
}

test("seller pending intent survives reload and rejects overwrite or tamper", () => {
  const previousWindow = globalThis.window;
  const store = memorySessionStorage();
  Object.defineProperty(globalThis, "window", {
    value: Object.assign({ sessionStorage: store }, store),
    configurable: true,
    writable: true,
  });
  try {
    const first = staffIntent(null, `orders/${ORDER}/state`,
      { expectedVersion: 1, state: "PREPARING" });
    persistSellerCommerceIntent(first);
    assert.deepEqual(restoreSellerCommerceIntent(), first);

    const changed = staffIntent(null, `orders/${ORDER}/state`,
      { expectedVersion: 1, state: "READY_FOR_PICKUP" });
    assert.throws(() => persistSellerCommerceIntent(changed),
      /must be resolved first/);
    assert.equal(clearSellerCommerceIntent(changed.key), false);
    assert.deepEqual(restoreSellerCommerceIntent(), first);

    assert.equal(clearSellerCommerceIntent(first.key), true);
    assert.equal(restoreSellerCommerceIntent(), null);

    const cancelled=staffIntent(null,`orders/${ORDER}/state`,{expectedVersion:2,state:"CANCELLED",reason:"STORE_CLOSED"});
    assert.throws(()=>persistSellerCommerceIntent(staffIntent(null,`orders/${ORDER}/state`,{expectedVersion:2,state:"CANCELLED"})),/invalid/);
    persistSellerCommerceIntent(cancelled);
    assert.deepEqual(restoreSellerCommerceIntent(),cancelled);
    assert.equal(clearSellerCommerceIntent(cancelled.key),true);
    persistSellerCommerceIntent(first);
    const storageKey = store.key(0);
    const tampered = JSON.parse(store.getItem(storageKey));
    tampered.body = JSON.stringify({
      expectedVersion: 1,
      state: "COLLECTED",
    });
    store.setItem(storageKey, JSON.stringify(tampered));
    assert.throws(() => restoreSellerCommerceIntent(),
      /not canonical|invalid/);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});


test("seller business intent shares the same durable lock", () => {
  const previousWindow = globalThis.window;
  const store = memorySessionStorage();
  Object.defineProperty(globalThis, "window", {
    value: Object.assign({ sessionStorage: store }, store),
    configurable: true,
    writable: true,
  });
  try {
    const offerIntent = staffIntent(null, "offers", {
      offerId: ID,
      productId: PRODUCT,
      priceRial: 1900,
      stock: 7,
      expectedVersion: 2,
    });
    assert.equal(sellerCommerceIntentArea(offerIntent), "business");
    persistSellerCommerceIntent(offerIntent);
    assert.deepEqual(restoreSellerCommerceIntent(), offerIntent);

    const orderIntent = staffIntent(null, `orders/${ORDER}/state`, {
      expectedVersion: 1,
      state: "PREPARING",
    });
    assert.equal(sellerCommerceIntentArea(orderIntent), "operations");
    assert.throws(() => persistSellerCommerceIntent(orderIntent),
      /must be resolved first/);

    assert.equal(clearSellerCommerceIntent(offerIntent.key), true);
    const ticketIntent = staffIntent(null, "tickets", {
      subject: "پیگیری",
      message: "درخواست بررسی",
    });
    persistSellerCommerceIntent(ticketIntent);
    assert.equal(sellerCommerceIntentArea(
      restoreSellerCommerceIntent()), "business");
    assert.equal(clearSellerCommerceIntent(ticketIntent.key), true);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});


test("support decision survives reload and rejects overwrite or tamper", () => {
  const previousWindow = globalThis.window;
  const store = memorySessionStorage();
  Object.defineProperty(globalThis, "window", {
    value: Object.assign({ sessionStorage: store }, store),
    configurable: true,
    writable: true,
  });
  try {
    const first = staffIntent(null, `incidents/${ID}/decision`, {
      decision: "APPROVE",
      reason: "مدرک بررسی شد",
    });
    assert.deepEqual(supportDecisionIntentDetails(first), {
      incidentId: ID,
      decision: "APPROVE",
      reason: "مدرک بررسی شد",
    });
    persistSupportDecisionIntent(first);
    assert.deepEqual(restoreSupportDecisionIntent(), first);

    const changed = staffIntent(null, `incidents/${ID}/decision`, {
      decision: "REJECT",
      reason: "مدرک بررسی شد",
    });
    assert.throws(() => persistSupportDecisionIntent(changed),
      /must be resolved first/);
    assert.equal(clearSupportDecisionIntent(changed.key), false);
    assert.deepEqual(restoreSupportDecisionIntent(), first);

    const storageKey = store.key(0);
    const tampered = JSON.parse(store.getItem(storageKey));
    tampered.body = JSON.stringify({
      decision: "APPROVE",
      reason: " مدرک بررسی شد ",
    });
    store.setItem(storageKey, JSON.stringify(tampered));
    assert.throws(() => restoreSupportDecisionIntent(), /invalid/);

    store.clear();
    persistSupportDecisionIntent(first);
    assert.equal(clearSupportDecisionIntent(first.key), true);
    assert.equal(restoreSupportDecisionIntent(), null);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});


test("support SLA, unavailability and ticket reply share one durable lock", () => {
  const previousWindow = globalThis.window;
  const store = memorySessionStorage();
  Object.defineProperty(globalThis, "window", {
    value: Object.assign({ sessionStorage: store }, store),
    configurable: true,
    writable: true,
  });
  try {
    const sla = staffIntent(null, "return-sla", {});
    assert.deepEqual(supportOperationIntentDetails(sla),
      { kind: "return-sla" });
    persistSupportOperationIntent(sla);
    assert.deepEqual(restoreSupportOperationIntent(), sla);

    const unavailable = staffIntent(
      null,
      `returns/${ID}/unavailability`,
      { reason: "تماس و مراجعه بررسی شد" },
    );
    assert.deepEqual(supportOperationIntentDetails(unavailable), {
      kind: "unavailability",
      incidentId: ID,
      reason: "تماس و مراجعه بررسی شد",
    });
    assert.throws(() => persistSupportOperationIntent(unavailable),
      /must be resolved first/);
    assert.equal(clearSupportOperationIntent(unavailable.key), false);
    assert.equal(clearSupportOperationIntent(sla.key), true);

    persistSupportOperationIntent(unavailable);
    assert.deepEqual(restoreSupportOperationIntent(), unavailable);
    const storageKey = store.key(0);
    const tampered = JSON.parse(store.getItem(storageKey));
    tampered.body = JSON.stringify({ reason: " تماس و مراجعه بررسی شد " });
    store.setItem(storageKey, JSON.stringify(tampered));
    assert.throws(() => restoreSupportOperationIntent(), /invalid/);

    store.clear();
    persistSupportOperationIntent(unavailable);
    assert.equal(clearSupportOperationIntent(unavailable.key), true);
    assert.equal(restoreSupportOperationIntent(), null);

    const ticketReply = staffIntent(
      null,
      `tickets/${ORDER}/reply`,
      { reply: "پاسخ پشتیبانی تست" },
    );
    assert.deepEqual(supportOperationIntentDetails(ticketReply), {
      kind: "ticket-reply",
      ticketId: ORDER,
      reply: "پاسخ پشتیبانی تست",
    });
    persistSupportOperationIntent(ticketReply);
    assert.deepEqual(restoreSupportOperationIntent(), ticketReply);

    const otherSla = staffIntent(null, "return-sla", {});
    assert.throws(() => persistSupportOperationIntent(otherSla),
      /must be resolved first/);
    assert.equal(clearSupportOperationIntent(ticketReply.key), true);
    assert.equal(restoreSupportOperationIntent(), null);
    const review=staffIntent(null,`tickets/${ORDER}/reply`,{reply:"تأیید عدم تحویل",outcomeConfirmed:true,confirmNondelivery:true,evidenceReference:"CI-REVIEW"});
    persistSupportOperationIntent(review);
    assert.deepEqual(restoreSupportOperationIntent(),review);
    assert.equal(supportOperationIntentDetails(review)?.evidenceReference,"CI-REVIEW");
    assert.equal(clearSupportOperationIntent(review.key),true);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

import { parseMonoPackagingCommand, matchesMonoPackagingCommand } from "../apps/web-marketplace/lib/mono-packaging-contract.ts";
const packagingInput = {
  productId: PRODUCT, expectedVersion: 1, shipmentModel: "BAG_BASED", bagCount: 2, loadClass: "M",
  estimatedWeightKg: 1.25, fragile: null, liquid: false, keepUpright: true,
  packageCount: null, estimatedVolumeM3: 0.02, temperatureClass: null,
};
const packagingRaw = {
  Id: ID, SellerId: ORDER, ProductId: PRODUCT, Version: 2, ShipmentModel: "BAG_BASED",
  BagCount: 2, LoadClass: "M", EstimatedWeightKg: 1.25, Fragile: null, Liquid: false,
  KeepUpright: true, PackageCount: null, EstimatedVolumeM3: 0.02, TemperatureClass: null,
  UpdatedAtUtc: "2026-12-11T12:00:00Z", PrivateData: "SECRET",
};
test("Mono packaging requires complete explicit replacement and rejects foreign keys",()=>{
  assert.deepEqual(parseMonoPackagingCommand(packagingInput),packagingInput);
  const { fragile, ...omitted }=packagingInput;
  for(const bad of [omitted,{...packagingInput,sellerId:ORDER},{...packagingInput,bagCount:0},
    {...packagingInput,fragile:0},{...packagingInput,estimatedWeightKg:0},
    {...packagingInput,expectedVersion:2147483647},{...packagingInput,temperatureClass:"UNKNOWN"}])
    assert.equal(parseMonoPackagingCommand(bad),null);
});
test("Mono packaging preserves null and false; response is bound to product, version and fields",()=>{
  const result=parseStaffCommerce("seller","mono-packaging-profiles","POST",packagingRaw);
  assert.equal(result.fragile,null);
  assert.equal(result.liquid,false);
  assert.equal(result.keepUpright,true);
  assert.equal(result.estimatedWeightKg,1.25);
  assert.equal(Object.hasOwn(result,"sellerId"),false);
  assert.equal(JSON.stringify(result).includes("SECRET"),false);
  assert.equal(matchesMonoPackagingCommand(result,packagingInput),true);
  assert.equal(matchesMonoPackagingCommand({...result,productId:ITEM},packagingInput),false);
  assert.equal(matchesMonoPackagingCommand({...result,version:3},packagingInput),false);
  assert.equal(matchesMonoPackagingCommand({...result,fragile:false},packagingInput),false);
  assert.equal(parseStaffCommerce("seller","mono-packaging-profiles","GET",page([packagingRaw,packagingRaw])),null);
  assert.equal(parseStaffCommerce("seller","mono-packaging-profiles","GET",page([{...packagingRaw,Liquid:undefined}])),null);
  assert.equal(parseStaffCommerce("support","mono-packaging-profiles","GET",page([packagingRaw])),null);
});

import { prepareMonoPackagingIntent, restoreMonoPackagingIntent, readMonoPackagingIntent } from "../apps/web-marketplace/lib/web-pending-mono-packaging.ts";

test("Mono packaging intent retains exact key/body through reload, shares seller lock and never sends implicitly",()=>{
  const previousWindow=globalThis.window;
  const previousFetch=globalThis.fetch;
  const store=memorySessionStorage();
  Object.defineProperty(globalThis,"window",{value:Object.assign({sessionStorage:store},store),configurable:true,writable:true});
  let calls=0;
  globalThis.fetch=async()=>{calls++;throw Error("unexpected send");};
  try {
    const first=prepareMonoPackagingIntent(packagingInput,ORDER);
    assert.equal(sellerCommerceIntentArea(first),"packaging");
    assert.deepEqual(restoreSellerCommerceIntent(),first);
    assert.deepEqual(restoreMonoPackagingIntent(ORDER),first);
    assert.deepEqual(readMonoPackagingIntent(first),packagingInput);
    assert.equal(first.accountId,ORDER);
    assert.throws(()=>restoreMonoPackagingIntent(ITEM),/another account/);
    assert.throws(()=>prepareMonoPackagingIntent(packagingInput,ITEM),/another account/);
    assert.equal(prepareMonoPackagingIntent({...packagingInput},ORDER).key,first.key);
    assert.equal(prepareMonoPackagingIntent(packagingInput,ORDER).body,first.body);
    assert.throws(()=>prepareMonoPackagingIntent({...packagingInput,liquid:true},ORDER),/must be resolved first/);
    const order=staffIntent(null,"orders/"+ORDER+"/state",{expectedVersion:1,state:"PREPARING"});
    const offer=staffIntent(null,"offers",{offerId:ID,productId:PRODUCT,priceRial:1900,stock:7,expectedVersion:1});
    for(const other of [order,offer]){
      assert.throws(()=>persistSellerCommerceIntent(other),/must be resolved first/);
      assert.equal(clearSellerCommerceIntent(other.key),false);
    }
    assert.equal(clearSellerCommerceIntent(first.key),true);
    persistSellerCommerceIntent(order);
    assert.equal(restoreMonoPackagingIntent(ORDER),null);
    assert.throws(()=>prepareMonoPackagingIntent(packagingInput,ORDER),/must be resolved first/);
    assert.equal(calls,0);
  } finally {
    globalThis.fetch=previousFetch;
    if(previousWindow===undefined)delete globalThis.window;else globalThis.window=previousWindow;
  }
});

test("Mono packaging rejects incomplete or corrupted pending records without replacing them",()=>{
  const previousWindow=globalThis.window;
  const store=memorySessionStorage();
  Object.defineProperty(globalThis,"window",{value:Object.assign({sessionStorage:store},store),configurable:true,writable:true});
  try {
    const {fragile,...partial}=packagingInput;
    assert.throws(()=>prepareMonoPackagingIntent(partial,ORDER),/Invalid complete/);
    assert.equal(restoreSellerCommerceIntent(),null);
    const first=prepareMonoPackagingIntent(packagingInput,ORDER);
    const key=store.key(0);
    const saved=JSON.parse(store.getItem(key));
    saved.body=JSON.stringify(partial);
    const corrupted=JSON.stringify(saved);
    store.setItem(key,corrupted);
    assert.throws(()=>restoreMonoPackagingIntent(ORDER),/invalid|not canonical/);
    assert.throws(()=>prepareMonoPackagingIntent(packagingInput,ORDER),/invalid|not canonical/);
    assert.equal(store.getItem(key),corrupted);
    assert.equal(clearSellerCommerceIntent(first.key),false);
  } finally {
    if(previousWindow===undefined)delete globalThis.window;else globalThis.window=previousWindow;
  }
});
