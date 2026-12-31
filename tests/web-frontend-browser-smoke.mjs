/**
 * Frontend 009 — REAL Chromium interaction test for Figma-approved
 * buyer login and seller step one, against the production Next build.
 *
 * All identities, OTP challenges, locations and drafts below are CI-only
 * in-memory browser-route doubles. They are NEVER shipped or seeded into
 * Hana's production services. Existing separate smoke tests exercise the
 * real Next BFF against isolated HTTPS upstreams and real PostgreSQL.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";

const base = "http://127.0.0.1:3006";
const phone = "09123456789";
const challengeId = "6b2bc828-cf5d-4af7-a026-a653739d8509";
const provinceId = "4ef06bf5-32f3-4b10-a41e-5bd69f6bb442";
const cityId = "fbf47579-71b4-4b85-996c-842ac497fb12";
const businessCategoryId = "7f4b4df8-69c1-4c11-8eef-0d8e2ae6a851";
const province = { id: provinceId, name: "استان مرورگر CI", slug: "ci-province" };
const city = { id: cityId, provinceId,
  name: "شهر مرورگر CI", slug: "ci-city" };

let web;
let browser;
let webLogs = "";
let signedIn = false;
let draft = null;
let writes = 0;
let provinceReads = 0;
let cityReads = 0;
let apiRequests = 0;
let firstFinalSubmit = null;
let finalSubmitAttempts = 0;

function json(data, status = 200) {
  return { status, contentType: "application/json; charset=utf-8",
    headers: { "Cache-Control": "no-store" }, body: JSON.stringify(data) };
}
const tilePng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=",
  "base64");
let sellerMapTileReads = 0;

async function fakeApi(route) {
  const req = route.request();
  const url = new URL(req.url());
  const path = url.pathname;
  apiRequests++;
  if (path === "/api/auth/session" && req.method() === "GET")
    return route.fulfill(json(
      signedIn ? { authenticated: true, accountId: cityId } : {},
      signedIn ? 200 : 401));
  if (path === "/api/auth/otp/request" && req.method() === "POST") {
    const body = req.postDataJSON();
    assert.deepEqual(body, { phone });
    return route.fulfill(json({ challengeId }, 202));
  }
  if (path === "/api/auth/otp/verify" && req.method() === "POST") {
    const body = req.postDataJSON();
    assert.deepEqual(body, { phone, challengeId, code: "123456" });
    signedIn = true;
    return route.fulfill(json({ authenticated: true, accountId: cityId }));
  }
  if (path === "/api/seller/registration" && req.method() === "GET")
    return route.fulfill(json(
      signedIn ? draft ?? {} : {},
      !signedIn ? 401 : draft ? 200 : 404));
  if (path === "/api/seller/registration" && req.method() === "PUT") {
    assert.ok(signedIn, "anonymous form must never PUT seller PII");
    writes++;
    const body = req.postDataJSON();
    assert.equal(body.phone, phone);
    if ((draft?.revision ?? 0) !== body.revision)
      return route.fulfill(json({ message: "stale" }, 409));
    draft = {
      ...body,
      revision: body.revision + 1,
      status: "DRAFT",
      applicantType: draft?.applicantType ?? null,
      completedStep: draft?.completedStep ?? 1,
    };
    return route.fulfill(json({
      status: "DRAFT", revision: draft.revision,
    }));
  }
  if (path === "/api/seller/registration/applicant-type" &&
    req.method() === "PUT") {
    assert.ok(signedIn, "anonymous form must never save applicant type");
    const body = req.postDataJSON();
    if (draft?.revision !== body.revision)
      return route.fulfill(json({ message: "stale" }, 409));
    assert.ok(body.applicantType === "NATURAL" ||
      body.applicantType === "LEGAL");
    draft = {
      ...draft,
      applicantType: body.applicantType,
      completedStep: 2,
      revision: draft.revision + 1,
    };
    return route.fulfill(json({
      status: "DRAFT",
      revision: draft.revision,
      applicantType: draft.applicantType,
      completedStep: 2,
    }));
  }
  if (path === "/api/seller/registration/identity/natural" &&
    req.method() === "POST") {
    assert.ok(signedIn, "anonymous form must never verify seller identity");
    const body = req.postDataJSON();
    assert.deepEqual(body, {
      nationalCode: "0084575948",
      revision: draft?.revision,
    });
    assert.equal(draft?.applicantType, "NATURAL");
    assert.equal(draft?.completedStep, 2);
    draft = {
      ...draft,
      identityStatus: "VERIFIED",
      nationalCodeMasked: "******5948",
      completedStep: 3,
      revision: draft.revision + 1,
    };
    return route.fulfill(json({
      status: "DRAFT",
      revision: draft.revision,
      identityStatus: "VERIFIED",
      nationalCodeMasked: "******5948",
      completedStep: 3,
    }));
  }
  if (path === "/api/seller/registration/business-categories" &&
    req.method() === "GET") {
    assert.ok(signedIn);
    return route.fulfill(json({
      configured: true,
      items: [{ id: businessCategoryId, name: "دسته‌بندی مرورگر CI" }],
    }));
  }
  if (path === "/api/seller/registration/business-information" &&
    req.method() === "PUT") {
    assert.ok(signedIn);
    const body = req.postDataJSON();
    assert.equal(body.categoryId, businessCategoryId);
    assert.equal(body.businessName, "کسب‌وکار مرورگر");
    assert.equal(body.description, "ارائه کالا و خدمات محلی در مرورگر CI");
    assert.equal(body.businessPhone, "02112345678");
    assert.equal(body.offeringType, "BOTH");
    assert.equal(body.revision, draft?.revision);
    assert.equal(draft?.completedStep, 3);
    draft = {
      ...draft,
      businessCategoryId,
      businessCategoryName: "دسته‌بندی مرورگر CI",
      businessName: body.businessName,
      businessDescription: body.description,
      businessPhone: body.businessPhone,
      offeringType: body.offeringType,
      completedStep: 4,
      revision: draft.revision + 1,
    };
    return route.fulfill(json({
      status: "DRAFT",
      revision: draft.revision,
      completedStep: 4,
      category: { id: businessCategoryId, name: "دسته‌بندی مرورگر CI" },
      businessName: draft.businessName,
      description: draft.businessDescription,
      businessPhone: draft.businessPhone,
      offeringType: draft.offeringType,
    }));
  }
  if (path === "/api/seller/registration/activity-area" &&
    req.method() === "PUT") {
    assert.ok(signedIn, "anonymous form must never save activity area");
    const body = req.postDataJSON();
    assert.equal(body.provinceId, provinceId);
    assert.equal(body.cityId, cityId);
    assert.equal(body.address, "خیابان آزادی، پلاک ۱۲");
    assert.equal(body.activityHours, "شنبه تا پنجشنبه، ۸ تا ۲۲");
    assert.equal(body.sellerDelivery, true);
    assert.equal(body.pickup, true);
    assert.equal(body.serviceArea, "کل شهر");
    assert.equal(body.revision, draft?.revision);
    assert.equal(typeof body.latitude, "number");
    assert.equal(typeof body.longitude, "number");
    assert.ok(body.latitude >= -90 && body.latitude <= 90);
    assert.ok(body.longitude >= -180 && body.longitude <= 180);
    assert.equal(draft?.completedStep, 4);
    draft = {
      ...draft,
      activityProvinceId: provinceId,
      activityProvinceName: province.name,
      activityCityId: cityId,
      activityCityName: city.name,
      activityAddress: body.address,
      activityLatitude: body.latitude,
      activityLongitude: body.longitude,
      activityHours: body.activityHours,
      sellerDelivery: body.sellerDelivery,
      pickup: body.pickup,
      serviceArea: body.serviceArea,
      completedStep: 5,
      revision: draft.revision + 1,
    };
    return route.fulfill(json({
      status: "DRAFT",
      revision: draft.revision,
      completedStep: 5,
      province: { id: provinceId, name: province.name },
      city: { id: cityId, name: city.name },
      address: draft.activityAddress,
      latitude: draft.activityLatitude,
      longitude: draft.activityLongitude,
      activityHours: draft.activityHours,
      sellerDelivery: true,
      pickup: true,
      serviceArea: draft.serviceArea,
    }));
  }
  if (path === "/api/seller/registration/additional-information" &&
    req.method() === "PUT") {
    assert.ok(signedIn, "anonymous form must never save additional information");
    const body = req.postDataJSON();
    assert.deepEqual(body, {
      contactName: "مسئول پنجره دوم",
      contactRole: "مدیر فروش",
      backupPhone: "09123456780",
      websiteOrSocial: "instagram.com/hana-browser-ci",
      businessEmail: "browser@example.com",
      responseHours: "شنبه تا پنجشنبه، ۸ تا ۲۲",
      revision: draft?.revision,
    });
    assert.equal(draft?.completedStep, 5);
    draft = {
      ...draft,
      registrationContactName: body.contactName,
      registrationContactRole: body.contactRole,
      backupPhone: body.backupPhone,
      websiteOrSocial: body.websiteOrSocial,
      businessEmail: body.businessEmail,
      responseHours: body.responseHours,
      documentsRequired: false,
      completedStep: 6,
      revision: draft.revision + 1,
    };
    return route.fulfill(json({
      status: "DRAFT",
      revision: draft.revision,
      completedStep: 6,
      contactName: draft.registrationContactName,
      contactRole: draft.registrationContactRole,
      backupPhone: draft.backupPhone,
      websiteOrSocial: draft.websiteOrSocial,
      businessEmail: draft.businessEmail,
      responseHours: draft.responseHours,
      documentsRequired: false,
    }));
  }
  if (path === "/api/seller/registration" && req.method() === "POST") {
    assert.ok(signedIn, "anonymous form must never submit seller registration");
    finalSubmitAttempts++;
    const body = req.postDataJSON();
    const current = { body: req.postData() };
    assert.equal(body.revision, draft?.revision);
    assert.equal(body.confirmed, true);
    assert.match(body.idempotencyKey,
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    if (finalSubmitAttempts === 1) {
      firstFinalSubmit = current;
      return route.fulfill(json({ message: "unknown outcome" }, 503));
    }
    assert.deepEqual(current, firstFinalSubmit,
      "final seller submit after reload must retain exact body and idempotency key");
    draft = {
      ...draft,
      status: "SUBMITTED",
      revision: draft.revision + 1,
      submittedAtUtc: "2026-09-25T12:30:00Z",
      accuracyConfirmedAtUtc: "2026-09-25T12:30:00Z",
      trackingCode: "HNA-A1B2C3D4E5F60718",
      reviewStatus: "UNDER_REVIEW",
      reviewReason: null,
      reviewedAtUtc: null,
    };
    return route.fulfill(json({
      status: "SUBMITTED",
      revision: draft.revision,
      submittedAtUtc: draft.submittedAtUtc,
      accuracyConfirmedAtUtc: draft.accuracyConfirmedAtUtc,
      trackingCode: draft.trackingCode,
    }));
  }
  if (path === "/api/seller/registration/status" &&
    req.method() === "GET") {
    assert.ok(signedIn);
    assert.equal(draft?.status, "SUBMITTED");
    return route.fulfill(json({
      trackingCode: draft.trackingCode,
      overallStatus: draft.reviewStatus ?? "UNDER_REVIEW",
      applicantType: draft.applicantType,
      identityStatus: draft.identityStatus,
      submittedAtUtc: draft.submittedAtUtc,
      accuracyConfirmedAtUtc: draft.accuracyConfirmedAtUtc,
      reviewReason: draft.reviewReason ?? null,
      reviewedAtUtc: draft.reviewedAtUtc ?? null,
      activatedAtUtc: draft.activatedAtUtc ?? null,
      sellerAccessEnabled: Boolean(draft.activatedAtUtc),
      sellerPanelEnabled: Boolean(draft.activatedAtUtc),
      steps: [
        { key: "IDENTITY", status: "COMPLETED" },
        { key: "BUSINESS", status: "COMPLETED" },
        { key: "ACTIVITY", status: "COMPLETED" },
        { key: "ADDITIONAL", status: "COMPLETED" },
        { key: "REVIEW", status: draft.reviewStatus ?? "UNDER_REVIEW" },
      ],
    }));
  }
  if(path==="/api/seller/commerce/availability"&&req.method()==="GET"){
    assert.equal(req.headers()["x-hana-expected-account"],cityId);
    if(!signedIn||!draft?.activatedAtUtc||draft.reviewStatus!=="APPROVED")return route.fulfill(json({},403));
    return route.fulfill(json({sellerId:cityId,acceptingOrders:true,version:0,updatedAtUtc:null}));
  }
  if (path === "/api/seller/commerce/report" && req.method() === "GET") {
    assert.equal(req.headers()["x-hana-expected-account"], cityId);
    if (!signedIn || !draft?.activatedAtUtc || draft.reviewStatus !== "APPROVED") return route.fulfill(json({},403));
    return route.fulfill(json({orders:0,paid:0,preparing:0,readyForPickup:0,collected:0,cancelled:0,grossRial:0,openIncidents:0,incidentRefundRial:0,preparedSettlements:0,settlementGrossRial:0,settlementRefundRial:0,settlementPenaltyRial:0,settlementFeeRial:0,settlementNetRial:0,financeReviewRequired:0}));
  }
  if (path === "/api/seller/access" && req.method() === "GET") {
    if (!signedIn)
      return route.fulfill(json({
        message: "برای ورود به پنل فروشنده ابتدا وارد شوید.",
      }, 401));
    if (!draft?.activatedAtUtc || draft.reviewStatus !== "APPROVED")
      return route.fulfill(json({
        message: "دسترسی فروشندگی برای این حساب فعال نیست.",
      }, 403));
    return route.fulfill(json({
      sellerAccess: true,
      sellerPanelEnabled: true,
      trackingCode: draft.trackingCode,
      activatedAtUtc: draft.activatedAtUtc,
      storeName: draft.storeName,
      businessName: draft.businessName,
      offeringType: draft.offeringType,
      activityProvinceId: draft.activityProvinceId,
      activityCityId: draft.activityCityId,
      capabilities: {
        dashboard: true,
        orders: true,
        listings: true,
        serviceListings: false,
        inventory: true,
        pricing: true,
        settlements: true,
        reports: true,
      },
    }));
  }
  if (path === "/api/geography/provinces" && req.method() === "GET") {
    provinceReads++;
    return route.fulfill(json({ items: [province] }));
  }
  if (path === "/api/geography/cities" && req.method() === "GET") {
    assert.equal(url.searchParams.get("provinceId"), provinceId);
    assert.equal([...url.searchParams].length, 1);
    cityReads++;
    return route.fulfill(json({ items: [city] }));
  }
  throw Error("Unexpected browser API request: " + req.method() + " " +
    url.pathname);
}

async function startWeb() {
  web = spawn("npm", ["run", "start", "--workspace",
    "@hana/web-marketplace", "--", "-p", "3006", "-H", "127.0.0.1"],
  { detached: true, stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" } });
  web.stdout.on("data", b => { webLogs += b.toString(); });
  web.stderr.on("data", b => { webLogs += b.toString(); });

  for (let n = 0; n < 45; n++) {
    if (web.exitCode !== null)
      throw Error("Next exited before ready: " + webLogs);
    try {
      if ((await fetch(base + "/seller/register", {
        signal: AbortSignal.timeout(1000),
      })).ok) return;
    } catch { /* wait */ }
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  throw Error("Next never started: " + webLogs);
}

