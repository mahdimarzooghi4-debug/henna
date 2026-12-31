import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
 buyerAndroidPreview, sellerAndroidPreview,
} from "../apps/web-marketplace/lib/landing-android-preview.ts";

const page=readFileSync("apps/web-marketplace/app/download/page.tsx","utf8");
const footer=readFileSync("apps/web-marketplace/components/landing-chrome.tsx","utf8");
const downloadCss=readFileSync("apps/web-marketplace/app/download/download.module.css","utf8");
const chromeCss=readFileSync("apps/web-marketplace/components/henna-homepage.module.css","utf8");
const expectedBuyer="https://github.com/mahdimarzooghi4-debug/henna/releases/download/hana-review-1ee7945/hana-buyer-preview.apk";
const expectedSeller="https://github.com/mahdimarzooghi4-debug/henna/releases/download/hana-review-1ee7945/hana-seller-preview.apk";
test("landing footer routes phone visitors to /download, with separately pinned buyer and seller APKs",()=>{
 assert.match(footer,/<Link href="\/download">دریافت اپلیکیشن حنا<\/Link>/);
 assert.equal(buyerAndroidPreview.apk,expectedBuyer);
 assert.equal(sellerAndroidPreview.apk,expectedSeller);
 assert.equal(buyerAndroidPreview.sha,"1ee7945202b6be9408123fa37df80d8bbdbdfce1");
 assert.notEqual(buyerAndroidPreview.apk,sellerAndroidPreview.apk);
 assert.equal(sellerAndroidPreview.sha,buyerAndroidPreview.sha);
 for(const app of [buyerAndroidPreview,sellerAndroidPreview]){
  const parsed=new URL(app.apk);
  assert.equal(parsed.protocol,"https:");
  assert.equal(parsed.hostname,"github.com");
  assert.ok(app.details.startsWith("https://github.com/mahdimarzooghi4-debug/henna/releases/tag/"));
 }
 assert.match(page,/android: buyerAndroidPreview\.apk/);
 assert.match(page,/android: sellerAndroidPreview\.apk/);
 assert.match(page,/href=\{app\.android\}/);
 assert.match(page,/href=\{buyerAndroidPreview\.details\}/);
 assert.match(page,/href=\{sellerAndroidPreview\.details\}/);
 assert.doesNotMatch(page,/release\+"\/"\+app\.android/);
});

test("download APK directly in the current mobile tab, with visible preview warnings",()=>{
 assert.match(page,/aria-label=\{"دانلود فایل APK اندروید " \+ app\.label\}/);
 assert.match(page,/href=\{app\.android\} referrerPolicy="no-referrer"/);
 assert.doesNotMatch(page,/href=\{app\.android\}[^>]*target="_blank"/);
 assert.match(page,/Problem parsing package/);
 assert.match(page,/GitHub Releases/);
 assert.match(page,/className=\{styles\.releaseLinks\}/);
});

test("download and shared site chrome remain usable at phone widths",()=>{
 assert.match(downloadCss,/@media\(max-width:900px\)/);
 assert.match(downloadCss,/@media\(max-width:560px\)/);
 assert.match(downloadCss,/@media\(max-width:360px\)/);
 assert.match(downloadCss,/\.actions\{grid-template-columns:minmax\(0,1fr\)/);
 assert.match(downloadCss,/\.actions a\{width:100%;min-height:50px/);
 assert.match(chromeCss,/@media\(max-width:420px\)/);
 assert.match(chromeCss,/\.chrome \.headerTop\{grid-template-columns:minmax\(0,1fr\) 88px/);
 assert.match(chromeCss,/\.page \.finalCta\{height:auto;min-height:300px;aspect-ratio:auto\}/);
});

const review=readFileSync("apps/web-marketplace/app/review/page.tsx","utf8");
test("renders gallery only on explicit preview deployment without protected data or mutations",()=>{assert.match(review,/process\.env\.HANA_AUTH_UI_PREVIEW!=="1"\)notFound\(\)/);assert.match(review,/force-dynamic/);assert.doesNotMatch(review,/fetch\(|method:\s*["']POST/);assert.match(review,/داده‌ نمونه/);});
