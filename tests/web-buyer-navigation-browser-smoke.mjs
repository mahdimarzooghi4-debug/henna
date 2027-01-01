/**
 * Frontend 019: real built Next.js/Chromium browser history and share links.
 * Browser network doubles serve ephemeral published CI content only.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chromium } from "playwright";

const base = "http://127.0.0.1:3013";
const A = "2fd59aad-5834-4717-9462-c5e520dd7a31";
const B = "4ef06bf5-32f3-4b10-a41e-5bd69f6bb442";
const good = Array.from({ length: 25 }, (_, n) => ({
  id: "60000000-0000-4000-8000-" + String(n + 1).padStart(12, "0"),
  categoryId: n < 21 ? A : B, name: "کالای مرور واقعی CI " + (n + 1),
  kind: "GOOD", description: n === 20 ? "جزئیات بیست و یکم" : null,
}));
const q = state => {
  const params = new URLSearchParams(state);
  return params.toString();
};
let web, browser, logs = "";
const calls = [];
function json(data, status = 200) {
  return { status, contentType: "application/json; charset=utf-8",
    headers: { "Cache-Control": "no-store" }, body: JSON.stringify(data) };
}
async function start() {
  web = spawn("npm", ["run", "start", "--workspace",
    "@hana/web-marketplace", "--", "-p", "3013", "-H", "127.0.0.1"],
  { detached: true, stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" } });
  web.stdout.on("data", b => { logs += b.toString(); });
  web.stderr.on("data", b => { logs += b.toString(); });
  for (let i = 0; i < 45; i++) {
    if (web.exitCode !== null) throw Error("Next exited: " + logs);
    try {
      if ((await fetch(base, { signal: AbortSignal.timeout(1000) })).ok)
        return;
    } catch { /* not ready */ }
    await new Promise(r => setTimeout(r, 1000));
  }
  throw Error("Next unavailable: " + logs);
}

/** Legacy #158/#208/#195/#248: verify current main behavior, not obsolete
 * preview data or APK pointers. No real commerce or publication is exercised.
 */
