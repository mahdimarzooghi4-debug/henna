import { assertResponsivePanel } from "./responsive-panel-test.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";

const base = "http://127.0.0.1:3017";
const ORDER = "60000000-0000-4000-8000-000000000021";
const INCIDENT = "60000000-0000-4000-8000-000000000022";
const ITEM = "60000000-0000-4000-8000-000000000023";
const PRODUCT = "60000000-0000-4000-8000-000000000024";
const EVIDENCE = "60000000-0000-4000-8000-000000000025";
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=",
  "base64");

let web, browser, logs = "";
let orderState = "PAID", orderVersion = 1, contactAt = null, doorVisitAt = null;
let supportState = "UNDER_REVIEW", supportRefund = 0, incidentQueueUnavailable = false;
let beginDelayedShipping, releaseDelayedShipping, finishDelayedShipping;
let delayShipping = false;
const delayedStarted = new Promise(resolve => { beginDelayedShipping = resolve; });
const delayedReleased = new Promise(resolve => { releaseDelayedShipping = resolve; });
const delayedSettled = new Promise(resolve => { finishDelayedShipping = resolve; });
let intakeVersion=0,intakeAccepting=true,intakeAttempts=0,firstIntake=null;
let offerVersion = 1, notificationRead = false, ticketState = "OPEN";
let firstDecision = null, decisionAttempts = 0;
let firstSla = null, slaAttempts = 0;
let firstUnavailability = null, unavailabilityAttempts = 0;
let firstTicketReply = null, ticketReplyAttempts = 0;
let firstSellerState = null, sellerStateAttempts = 0;
let firstOfferMutation = null, offerMutationAttempts = 0;
let packagingAttempts=0, packagingRequest=null, packagingVersion=1, actorId=ORDER;
let catalogAttempts=0,catalogRequest=null,bnplAccepted=false;
const profile=()=>({id:EVIDENCE,productId:PRODUCT,version:packagingVersion,updatedAtUtc:"2026-12-11T12:00:00Z",shipmentModel:"BAG_BASED",bagCount:packagingVersion===1?2:3,loadClass:"M",estimatedWeightKg:1.25,estimatedVolumeM3:0.02,packageCount:null,fragile:null,liquid:false,keepUpright:true,temperatureClass:null});

function json(data, status = 200) {
  return { status, contentType: "application/json; charset=utf-8",
    headers: { "Cache-Control": "no-store" }, body: JSON.stringify(data) };
}
function order() {
  return {
    id: ORDER, state: orderState, refundState: "NONE",
    version: orderVersion, totalRial: 1800,
    createdAtUtc: "2026-10-05T03:00:00Z",
    items: [{ productId: PRODUCT, productName: "کالای مرورگر",
      quantity: 1, unitPriceRial: 1800, refundedQuantity: 0 }],
  };
}
function incident(state = supportState) {
  return {
    id: INCIDENT, orderId: ORDER, orderItemId: ITEM,
    type: "DAMAGED_ITEM", quantity: 1, evidenceId: EVIDENCE,
    state, reportedAtUtc: "2026-10-05T03:05:00Z",
    approvedAtUtc: state === "AWAITING_RETURN" ? "2026-10-05T03:20:00Z" : null,
    returnDueAtUtc: state === "AWAITING_RETURN" ? "2026-10-05T04:20:00Z" : null,
    firstContactAtUtc: contactAt, doorVisitAtUtc: doorVisitAt,
    collectedAtUtc: null, penaltyApplied: false,
    refundRial: state === "AWAITING_RETURN" ? supportRefund : 0,
  };
}
function offer() {
  return {
    id: EVIDENCE, productId: PRODUCT, categoryId: ITEM,
    priceRial: 1800, stock: 5, version: offerVersion, published: true,
  };
}
function settlement() {
  return {
    id: EVIDENCE, orderId: ORDER, grossRial: 1800,
    refundRial: 0, penaltyRial: 0, fixedFeeRial: 100,
    feeVersion: "fee-ci", netRial: 1700,
    state: "READY_FOR_BANK_TRANSFER",
    createdAtUtc: "2026-10-05T03:45:00Z",
  };
}
function notification() {
  return {
    id: EVIDENCE, code: "SELLER_ORDER_STATE", resourceId: ORDER,
    createdAtUtc: "2026-10-05T03:50:00Z", read: notificationRead,
  };
}
function ticket(state = ticketState) {
  return {
    id: EVIDENCE, subject: "پیگیری فروشنده", message: "نیاز به بررسی دارم",
    state, createdAtUtc: "2026-10-05T03:55:00Z",
    reply: state === "ANSWERED" ? "پاسخ پشتیبانی ثبت شد" : null,
  };
}

