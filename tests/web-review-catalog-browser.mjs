/** Browser proof for exact isolated review catalog. Build with
 * NEXT_PUBLIC_HANA_LANDING_CART_PREVIEW=true before running. */
import assert from "node:assert/strict";
import http from "node:http";
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const base="http://127.0.0.1:3032";
let web,browser,logs="";
async function start(){
 web=spawn("npm",["run","start","--workspace","@hana/web-marketplace","--","-p","3032","-H","127.0.0.1"],{
  detached:true,stdio:["ignore","pipe","pipe"],
  env:{...process.env,NEXT_TELEMETRY_DISABLED:"1",HANA_BUYER_REVIEW_TEST:"1",HANA_API_BASE_URL:""}
 });
 web.stdout.on("data",b=>logs+=b);web.stderr.on("data",b=>logs+=b);
 for(let i=0;i<45;i++){
  if(web.exitCode!==null)throw Error(logs);
  try{if((await fetch(base,{signal:AbortSignal.timeout(1000)})).ok)return;}catch{}
  await new Promise(r=>setTimeout(r,1000));
 }
 throw Error("Next unavailable: "+logs);
}
try{
 await start();
 browser=await chromium.launch({headless:true,...(process.env.HANA_TEST_CHROMIUM_PATH?{executablePath:process.env.HANA_TEST_CHROMIUM_PATH}:{})});
 await mkdir("artifacts/henna-landing-review",{recursive:true});
 // The identical build must not expose sample results through an unknown host.
 const outside=await new Promise((resolve,reject)=>{http.get(base+"/products",{headers:{Host:"untrusted.example"}},res=>{let html="";res.on("data",chunk=>html+=chunk);res.on("end",()=>resolve({status:res.statusCode,html}));}).on("error",reject);});
 assert.equal(outside.status,200);
 assert.doesNotMatch(outside.html,/data-testid="review-catalog-preview"/);
 for(const width of [1920,1440,1024,390,320]){
  const context=await browser.newContext({locale:"fa-IR",viewport:{width,height:900}});
  try{
   const page=await context.newPage();
   const errors=[],apiRequests=[];
   page.on("pageerror",e=>errors.push(e.message));
   page.on("request",r=>{if(new URL(r.url()).pathname.startsWith("/api/"))apiRequests.push(r.url())});
   const catalog=page.getByTestId("review-catalog-preview");
   const categories=page.getByTestId("review-catalog-categories");
   const filters=page.getByTestId("review-catalog-filters");
   const products=page.getByTestId("review-catalog-product");
   const visibleIds=()=>products.evaluateAll(list=>list.map(p=>p.getAttribute("data-product-id")));
   async function expectIds(expected){
    await page.waitForFunction(expected=>{
     const actual=Array.from(document.querySelectorAll('[data-testid="review-catalog-product"]')).map(p=>p.getAttribute("data-product-id"));
     return JSON.stringify(actual)===JSON.stringify(expected);
    },expected);
    assert.deepEqual(await visibleIds(),expected);
   }

   await page.goto(base+"/products");
   await catalog.waitFor();
   await page.getByTestId("marketplace-category-nav").waitFor();
   assert.equal(await categories.count(),0,"/products must not duplicate category filters with a visual ribbon");
   assert.equal(await filters.getByRole("checkbox").count(),11);
   const contentBounds=await catalog.locator(":scope > div").boundingBox();
   const headerBounds=await page.getByTestId("marketplace-header-top").boundingBox();
   assert.ok(Math.abs(contentBounds.x-headerBounds.x)<1 && Math.abs(contentBounds.width-headerBounds.width)<1,
     "catalog edges must match the shared header at "+width+"px");
   const filterBounds=await filters.boundingBox();
   const sortBounds=await catalog.getByRole("group",{name:"مرتب‌سازی کالاهای نمونه"}).boundingBox();
   if(width>620)assert.ok(Math.abs(filterBounds.y-sortBounds.y)<1,"filter and sorting card top edges must align at "+width+"px");
   else assert.ok(filterBounds.y+filterBounds.height<=sortBounds.y,"mobile cards remain stacked");
   await expectIds(["cheese","yogurt","rice","oil","tea"]);
   for(const label of ["کالابرگ","طرح ویژه حنا","تخفیف طلایی"])
    assert.ok(await products.getByText(label,{exact:true}).count()>0);
   await products.locator("img").evaluateAll(async ns=>Promise.all(ns.map(n=>n.decode())));
   assert.equal(await products.locator("img").evaluateAll(ns=>ns.every(n=>n.naturalWidth>0)),true);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
   if(width!==320)await catalog.screenshot({path:"artifacts/henna-landing-review/catalog-"+width+".png",animations:"disabled"});
   await catalog.getByRole("button",{name:"مشاهده همه پیشنهادها"}).click();
   await expectIds(["cheese","yogurt","rice","oil","tea","honey","eggs","walnut"]);
   await filters.getByRole("checkbox",{name:"لبنیات محلی",exact:true}).check();
   await expectIds(["cheese","yogurt","eggs"]);
   await catalog.getByRole("button",{name:"گران‌ترین",exact:true}).click();
   await expectIds(["eggs","cheese","yogurt"]);
   const cheese=products.filter({hasText:"پنیر سفید ایرانی ممتاز"});
   await cheese.getByTestId("preview-product-add").click();
   const quantity=page.getByTestId("preview-product-quantity").filter({has:page.getByRole("button",{name:/افزایش تعداد پنیر/})});
   await quantity.waitFor();
   await quantity.getByRole("button",{name:/افزایش تعداد پنیر/}).click();
   assert.equal(await quantity.locator("span").textContent(),"۲");
   await quantity.getByRole("button",{name:/کاهش تعداد پنیر/}).click();
   assert.equal(await quantity.locator("span").textContent(),"۱");
   assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem("henna:landing-preview-cart:v1"))),[{productId:"cheese",quantity:1}]);
   const share=page.url();
   await page.reload();
   await expectIds(["eggs","cheese","yogurt"]);
   assert.equal(page.url(),share);
   assert.equal(await page.getByTestId("preview-product-quantity").locator("span").textContent(),"۱");
   await filters.getByRole("checkbox",{name:"تخفیف‌های طلایی",exact:true}).check();
   await page.getByTestId("review-catalog-empty").waitFor();
   await page.getByTestId("marketplace-category-nav").getByRole("link",{name:"طرح‌های ویژه حنا",exact:true}).click();
   await expectIds(["yogurt"]);
   await page.getByRole("searchbox",{name:"جست‌وجو در کالاها"}).fill("روغن آفتابگردان");
   await page.getByRole("searchbox",{name:"جست‌وجو در کالاها"}).press("Enter");
   await expectIds(["oil"]);
   await page.goto(base+"/categories/local-dairy");
   await categories.waitFor();
   assert.equal(await categories.getByRole("button").count(),7,"dedicated category landing remains unchanged");
   await categories.locator("img").evaluateAll(async ns=>Promise.all(ns.map(n=>n.decode())));
   assert.equal(await categories.locator("img").evaluateAll(ns=>ns.every(n=>n.naturalWidth>0)),true);
   await expectIds(["cheese","yogurt","eggs"]);
   await page.getByTestId("preview-product-quantity").getByRole("button",{name:/کاهش تعداد پنیر/}).click();
   await page.locator('[data-testid="preview-product-add"][data-product-id="cheese"]').waitFor();
   assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem("henna:landing-preview-cart:v1"))),[]);
   await page.goto(base+"/products?categoryId=invalid");
   await page.getByTestId("review-catalog-invalid").waitFor();
   assert.equal(await products.count(),0);
   assert.deepEqual(apiRequests,[]);
   assert.deepEqual(errors,[]);
  }finally{await context.close();}
 }
 console.log("Review-only catalog: host gate, product/category images, features, sorting, normalized search, cart stepper, narrow RTL and API-free sample passed.");
}finally{
 if(browser)await browser.close();
 if(web?.pid)try{process.kill(-web.pid,"SIGTERM");}catch{}
}
