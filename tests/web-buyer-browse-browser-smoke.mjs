/**
 * Frontend 015: real production Next + Chromium buyer-home UI.
 * Only this test intercepts the browser's public BFF routes: all identities
 * and products are CI-memory fixtures, never production/catalog seed.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chromium } from "playwright";

const base = "http://127.0.0.1:3011/products";
const categoryA = "2fd59aad-5834-4717-9462-c5e520dd7a31";
const categoryB = "4ef06bf5-32f3-4b10-a41e-5bd69f6bb442";
const categories = [
  { id: categoryA, name: "دستهٔ منتشرشدهٔ یک", slug: "published-one" },
  { id: categoryB, name: "دستهٔ منتشرشدهٔ دو", slug: "published-two" },
];
const goods = Array.from({ length: 21 }, (_, n) => ({
  id: "60000000-0000-4000-8000-" + String(n + 1).padStart(12, "0"),
  categoryId: n === 0 ? categoryA : categoryB,
  name: "عنوان واقعی API در تست " + String(n + 1),
  kind: "GOOD",
  description: n === 0 ? "توضیح تأییدشدهٔ API" : null,
}));
const imageId = "7f4b4df8-69c1-4c11-8eef-0d8e2ae6a851";
const failedImageId = "6b2bc828-cf5d-4af7-a026-a653739d8509";
goods[0].imageUrl = "/api/v1/catalog/media/" + imageId;
goods[1].imageUrl = "/api/v1/catalog/media/" + failedImageId;
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0yQAAAAASUVORK5CYII=", "base64");
let mode = "empty";
let publishedCategories = categories;
let visibleGoods = goods;
let calls = [];
let web, browser;
let logs = "";
const json = (body, status = 200) => ({
  status, contentType: "application/json; charset=utf-8",
  headers: { "Cache-Control": "no-store" }, body: JSON.stringify(body),
});

async function fakePublicCatalog(route) {
  const request = route.request();
  const url = new URL(request.url());
  assert.equal(request.method(), "GET");
  if (url.pathname === "/api/catalog/media/" + imageId)
    return route.fulfill({status:200,contentType:"image/png",body:png,headers:{"Cache-Control":"no-store"}});
  if (url.pathname === "/api/catalog/media/" + failedImageId)
    return route.fulfill({status:404,body:"",headers:{"Cache-Control":"no-store"}});

  assert.equal(request.headers().authorization, undefined);
  assert.equal(request.headers().cookie, undefined);
  assert.equal(request.headers()["cache-control"], "no-store");
  calls.push({ pathname: url.pathname, params: Object.fromEntries(url.searchParams) });
  if (mode === "outage") return route.fulfill(json({ message: "outage" }, 503));
  if (mode === "malformed") return route.fulfill(json({ items: "invalid" }));
  if (url.pathname === "/api/catalog/categories") {
    return route.fulfill(json({
      items: mode === "empty" ? [] : publishedCategories,
    }));
  }
  assert.equal(url.pathname, "/api/catalog/products");
  assert.deepEqual([...url.searchParams.keys()].sort(),
    [
      "page", "pageSize",
      ...(url.searchParams.has("categoryId") ? ["categoryId"] : []),
      ...(url.searchParams.has("search") ? ["search"] : []),
    ].sort());
  const page = Number(url.searchParams.get("page"));
  assert.equal(url.searchParams.get("pageSize"), "20");
  let entries = mode === "empty" ? [] : visibleGoods;
  const id = url.searchParams.get("categoryId");
  if (id) entries = entries.filter((item) => item.categoryId === id);
  const search = url.searchParams.get("search");
  if (search) entries = entries.filter((item) =>
    item.name.includes(search) || item.description?.includes(search));
  return route.fulfill(json({
    page, pageSize: 20, total: entries.length,
    items: entries.slice((page - 1) * 20, page * 20)
      .map(item => ({ ...item, price: 1234, privateNote: "SECRET" })),
  }));
}

async function startWeb() {
  web = spawn("npm", ["run", "start", "--workspace",
    "@hana/web-marketplace", "--", "-p", "3011", "-H", "127.0.0.1"],
  { detached: true, stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" } });
  web.stdout.on("data", b => { logs += b.toString(); });
  web.stderr.on("data", b => { logs += b.toString(); });
  for (let n = 0; n < 45; n++) {
    if (web.exitCode !== null) throw Error("Next exited: " + logs);
    try {
      if ((await fetch(base, { signal: AbortSignal.timeout(1000) })).ok) return;
    } catch { /* waiting */ }
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  throw Error("Next never ready: " + logs);
}