async function frontendReconciliation() {
  const context = await browser.newContext({ locale: "fa-IR", viewport: { width: 1440, height: 900 } });
  try {
    const page = await context.newPage();
    const errors = [];
    const mutations = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("request", req => {
      if (new URL(req.url()).origin === base && new URL(req.url()).pathname.startsWith("/api/") &&
          !["GET", "HEAD", "OPTIONS"].includes(req.method())) mutations.push(req.method() + " " + req.url());
    });
    const categoryRoutes = ["bread-and-pastry", "canned-and-ready", "health-and-hygiene",
      "fruit-and-vegetables", "oil-and-grocery", "drinks", "local-dairy"].map(slug => "/categories/" + slug);
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(base + "/");
      const categories = page.locator("#categories");
      await categories.getByRole("heading", { name: "دسته‌بندی‌های محبوب" }).waitFor();
      assert.equal(await categories.getByRole("link", { name: "مشاهده همه دسته‌ها", exact: true }).getAttribute("href"), "/products");
      assert.deepEqual(await categories.locator('a[href^="/categories/"]').evaluateAll(nodes => nodes.map(n => n.getAttribute("href"))), categoryRoutes);
      const offers = page.locator("#offers");
      assert.equal(await offers.locator("article").count(), 5);
      assert.equal(await offers.getByRole("link",{name:"مشاهده کالاها",exact:true}).count(),5);
      assert.equal(await offers.locator("[data-testid=preview-product-add]").count(),0);
      assert.equal(await page.getByRole("link",{name:"سبد خرید",exact:true}).first().getAttribute("href"),"/cart");
      assert.equal(await offers.getByText("برای دیدن قیمت و موجودی واقعی به فهرست کالاها مراجعه کنید.", { exact: true }).isVisible(), true);
      assert.equal(await offers.getByRole("link", { name: "مشاهده همه محصولات", exact: true }).getAttribute("href"), "/products");
    }

    // Download remains a public, independently pinned debug preview, not
    // approved operational distribution or evidence of real payments.
    await page.goto(base + "/download");
    await page.getByTestId("download-app-page").waitFor();
    assert.equal(await page.getByRole("note").getByText(/نه نسخه نهایی بازارگاه/).isVisible(), true);
    assert.equal(await page.getByRole("note").getByText(/امکانات پرداخت یا فروش واقعی هنوز آماده نیستند/).isVisible(), true);

    // Empty and malformed preview storage must never fabricate an order.
    const tracking = base + "/buyer/tracking?mode=preview";
    const key = "henna:figma-preview-order:v1";
    await page.goto(tracking);
    await page.getByTestId("preview-tracking-empty").waitFor();
    assert.equal(await page.getByTestId("preview-tracking-total").count(), 0);
    assert.equal(await page.getByTestId("preview-tracking-stage").count(), 0);
    const order = { total: 178000, sellerName: "فروشگاه آزمون", address: "نشانی آزمون",
      deliveryMethod: "pickup", deliveryFee: 0, legal: true, items: [{ productId: "oil", quantity: 2 }] };
    async function setOrder(value) {
      await page.evaluate(({ key, value }) => sessionStorage.setItem(key, JSON.stringify(value)), { key, value });
      await page.reload();
    }
    for (const bad of [{ ...order, items: [{ productId: "unknown", quantity: 1 }] },
      { ...order, items: [{ productId: "oil", quantity: 100 }] }, { ...order, total: -1 }]) {
      await setOrder(bad);
      await page.getByTestId("preview-tracking-empty").waitFor();
      assert.equal(await page.getByTestId("preview-tracking-total").count(), 0);
      assert.equal(await page.getByTestId("preview-tracking-stage").count(), 0);
    }
    await setOrder(order);
    for (const width of [1440, 1024, 900, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.getByTestId("preview-tracking-layout").waitFor();
      const core = page.getByTestId("preview-tracking-core");
      const sidebar = page.getByTestId("preview-tracking-sidebar");
      const stages = page.getByTestId("preview-tracking-stage");
      assert.equal(await stages.count(), 5);
      assert.deepEqual(await stages.locator("strong").allTextContents(),
        ["ثبت سفارش", "تأیید فروشگاه", "آماده‌سازی", "آماده دریافت", "تحویل"]);
      assert.equal(await page.locator('[data-testid="preview-tracking-stage"][aria-current="step"]').count(), 1);
      assert.equal(await stages.first().getAttribute("aria-current"), "step");
      assert.equal(await page.getByTestId("preview-tracking-legal").isVisible(), true);
      assert.equal(await page.getByTestId("preview-tracking-delivery").textContent(), "تحویل حضوری از فروشگاه");
      assert.equal(await page.getByTestId("preview-tracking-address").textContent(), order.address);
      assert.equal(await page.getByTestId("preview-tracking-seller").getByText(order.sellerName, { exact: true }).isVisible(), true);
      assert.equal(await page.getByRole("button", { name: "تماس با فروشگاه" }).isDisabled(), true);
      assert.equal(await page.getByTestId("preview-tracking-item").count(), 1);
      assert.match(await page.getByTestId("preview-tracking-item").textContent(), /روغن آفتابگردان خالص × ۲/);
      assert.equal(await page.getByTestId("preview-tracking-line-amount").textContent(),
        new Intl.NumberFormat("fa-IR").format(178000) + " تومان");
      assert.equal(await page.getByTestId("preview-tracking-total").textContent(),
        new Intl.NumberFormat("fa-IR").format(order.total) + " تومان");
      // Owner-approved redesign moves both former header actions into the order summary.
      assert.equal(await core.getByRole("link", { name: "بازگشت به سفارش‌ها", exact: true }).count(), 0);
      assert.equal(await sidebar.getByRole("link", { name: "بازگشت به سفارش‌ها", exact: true }).getAttribute("href"), "/buyer/orders?mode=preview");
      assert.match(await sidebar.getByRole("link", { name: "مشاهده فاکتور نمونه", exact: true }).getAttribute("href"), /^\/buyer\/invoice\?mode=preview/);
      assert.equal(await core.getByText(/پرداخت، آماده‌سازی و تحویل واقعی انجام نشده‌اند/).isVisible(), true);
      const c = await core.boundingBox(), s = await sidebar.boundingBox();
      assert.ok(c && s);
      if (width > 900) {
        assert.ok(s.x < c.x, "RTL desktop sidebar stays to the left");
        assert.ok(Math.abs(s.y - c.y) <= 2, "first cards are aligned");
        if (width === 1440) {
          assert.ok(Math.abs(s.width - 400) <= 2, "desktop sidebar width");
          assert.ok(Math.abs(c.x - s.x - s.width - 32) <= 2, "desktop column gap");
        }
      } else {
        assert.ok(c.y < s.y, "mobile tracking core stacks before sidebar");
      }
      const stagePositions = await stages.evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().left));
      assert.ok(stagePositions.every((x, i) => i === 0 || x < stagePositions[i-1]), "timeline is RTL");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true,
        "tracking horizontal overflow at " + width);
    }
    await setOrder({ ...order, legal: false, deliveryMethod: "courier" });
    await page.getByTestId("preview-tracking-layout").waitFor();
    assert.equal(await page.getByTestId("preview-tracking-legal").count(), 0);
    assert.equal(await page.getByTestId("preview-tracking-stage").nth(3).locator("strong").textContent(), "ارسال");
    assert.equal(await page.getByTestId("preview-tracking-delivery").textContent(), "ارسال با پیک");
    assert.deepEqual(mutations, [], "preview must not mutate operational API");
    assert.deepEqual(errors, [], "frontend regression runtime errors");
  } finally { await context.close(); }
}