async function main() {
  await startWeb();
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1365, height: 900 },
    locale: "fa-IR",
  });
  await context.route("https://tile.openstreetmap.org/**", route => {
    sellerMapTileReads++;
    return route.fulfill({
      status: 200, contentType: "image/png", body: tilePng,
    });
  });
  await context.route("**/api/**", fakeApi);
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const pageErrors = [];
  page.on("pageerror", err => { pageErrors.push(err.message); });

  // Buyer footer → real seller OTP login, not a preview or account-free registration.
  // A single failed public image must recover once; a failed alternate slide
  // must never replace the current visible slide with a blank image.
  const networkPage = await context.newPage();
  let initialAttempts = 0;
  let retryAttempts = 0;
  let speculativeRoutes = 0;
  networkPage.on("request", request => {
    const headers = request.headers();
    if (headers["next-router-prefetch"] || headers["purpose"] === "prefetch") speculativeRoutes++;
  });
  await networkPage.route(/\/landing\/optimized\/category-bread-[a-f0-9]+\.webp(?:\?.*)?$/, route => {
    if (new URL(route.request().url()).searchParams.get("retry") === "1") {
      retryAttempts++;
      return route.continue();
    }
    initialAttempts++;
    return route.abort("failed");
  });
  await networkPage.route("**/landing/optimized/hero-slide-2-*.webp*", route => route.abort("failed"));
  await networkPage.goto(base + "/");
  const bread = networkPage.locator('img[src*="category-bread-"]');
  await bread.scrollIntoViewIfNeeded();
  try {
    await networkPage.waitForFunction(() => {
      const image = document.querySelector('img[src*="category-bread-"]');
      return image?.complete && image.naturalWidth > 0 && image.src.includes("retry=1");
    });
  } catch (error) {
    console.error("LANDING_IMAGE_RECOVERY", {initialAttempts, retryAttempts,
      image: await bread.evaluate(image => ({src:image.src,currentSrc:image.currentSrc,complete:image.complete,width:image.naturalWidth}))});
    throw error;
  }
  assert.ok(initialAttempts >= 1, "fault injection must actually fail the original request");
  assert.equal(retryAttempts, 1, "retry a failed same-origin image only once");
  const first = networkPage.getByRole("button", {name:"رفتن به اسلاید 1"});
  await first.click();
  await networkPage.waitForFunction(() => document.querySelector('img[alt*="اسلاید اول"]')?.naturalWidth > 0);
  await networkPage.getByRole("button", {name:"رفتن به اسلاید 2"}).click();
  await networkPage.waitForTimeout(400);
  assert.equal(await first.getAttribute("aria-current"), "true");
  assert.ok(await networkPage.locator('img[alt*="اسلاید اول"]').evaluate(img => img.complete && img.naturalWidth > 0));
  assert.equal(speculativeRoutes, 0, "landing should not compete with images by prefetching navigation routes");
  await networkPage.close();

  await page.goto(base + "/");
  for (const width of [320, 390, 768, 1365]) {
    await page.setViewportSize({ width, height: 900 });
    const logos = page.locator('img[src="/hana-logo.png"]');
    assert.equal(await logos.count(), 2);
    for (const logo of await logos.all()) {
      await logo.scrollIntoViewIfNeeded();
      await logo.evaluate((image) => image.decode());
      const sizing = await logo.evaluate((image) => {
        const { width, height, left, right } = image.getBoundingClientRect();
        return { width, height, left, right, naturalWidth: image.naturalWidth, naturalHeight: image.naturalHeight };
      });
      assert.equal(sizing.naturalWidth / sizing.naturalHeight, 2.5);
      assert.ok(sizing.width > 0 && sizing.width * 2 <= sizing.naturalWidth + 1);
      assert.ok(Math.abs(sizing.width / sizing.height - 2.5) < 0.02);
      assert.ok(sizing.left >= 0 && sizing.right <= width + 1);
    }
    assert.equal(await page.locator("html").getAttribute("dir"), "rtl");
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  const sellerPanelLink = page.getByRole("link", {
    name: "پنل پذیرندگان", exact: true,
  });
  assert.equal(await sellerPanelLink.getAttribute("href"), "/seller/login");
  await sellerPanelLink.click();
  await page.waitForURL("**/seller/login");
  await page.getByRole("heading", { name: "ورود به پنل پذیرندگان" }).waitFor();
  await page.locator("#auth-phone").waitFor();
  assert.equal(await page.getByRole("link", {
    name: "ثبت‌نام پذیرنده جدید",
  }).getAttribute("href"), "/seller/register");
  assert.equal(writes, 0);

  await page.goto(base + "/seller");
  await page.waitForURL("**/seller/login");
  await page.getByRole("heading", { name: "ورود به پنل پذیرندگان" }).waitFor();
  assert.equal(await page.locator(".seller-panel-denied").count(), 0);
  assert.equal(writes, 0);

  // Signed-out seller must redirect to the EXACT approved web auth flow;
  // it cannot edit a draft, guess revision zero or invent an authenticated UI.
  await page.goto(base + "/seller/register");
  await page.getByText("برای ذخیره پیش‌نویس ابتدا").waitFor();
  assert.equal(await page.locator("#store-name").isDisabled(), true);
  assert.equal(writes, 0);
  await page.getByRole("link", { name: "وارد حساب حنا شوید" }).click();
  await page.waitForURL("**/auth?returnTo=%2Fseller%2Fregister");
  await page.locator("#auth-phone").fill("۰۹۱۲۳۴۵۶۷۸۹");
  await page.getByRole("button", { name: "دریافت کد تأیید" }).click();
  await page.locator("#auth-code").fill("۱۲۳۴۵۶");
  await page.getByRole("button", { name: "تأیید کد و ورود" }).click();
  await page.waitForURL("**/seller/register");
  await page.locator("#store-name").waitFor({ state: "visible" });
  await page.locator("#store-name").waitFor({ state: "attached" });
  await page.waitForFunction(() =>
    !document.querySelector("#store-name")?.hasAttribute("disabled"));
  assert.equal(writes, 0);

  // Real form DOM: all six errors simultaneously, with accessible input
  // associations, and focus moved to the first invalid field.
  await page.getByRole("button", { name: "ثبت اطلاعات و ادامه" }).click();
  for (const field of [
    "store-name", "owner-name", "seller-phone", "city",
    "store-address", "postal-code",
  ]) {
    assert.equal(await page.locator("#" + field)
      .getAttribute("aria-invalid"), "true", field);
    assert.equal(await page.locator("#" + field + "-error")
      .count(), 1, field);
    assert.match(await page.locator("#" + field)
      .getAttribute("aria-describedby"), new RegExp(field + "-error"));
  }
  assert.equal(await page.locator(":focus").getAttribute("id"),
    "store-name");
  assert.equal(writes, 0, "invalid form must not submit a PUT");

  await page.locator("#store-name").fill("فروشگاه مرورگر");
  await page.locator("#owner-name").fill("مسئول مرورگر");
  await page.locator("#seller-phone").fill(phone);
  await page.locator("#store-address").fill("نشانی مرورگر");
  await page.locator("#postal-code").fill("۱۲۳۴۵۶۷۸۹۰");

  // Real public reference is lazy, explicit and does NOT auto-save.
  assert.equal(provinceReads, 0);
  await page.getByRole("button", {
    name: "راهنمای اختیاری استان و شهر",
  }).click();
  await page.getByLabel("استان مرجع").selectOption(provinceId);
  await page.getByLabel("شهر مرجع").selectOption(cityId);
  assert.equal(provinceReads, 1);
  assert.equal(cityReads, 1);
  assert.equal(writes, 0);
  await page.getByRole("button", {
    name: "نوشتن شهر و استان در فرم",
  }).click();
  assert.equal(await page.locator("#city").inputValue(),
    "شهر مرورگر CI، استان مرورگر CI");
  assert.equal(writes, 0);
  assert.equal(await page.locator(".seller-unsaved-note").count(), 1);
  await page.getByRole("button", { name: "ثبت اطلاعات و ادامه" }).click();
  await page.getByText("اطلاعات اولیه به‌عنوان پیش‌نویس ذخیره شد", {
    exact: false,
  }).waitFor();
  assert.equal(writes, 1);
  assert.equal(draft.revision, 1);
  assert.equal(draft.postalCode, "1234567890");
  assert.equal(draft.city, "شهر مرورگر CI، استان مرورگر CI");
  assert.equal(await page.locator(".seller-unsaved-note").count(), 0);

  // Real concurrent Chromium tabs share a CI-only revisioned seller draft.
  // Tab B edits a different field AND the same city field. Tab A must be
  // able to retain independent edits while explicitly deciding city conflict.
  const otherTab = await context.newPage();
  otherTab.setDefaultTimeout(10000);
  otherTab.on("pageerror", err => { pageErrors.push(err.message); });
  await otherTab.goto(base + "/seller/register");
  await otherTab.waitForFunction(() =>
    document.querySelector("#store-name")?.value === "فروشگاه مرورگر");
  await page.locator("#store-name").fill("فروشگاه پنجره اول");
  await page.locator("#city").fill("شهر پنجره اول");
  await otherTab.locator("#owner-name").fill("مسئول پنجره دوم");
  await otherTab.locator("#city").fill("شهر پنجره دوم");
  await otherTab.getByRole("button", {
    name: "ذخیره تغییرات پیش‌نویس",
  }).click();
  await otherTab.getByText("اطلاعات اولیه به‌عنوان پیش‌نویس ذخیره شد",
    { exact: false }).waitFor();
  assert.equal(draft.revision, 2);
  await page.getByRole("button", {
    name: "ذخیره تغییرات پیش‌نویس",
  }).click();
  await page.getByRole("heading", {
    name: "تعارض نسخهٔ پیش‌نویس",
  }).waitFor();
  assert.equal(await page.locator("#store-name").isDisabled(), true);
  assert.equal(await page.getByRole("button", {
    name: "ترکیب انتخاب‌های هر فیلد در فرم",
  }).isDisabled(), true);
  assert.equal(await page.getByText("برای ترکیب فیلدها باید", {
    exact: false,
  }).count(), 1);

  await page.getByRole("group", {
    name: /انتخاب نسخه برای شهر \/ منطقه/,
  }).getByRole("radio", { name: "متن این پنجره" }).check();
  await page.getByRole("button", {
    name: "ترکیب انتخاب‌های هر فیلد در فرم",
  }).click();
  assert.equal(writes, 3, "reconciliation must not auto-POST a draft");
  assert.equal(await page.locator("#store-name").inputValue(),
    "فروشگاه پنجره اول");
  assert.equal(await page.locator("#owner-name").inputValue(),
    "مسئول پنجره دوم");
  assert.equal(await page.locator("#city").inputValue(),
    "شهر پنجره اول");
  await page.getByRole("button", {
    name: "ذخیره تغییرات پیش‌نویس",
  }).click();
  await page.getByText("اطلاعات اولیه به‌عنوان پیش‌نویس ذخیره شد",
    { exact: false }).waitFor();
  assert.equal(draft.revision, 3);
  assert.equal(draft.storeName, "فروشگاه پنجره اول");
  assert.equal(draft.ownerName, "مسئول پنجره دوم");
  assert.equal(draft.city, "شهر پنجره اول");

  // A normal Next link must ask before losing text. Declining stays put.
  await page.locator("#store-address").fill("نشانی ذخیره نشده");
  assert.equal(await page.locator(".seller-unsaved-note").count(), 1);
  let confirmCount = 0;
  page.once("dialog", async dialog => {
    assert.equal(dialog.type(), "confirm");
    confirmCount++;
    await dialog.dismiss();
  });
  await page.getByRole("link", {
    name: "ورود / ثبت‌نام", exact: true,
  }).click();
  assert.equal(confirmCount, 1);
  assert.equal(new URL(page.url()).pathname, "/seller/register");
  assert.equal(await page.locator("#store-address").inputValue(),
    "نشانی ذخیره نشده");

  // Refresh the clean tab after the concurrent save so submission and
  // applicant type use the exact latest revision.
  await otherTab.reload();
  await otherTab.waitForFunction(() =>
    document.querySelector("#store-name")?.value === "فروشگاه پنجره اول");
  await otherTab.getByRole("button", {
    name: /شخص حقیقی/,
  }).click();
  await otherTab.getByText("نوع متقاضی «شخص حقیقی» ذخیره شد", {
    exact: false,
  }).waitFor();
  assert.equal(draft.applicantType, "NATURAL");
  assert.equal(draft.completedStep, 2);
  assert.equal(draft.revision, 4);
  assert.equal(await otherTab.getByText(
    "انتخاب ذخیره‌شده: شخص حقیقی", { exact: false }).count(), 1);
  assert.equal(await otherTab.getByRole("button", {
    name: "ثبت درخواست برای بررسی",
  }).count(), 0);

  await otherTab.getByRole("heading", {
    name: "احراز هویت شخص حقیقی",
  }).waitFor();
  await otherTab.locator("#seller-national-code").fill("۰۰۱۲۳۴۵۶۷۸");
  await otherTab.getByRole("button", { name: "استعلام و ادامه" }).click();
  await otherTab.getByText("فرمت کد ملی صحیح نیست.").waitFor();
  assert.equal(draft.revision, 4);
  assert.equal(draft.completedStep, 2);

  await otherTab.locator("#seller-national-code").fill("۰۰۸۴۵۷۵۹۴۸");
  await otherTab.getByRole("button", { name: "استعلام و ادامه" }).click();
  await otherTab.getByText("اطلاعات هویتی تأیید شد.", {
    exact: true,
  }).waitFor();
  assert.equal(draft.identityStatus, "VERIFIED");
  assert.equal(draft.completedStep, 3);
  assert.equal(draft.revision, 5);
  assert.equal(await otherTab.locator("#store-name").isDisabled(), true);
  assert.equal(await otherTab.getByRole("button", {
    name: "ثبت درخواست برای بررسی",
  }).count(), 0);

  await otherTab.reload();
  await otherTab.getByText("******5948").waitFor();
  await otherTab.getByText("مرحله بعد «اطلاعات کسب‌وکار» است.").waitFor();

  const categorySelect = otherTab.getByLabel("دسته‌بندی کسب‌وکار");
  await categorySelect.waitFor();
  await categorySelect.selectOption(businessCategoryId);
  await otherTab.locator("#seller-business-name")
    .fill("کسب‌وکار مرورگر");
  await otherTab.locator("#seller-business-description")
    .fill("ارائه کالا و خدمات محلی در مرورگر CI");
  await otherTab.locator("#seller-business-phone")
    .fill("۰۲۱۱۲۳۴۵۶۷۸");
  await otherTab.getByRole("button", {
    name: "کالا و خدمت", exact: true,
  }).click();

  await otherTab.getByRole("button", {
    name: "ذخیره و ادامه", exact: true,
  }).click();
  await otherTab.getByText("اطلاعات کسب‌وکار ذخیره شد.", {
    exact: true,
  }).waitFor();
  assert.equal(draft.businessCategoryId, businessCategoryId);
  assert.equal(draft.businessPhone, "02112345678");
  assert.equal(draft.offeringType, "BOTH");
  assert.equal(draft.completedStep, 4);
  assert.equal(draft.revision, 6);
  await otherTab.locator(".seller-business__completed").getByText("دسته‌بندی مرورگر CI", { exact: true }).waitFor();
  await otherTab.getByText("مرحله بعد «محدوده فعالیت» است.").waitFor();
  assert.equal(await otherTab.getByRole("button", {
    name: "ثبت درخواست برای بررسی",
  }).count(), 0);

  const activityProvince = otherTab.locator("#seller-activity-province");
  await activityProvince.waitFor();
  await activityProvince.selectOption(provinceId);
  await otherTab.locator("#seller-activity-city").selectOption(cityId);
  await otherTab.locator("#seller-activity-address")
    .fill("خیابان آزادی، پلاک ۱۲");
  await otherTab.locator("#seller-activity-hours")
    .fill("شنبه تا پنجشنبه، ۸ تا ۲۲");
  await otherTab.getByLabel("ارسال توسط فروشنده").check();
  await otherTab.getByLabel("تحویل حضوری").check();
  await otherTab.locator("#seller-service-area").fill("کل شهر");
  await otherTab.getByRole("button", {
    name: "باز کردن نقشه",
  }).click();
  const activityMap = otherTab.getByRole("application", {
    name: "انتخاب موقعیت محل فعالیت فروشنده روی نقشه",
  });
  await activityMap.waitFor();
  const activityMapBox = await activityMap.boundingBox();
  assert.ok(activityMapBox);
  await otherTab.mouse.click(
    activityMapBox.x + activityMapBox.width * 0.64,
    activityMapBox.y + activityMapBox.height * 0.46,
  );
  await otherTab.getByText("مختصات انتخاب‌شده:", {
    exact: false,
  }).waitFor();
  assert.ok(sellerMapTileReads > 0);

  await otherTab.getByRole("button", {
    name: "ذخیره و ادامه", exact: true,
  }).last().click();
  await otherTab.getByText("محدوده فعالیت ذخیره شد.", {
    exact: true,
  }).waitFor();
  assert.equal(draft.completedStep, 5);
  assert.equal(draft.revision, 7);
  assert.equal(draft.activityProvinceId, provinceId);
  assert.equal(draft.activityCityId, cityId);
  assert.equal(typeof draft.activityLatitude, "number");
  assert.equal(typeof draft.activityLongitude, "number");
  assert.ok(Math.abs(draft.activityLatitude) <= 90);
  assert.ok(Math.abs(draft.activityLongitude) <= 180);
  assert.equal(draft.sellerDelivery, true);
  assert.equal(draft.pickup, true);
  await otherTab.getByText("مرحله بعد «اطلاعات تکمیلی» است.").waitFor();
  assert.equal(await otherTab.getByRole("button", {
    name: "ثبت درخواست برای بررسی",
  }).count(), 0);

  await otherTab.reload();
  await otherTab.locator(".seller-activity__completed")
    .getByText("شهر مرورگر CI", { exact: false }).waitFor();
  await otherTab.locator(".seller-activity__completed")
    .getByText("مختصات", { exact: true }).waitFor();

  await otherTab.getByRole("heading", {
    name: "اطلاعات تکمیلی",
  }).last().waitFor();
  assert.equal(await otherTab.locator("#seller-registration-contact").inputValue(),
    "مسئول پنجره دوم");
  assert.equal(await otherTab.locator("#seller-response-hours").inputValue(),
    "شنبه تا پنجشنبه، ۸ تا ۲۲");
  await otherTab.locator("#seller-registration-role").fill("مدیر فروش");
  await otherTab.locator("#seller-backup-phone").fill("۰۹۱۲۳۴۵۶۷۸۰");
  await otherTab.locator("#seller-website-social")
    .fill("instagram.com/hana-browser-ci");
  await otherTab.locator("#seller-business-email")
    .fill("browser@example.com");
  await otherTab.getByText(
    "در این مرحله نیازی به بارگذاری مدرک خاصی نیست.",
  ).waitFor();

  await otherTab.getByRole("button", {
    name: "ذخیره و ادامه", exact: true,
  }).last().click();
  await otherTab.getByText("اطلاعات تکمیلی ذخیره شد.", {
    exact: true,
  }).waitFor();
  assert.equal(draft.completedStep, 6);
  assert.equal(draft.revision, 8);
  assert.equal(draft.registrationContactName, "مسئول پنجره دوم");
  assert.equal(draft.backupPhone, "09123456780");
  assert.equal(draft.documentsRequired, false);
  await otherTab.getByText("مرحله بعد «بازبینی و ثبت» است.").waitFor();
  await otherTab.getByRole("heading", {
    name: "بازبینی اطلاعات وارد شده",
  }).waitFor();
  mkdirSync("artifacts/seller-web-pages",{recursive:true});
  await otherTab.evaluate(()=>document.fonts.ready);
  await otherTab.screenshot({path:"artifacts/seller-web-pages/registration-review.png",animations:"disabled",fullPage:true});
  const finalSubmit = otherTab.getByRole("button", {
    name: "ثبت نهایی درخواست",
  });
  assert.equal(await finalSubmit.isDisabled(), true,
    "final submit must require explicit confirmation");
  await otherTab.getByLabel("صحت اطلاعات واردشده را تأیید می‌کنم.").check();
  assert.equal(await finalSubmit.isDisabled(), false);
  await finalSubmit.click();
  await otherTab.getByText("نتیجه ثبت نهایی قطعی نیست", {
    exact: false,
  }).waitFor();
  assert.equal(finalSubmitAttempts, 1);
  assert.equal(draft.status, "DRAFT");
  assert.equal(draft.revision, 8);

  await otherTab.reload();
  await otherTab.getByRole("heading", {
    name: "بازبینی اطلاعات وارد شده",
  }).waitFor();
  await otherTab.getByRole("button", {
    name: "تکرار امن ثبت نهایی",
  }).waitFor();
  await otherTab.getByRole("button", {
    name: "تکرار امن ثبت نهایی",
  }).click();
  await otherTab.getByRole("heading", { name: "درخواست ثبت شد" }).waitFor();
  assert.equal(finalSubmitAttempts, 2);
  assert.equal(draft.status, "SUBMITTED");
  assert.equal(draft.revision, 9);
  assert.equal(draft.accuracyConfirmedAtUtc, "2026-09-25T12:30:00Z");

  await otherTab.getByText("HNA-A1B2C3D4E5F60718", {
    exact: false,
  }).waitFor();
  await otherTab.getByRole("link", {
    name: "مشاهده وضعیت درخواست",
  }).click();
  await otherTab.waitForURL("**/seller/register/status");
  await otherTab.getByRole("heading", {
    name: "درخواست در حال بررسی است",
  }).waitFor();
  await otherTab.getByText("کد پیگیری: HNA-A1B2C3D4E5F60718", {
    exact: true,
  }).waitFor();
  await otherTab.getByText("بررسی درخواست", { exact: true }).waitFor();
  await otherTab.evaluate(()=>document.fonts.ready);
  await otherTab.screenshot({path:"artifacts/seller-web-pages/registration-status.png",animations:"disabled",fullPage:true});
  const panelButton = otherTab.getByRole("button", {
    name: "ورود به پنل فروشنده",
  });
  assert.equal(await panelButton.isDisabled(), true);

  // Authenticated, unactivated seller must not loop through login.
  await otherTab.goto(base + "/seller");
  await otherTab.waitForURL("**/seller/register/status");
  await otherTab.getByRole("heading", { name: "درخواست در حال بررسی است" }).waitFor();
  assert.equal(await otherTab.locator(".seller-panel-denied").count(), 0);

  await otherTab.reload();
  await otherTab.getByText("کد پیگیری: HNA-A1B2C3D4E5F60718", {
    exact: true,
  }).waitFor();

  draft = {
    ...draft,
    reviewStatus: "APPROVED",
    reviewReason: null,
    reviewedAtUtc: "2026-09-25T13:30:00Z",
    activatedAtUtc: "2026-09-25T13:45:00Z",
  };
  await otherTab.reload();
  await otherTab.getByRole("heading", {
    name: "درخواست فروشندگی تأیید شده است",
  }).waitFor();
  const panelLink = otherTab.getByRole("link", {
    name: "ورود به پنل فروشنده",
  });
  await panelLink.waitFor();
  await panelLink.click();
  await otherTab.waitForURL("**/seller");
  await otherTab.getByRole("heading", {
    name: "پیشخوان مدیریت کسب‌وکار",
  }).waitFor();
  await otherTab.getByText("کسب‌وکار مرورگر", {
    exact: true,
  }).first().waitFor();
  await otherTab.locator(".seller-panel__business-card").getByText("فروشگاه پنجره اول", {
    exact: true,
  }).waitFor();
  await otherTab.getByRole("complementary").getByText("فروشگاه پنجره اول", {exact:true}).waitFor();
  assert.equal(await otherTab.getByText("هنوز متصل نشده", {
    exact: true,
  }).count(), 0);
  await otherTab.getByText("دسترسی فروشندگی فعال است.", {
    exact: true,
  }).waitFor();

  // An already activated seller reaches the guarded operational panel
  // after the dedicated seller OTP session check.
  await otherTab.goto(base + "/seller/login");
  await otherTab.waitForURL("**/seller");
  await otherTab.getByRole("heading", {
    name: "پیشخوان مدیریت کسب‌وکار",
  }).waitFor();

  assert.deepEqual(pageErrors, []);
  assert.ok(apiRequests > 10, "browser must exercise actual client UI");
  await context.close();
  console.log("Chromium CI frontend: OTP → registration → activation status → real seller dashboard shell OK");
}

try {
  await main();
} catch (error) {
  console.error("Chromium frontend journey failed:", error);
  if (browser) {
    for (const context of browser.contexts()) {
      for (const page of context.pages()) {
        try {
          await page.screenshot({
            path: "/tmp/hana-frontend-browser-failure.png",
            fullPage: true,
          });
          break;
        } catch { /* preserve original error */ }
      }
    }
  }
  throw error;
} finally {
  if (browser) await browser.close();
  if (web?.pid) {
    try { process.kill(-web.pid, "SIGTERM"); } catch { /* exited */ }
  }
}
