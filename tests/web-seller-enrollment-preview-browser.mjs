/** Isolated owner review: actual localhost Next route, zero authenticating or mutating APIs. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

const base = "http://127.0.0.1:3027";
const env = { ...process.env, NEXT_PUBLIC_HANA_LANDING_CART_PREVIEW: "true", HANA_BUYER_REVIEW_TEST: "1", NEXT_TELEMETRY_DISABLED: "1" };
delete env.HANA_API_BASE_URL;
let server, browser, log = "";
try {
  server = spawn("npm", ["run", "start", "--workspace", "@hana/web-marketplace", "--", "-p", "3027", "-H", "127.0.0.1"],
    { env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  server.stdout.on("data", b => { log += b; }); server.stderr.on("data", b => { log += b; });
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(base + "/seller/register")).ok) break; } catch {}
    if (server.exitCode !== null) throw Error(log);
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  browser = await chromium.launch({ headless: true, ...(process.env.HANA_TEST_CHROMIUM ? { executablePath: process.env.HANA_TEST_CHROMIUM } : {}) });
  const page = await browser.newPage({ viewport: { width: 1365, height: 900 }, locale: "fa-IR" });
  let apiCount = 0, errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  await page.route("**/api/**", async route => { apiCount++; await route.abort(); });
  await page.goto(base + "/seller/register");
  await page.getByRole("heading", { name: "ورود برای ثبت‌نام فروشگاه" }).waitFor();
  assert.equal(await page.locator(".site-header__links").count(), 0);
  assert.equal(await page.locator(".site-header__brand").count(), 1);
  await mkdirSync("artifacts/seller-web-pages", { recursive: true });
  async function checkCompactEntry(phase) {
    for (const width of [320, 390, 768, 1365, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      assert.ok(await page.locator(".seller-registration-entry").evaluate(el => {
        const r = el.getBoundingClientRect();
        const field = el.querySelector("input").getBoundingClientRect();
        const button = el.querySelector("button[type=submit]").getBoundingClientRect();
        return Math.abs(r.width - Math.min(480, innerWidth - 32)) <= 1 &&
          Math.abs((r.left + r.right) / 2 - innerWidth / 2) <= 1 &&
          [field, button].every(b => b.left >= r.left && b.right <= r.right && b.height >= 44);
      }), phase + ": compact centered entry at " + width);
      if ([390, 1920].includes(width)) await page.screenshot({ path: `artifacts/seller-web-pages/enrollment-entry-${phase}-${width}.png`, fullPage: true, animations: "disabled" });
    }
  }
  await checkCompactEntry("phone");
  await page.getByRole("button", { name: "دریافت کد تأیید (نمونه)" }).click();
  await checkCompactEntry("code");
  await page.locator("#preview-seller-otp").fill("۱۲۳۴۵۵");
  await page.getByRole("button", { name: "ورود و ادامه" }).click();
  await page.locator(".form-status--error[role=alert]").waitFor();
  await page.locator("#preview-seller-otp").fill("۱۲۳۴۵۶");
  await page.getByRole("button", { name: "ورود و ادامه" }).click();
  assert.equal(await page.locator(".seller-registration-entry").count(), 0);
  assert.ok(await page.locator(".seller-registration-preview").evaluate(el => el.getBoundingClientRect().width > 480), "registration stages must keep their original wider layout");
  assert.equal(await page.locator("#preview-verified-phone").inputValue(), "۰۹۰۰۰۰۰۰۰۰۰");
  assert.equal(await page.locator("#preview-verified-phone").getAttribute("readonly"), "");
  assert.equal(await page.locator("#preview-seller-postalCode").inputValue(), "۰۰۰۰۰۰۰۰۰۰");
  await mkdirSync("artifacts/seller-web-pages", { recursive: true });
  for (const width of [320, 390, 768, 1365]) {
    await page.setViewportSize({ width, height: 900 });
    assert.equal(await page.locator(".seller-registration-progress li").count(), 8);
    assert.equal(await page.locator("[aria-current=step]").count(), 1);
    assert.ok(await page.locator(".seller-registration-progress").evaluate(el => {
      const bounds = el.getBoundingClientRect();
      const markers = [...el.querySelectorAll(".seller-registration-progress__marker")].map(element => element.getBoundingClientRect());
      return bounds.left >= 0 && bounds.right <= innerWidth + 1 &&
        markers.every((m, i) => markers.slice(i + 1).every(n => m.right <= n.left || n.right <= m.left || m.bottom <= n.top || n.bottom <= m.top));
    }));
    await page.screenshot({ path: `artifacts/seller-web-pages/enrollment-preview-${width}.png`, fullPage: true, animations: "disabled" });
  }
  for (let stage = 1; stage <= 7; stage++) {
    if (stage === 2) await page.getByRole("button", { name: "شخص حقوقی", exact: true }).click();
    if (stage === 7) await page.getByLabel("صحت اطلاعات نمونه را تأیید می‌کنم.").check();
    await page.getByRole("button", { name: stage === 7 ? "ثبت نهایی نمونه" : "ذخیره و ادامه (نمونه)" }).click();
    assert.equal(await page.locator(".seller-registration-progress__step--complete").count(), stage);
    assert.equal(await page.locator("[aria-current=step]").count(), 1);
  }
  await page.getByRole("heading", { name: "درخواست نمونه ثبت شد" }).waitFor();
  assert.equal(await page.getByRole("link", { name: "مشاهده پنل نمونه فروشنده" }).getAttribute("href"), "/seller?mode=preview");
  assert.equal(apiCount, 0, "preview must never use real APIs");
  assert.deepEqual(errors, []);
  const storage = await page.evaluate(() => ({ session: sessionStorage.length, local: localStorage.length }));
  assert.deepEqual(storage, { session: 0, local: 0 });
  console.log("seller enrollment preview: fixed OTP, all 8 stages, responsive markers, no real APIs or storage PASS");
} finally {
  await browser?.close(); if (server?.pid) try { process.kill(-server.pid, "SIGTERM"); } catch {}
}