async function main() {
  await start();
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    locale: "fa-IR", viewport: { width: 1440, height: 900 },
  });
  await context.route("**/api/catalog/**", async route => {
    const req = route.request();
    const u = new URL(req.url());
    assert.equal(req.method(), "GET");
    assert.equal(req.headers().cookie, undefined);
    assert.equal(req.headers().authorization, undefined);
    assert.equal(req.headers()["cache-control"], "no-store");
    calls.push({ path: u.pathname, search: u.searchParams });
    if (u.pathname.endsWith("/categories")) return route.fulfill(json({
      items: [
        { id: A, name: "دستهٔ یک CI", slug: "ci-a" },
        { id: B, name: "دستهٔ دو CI", slug: "ci-b" },
      ],
    }));
    if (u.pathname === "/api/catalog/products") {
      const page = Number(u.searchParams.get("page"));
      assert.equal(u.searchParams.get("pageSize"), "20");
      let items = good;
      const cat = u.searchParams.get("categoryId");
      const term = u.searchParams.get("search");
      if (cat) items = items.filter(x => x.categoryId === cat);
      if (term) items = items.filter(x => x.name.includes(term));
      return route.fulfill(json({
        items: items.slice((page - 1) * 20, page * 20),
        page, pageSize: 20, total: items.length,
      }));
    }
    const id = u.pathname.split("/").at(-1);
    const product = good.find(x => x.id === id);
    return route.fulfill(product ? json(product) : json({}, 404));
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  const shared = "/products?" + q({ categoryId: A, search: "کالای مرور", page: "2" });
  const detail = "/products/" + good[20].id + "?" + shared.slice(shared.indexOf("?") + 1);

  // A direct, shared URL must load page 2 from the first real catalog
  // response: not first page then a UI-only claim of page 2.
  await page.goto(base + shared);
  await page.getByRole("heading", { name: good[20].name, exact: true }).waitFor();
  assert.equal(await page.locator(".buyer-product").count(), 1);
  assert.equal(await page.locator('input[name="search"]').inputValue(), "کالای مرور");
  assert.equal(await page.getByRole("checkbox", {
    name: "دستهٔ یک CI",
  }).isChecked(), true, "Published category selection remains in the shared URL");
  assert.equal(new URL(page.url()).search, new URL(shared, base).search);
  assert.equal(calls.find(x => x.path === "/api/catalog/products")
    .search.get("page"), "2");

  // The real product link and both detail back links are same-origin and
  // retain the exact validated browse state through the Next route.
  const productLink = page.getByRole("link", {
    name: good[20].name, exact: true,
  });
  assert.equal(new URL(await productLink.getAttribute("href"), base).pathname,
    "/products/" + good[20].id);
  await productLink.click();
  await page.waitForURL(base + detail);
  await page.getByRole("heading", { name: good[20].name, exact: true }).waitFor();
  assert.equal(await page.getByRole("link", {
    name: "بازگشت به فهرست کالاها",
  }).getAttribute("href"), shared);
  assert.equal(await page.getByRole("link", {
    name: "بازگشت به فهرست", exact: true,
  }).getAttribute("href"), shared);
  await page.getByRole("link", {
    name: "بازگشت به فهرست کالاها",
  }).click();
  await page.waitForURL(base + shared);
  await page.getByRole("heading", { name: good[20].name, exact: true }).waitFor();
  assert.equal(await page.locator(".buyer-product").count(), 1);

  // Refresh, Back and Forward are controlled by the URL, not lost React
  // state from a prior page; filter/search page resets update URL as well.
  await page.reload();
  await page.getByRole("heading", { name: good[20].name, exact: true }).waitFor();
  await page.getByRole("button", { name: "همه دسته‌ها" }).click();
  await page.waitForURL(base + "/products?" + q({ search: "کالای مرور" }));
  await page.getByRole("heading", { name: good[0].name, exact: true }).waitFor();
  assert.equal(await page.locator(".buyer-product").count(), 20);
  await page.getByRole("button", { name: "صفحهٔ بعد" }).click();
  await page.waitForURL(base + "/products?" + q({ search: "کالای مرور", page: "2" }));
  await page.getByRole("heading", { name: good[20].name, exact: true }).waitFor();
  assert.equal(await page.locator(".buyer-product").count(), 5);
  await page.goBack();
  await page.waitForURL(base + "/products?" + q({ search: "کالای مرور" }));
  await page.getByRole("heading", { name: good[0].name, exact: true }).waitFor();
  assert.equal(await page.locator(".buyer-product").count(), 20);
  await page.goForward();
  await page.waitForURL(base + "/products?" + q({ search: "کالای مرور", page: "2" }));
  await page.getByRole("heading", { name: good[20].name, exact: true }).waitFor();

  // Search submission resets page to one, encoded safely, and previous
  // category filter does not reappear by accident.
  await page.locator('input[name="search"]').fill("کالای مرور واقعی CI 1");
  await page.getByRole("button", { name: "جست‌وجو", exact: true }).click();
  await page.waitForURL(base + "/products?" + q({ search: "کالای مرور واقعی CI 1" }));
  await page.getByRole("heading", { name: good[0].name, exact: true }).waitFor();
  assert.equal(await page.getByRole("button", {
    name: "همه دسته‌ها",
  }).getAttribute("aria-pressed"), "true");

  // Unknown keys, oversized search, non-UUID category and out-of-range page
  // cannot sneak into a public request or be reused as external back href.
  const before = calls.length;
  await page.goto(base + "/products?returnTo=https%3A%2F%2Fevil.test" +
    "&categoryId=bad&page=10001&search=" + "x".repeat(81));
  await page.getByRole("heading", { name: good[0].name, exact: true }).waitFor();
  assert.equal(new URL(page.url()).search, "");
  const list = calls.slice(before).filter(x => x.path === "/api/catalog/products");
  assert.ok(list.length >= 1);
  assert.deepEqual(
    [...list[0].search],
    [["page", "1"], ["pageSize", "20"]],
  );

  await page.goto(base + "/products/" + good[0].id +
    "?returnTo=https%3A%2F%2Fevil.test&categoryId=bad&page=-1");
  await page.getByRole("heading", { name: good[0].name, exact: true }).waitFor();
  assert.equal(await page.getByRole("link", {
    name: "بازگشت به فهرست کالاها",
  }).getAttribute("href"), "/products");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(base + shared);
  await page.getByRole("heading", { name: good[20].name, exact: true }).waitFor();
  assert.equal(await page.evaluate(() =>
    document.documentElement.scrollWidth <= window.innerWidth), true);
  assert.deepEqual(errors, []);
  await context.close();
  await frontendReconciliation();
  console.log("Buyer URL state and legacy frontend reconciliation real Chromium: OK");
}
try { await main(); }
finally {
  if (browser) await browser.close();
  if (web?.pid) {
    try { process.kill(-web.pid, "SIGTERM"); } catch { /* stopped */ }
  }
}
