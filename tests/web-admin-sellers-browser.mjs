import { assertResponsivePanel } from "./responsive-panel-test.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chromium } from "playwright";
import { parseAdminSellerDetail } from "../apps/web-marketplace/lib/admin-sellers.ts";

const base = "http://127.0.0.1:3018";
const OTHER = "60000000-0000-4000-8000-000000000042";
const ID = "60000000-0000-4000-8000-000000000041";
let web, browser, logs = "";
let revision = 7, reviewStatus = "UNDER_REVIEW", activatedAtUtc = null;
let sellerSuspended = false, suspendedAtUtc = null, suspensionReason = null;
let reviewAttempts = 0, firstReview = null, detailReads = 0;
let holdOther = false, finishOther, otherStarted;
const waitOtherStarted = new Promise(resolve => { otherStarted = resolve; });

function json(data, status = 200) {
  return {
    status,
    contentType: "application/json; charset=utf-8",
    headers: { "Cache-Control": "no-store" },
    body: JSON.stringify(data),
  };
}
function listItem() {
  return {
    id: ID,
    storeName: "فروشگاه مرورگر",
    businessName: "کسب‌وکار مرورگر",
    applicantType: "NATURAL",
    identityStatus: "VERIFIED",
    offeringType: "GOOD",
    revision,
    trackingCode: "HNA-A1B2C3D4E5F60718",
    reviewStatus,
    reviewedAtUtc: reviewStatus === "UNDER_REVIEW"
      ? null : "2026-10-05T03:20:00Z",
    activatedAtUtc,
    submittedAtUtc: "2026-10-05T03:00:00Z",
  };
}
function detail() {
  return {
    ...listItem(),
    applicationId: ID,
    ownerName: "مالک مرورگر",
    nationalCodeMasked: "******1234",
    legalNationalId: null,
    legalName: null,
    legalRepresentativeName: null,
    legalRepresentativePhoneMasked: null,
    businessDescription: "شرح کسب‌وکار مرورگر",
    businessPhone: "02112345678",
    activityAddress: "نشانی فعالیت مرورگر",
    activityLatitude: null,
    activityLongitude: null,
    activityHours: "شنبه تا پنجشنبه",
    sellerDelivery: false,
    pickup: true,
    serviceArea: "شهر مرورگر",
    registrationContactName: "تماس مرورگر",
    registrationContactRole: "مالک",
    backupPhoneMasked: null,
    websiteOrSocial: null,
    businessEmail: null,
    responseHours: "۹ تا ۱۸",
    phoneMasked: "0912*******",
    city: "شهر مرورگر",
    address: "نشانی مرورگر",
    postalCode: "1234567890",
    reviewReason: reviewStatus === "UNDER_REVIEW" ? null : "بررسی مستند مرورگر",
    sellerSuspended,
    suspendedAtUtc,
    suspensionReason,
  };
}