async function main() {
  await startWeb();
  browser = await chromium.launch({ headless: true, ...(process.env.HANA_TEST_CHROMIUM_PATH ? {executablePath:process.env.HANA_TEST_CHROMIUM_PATH} : {}) });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 }, locale: "fa-IR",
  });
  await context.route("**/api/catalog/**", fakePublicCatalog);
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", e => { errors.push(e.message); });

  await page.goto(base);
  await page.getByText("هنوز دسته‌بندی قابل نمایش در حنا ثبت نشده است.").waitFor();
  // Ordinary browsing without a selected address cannot display design-only prices.
  await page.getByRole("heading",{name:"فعلاً کالایی برای نمایش نداریم"}).waitFor();
  assert.equal(await page.locator('[aria-label="محصولات فروشگاه"]').count(),0);
  assert.equal(await page.locator(".buyer-product").count(), 0);
  assert.equal(await page.getByText("عنوان واقعی API در تست 1").count(), 0);
  // Session check intentionally starts unknown; wait for the confirmed anonymous state.
  const anonymousLink=page.getByRole("banner").getByRole("link",{name:"ورود یا ثبت‌نام",exact:true});
  await anonymousLink.waitFor();
  assert.equal(await anonymousLink.count(),1);
  assert.equal(await anonymousLink.getAttribute("data-account-state"),"anonymous");
  assert.equal(await anonymousLink.getAttribute("href"),"/auth");
  assert.equal(await page.getByText("عنوان واقعی API در تست 1").count(), 0);

  mode = "rich";
  await page.reload();
  await page.getByRole("checkbox", { name: "دستهٔ منتشرشدهٔ یک" }).waitFor();
  await page.getByRole("heading", { name: "عنوان واقعی API در تست 1", exact: true }).waitFor();
  assert.equal(await page.locator(".buyer-product").count(), 20);
  assert.equal(await page.getByTestId("published-category-visuals").count(),0,
    "all-products must not duplicate the published category filters");
  for (const width of [1920,1440,1024,390,320]) {
    await page.setViewportSize({width,height:900});
    const content=await page.getByTestId("published-catalog").locator(":scope > div").boundingBox();
    const header=await page.getByTestId("marketplace-header-top").boundingBox();
    assert.ok(Math.abs(content.x-header.x)<1 && Math.abs(content.width-header.width)<1,
      "published catalog edges must match header at "+width+"px");
    const filter=await page.getByRole("complementary",{name:"فیلترها"}).boundingBox();
    const toolbar=await page.getByTestId("products-filter-toolbar").boundingBox();
    if(width>820)assert.ok(Math.abs(filter.y-toolbar.y)<1,"published catalog filter and sort card top edges must align at "+width+"px");
    else assert.ok(filter.y+filter.height<=toolbar.y,"mobile filter and toolbar remain stacked");
  }
  await page.setViewportSize({width:1440,height:900});
  await page.waitForFunction(path => {
    const image=document.querySelector('img[src="'+path+'"]');
    return image?.complete && image.naturalWidth > 0;
  }, "/api/catalog/media/" + imageId);
  await page.getByText("تصویر در دسترس نیست",{exact:true}).waitFor();
  assert.equal(await page.getByText("SECRET").count(), 0);
  assert.equal(await page.getByText("1234").count(), 0);
  assert.equal(await page.getByRole("button", { name: /خرید|سبد/ }).count(), 0);
  await page.getByRole("button", { name: "صفحهٔ بعد" }).click();
  await page.getByRole("heading", { name: "عنوان واقعی API در تست 21", exact: true }).waitFor();
  assert.equal(await page.locator(".buyer-product").count(), 1);
  assert.equal(calls.at(-1).params.page, "2");

  await page.getByRole("checkbox", { name: "دستهٔ منتشرشدهٔ یک" }).check();
  await page.getByRole("heading", { name: "عنوان واقعی API در تست 1", exact: true }).waitFor();
  assert.equal(calls.at(-1).params.page, "1");
  assert.equal(calls.at(-1).params.categoryId, categoryA);
  assert.equal(await page.getByRole("checkbox", {
    name: "دستهٔ منتشرشدهٔ یک",
  }).isChecked(), true);
  assert.equal(await page.getByRole("button", { name: "صفحهٔ بعد" }).isDisabled(), true);
  // Multiple published categories: separate validated public GETs and a shareable URL.
  await page.getByRole("checkbox",{name:"دستهٔ منتشرشدهٔ دو"}).check();
  await page.waitForURL(/categoryIds=/);
  await page.waitForFunction(() => document.querySelectorAll(".buyer-product").length===21);
  assert.equal(new URL(page.url()).searchParams.get("categoryIds"),categoryA+","+categoryB);
  assert.equal(await page.getByRole("checkbox",{name:"دستهٔ منتشرشدهٔ یک"}).isChecked(),true);
  assert.equal(await page.getByRole("checkbox",{name:"دستهٔ منتشرشدهٔ دو"}).isChecked(),true);
  await page.reload();
  await page.waitForFunction(() => document.querySelectorAll(".buyer-product").length===21);
  assert.equal(await page.getByRole("checkbox",{name:"دستهٔ منتشرشدهٔ دو"}).isChecked(),true);
  await page.getByRole("checkbox",{name:"دستهٔ منتشرشدهٔ دو"}).uncheck();
  await page.waitForURL(base+"?categoryId="+categoryA);
  await page.getByRole("heading",{name:"عنوان واقعی API در تست 1",exact:true}).waitFor();
  await page.getByRole("button", { name: "همه دسته‌ها" }).click();
  await page.getByRole("heading", { name: "عنوان واقعی API در تست 2", exact: true }).waitFor();
  assert.equal(calls.at(-1).params.categoryId, undefined);

  await page.locator('input[name="search"]').fill("عنوان واقعی API در تست 21");
  await page.getByRole("button", { name: "جست‌وجو", exact: true }).click();
  await page.getByRole("heading", { name: "عنوان واقعی API در تست 21", exact: true }).waitFor();
  assert.equal(calls.at(-1).params.search, "عنوان واقعی API در تست 21");
  assert.equal(calls.at(-1).params.page, "1");
  assert.equal(await page.locator(".buyer-product").count(), 1);

  mode = "outage";
  await page.locator('input[name="search"]').fill("قطعی کاتالوگ");
  await page.getByRole("button", { name: "جست‌وجو", exact: true }).click();
  await page.getByRole("heading", { name: "دریافت کالاها تأیید نشد" }).waitFor();
  assert.equal(await page.getByRole("heading", { name: "فعلاً کالایی برای نمایش نداریم" }).count(), 0);
  mode = "malformed";
  await page.getByRole("button", { name: "تلاش دوباره برای کالاها" }).click();
  await page.getByRole("heading", { name: "دریافت کالاها تأیید نشد" }).waitFor();
  mode = "rich";
  await page.getByRole("button", { name: "تلاش دوباره برای کالاها" }).click();
  await page.getByRole("heading", { name: "فعلاً کالایی برای نمایش نداریم" }).waitFor();

  // A bookmarked filter can later become unpublished. Only a CONFIRMED
  // published category list can remove it; 503 must preserve the URL.
  const oldBookmark = "?categoryId=" + categoryB +
    "&search=" + encodeURIComponent("عنوان") + "&page=2";
  mode = "outage";
  publishedCategories = categories;
  await page.goto(base + oldBookmark);
  await page.getByText("دریافت دسته‌بندی‌ها از سرور تأیید نشد.").waitFor();
  assert.equal(new URL(page.url()).searchParams.get("categoryId"),
    categoryB, "outage is not proof that a category was unpublished");
  assert.equal(new URL(page.url()).searchParams.get("page"), "2");

  // On a later confirmed GET, the selected category has truly disappeared.
  // The SAME history entry is repaired and search survives; do not show an
  // empty page two or fake published chip for a vanished category.
  mode = "rich";
  publishedCategories = [categories[0]];
  await page.reload();
  await page.getByText(
    "دسته‌بندی انتخاب‌شده دیگر منتشر نیست؛ همهٔ دسته‌ها نمایش داده می‌شوند.",
  ).waitFor();
  await page.waitForURL(base + "?search=" + encodeURIComponent("عنوان"));
  await page.getByRole("heading", {
    name: "عنوان واقعی API در تست 1", exact: true,
  }).waitFor();
  assert.equal(await page.getByRole("checkbox", {
    name: "دستهٔ منتشرشدهٔ دو",
  }).count(), 0);
  assert.equal(await page.getByRole("button", {
    name: "همه دسته‌ها",
  }).getAttribute("aria-pressed"), "true");
  assert.equal(calls.at(-1).params.categoryId, undefined);
  assert.equal(calls.at(-1).params.page, "1");
  assert.equal(calls.at(-1).params.search, "عنوان");

  // Frontend 027: returning to a frozen mobile browser tab rechecks the
  // actual published API, without trusting stale category or product state.
  // Only memory-only CI route fixtures produce these example products.
  mode = "rich";
  publishedCategories = categories;
  const resumedBookmark = "?categoryId=" + categoryB +
    "&search=" + encodeURIComponent("عنوان");
  await page.goto(base + resumedBookmark);
  await page.getByRole("heading", {
    name: "عنوان واقعی API در تست 2", exact: true,
  }).waitFor();
  const callsBeforeResume = calls.length;
  mode = "outage";
  await page.evaluate(() => document.dispatchEvent(
    new Event("visibilitychange"),
  ));
  await page.getByText("دریافت دسته‌بندی‌ها از سرور تأیید نشد.").waitFor();
  await page.getByRole("heading", { name: "دریافت کالاها تأیید نشد" }).waitFor();
  assert.equal(await page.getByRole("heading", {
    name: "عنوان واقعی API در تست 2", exact: true,
  }).count(), 0, "old products must not remain visible after resume");
  assert.equal(new URL(page.url()).searchParams.get("categoryId"), categoryB);
  assert.equal(new URL(page.url()).searchParams.get("search"), "عنوان");
  assert.ok(calls.length >= callsBeforeResume + 2);
  // Two simulated foreground events represent separate visits, not the
  // visibilitychange + pageshow pair from one actual restore.
  await page.waitForTimeout(550);

  mode = "rich";
  publishedCategories = [categories[0]];
  await page.evaluate(() => document.dispatchEvent(
    new Event("visibilitychange"),
  ));
  await page.getByText(
    "دسته‌بندی انتخاب‌شده دیگر منتشر نیست؛ همهٔ دسته‌ها نمایش داده می‌شوند.",
  ).waitFor();
  await page.waitForURL(base + "?search=" + encodeURIComponent("عنوان"));
  await page.getByRole("heading", {
    name: "عنوان واقعی API در تست 1", exact: true,
  }).waitFor();
  assert.equal(calls.at(-1).params.categoryId, undefined);
  assert.equal(calls.at(-1).params.page, "1");

  // Back-forward cache restores can fire pageshow(persisted) instead of a
  // visibility transition. The same known-publication recovery must work.
  publishedCategories = categories;
  await page.goto(base + resumedBookmark);
  await page.getByRole("checkbox", {
    name: "دستهٔ منتشرشدهٔ دو",
  }).waitFor();
  publishedCategories = [categories[0]];
  await page.evaluate(() => window.dispatchEvent(
    new PageTransitionEvent("pageshow", { persisted: true }),
  ));
  await page.getByText(
    "دسته‌بندی انتخاب‌شده دیگر منتشر نیست؛ همهٔ دسته‌ها نمایش داده می‌شوند.",
  ).waitFor();
  await page.waitForURL(base + "?search=" + encodeURIComponent("عنوان"));

  // Frontend 029: a once-valid saved page two can become out of range
  // after actual published entries are withdrawn. These are ONLY CI-memory
  // products, not seeded catalog/stock or a commerce claim.
  mode = "rich";
  publishedCategories = categories;
  visibleGoods = goods.map(item => ({ ...item, categoryId: categoryB }));
  const savedPage = "?categoryId=" + categoryB +
    "&search=" + encodeURIComponent("عنوان") + "&page=2";
  await page.goto(base + savedPage);
  await page.getByRole("heading", {
    name: "عنوان واقعی API در تست 21", exact: true,
  }).waitFor();
  assert.equal(new URL(page.url()).searchParams.get("page"), "2",
    "a confirmed in-range page must never be reset");

  mode = "outage";
  await page.evaluate(() =>
    document.dispatchEvent(new Event("visibilitychange")));
  await page.getByRole("heading", {
    name: "دریافت کالاها تأیید نشد",
  }).waitFor();
  assert.equal(new URL(page.url()).searchParams.get("page"), "2");
  assert.equal(await page.getByText(
    "صفحهٔ ذخیره‌شده دیگر در فهرست منتشرشده موجود نیست؛ صفحهٔ اول نمایش داده می‌شود.",
  ).count(), 0, "503 cannot prove that a page expired");

  // A later real 200 with total 20 and an empty requested page 2 proves it.
  mode = "rich";
  visibleGoods = visibleGoods.slice(0, 20);
  await page.waitForTimeout(550);
  await page.evaluate(() =>
    document.dispatchEvent(new Event("visibilitychange")));
  await page.getByText(
    "صفحهٔ ذخیره‌شده دیگر در فهرست منتشرشده موجود نیست؛ صفحهٔ اول نمایش داده می‌شود.",
  ).waitFor();
  await page.waitForURL(base + "?categoryId=" + categoryB +
    "&search=" + encodeURIComponent("عنوان"));
  await page.getByRole("heading", {
    name: "عنوان واقعی API در تست 1", exact: true,
  }).waitFor();
  assert.equal(await page.getByRole("heading", {
    name: "فعلاً کالایی برای نمایش نداریم",
  }).count(), 0, "the expired page must not masquerade as an empty catalog");
  assert.equal(await page.getByRole("checkbox", {
    name: "دستهٔ منتشرشدهٔ دو",
  }).isChecked(), true);
  const lastProductCall = calls.filter(c =>
    c.pathname === "/api/catalog/products").at(-1);
  assert.equal(lastProductCall.params.page, "1");
  assert.equal(lastProductCall.params.categoryId, categoryB);
  assert.equal(lastProductCall.params.search, "عنوان");
  await page.getByRole("button", { name: "همه دسته‌ها" }).click();
  assert.equal(await page.getByText(
    "صفحهٔ ذخیره‌شده دیگر در فهرست منتشرشده موجود نیست؛ صفحهٔ اول نمایش داده می‌شود.",
  ).count(), 0, "an explicit new filter clears the recovery notice");

  // Malformed JSON cannot mutate a saved page even if the old result is empty.
  mode = "malformed";
  await page.goto(base + savedPage);
  await page.getByRole("heading", {
    name: "دریافت کالاها تأیید نشد",
  }).waitFor();
  assert.equal(new URL(page.url()).searchParams.get("page"), "2");
  assert.equal(new URL(page.url()).searchParams.get("categoryId"), categoryB);

  // A genuine zero-result search on saved page 2 is restored to a truthful
  // page-one EMPTY state. Keep the Persian text, do not invent results.
  mode = "rich";
  visibleGoods = goods;
  await page.goto(base + "?search=" +
    encodeURIComponent("ناموجود") + "&page=2");
  await page.getByText(
    "صفحهٔ ذخیره‌شده دیگر در فهرست منتشرشده موجود نیست؛ صفحهٔ اول نمایش داده می‌شود.",
  ).waitFor();
  await page.waitForURL(base + "?search=" + encodeURIComponent("ناموجود"));
  await page.getByRole("heading", {
    name: "فعلاً کالایی برای نمایش نداریم",
  }).waitFor();
  assert.equal(new URL(page.url()).searchParams.get("search"), "ناموجود");

  // On the approved 390px design, real content reflows and stays in viewport.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('input[name="search"]').fill("");
  await page.getByRole("button", { name: "جست‌وجو", exact: true }).click();
  await page.getByRole("heading", { name: "عنوان واقعی API در تست 1", exact: true }).waitFor();
  assert.equal(await page.evaluate(() =>
    document.documentElement.scrollWidth <= window.innerWidth), true);
  await page.getByRole("checkbox",{name:"دستهٔ منتشرشدهٔ یک"}).check();
  await page.waitForURL(/categoryId=/);
  await page.waitForFunction(()=>document.querySelectorAll(".buyer-product").length===1);
  assert.equal(await page.getByRole("checkbox",{name:"دستهٔ منتشرشدهٔ یک"}).isChecked(),true);
  await page.getByRole("button",{name:"همه دسته‌ها"}).click();
  await page.waitForFunction(()=>document.querySelectorAll(".buyer-product").length===20);
  assert.deepEqual(errors, []);
  assert.ok(calls.length >= 10);
  await context.close();
  console.log("Buyer browse real Chromium: approved catalog, expired bookmarked page 200 vs 503/malformed, category, search and mobile reflow OK");
}

try { await main(); }
finally {
  if (browser) await browser.close();
  if (web?.pid) {
    try { process.kill(-web.pid, "SIGTERM"); } catch { /* already stopped */ }
  }
}