async function startWeb() {
  web = spawn("npm", ["run","start","--workspace","@hana/web-marketplace",
    "--","-p","3017","-H","127.0.0.1"], {
      detached: true, stdio: ["ignore","pipe","pipe"],
      env: {...process.env, NEXT_TELEMETRY_DISABLED:"1"},
    });
  web.stdout.on("data", value => logs += value);
  web.stderr.on("data", value => logs += value);
  for (let i = 0; i < 45; i++) {
    if (web.exitCode !== null) throw Error(logs);
    try { if ((await fetch(base + "/auth")).ok) return; } catch {}
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw Error(logs);
}

async function main() {
  await startWeb();
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(String(error)));

  await page.route("**/api/**", async route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;

    if(path==="/api/auth/session"&&request.method()==="GET")return route.fulfill(json({authenticated:true,accountId:actorId}));
    if(path==="/api/seller/registration"&&request.method()==="GET")return route.fulfill(json({
      status:"SUBMITTED",revision:6,completedStep:6,storeName:"فروشگاه مرورگر",ownerName:"نماینده آزمایشی",phone:"09123456789",city:"تهران",address:"نشانی آزمایشی",postalCode:"1234567890",applicantType:"LEGAL",identityStatus:"RECORDED",nationalCodeMasked:null,legalNationalId:"12345678901",legalName:"شرکت نمونه",legalRegistrationNumber:"00123",legalEconomicCode:"00123456",legalRepresentativeName:"نماینده آزمایشی",legalRepresentativePhone:"09123456789",
      businessCategoryId:PRODUCT,businessCategoryName:"مواد غذایی",businessName:"کسب‌وکار مرورگر",businessDescription:"فروش آزمایشی",businessPhone:"02112345678",offeringType:"GOOD",
      activityProvinceId:ITEM,activityProvinceName:"تهران",activityCityId:PRODUCT,activityCityName:"تهران",activityAddress:"نشانی محل فعالیت آزمایشی",activityLatitude:35,activityLongitude:51,activityHours:"۸ تا ۲۰",sellerDelivery:false,pickup:true,serviceArea:"محله آزمایشی",registrationContactName:"نماینده آزمایشی",registrationContactRole:null,backupPhone:null,websiteOrSocial:null,businessEmail:null,responseHours:"۸ تا ۲۰",documentsRequired:false,submittedAtUtc:"2026-10-05T02:00:00Z",trackingCode:"HNA-A1B2C3D4E5F60718"
    }));
    if(path==="/api/seller/commerce/mono-packaging-profiles"){
      assert.equal(request.headers()["x-hana-expected-account"],ORDER);
      if(request.method()==="GET")return route.fulfill(json([profile()]));
      packagingAttempts++;
      const current={key:request.headers()["idempotency-key"],body:request.postData()};
      assert.deepEqual(request.postDataJSON(),{productId:PRODUCT,expectedVersion:1,shipmentModel:"BAG_BASED",bagCount:3,loadClass:"M",estimatedWeightKg:1.25,fragile:null,liquid:false,keepUpright:true,packageCount:null,estimatedVolumeM3:0.02,temperatureClass:null});
      if(packagingAttempts===1){packagingRequest=current;return route.fulfill(json({message:"unknown"},503));}
      assert.deepEqual(current,packagingRequest);packagingVersion=2;return route.fulfill(json(profile()));
    }
    if (path === "/api/seller/access" && request.method() === "GET")
      return route.fulfill(json({
        sellerAccess: true, sellerPanelEnabled: true,
        trackingCode: "HNA-A1B2C3D4E5F60718",
        activatedAtUtc: "2026-10-05T02:00:00Z",
        storeName: "فروشگاه مرورگر", businessName: "کسب‌وکار مرورگر",displayName:"علی رضایی",jobTitle:"مدیر فروشگاه",
        offeringType: "GOOD",
        capabilities: { dashboard:true, orders:true, listings:true,
          serviceListings:false, inventory:true, pricing:true,
          settlements:true, reports: true },
      }));

    if(path==="/api/seller/commerce/availability"){
      assert.equal(request.headers()["x-hana-expected-account"],actorId);
      const projection=()=>({sellerId:actorId,acceptingOrders:intakeAccepting,version:intakeVersion,updatedAtUtc:intakeVersion?"2026-12-29T10:00:00Z":null});
      if(request.method()==="GET")return route.fulfill(json(projection()));
      assert.equal(actorId,ORDER);
      const current={key:request.headers()["idempotency-key"],body:request.postData()};
      intakeAttempts++;
      if(intakeAttempts===1){assert.deepEqual(request.postDataJSON(),{acceptingOrders:false,expectedVersion:0});firstIntake=current;return route.fulfill(json({},503));}
      if(intakeAttempts===2){assert.deepEqual(current,firstIntake);intakeAccepting=false;intakeVersion=1;return route.fulfill(json(projection()));}
      assert.deepEqual(request.postDataJSON(),{acceptingOrders:true,expectedVersion:1});
      intakeAccepting=true;intakeVersion=2;return route.fulfill(json(projection()));
    }
    if (path === "/api/seller/commerce/orders" && request.method() === "GET") {
      assert.equal(url.searchParams.get("page"), "1");
      return route.fulfill(json([order()]));
    }
    if (path === "/api/seller/commerce/returns" && request.method() === "GET") {
      assert.equal(url.searchParams.get("page"), "1");
      return route.fulfill(json([{
        ...incident("AWAITING_RETURN"),
        refundRial: 1800,
        approvedAtUtc: "2026-10-05T03:10:00Z",
        returnDueAtUtc: "2026-10-05T04:10:00Z",
      }]));
    }
    if (path === "/api/seller/commerce/offers" && request.method() === "GET")
      return route.fulfill(json([offer()]));
    if (path === "/api/seller/commerce/settlements" && request.method() === "GET")
      return route.fulfill(json([settlement()]));
    if(path==="/api/seller/commerce/bnpl-contracts"){
      if(request.method()==="POST"){const x=request.postDataJSON();assert.deepEqual(x,{policyId:EVIDENCE,expectedVersion:1,accepted:true});assert.equal(request.headers()["x-hana-expected-account"],actorId);bnplAccepted=true;return route.fulfill(json({sellerId:actorId,policyId:EVIDENCE,version:1,accepted:true}));}
      return route.fulfill(json({sellerId:actorId,page:1,pageSize:20,providerAvailable:false,policies:[{policyId:EVIDENCE,providerCode:"ci-bnpl",providerName:"تأمین‌کننده نمونه",version:1,rateBasisPoints:1100,approvalReference:"قرارداد نمونه",approvedAtUtc:"2026-10-05T03:00:00Z",accepted:bnplAccepted}],items:[]}));
    }
    if(path==="/api/seller/commerce/payout-batches"&&request.method()==="GET"){
      assert.equal(request.headers()["x-hana-expected-account"],actorId);
      const a={grossRial:1800,refundRial:0,penaltyRial:0,fixedFeeRial:100,netRial:1700};
      return route.fulfill(json([{...a,id:ITEM,cycleId:INCIDENT,sellerId:actorId,businessDate:"2026-10-05",cutoffUtc:"2026-10-05T20:30:00Z",preparedAtUtc:"2026-10-05T20:31:00Z",state:"AWAITING_VERIFIED_BANK_DESTINATION",lines:[{...a,settlementId:EVIDENCE,orderId:ORDER,feeVersion:"fee-ci"}]}]));
    }
    if (path === "/api/seller/commerce/report" && request.method() === "GET")
      return route.fulfill(json({
        orders:5,paid:1,preparing:1,readyForPickup:1,collected:1,
        cancelled:1,grossRial:9000,openIncidents:1,incidentRefundRial:1800,
        preparedSettlements:1,settlementGrossRial:1800,
        settlementRefundRial:0,settlementPenaltyRial:0,settlementFeeRial:100,
        settlementNetRial:1700,financeReviewRequired:0,
      }));
    if (path === "/api/seller/commerce/notifications" && request.method() === "GET")
      return route.fulfill(json([notification()]));
    if (path === "/api/seller/commerce/tickets" && request.method() === "GET")
      return route.fulfill(json([ticket()]));
    if (path === "/api/catalog/products" && url.searchParams.get("search") === "نمونه CI" &&
        request.method() === "GET") {
      const currentPage = Number(url.searchParams.get("page"));
      assert.equal(url.searchParams.get("pageSize"), "20");
      const descriptor = { id: PRODUCT, categoryId: ITEM, description: "شرح CI" };
      return route.fulfill(json({
        page: currentPage, pageSize: 20, total: 21,
        items: currentPage === 1 ? Array.from({ length: 20 }, (_, i) => ({
          ...descriptor, id: `00000000-0000-4000-8000-${String(i + 100).padStart(12, "0")}`,
          name: `خدمت ${i + 1}`, kind: "SERVICE",
        })) : [{ ...descriptor, name: "کالای صفحه دوم", kind: "GOOD" }],
      }));
    }
    if (path === "/api/catalog/products/" + PRODUCT && request.method() === "GET")
      return route.fulfill(json({
        id: PRODUCT, categoryId: ITEM, name: "کالای مرورگر",
        kind: "GOOD", description: "شرح CI",
      }));
    if(path==="/api/seller/commerce/catalog-requests"&&request.method()==="POST"){
      assert.equal(request.headers()["x-hana-expected-account"],ORDER);
      assert.ok(request.headers()["idempotency-key"]);
      const body=request.postDataJSON();
      assert.equal(body.productId,null);assert.equal(body.name,"کالای جدید آزمایشی");
      assert.equal(body.details,"برند آزمایشی");assert.match(body.photoBase64,/^\/9j\//);
      const exact={key:request.headers()["idempotency-key"],body:request.postData()};
      catalogAttempts++;
      if(catalogAttempts===1){catalogRequest=exact;return route.fulfill(json({message:"unknown outcome"},503));}
      assert.deepEqual(exact,catalogRequest);
      return route.fulfill(json({...ticket(),subject:"درخواست افزودن کالا",state:"OPEN",catalogEvidenceId:INCIDENT,catalogProductId:null}));
    }
    if (path === "/api/seller/commerce/orders/" + ORDER + "/state" &&
        request.method() === "POST") {
      assert.equal(request.headers()["x-hana-expected-account"],ORDER);
      sellerStateAttempts++;
      const current = {
        key: request.headers()["idempotency-key"],
        body: request.postData(),
      };
      assert.deepEqual(request.postDataJSON(),
        { expectedVersion: 1, state: "PREPARING" });
      assert.match(current.key,
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
      if (sellerStateAttempts === 1) {
        firstSellerState = current;
        return route.fulfill(json({ message: "unknown outcome" }, 503));
      }
      assert.deepEqual(current, firstSellerState,
        "seller retry after reload must retain exact key and body");
      if (sellerStateAttempts === 2) return route.fulfill(json({message:"temporary rate limit"},429));
      if (sellerStateAttempts === 3) return route.fulfill(json({...order(),id:INCIDENT}));
      orderState = "PREPARING";
      orderVersion = 2;
      return route.fulfill(json(order()));
    }
    if (path === "/api/seller/commerce/returns/" + INCIDENT + "/contact" &&
        request.method() === "POST") {
      assert.deepEqual(request.postDataJSON(),
        { evidenceReference: "CI-call-log" });
      contactAt = "2026-10-05T03:30:00Z";
      return route.fulfill(json({
        incident: {...incident("AWAITING_RETURN"), refundRial: 1800},
        evidence: "CI-call-log",
      }));
    }
    if (path === "/api/seller/commerce/returns/" + INCIDENT + "/visit" &&
        request.method() === "POST") {
      assert.deepEqual(request.postDataJSON(),
        { evidenceReference: "CI-door-log" });
      doorVisitAt = "2026-10-05T03:35:00Z";
      return route.fulfill(json({
        incident: {...incident("AWAITING_RETURN"), refundRial: 1800},
        evidence: "CI-door-log",
      }));
    }
    if (path === "/api/seller/commerce/offers" && request.method() === "POST") {
      assert.equal(request.headers()["x-hana-expected-account"],ORDER);
      offerMutationAttempts++;
      const body = request.postDataJSON();
      const current = {
        key: request.headers()["idempotency-key"],
        body: request.postData(),
      };
      assert.equal(body.offerId, EVIDENCE);
      assert.equal(body.productId, PRODUCT);
      assert.equal(body.expectedVersion, offerVersion);
      assert.equal(body.priceRial, 1900);
      assert.equal(body.stock, 7);
      assert.match(current.key,
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
      if (offerMutationAttempts === 1) {
        firstOfferMutation = current;
        return route.fulfill(json({ message: "unknown outcome" }, 503));
      }
      assert.deepEqual(current, firstOfferMutation,
        "business retry after reload must retain exact key and body");
      offerVersion++;
      return route.fulfill(json(offer()));
    }
    if (path === "/api/seller/commerce/notifications/" + EVIDENCE + "/read" &&
        request.method() === "POST") {
      notificationRead = true;
      return route.fulfill(json(notification()));
    }
    if (path === "/api/seller/commerce/tickets" && request.method() === "POST") {
      assert.deepEqual(request.postDataJSON(), {
        subject: "موضوع مرورگر", message: "متن تیکت مرورگر",
      });
      ticketState = "OPEN";
      return route.fulfill(json(ticket()));
    }

    if (request.method() === "GET" && path.startsWith("/api/support/commerce/orders/")) {
      const expected = path.split("/")[5];
      if (expected === EVIDENCE)
        return route.fulfill(json({ message: "denied fixture" }, 403));
      if (expected === ORDER && delayShipping) {
        beginDelayedShipping();
        await delayedReleased;
        return route.fulfill(json({
          orderId: ORDER, orderState: "PAID", shippingState: "DELIVERED",
        })).catch(() => undefined) // Input change may abort the exact request.
          .finally(finishDelayedShipping);
      }
      return route.fulfill(json({
        orderId: expected === ITEM ? ORDER : expected,
        orderState: "PAID",
        shippingState: expected === INCIDENT ? "NOT_RECORDED" :
          expected === PRODUCT ? "UNAVAILABLE" : "IN_TRANSIT",
      }));
    }
    if (path === "/api/support/commerce/incidents" && request.method() === "GET")
      return route.fulfill(incidentQueueUnavailable
        ? json({ message: "queue unavailable fixture" }, 503)
        : json([incident()]));
    if (path === "/api/support/commerce/tickets" && request.method() === "GET")
      return route.fulfill(json([ticket()]));
    if (path === "/api/support/commerce/evidence/" + EVIDENCE &&
        request.method() === "GET")
      return route.fulfill({
        status: 200, contentType: "image/png",
        headers: { "Cache-Control": "no-store" }, body: png,
      });
    if (path === "/api/support/commerce/incidents/" + INCIDENT + "/decision" &&
        request.method() === "POST") {
      decisionAttempts++;
      const current = {
        key: request.headers()["idempotency-key"],
        body: request.postData(),
      };
      if (decisionAttempts === 1) {
        firstDecision = current;
        return route.fulfill(json({ message: "unknown outcome" }, 503));
      }
      assert.deepEqual(current, firstDecision,
        "ambiguous retry must retain exact key and body");
      assert.deepEqual(request.postDataJSON(),
        { decision: "APPROVE", reason: "مدرک تصویری بررسی شد" });
      supportState = "AWAITING_RETURN";
      supportRefund = 1800;
      return route.fulfill(json({
        incident: incident(),
        reason: "مدرک تصویری بررسی شد",
      }));
    }
    if (path === "/api/support/commerce/returns/" + INCIDENT +
        "/unavailability" && request.method() === "POST") {
      unavailabilityAttempts++;
      const current = {
        key: request.headers()["idempotency-key"],
        body: request.postData(),
      };
      assert.deepEqual(request.postDataJSON(), {
        reason: "تماس و مراجعه مستند بررسی شد",
      });
      assert.match(current.key,
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
      if (unavailabilityAttempts === 1) {
        firstUnavailability = current;
        return route.fulfill(json({ message: "unknown outcome" }, 503));
      }
      assert.deepEqual(current, firstUnavailability,
        "support unavailability retry after reload must retain exact key and body");
      supportState = "CUSTOMER_UNAVAILABLE_VERIFIED";
      return route.fulfill(json({
        incident: incident(),
        reason: "تماس و مراجعه مستند بررسی شد",
      }));
    }
    if (path === "/api/support/commerce/tickets/" + EVIDENCE + "/reply" &&
        request.method() === "POST") {
      ticketReplyAttempts++;
      const current = {
        key: request.headers()["idempotency-key"],
        body: request.postData(),
      };
      assert.deepEqual(request.postDataJSON(), {
        reply: "پاسخ پشتیبانی ثبت شد",
      });
      assert.match(current.key,
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
      if (ticketReplyAttempts === 1) {
        firstTicketReply = current;
        return route.fulfill(json({ message: "unknown outcome" }, 503));
      }
      assert.deepEqual(current, firstTicketReply,
        "support ticket retry after reload must retain exact key and body");
      ticketState = "ANSWERED";
      return route.fulfill(json(ticket()));
    }
    if (path === "/api/support/commerce/return-sla" &&
        request.method() === "POST") {
      slaAttempts++;
      const current = {
        key: request.headers()["idempotency-key"],
        body: request.postData(),
      };
      assert.deepEqual(request.postDataJSON(), {});
      assert.match(current.key,
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
      if (slaAttempts === 1) {
        firstSla = current;
        return route.fulfill(json({ message: "unknown outcome" }, 503));
      }
      assert.deepEqual(current, firstSla,
        "support SLA retry after reload must retain exact key and body");
      return route.fulfill(json({ assessed: 1 }));
    }

    throw Error("Unexpected API request: " + request.method() + " " + path);
  });

  await page.goto(base + "/seller");
  const sellerNav = page.getByRole("navigation",{name:"ناوبری پنل فروشنده"});
  await page.locator(".seller-panel__person").getByText("علی رضایی",{exact:true}).waitFor();await page.locator(".seller-panel__person").getByText("مدیر فروشگاه",{exact:true}).waitFor();
  await sellerNav.waitFor();
  assert.equal(await sellerNav.locator('[aria-current="location"]').count(),1);
  assert.equal(await sellerNav.locator('[aria-current="location"]').evaluate(el=>getComputedStyle(el).backgroundColor),"rgb(248, 233, 227)");
  assert.equal(await sellerNav.locator(".seller-panel__nav-icon").first().evaluate(el=>getComputedStyle(el).backgroundColor),"rgb(181, 82, 59)");
  assert.equal(await sellerNav.getByRole("link",{name:"سفارش‌ها",exact:true}).getAttribute("href"),"#seller-orders");
  assert.equal(await sellerNav.getByRole("link",{name:"گزارش‌ها",exact:true}).getAttribute("href"),"#seller-reports");
  // Every direct link must work from a fresh authenticated page, without the
  // legacy dashboard's manual activation buttons or another menu choice.
  for(const [hash, heading] of [["seller-orders","سفارش‌های فروشگاه"],["seller-reports","گزارش عملیاتی فروشگاه"],["seller-inventory","موجودی کالاها"],["seller-pricing","قیمت‌گذاری کالاها"]]){
    await page.goto(base+"/seller#"+hash);
    await page.reload();
    await page.locator("#"+hash).waitFor();
    if(hash==="seller-orders")await page.getByText("کالای مرورگر",{exact:true}).waitFor();
    else await page.getByRole("heading",{name:heading,exact:true}).waitFor();
  }
  await page.goto(base+"/seller");
  await page.reload();
  await page.getByRole("heading", {
    name: "پیشخوان مدیریت کسب‌وکار",
  }).waitFor();
  await page.getByRole("button", {
    name: "بارگیری عملیات",
    exact: true,
  }).click();
  await page.getByText("کالای مرورگر", { exact: true }).waitFor();
  await page.getByRole("button", { name: "شروع آماده‌سازی" }).click();
  await page.getByText("نتیجه این درخواست هنوز قطعی نیست.", {
    exact: false,
  }).waitFor();
  actorId=ITEM;await page.reload();
  await page.getByRole("button",{name:"تکرار امن درخواست قبلی",exact:true}).click();
  await page.getByText("حساب فروشنده تغییر کرده؛", {exact:false}).waitFor();
  assert.equal(sellerStateAttempts,1,"different account must not replay");
  actorId=ORDER;
  await page.reload();
  await page.getByRole("heading", {
    name: "پیشخوان مدیریت کسب‌وکار",
  }).waitFor();
  await page.getByRole("button", {
    name: "تکرار امن درخواست قبلی",
  }).waitFor();
  await page.getByRole("button", {
    name: "تکرار امن درخواست قبلی",
  }).click();
  await page.getByText("سرور موقتاً درخواست را نپذیرفت.", {exact:false}).waitFor();
  assert.equal(sellerStateAttempts,2);
  await page.reload();
  const sellerRetry=page.getByRole("button",{name:"تکرار امن درخواست قبلی",exact:true});
  await sellerRetry.waitFor();
  assert.equal(sellerStateAttempts,2,"reload never sends a seller command");
  await sellerRetry.click();
  await page.getByText("نتیجه این درخواست هنوز قطعی نیست.",{exact:false}).waitFor();
  assert.equal(sellerStateAttempts,3);
  assert.equal(await page.getByRole("button",{name:"اعلام آماده دریافت"}).count(),0);
  await sellerRetry.click();
  await page.getByText("در حال آماده‌سازی", { exact: true }).first().waitFor();
  await page.getByRole("button", { name: "اعلام آماده دریافت" }).waitFor();
  assert.equal(sellerStateAttempts, 4);

  const reference = page.getByPlaceholder(
    "مثلاً شماره ثبت داخلی یا یادداشت قابل پیگیری");
  await reference.fill("CI-call-log");
  await page.getByRole("button", { name: "ثبت تماس اول" }).click();
  await page.getByRole("button", { name: "ثبت مراجعه حضوری" }).waitFor();
  await assertResponsivePanel(page);
  await reference.fill("CI-door-log");
  await page.getByRole("button", { name: "ثبت مراجعه حضوری" }).click();

  await page.getByRole("button", {
    name: "بارگیری عملیات تکمیلی",
  }).click();
  await page.getByRole("heading", { name: "گزارش عملیاتی فروشگاه" }).waitFor();
  await page.getByText("۹۰۰ تومان", { exact: true }).waitFor();
  await page.getByText("آماده انتقال بانکی", { exact: true }).waitFor();
  await page.getByText("این وضعیت داخلی حناست؛ «آماده انتقال» به معنی واریز بانکی نیست.", {
    exact: true,
  }).waitFor();
  const visualViewport = page.viewportSize();
  await page.setViewportSize({width:1440,height:1000});
  mkdirSync("artifacts/seller-web-pages",{recursive:true});
  for(const [label, target] of [
    ["سفارش‌ها", "seller-orders"], ["کالاها و خدمات","seller-offers"],
    ["موجودی و دسترس‌پذیری","seller-inventory"], ["قیمت‌گذاری","seller-pricing"],
    ["تسویه‌حساب‌ها","seller-settlements"], ["گزارش‌ها","seller-reports"],
    ["اعلان‌ها","seller-notifications"], ["پشتیبانی","seller-support"],
    ["اطلاعات کسب‌وکار","seller-profile"], ["محدوده فعالیت","seller-activity"],
    ["داشبورد","seller-dashboard"],
  ]) {
    await sellerNav.getByRole("link",{name:label,exact:true}).click();
    await page.waitForURL(base+"/seller#"+target);
    await page.locator("#"+target).waitFor();
    assert.ok(await page.locator("#"+target).isVisible());
    assert.equal(await sellerNav.locator('[aria-current="location"]').innerText(),label);
    if(target==="seller-inventory"||target==="seller-pricing"){
      const card=page.locator("#"+target).locator(".seller-offer-card").first();
      await card.waitFor();
      assert.equal(await card.getByLabel("قیمت، تومان").isDisabled(),target==="seller-inventory");
      assert.equal(await card.getByLabel("موجودی").isDisabled(),target==="seller-pricing");
      assert.equal(await page.locator("#"+target).getByLabel("جست‌وجوی کالای منتشرشده").count(),0);
    }
    if(target==="seller-settlements"){
      const daily=page.locator("[aria-label=\"تسویه تجمیعی روزانه\"]");
      await daily.getByText("در انتظار اتصال و تأیید بانکی",{exact:true}).waitFor();
      await daily.getByText("ریز فاکتورهای این تسویه",{exact:true}).click();
      await daily.getByRole("link",{name:"مشاهده فاکتور سفارش"}).waitFor();
      await daily.getByText("۶۰۰۰۰۰۰۰",{exact:true}).waitFor();
      assert.equal(await daily.getByRole("link",{name:"مشاهده فاکتور سفارش"}).getAttribute("href"),"/seller/orders/"+ORDER+"/invoice");
      const bnpl=page.locator("[aria-label=\"کارمزد خرید اقساطی\"]");await bnpl.getByRole("button",{name:"تأیید شرایط و نرخ قرارداد"}).click();await bnpl.getByText("این نسخه قرارداد تأیید شده است.",{exact:true}).waitFor();await page.screenshot({path:"artifacts/seller-web-pages/seller-bnpl-contracts.png",fullPage:true,animations:"disabled"});
    }
    if(target==="seller-support")await page.getByRole("navigation",{name:"صفحه‌بندی تیکت‌ها"}).waitFor();
    if(target==="seller-notifications")await page.getByRole("navigation",{name:"صفحه‌بندی اعلان‌ها"}).waitFor();
    await page.evaluate(()=>document.fonts.ready);
    await page.screenshot({path:`artifacts/seller-web-pages/${target}.png`,animations:"disabled",fullPage:false});
  }
  if(visualViewport)await page.setViewportSize(visualViewport);
  await page.locator("#seller-profile").getByText("00123456",{exact:true}).waitFor();
  const goods = page.locator("#seller-offers");
  const picker = goods.getByLabel("جست‌وجوی کالای منتشرشده");
  await picker.fill("نمونه CI");
  await goods.getByRole("button", { name: "جست‌وجو", exact: true }).click();
  await goods.getByText("در این صفحه نتیجه‌ای برای کالا نیست.", { exact: true }).waitFor();
  await goods.getByRole("button", { name: "صفحه بعد کاتالوگ" }).click();
  await goods.getByRole("button", { name: /کالای صفحه دوم/ }).click();
  await goods.getByRole("button", { name: "ثبت پیشنهاد", exact: true }).waitFor();
  await assertResponsivePanel(page);
  await picker.fill("جست‌وجوی تازه");
  assert.equal(await goods.getByRole("button", { name: "ثبت پیشنهاد", exact: true }).count(), 0);

  const offerCard = goods.locator(".seller-offer-card").first();
  await offerCard.getByLabel("قیمت، تومان").fill("۱۹۰");
  await offerCard.getByLabel("موجودی").fill("");
  await offerCard.getByRole("button", { name: "ذخیره" }).click();
  await page.getByText("قیمت یا موجودی معتبر نیست.", { exact: true }).waitFor();
  assert.equal(offerMutationAttempts, 0, "blank stock must not submit a zero-stock update");

  offerVersion++;
  await goods.getByRole("button", { name: "تازه‌سازی پیشنهادها" }).click();
  const useServer = offerCard.getByRole("button", {
    name: "نسخهٔ تازهٔ سرور را جایگزین کن",
  });
  await useServer.waitFor();
  assert.equal(await offerCard.getByRole("button", { name: "ذخیره" }).isDisabled(), true);
  assert.equal(offerMutationAttempts, 0, "new server version must not silently promote an old draft");
  await useServer.click();
  assert.equal(await offerCard.getByLabel("موجودی").inputValue(), "۵");

  await offerCard.getByLabel("قیمت، تومان").fill("۱۹۰");
  await offerCard.getByLabel("موجودی").fill("۷");
  await offerCard.getByRole("button", { name: "ذخیره" }).click();
  await page.getByText("نتیجه درخواست هنوز قطعی نیست.", {
    exact: false,
  }).waitFor();
  await page.reload();
  await page.getByRole("heading", {
    name: "پیشخوان مدیریت کسب‌وکار",
  }).waitFor();
  await page.getByRole("button", {
    name: "تکرار امن درخواست تکمیلی قبلی",
  }).waitFor();
  await page.getByRole("button", {
    name: "تکرار امن درخواست تکمیلی قبلی",
  }).click();
  await page.getByText("درخواست قبلی با همان کلید و بدنه با موفقیت تأیید شد.", {
    exact: true,
  }).waitFor();
  assert.equal(offerMutationAttempts, 2);
  // New catalog image is a bounded private proposal, not a public offer. Exercise
  // the real file picker and JPEG conversion, then retry the identical request.
  await goods.getByRole("button",{name:"کالای موردنظر در کتابخانه نیست؟ درخواست افزودن کالا"}).click();
  const catalogForm=goods.locator("form").filter({hasText:"پیشنهاد کالای جدید برای کاتالوگ حنا"});
  await catalogForm.getByLabel("نام دقیق کالا").fill("کالای جدید آزمایشی");
  await catalogForm.getByLabel("توضیحات (برند، بارکد یا مشخصات روی بسته)").fill("برند آزمایشی");
  await catalogForm.getByLabel("عکس واقعی کالا").setInputFiles({name:"fixture.png",mimeType:"image/png",buffer:png});
  await catalogForm.getByText("تصویر برای ارسال آماده است.").waitFor();
  mkdirSync("artifacts",{recursive:true});
  await catalogForm.screenshot({path:"artifacts/seller-catalog-review-form.png",animations:"disabled"});
  await catalogForm.getByRole("button",{name:"ارسال برای بررسی"}).click();
  await page.getByRole("button",{name:"تکرار امن درخواست تکمیلی قبلی"}).waitFor();
  assert.equal(catalogAttempts,1);
  await page.reload();
  await page.getByRole("button",{name:"تکرار امن درخواست تکمیلی قبلی"}).click();
  await page.getByText("درخواست قبلی با همان کلید و بدنه با موفقیت تأیید شد.",{exact:true}).waitFor();
  assert.equal(catalogAttempts,2);
  assert.equal(offerMutationAttempts,2,"catalog proposal cannot create a store offer");

  await page.getByRole("button", { name: "علامت خوانده" }).click();
  await page.getByText("خوانده‌شده", { exact: true }).waitFor();
  await page.getByLabel("موضوع").fill("موضوع مرورگر");
  await page.getByLabel("متن درخواست").fill("متن تیکت مرورگر");
  await page.getByRole("button", { name: "ثبت تیکت" }).click();
  await page.getByText("تیکت پشتیبانی ثبت شد.", { exact: true }).waitFor();

  const packaging=page.getByRole("region",{name:"مشخصات بسته‌بندی کالا"});
  await packaging.getByRole("button",{name:"بارگیری کالاهای بسته‌بندی"}).click();
  await packaging.getByLabel("شناسه کالا از فهرست کالاهای منتشرشده").selectOption(PRODUCT);
  await packaging.getByLabel("تعداد کیسه برای هر واحد (الزامی)").waitFor();
  assert.equal(await packaging.getByLabel("وزن تقریبی (کیلوگرم)").inputValue(),"1.25");
  assert.equal(await packaging.getByLabel("مایع",{exact:true}).inputValue(),"false");
  assert.equal(await packaging.getByLabel("شکستنی",{exact:true}).inputValue(),"");
  await packaging.getByLabel("تعداد کیسه برای هر واحد (الزامی)").fill("3");
  await packaging.getByRole("button",{name:"ذخیره مشخصات"}).click();
  await packaging.getByRole("button",{name:"تکرار امن درخواست بسته‌بندی"}).waitFor();
  await packaging.getByText("اگر نتیجه نامعلوم است فقط همان درخواست را تکرار کنید.",{exact:false}).waitFor();
  assert.equal(packagingAttempts,1);
  actorId=ITEM;await page.reload();
  await packaging.getByRole("alert").waitFor();
  assert.equal(await packaging.getByRole("button",{name:"تکرار امن درخواست بسته‌بندی"}).count(),0);
  assert.equal(packagingAttempts,1);
  actorId=ORDER;await page.reload();
  await packaging.getByRole("button",{name:"تکرار امن درخواست بسته‌بندی"}).click();
  await packaging.getByText("مشخصات بسته‌بندی ذخیره شد.",{exact:true}).waitFor();
  assert.equal(packagingAttempts,2);
  assert.equal(await packaging.getByLabel("تعداد کیسه برای هر واحد (الزامی)").inputValue(),"3");
  mkdirSync("artifacts/mono-seller-packaging",{recursive:true});
  await page.evaluate(()=>document.fonts.ready);
  await assertResponsivePanel(page);
  for(const width of [1440,390]){
    await page.setViewportSize({width,height:1000});
    assert.equal(await packaging.evaluate(n=>n.scrollWidth<=n.clientWidth+1),true);
    await packaging.screenshot({path:"artifacts/mono-seller-packaging/"+width+".png",animations:"disabled"});
  }
  await page.setViewportSize({width:1440,height:1000});

  // Actual seller dashboard accepts a durable pause and resume, while existing
  // order area and listings remain accessible. First request is ambiguous.
  await page.goto(base+"/seller");await page.reload();
  const intake=page.getByRole("region",{name:"پذیرش سفارش جدید"});
  const pause=intake.getByRole("button",{name:"توقف موقت سفارش‌های جدید"});
  await pause.waitFor();
  page.once("dialog",dialog=>dialog.dismiss());await pause.click();
  assert.equal(intakeAttempts,0);
  page.once("dialog",dialog=>dialog.accept());await pause.click();
  await page.getByText("نتیجه درخواست هنوز قطعی نیست.",{exact:false}).waitFor();
  await page.reload();
  const intakeRetry=page.getByRole("button",{name:"تکرار امن درخواست تکمیلی قبلی"});
  await intakeRetry.click();
  await intake.getByText("پذیرش موقتاً متوقف است",{exact:true}).waitFor();
  assert.equal(intakeAttempts,2);
  await sellerNav.getByRole("link",{name:"سفارش‌ها",exact:true}).click();
  await page.locator("#seller-orders").getByText("کالای مرورگر",{exact:true}).waitFor();
  await sellerNav.getByRole("link",{name:"داشبورد",exact:true}).click();
  page.once("dialog",dialog=>dialog.accept());
  await intake.getByRole("button",{name:"از سرگیری پذیرش سفارش‌ها"}).click();
  await intake.getByText("در حال پذیرش",{exact:true}).waitFor();
  assert.equal(intakeAttempts,3);

  await page.goto(base + "/support");
  await page.getByRole("heading", {
    name: "بررسی گزارش آسیب و کسری",
  }).waitFor();
  const shipping = page.getByRole("region", {name: "پیگیری ارسال سفارش"});
  const shippingId = shipping.getByLabel("شناسهٔ سفارش حنا");
  const checkShipping = async (id, message) => {
    await shippingId.fill(id);
    await shipping.getByRole("button", {name: "استعلام وضعیت ارسال"}).click();
    await shipping.getByText(message, {exact: false}).waitFor();
  };
  // The phone lookup stays available even if reports fail, with no report data
  // or shipping status exposed until a separately authorized exact read.
  incidentQueueUnavailable = true;
  await page.reload();
  await page.getByText("پاسخ سرور تأیید نشد", {exact: false}).first().waitFor();
  assert.equal(await page.getByRole("button", {name: "پیگیری ارسال این سفارش"}).count(), 0);
  assert.equal(await shipping.getByRole("status").count(), 0);
  await checkShipping(EVIDENCE, "مجوز مشاهدهٔ وضعیت ارسال را ندارید");
  assert.equal(await shipping.getByText("وضعیت ارسال:", { exact: false }).count(), 0);
  await checkShipping(ORDER, "مرسوله در مسیر است");

  incidentQueueUnavailable = false;
  await page.reload();
  await page.getByRole("button", {name: "پیگیری ارسال این سفارش"}).click();
  await shipping.getByText("مرسوله در مسیر است", {exact: false}).waitFor();
  assert.equal(await shippingId.inputValue(), ORDER);
  assert.equal(await shipping.getByRole("heading").evaluate(el => el === document.activeElement), true);

  delayShipping = true;
  await shippingId.fill(ORDER);
  await shipping.getByRole("button", {name: "استعلام وضعیت ارسال"}).click();
  await delayedStarted;
  await checkShipping(INCIDENT, "سابقهٔ اتصال به مرسولهٔ مونو ثبت نشده است");
  releaseDelayedShipping();
  await delayedSettled;
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
  await shipping.getByText(INCIDENT).waitFor();
  assert.equal(await shipping.getByText("مونو تحویل مرسوله را ثبت کرده است", {exact: false}).count(), 0);
  await checkShipping(INCIDENT, "سابقهٔ اتصال به مرسولهٔ مونو ثبت نشده است");
  await checkShipping(PRODUCT, "مونو در دسترس نیست یا پاسخ آن قابل تأیید نیست");
  await checkShipping(ITEM, "وضعیت ارسال تأیید نشد");
  assert.equal(await shipping.getByText("مرسوله در مسیر است").count(), 0);
  await page.getByRole("button", {
    name: "ارزیابی SLA مرجوعی",
  }).click();
  await page.getByText("نتیجه ارزیابی SLA هنوز قطعی نیست.", {
    exact: false,
  }).waitFor();
  await page.reload();
  await page.getByRole("heading", {
    name: "بررسی گزارش آسیب و کسری",
  }).waitFor();
  await page.getByRole("button", {
    name: "تکرار امن ارزیابی SLA",
  }).click();
  await page.getByText("SLA مرجوعی ارزیابی شد؛ ۱ پروندهٔ معوق", {
    exact: false,
  }).waitFor();
  assert.equal(slaAttempts, 2);
  const evidence = page.getByAltText("تصویر خصوصی پیوست گزارش خریدار");
  await evidence.waitFor();
  await evidence.evaluate(image => new Promise((resolve, reject) => {
    if (image.complete && image.naturalWidth > 0) return resolve(true);
    image.addEventListener("load", () => resolve(true), { once: true });
    image.addEventListener("error", () => reject(new Error("evidence failed")),
      { once: true });
  }));
  const reason = page.getByPlaceholder(
    "دلیل مستند تأیید یا رد را وارد کنید.");
  await reason.fill("مدرک تصویری بررسی شد");
  await page.getByRole("button", { name: "تأیید گزارش" }).click();
  await page.getByText("نتیجه تصمیم هنوز قطعی نیست.", {
    exact: false,
  }).waitFor();
  assert.equal(await reason.isDisabled(), true);
  assert.equal(await page.getByRole("button", { name: "رد گزارش" })
    .isDisabled(), true);

  await page.reload();
  await page.getByRole("heading", {
    name: "بررسی گزارش آسیب و کسری",
  }).waitFor();
  const restoredReason = page.getByPlaceholder(
    "دلیل مستند تأیید یا رد را وارد کنید.");
  await restoredReason.waitFor();
  assert.equal(await restoredReason.inputValue(), "مدرک تصویری بررسی شد");
  assert.equal(await restoredReason.isDisabled(), true);
  await page.getByRole("button", {
    name: "تکرار امن همان تأیید",
  }).click();
  await page.getByText("آخرین پاسخ واقعی سرور", { exact: true }).waitFor();
  await page.getByText("تأیید و در انتظار مرجوعی", {
    exact: true,
  }).first().waitFor();
  const unavailableReason = page.getByPlaceholder(
    "نتیجه بررسی تماس، مراجعه و شواهد را ثبت کنید.");
  await unavailableReason.fill("تماس و مراجعه مستند بررسی شد");
  await page.getByRole("button", {
    name: "تأیید عدم حضور خریدار",
  }).click();
  await page.getByText("نتیجه ثبت عدم حضور هنوز قطعی نیست.", {
    exact: false,
  }).waitFor();

  await page.reload();
  await page.getByRole("heading", {
    name: "بررسی گزارش آسیب و کسری",
  }).waitFor();
  const restoredUnavailableReason = page.getByPlaceholder(
    "نتیجه بررسی تماس، مراجعه و شواهد را ثبت کنید.");
  await restoredUnavailableReason.waitFor();
  assert.equal(await restoredUnavailableReason.inputValue(),
    "تماس و مراجعه مستند بررسی شد");
  assert.equal(await restoredUnavailableReason.isDisabled(), true);
  await page.getByRole("button", {
    name: "تکرار امن همان تأیید",
  }).click();
  await page.getByText("عدم حضور خریدار تأیید شده", {
    exact: true,
  }).first().waitFor();
  assert.equal(unavailabilityAttempts, 2);

  const supportReply = page.getByLabel("پاسخ پشتیبانی");
  await supportReply.fill("پاسخ پشتیبانی ثبت شد");
  await page.getByRole("button", { name: "ثبت پاسخ" }).click();
  await page.getByText("نتیجه پاسخ هنوز قطعی نیست.", {
    exact: false,
  }).waitFor();

  await page.reload();
  await page.getByRole("heading", {
    name: "بررسی گزارش آسیب و کسری",
  }).waitFor();
  const restoredSupportReply = page.getByLabel("پاسخ پشتیبانی");
  await restoredSupportReply.waitFor();
  assert.equal(await restoredSupportReply.inputValue(),
    "پاسخ پشتیبانی ثبت شد");
  assert.equal(await restoredSupportReply.isDisabled(), true);
  await page.getByRole("button", { name: "تکرار امن همان پاسخ" }).click();
  await page.getByText("پاسخ ثبت‌شده", { exact: true }).waitFor();
  assert.equal(ticketReplyAttempts, 2);

  assert.equal(decisionAttempts, 2);
  assert.deepEqual(pageErrors, []);

  await context.close();
  console.log("Chromium staff commerce: seller operations plus support incident/return/SLA/ticket lifecycle OK");
}

try { await main(); } finally {
  if (browser) await browser.close();
  if (web?.pid) { try { process.kill(-web.pid, "SIGTERM"); } catch {} }
}