async function main() {
  web = spawn("npm", ["run","start","--workspace","@hana/web-marketplace",
    "--","-p","3018","-H","127.0.0.1"], {
      detached: true,
      stdio: ["ignore","pipe","pipe"],
      env: {...process.env, NEXT_TELEMETRY_DISABLED:"1"},
    });
  web.stdout.on("data", value => logs += value);
  web.stderr.on("data", value => logs += value);
  for (let i = 0; i < 45; i++) {
    if (web.exitCode !== null) throw Error(logs);
    try { if ((await fetch(base + "/auth")).ok) break; } catch {}
    await new Promise(resolve => setTimeout(resolve, 500));
  }

  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(String(error)));

  let oversightRole="admin",oversightCaseState="PENDING",oversightCreated=false;
  const SUPPORT_ID="60000000-0000-4000-8000-000000000051",MANAGER_ID="60000000-0000-4000-8000-000000000052",CASE_ID="60000000-0000-4000-8000-000000000053";
  await page.route("**/api/admin/workforce/**",async route=>{
    const path=new URL(route.request().url()).pathname.split("/").at(-1);
    if(path==="capabilities")return route.fulfill(json({accountId:oversightRole==="manager"?MANAGER_ID:SUPPORT_ID,admin:oversightRole==="admin",support:oversightRole==="support"||oversightRole==="admin",operations:oversightRole==="manager"||oversightRole==="admin",finance:oversightRole==="admin",operationsManager:oversightRole==="manager"}));
    if(path==="seller-oversight-stores")return route.fulfill(json({page:1,pageSize:20,items:[{sellerId:ID,name:"فروشگاه مرورگر",holdState:"CLEAR",holdVersion:0,acceptingOrders:true,sellerPaused:false,openCases:oversightCreated?1:0,reason:null}],summary:{accepting:1,needsReview:oversightCreated?1:0,stopped:0}}));
    if(path==="seller-oversight-cases")return route.fulfill(json({page:1,pageSize:20,items:oversightCreated?[{caseId:CASE_ID,sellerId:ID,sellerName:"فروشگاه مرورگر",category:"LOW_RATING",incidentId:null,reason:"CI review",evidenceReference:"CI evidence",state:oversightCaseState,version:oversightCaseState==="PENDING"?1:2,createdAtUtc:"2026-12-30T12:00:00Z",createdByName:"پشتیبان نمونه",decidedByName:oversightCaseState==="PENDING"?null:"مدیر عملیات",decisionReason:oversightCaseState==="PENDING"?null:"CI decision",decidedAtUtc:oversightCaseState==="PENDING"?null:"2026-12-30T12:30:00Z",holdState:"CLEAR",holdVersion:0,incidentState:null,orderId:null,returnDueAtUtc:null,replacementOfferedAtUtc:null,refundRial:null,mayDecide:oversightRole==="manager"&&oversightCaseState==="PENDING"}]:[]}));
    if(path==="create-seller-oversight"){assert.equal(route.request().headers()["x-hana-expected-actor"],SUPPORT_ID);assert.equal(route.request().postDataJSON().category,"LOW_RATING");oversightCreated=true;return route.fulfill(json({caseId:CASE_ID,sellerId:ID,state:"PENDING",version:1}));}
    if(path==="decide-seller-oversight"){assert.equal(route.request().headers()["x-hana-expected-actor"],MANAGER_ID);assert.equal(route.request().postDataJSON().decision,"WARNING");oversightCaseState="WARNING";return route.fulfill(json({caseId:CASE_ID,sellerId:ID,state:"WARNING",version:2}));}
    throw Error("Unexpected workforce route "+path);
  });
  await page.route(/\/api\/admin\/seller-applications(?:\/[^?]*)?(?:\?.*)?$/, async route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;

    if (path === "/api/admin/seller-applications" &&
        request.method() === "GET") {
      assert.equal(url.searchParams.get("page"), "1");
      return route.fulfill(json({ items: [listItem(), {...listItem(), id:OTHER, businessName:"کسب‌وکار دوم"}], total: 2 }));
    }
    if (path === "/api/admin/seller-applications/" + OTHER &&
        request.method() === "GET") {
      if (holdOther) {
        const delayed = new Promise(resolve => { finishOther = resolve; });
        otherStarted();
        await delayed;
      }
      try {
        return await route.fulfill(json({...detail(), id:OTHER, applicationId:OTHER,
          ownerName:"مالک دوم", businessName:"کسب‌وکار دوم"}));
      } catch (error) {
        if (!holdOther) throw error;
        // Switching away can cancel this pending request before fulfillment.
      }
    }

    if (path === "/api/admin/seller-applications/" + ID &&
        request.method() === "GET") {
      detailReads++;
      return route.fulfill(json(detail()));
    }

    if (path === "/api/admin/seller-applications/" + ID + "/review" &&
        request.method() === "POST") {
      reviewAttempts++;
      const current = {
        key: request.headers()["idempotency-key"],
        body: request.postData(),
      };
      if (reviewAttempts === 1) {
        firstReview = current;
        return route.fulfill(json({ message: "unknown outcome" }, 503));
      }
      assert.deepEqual(current, firstReview,
        "review retry must preserve exact key and body");
      assert.deepEqual(request.postDataJSON(), {
        revision: 7,
        decision: "APPROVED",
        reason: "بررسی مستند مرورگر",
      });
      revision = 8;
      reviewStatus = "APPROVED";
      return route.fulfill(json({
        id: ID,
        revision,
        reviewStatus,
        reviewReason: "بررسی مستند مرورگر",
        reviewedAtUtc: "2026-10-05T03:20:00Z",
        activatedAtUtc: null,
        sellerActivated: false,
      }));
    }

    if (path === "/api/admin/seller-applications/" + ID + "/activate" &&
        request.method() === "POST") {
      assert.deepEqual(request.postDataJSON(), { revision: 8 });
      assert.match(request.headers()["idempotency-key"],
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
      revision = 9;
      activatedAtUtc = "2026-10-05T03:30:00Z";
      return route.fulfill(json({
        id: ID,
        revision,
        reviewStatus,
        reviewReason: "بررسی مستند مرورگر",
        activatedAtUtc,
        sellerRoleGranted: true,
        sellerAccessEnabled: true,
        sellerPanelEnabled: true,
      }));
    }

    if (path === "/api/admin/seller-applications/" + ID + "/suspend" &&
        request.method() === "POST") {
      assert.deepEqual(request.postDataJSON(), {
        revision: 9,
        reason: "تعلیق انطباق مرورگر",
      });
      revision = 10;
      sellerSuspended = true;
      suspendedAtUtc = "2026-10-05T03:40:00Z";
      suspensionReason = "تعلیق انطباق مرورگر";
      return route.fulfill(json({
        id: ID, revision, reviewStatus,
        reviewReason: "بررسی مستند مرورگر", activatedAtUtc,
        sellerActivated: true, sellerSuspended,
        suspendedAtUtc, suspensionReason,
        sellerRoleGranted: false, sellerAccessEnabled: false,
        sellerPanelEnabled: false,
      }));
    }

    if (path === "/api/admin/seller-applications/" + ID + "/restore" &&
        request.method() === "POST") {
      assert.deepEqual(request.postDataJSON(), { revision: 10 });
      revision = 11;
      sellerSuspended = false;
      suspendedAtUtc = null;
      suspensionReason = null;
      return route.fulfill(json({
        id: ID, revision, reviewStatus,
        reviewReason: "بررسی مستند مرورگر", activatedAtUtc,
        sellerActivated: true, sellerSuspended,
        suspendedAtUtc, suspensionReason,
        sellerRoleGranted: true, sellerAccessEnabled: true,
        sellerPanelEnabled: true,
      }));
    }

    throw Error("Unexpected admin seller request: " +
      request.method() + " " + request.url());
  });

  assert.ok(parseAdminSellerDetail(detail(), ID),
    "browser detail fixture must satisfy the production DTO before rendering");

  await page.goto(base + "/admin/sellers");
  await page.getByRole("heading", {
    name: "بررسی و فعال‌سازی فروشندگان",
  }).waitFor();
  holdOther = true;
  await page.locator(`[data-application-id="${OTHER}"]`).click();
  await waitOtherStarted;
  await page.locator(`[data-application-id="${ID}"]`).click();
  await page.locator(".admin-sellers__facts")
    .getByText("مالک مرورگر", { exact: true }).waitFor();
  await assertResponsivePanel(page);
  finishOther();
  await page.waitForTimeout(100);
  assert.equal(await page.getByText("مالک دوم",{exact:true}).count(),0);
  assert.ok(detailReads >= 1,
    "selected application must request detail before rendering.");
  await page.getByPlaceholder(
    "نتیجه بررسی هویت و اطلاعات کسب‌وکار را ثبت کنید.").waitFor();

  const reason = page.getByPlaceholder(
    "نتیجه بررسی هویت و اطلاعات کسب‌وکار را ثبت کنید.");
  await reason.fill("بررسی مستند مرورگر");
  await page.getByRole("button", { name: "تأیید پرونده" }).click();
  await page.getByText("نتیجه این عملیات هنوز قطعی نیست", {
    exact: false,
  }).waitFor();
  assert.equal(await reason.isDisabled(), true);
  assert.equal(await page.getByRole("button", {
    name: "نیاز به اطلاعات",
  }).isDisabled(), true);

  await page.reload();
  await page.getByRole("heading", {
    name: "بررسی و فعال‌سازی فروشندگان",
  }).waitFor();
  const restoredReason = page.getByPlaceholder(
    "نتیجه بررسی هویت و اطلاعات کسب‌وکار را ثبت کنید.");
  await restoredReason.waitFor();
  assert.equal(await restoredReason.inputValue(), "بررسی مستند مرورگر");
  assert.equal(await restoredReason.isDisabled(), true);
  await page.getByRole("button", {
    name: "تکرار امن عملیات فروشنده قبلی",
  }).click();

  await page.getByRole("button", {
    name: "فعال‌سازی فروشنده",
  }).waitFor();
  await page.getByRole("button", {
    name: "فعال‌سازی فروشنده",
  }).click();
  await page.getByText("فروشنده فعال است", { exact: true }).waitFor();

  const suspension = page.getByPlaceholder(
    "دلیل عملیاتی یا انطباقی تعلیق را ثبت کنید.");
  await suspension.fill("تعلیق انطباق مرورگر");
  await page.getByRole("button", { name: "تعلیق فروشنده" }).click();
  await page.getByText("دسترسی فروشنده معلق است", { exact: true }).waitFor();
  await page.getByText("تعلیق انطباق مرورگر", { exact: false }).waitFor();
  await page.getByRole("button", {
    name: "بازگردانی دسترسی فروشنده",
  }).click();
  await page.getByText("فروشنده فعال است", { exact: true }).waitFor();

  await page.getByRole("tab",{name:"فروشگاه‌ها",exact:true}).click();await page.getByRole("heading",{name:"فروشگاه‌های حنا"}).waitFor();await page.getByRole("button",{name:"مشاهده",exact:true}).click();assert.equal(await page.getByRole("button",{name:"ثبت برای بررسی عملیات"}).count(),0);
  oversightRole="support";await page.reload();await page.getByRole("button",{name:"مشاهده",exact:true}).click();await page.getByLabel("مرجع مستند").fill("CI evidence");await page.getByLabel("دلیل",{exact:true}).fill("CI review");await page.getByRole("button",{name:"ثبت برای بررسی عملیات"}).click();await page.getByText("نتیجه ثبت شد.",{exact:true}).waitFor();
  oversightRole="manager";await page.reload();await page.getByRole("tab",{name:"نظارت و تخلفات",exact:true}).click();await page.getByRole("button",{name:"بررسی پرونده"}).click();await page.getByLabel("دلیل تصمیم عملیات").fill("CI decision");await page.getByRole("button",{name:"ثبت اخطار"}).click();await page.getByText("نتیجه ثبت شد.",{exact:true}).waitFor();
    assert.equal(reviewAttempts, 2);
  assert.deepEqual(pageErrors, []);

  await context.close();
  console.log("Admin seller browser: frozen review retry, activation, suspension and restore OK");
}

try { await main(); } finally {
  if (browser) await browser.close();
  if (web?.pid) { try { process.kill(-web.pid, "SIGTERM"); } catch {} }
}
