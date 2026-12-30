import { assertResponsivePanel } from "./responsive-panel-test.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";

const base = "http://127.0.0.1:3032";
const ids = Array.from({length: 5}, (_, i) => "60000000-0000-4000-8000-00000000003" + (i+1));
const [ORG, OTHER, PROGRAM, SECOND, FOREIGN] = ids;
const organizations = [
  {id:ORG, name:"سازمان پایدار", managerCount:1, beneficiaryCount:7, programCount:1},
  {id:OTHER, name:"سازمان دوم", managerCount:2, beneficiaryCount:0, programCount:1},
];
const programs = [
  {id:PROGRAM, organizationId:ORG, name:"طرح قدیمی", fundedRial:5000, unallocatedRial:2000,
    expiresAtUtc:"2000-01-01T00:00:00Z", categoryCount:1},
  {id:SECOND, organizationId:OTHER, name:"طرح آینده", fundedRial:10000, unallocatedRial:3000,
    expiresAtUtc:"2099-01-01T00:00:00Z", categoryCount:2},
];
let web, browser, logs = "", accessStatus = 200, calls = 0;
try {
  web = spawn("npm", ["run","start","--workspace","@hana/web-marketplace","--","-p","3032","-H","127.0.0.1"], {
    detached:true, stdio:["ignore","pipe","pipe"], env:{...process.env,NEXT_TELEMETRY_DISABLED:"1"},
  });
  web.stdout.on("data", b => logs += b);
  web.stderr.on("data", b => logs += b);
  let ready = false;
  for (let i=0; i<45; i++) {
    if (web.exitCode !== null) throw Error(logs);
    try { if ((await fetch(base+"/organization",{signal:AbortSignal.timeout(1000)})).ok) {ready = true; break;} } catch {}
    await new Promise(resolve => setTimeout(resolve, 700));
  }
  assert.ok(ready, logs);
  browser = await chromium.launch({headless:true});
  const page = await browser.newPage({locale:"fa-IR", viewport:{width:390,height:844}});
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  // Browser renders real Next routes and consumes a synthetic bounded dashboard; the isolated HTTPS
  // gateway and PostgreSQL tenant-authorization tests already verify the unmocked access boundary.
  await page.route("**/api/organization/**", async route => {
    const url = new URL(route.request().url());
    assert.equal(url.pathname, "/api/organization/dashboard");
    assert.equal(url.search, "");
    assert.equal(route.request().method(), "GET");
    calls++;
    return route.fulfill({status:accessStatus, contentType:"application/json", body:JSON.stringify(accessStatus !== 200
      ? {message:accessStatus === 401 ? "نشست شما معتبر نیست؛ دوباره وارد شوید." : "عضویت مدیر سازمان برای این حساب فعال نیست."}
      : {organizations,programs,unreadNotifications:0,openTickets:0})});
  });
  mkdirSync("artifacts/henna-organization",{recursive:true});
  await page.goto(base+"/organization");await page.getByRole("heading",{name:"داشبورد سازمان‌های تحت مدیریت"}).waitFor();
  const nav=page.getByRole("navigation",{name:"مسیرهای پنل سازمان",exact:true});
  assert.equal(await nav.getByRole("link").count(),6);
  assert.equal(await nav.getByRole("link",{name:"داشبورد",exact:true}).getAttribute("aria-current"),"page");
  await page.evaluate(()=>document.fonts.ready);
  await page.screenshot({path:"artifacts/henna-organization/dashboard-mobile.png",fullPage:true});
  await page.setViewportSize({width:1440,height:1000});await page.screenshot({path:"artifacts/henna-organization/dashboard-desktop.png",fullPage:true});
  await page.setViewportSize({width:390,height:844});
  await nav.getByRole("link",{name:"امور مالی",exact:true}).click();
  await page.getByRole("heading",{name:"امور مالی سازمان",exact:true}).waitFor();
  await page.getByRole("heading",{name:"اعتبار ثبت‌شده و مانده تخصیص",exact:true}).waitFor();
  await page.screenshot({path:"artifacts/henna-organization/finance-mobile.png",fullPage:true});
  await nav.getByRole("link",{name:"طرح‌های اعتبار",exact:true}).click();
  await page.getByRole("heading",{name:"فهرست طرح‌های سازمانی"}).waitFor();
  await page.getByRole("link",{name:"طرح قدیمی",exact:true}).waitFor();
  await page.getByRole("link",{name:"طرح آینده",exact:true}).waitFor();
  await page.screenshot({path:"artifacts/henna-organization/programs-mobile.png",fullPage:true});
  await assertResponsivePanel(page);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.getByLabel("تاریخ انقضا",{exact:true}).selectOption("not-expired");
  assert.equal(await page.getByRole("link",{name:"طرح قدیمی",exact:true}).count(),0);
  await page.getByLabel("نام طرح",{exact:true}).fill("نام پیدا نمی‌شود");
  await page.getByText("طرحی با این فیلترها پیدا نشد.").waitFor();
  await page.getByLabel("نام طرح",{exact:true}).fill("آینده");
  await page.getByLabel("سازمان",{exact:true}).selectOption(OTHER);
  await page.getByRole("link",{name:"طرح آینده",exact:true}).click();
  await page.getByRole("heading",{name:"طرح آینده",exact:true}).waitFor();
  await page.screenshot({path:"artifacts/henna-organization/program-detail-mobile.png",fullPage:true});
  await page.getByText("هنوز منقضی نشده",{exact:true}).waitFor();
  assert.equal(await page.getByRole("heading",{name:"طرح قدیمی",exact:true}).count(),0);
  await page.goto(base+"/organization/programs/"+FOREIGN);
  await page.getByText("این طرح در دسترس نیست.",{exact:true}).waitFor();
  await page.getByRole("link",{name:"بازگشت به فهرست طرح‌ها",exact:true}).click();
  await page.getByRole("link",{name:"وضعیت سازمان‌ها",exact:true}).click();
  await page.getByRole("heading",{name:"وضعیت سازمان‌های تحت مدیریت"}).waitFor();
  await page.getByLabel("سازمان",{exact:true}).selectOption(ORG);
  await page.getByRole("heading",{name:"سازمان پایدار",exact:true}).waitFor();
  assert.equal(await page.getByRole("heading",{name:"سازمان دوم",exact:true}).count(),0);
  await page.getByText("طرح منقضی",{exact:true}).waitFor();
  await page.goto(base+"/organization/reports");
  await page.getByRole("heading",{name:"گزارش‌های سازمانی"}).waitFor();
  await page.getByRole("heading",{name:"سازمان پایدار",exact:true}).waitFor();
  assert.equal(await page.getByRole("heading",{name:"سازمان دوم",exact:true}).count(),0);
  await page.getByLabel("سازمان گزارش",{exact:true}).selectOption(OTHER);
  await page.getByRole("heading",{name:"سازمان دوم",exact:true}).waitFor();
  const report = page.getByRole("region",{name:"گزارش ثبت‌شدهٔ سازمان"});
  await report.getByText("عضویت مشمولان",{exact:true}).waitFor();
  await assertResponsivePanel(page);
  const capabilities = page.getByRole("region",{name:"قابلیت‌های تأییدنشده"});
  await capabilities.getByText("تطبیق مشمولان",{exact:true}).waitFor();
  assert.equal(await capabilities.getByText("در دسترس نیست",{exact:true}).count(),4);
  await page.getByRole("link",{name:"مصرف و وضعیت اعتبار",exact:true}).click();
  await page.getByRole("heading",{name:"مصرف و وضعیت اعتبار"}).waitFor();
  await capabilities.getByText("اعتبار مصرف‌شده",{exact:true}).waitFor();
  await assertResponsivePanel(page);
  assert.equal(await capabilities.getByText("در دسترس نیست",{exact:true}).count(),6);
  assert.equal(await page.getByText("۲٬۰۰۰ ریال",{exact:true}).count(),0);
  assert.equal(await page.getByText("طرح قدیمی",{exact:true}).count(),0);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  accessStatus = 403;
  await page.getByRole("button",{name:"تازه‌سازی"}).click();
  await page.getByRole("alert").waitFor();
  assert.equal(await page.getByRole("heading",{name:"مصرف و وضعیت اعتبار"}).count(),0);
  assert.equal(await capabilities.count(),0);
  assert.equal(await page.getByRole("link",{name:"ورود به حساب سازمانی"}).count(),0);

  // The actual detail route offers an exact internal return after a confirmed
  // 401. Exercise the real Next login UI with synthetic challenge responses.
  accessStatus = 401;
  let requests = 0, verifications = 0;
  await page.route("**/api/auth/session", route =>
    route.fulfill({status:401, contentType:"application/json", body:"{}"}));
  await page.route("**/api/auth/otp/request", route => {
    requests++;
    return route.fulfill({status:202, contentType:"application/json",
      body:JSON.stringify({challengeId:ORG})});
  });
  await page.route("**/api/auth/otp/verify", route => {
    verifications++;
    accessStatus = 200;
    return route.fulfill({status:200, contentType:"application/json", body:'{"authenticated":true}'});
  });
  const detailPath = "/organization/programs/" + SECOND;
  await page.goto(base + detailPath);
  const signIn = page.getByRole("link",{name:"ورود به حساب سازمانی"});
  const destination = new URL(await signIn.getAttribute("href"),base);
  assert.equal(destination.searchParams.get("returnTo"),detailPath);
  await signIn.click();
  await page.getByLabel("شماره موبایل").fill("09120000000");
  await page.getByRole("button",{name:"دریافت کد تأیید"}).click();
  await page.getByLabel("کد تأیید").fill("123456");
  await page.getByRole("button",{name:"تأیید کد و ورود"}).click();
  await page.waitForURL(base + detailPath);
  await page.getByRole("heading",{name:"طرح آینده",exact:true}).waitFor();
  assert.equal(requests,1);
  assert.equal(verifications,1);
  assert.ok(calls >= 10);
  assert.deepEqual(errors,[]);
  console.log("Organization directory, reports, and usage browser journeys: OK (synthetic scoped snapshot).");
} finally {
  if (browser) await browser.close();
  if (web?.pid) { try { process.kill(-web.pid, "SIGTERM"); } catch {} }
}
