/** Review-only Figma offers → existing local sample cart; no order/API writes. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";
const base="http://127.0.0.1:3031";
let web,browser,logs="";
async function start(){
 web=spawn("npm",["run","start","--workspace","@hana/web-marketplace","--","-p","3031","-H","127.0.0.1"],{detached:true,stdio:["ignore","pipe","pipe"],env:{...process.env,NEXT_TELEMETRY_DISABLED:"1"}});
 web.stdout.on("data",b=>logs+=b);web.stderr.on("data",b=>logs+=b);
 for(let i=0;i<45;i++){if(web.exitCode!==null)throw Error(logs);try{if((await fetch(base,{signal:AbortSignal.timeout(1000)})).ok)return;}catch{}await new Promise(r=>setTimeout(r,1000));}
 throw Error("Next unavailable: "+logs);
}
try{
 await start();browser=await chromium.launch({headless:true,...(process.env.HANA_TEST_CHROMIUM_PATH?{executablePath:process.env.HANA_TEST_CHROMIUM_PATH}:{})});
 await mkdir("artifacts/henna-landing-review",{recursive:true});
 for(const width of [1440,1024,390,320]){
  const context=await browser.newContext({locale:"fa-IR",viewport:{width,height:900}});
  try{
   const page=await context.newPage();const mutations=[];const errors=[];
   page.on("pageerror",e=>errors.push(e.message));
   page.on("request",r=>{if(new URL(r.url()).pathname.startsWith("/api/")&&!["GET","HEAD","OPTIONS"].includes(r.method()))mutations.push(r.url())});
   await page.goto(base+"/");
   const offers=page.locator("#offers");
   await offers.getByRole("heading",{name:"پیشنهادهای امروز",exact:true}).waitFor();
   assert.equal(await offers.locator("article").count(),5);
   assert.equal(await offers.getByTestId("preview-product-add").count(),5);
   assert.equal(await offers.getByText("قیمت‌ها و پیشنهادها نمونه‌اند؛ سفارش واقعی ثبت نمی‌شود.",{exact:true}).isVisible(),true);
   assert.equal(await offers.locator("del").count(),3);
   for(const badge of ["ویژه کالابرگ","طرح حمایتی","تخفیف ویژه"])assert.ok(await offers.getByText(badge,{exact:true}).count()>0);
   await offers.scrollIntoViewIfNeeded();
   await offers.locator("article img").evaluateAll(async ns=>Promise.all(ns.map(n=>n.decode())));
   assert.equal(await offers.locator("article img").evaluateAll(ns=>ns.every(n=>n.naturalWidth>0)),true);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
   if(width!==320)await offers.screenshot({path:"artifacts/henna-landing-review/offers-"+width+".png",animations:"disabled"});
   const cheese=offers.locator('[data-product-id="cheese"]');
   const oil=offers.locator('[data-product-id="oil"]');
   await cheese.click(); await cheese.click();await oil.click();
   assert.equal(new URL(page.url()).pathname,"/");
   await page.waitForFunction(()=>document.querySelector('[data-testid="landing-preview-cart-count"]')?.textContent==="۳");
   await page.getByRole("link",{name:"سبد خرید",exact:true}).first().click();
   await page.getByTestId("preview-cart-layout").waitFor();
   assert.equal(new URL(page.url()).searchParams.get("mode"),"preview");
   assert.equal(await page.getByTestId("preview-cart-item").count(),2);
   const summaryBox=await page.getByRole("complementary",{name:"خلاصه سبد خرید"}).boundingBox();
   const firstBox=await page.getByTestId("preview-cart-item").first().boundingBox();
   const lastBox=await page.getByTestId("preview-cart-item").last().boundingBox();
   assert.ok(summaryBox&&firstBox&&lastBox);
   if(width>800)assert.ok(Math.abs(summaryBox.y-firstBox.y)<=1,"summary aligns to first item at "+width);
   else assert.ok(summaryBox.y>=lastBox.y+lastBox.height,"mobile summary follows items at "+width);
   const milk=page.locator('[data-testid="preview-cart-item"][data-product-id="cheese"]');
   assert.match(await milk.textContent(),/۲/);
   assert.match(await page.getByTestId("preview-cart-page").textContent(),/۲۱۹٬۰۰۰ تومان/);
   await milk.getByRole("button",{name:/افزایش تعداد/}).click();
   assert.match(await page.getByTestId("preview-cart-page").textContent(),/۲۸۴٬۰۰۰ تومان/);
   await milk.getByRole("button",{name:/کاهش تعداد/}).click();
   assert.match(await page.getByTestId("preview-cart-page").textContent(),/۲۱۹٬۰۰۰ تومان/);
   if(width!==320)await page.getByTestId("preview-cart-page").screenshot({path:"artifacts/henna-landing-review/cart-"+width+".png",animations:"disabled"});
   await page.reload();await page.getByTestId("preview-cart-layout").waitFor();
   assert.equal(await page.getByTestId("preview-cart-item").count(),2);
   const compare=page.getByRole("link",{name:"مشاهده مقایسه فروشگاه‌ها"});
   assert.equal(await compare.getAttribute("href"),"/buyer/compare?mode=preview");
   await page.locator('[data-testid="preview-cart-item"][data-product-id="oil"]').getByRole("button",{name:/حذف کالا/}).click();
   assert.equal(await page.getByTestId("preview-cart-item").count(),1);
   await page.locator('[data-testid="preview-cart-item"][data-product-id="cheese"]').getByRole("button",{name:/حذف کالا/}).click();
   await page.getByRole("heading",{name:"سبد خرید خالی است"}).waitFor();
   // Compare using the existing labelled sample cart; no provider or order.
   await page.goto(base+"/");
   for(const id of ["cheese","yogurt","rice"])await page.locator('button[data-product-id="'+id+'"]').click();
   await page.getByRole("link",{name:"سبد خرید",exact:true}).first().click();
   await page.getByRole("link",{name:"مشاهده مقایسه فروشگاه‌ها"}).click();
   await page.getByTestId("preview-seller-list").waitFor();
   const sellers=page.getByTestId("preview-seller-card");
   assert.equal(await sellers.count(),3);
   const delivery=page.getByRole("button",{name:"زمان تحویل",exact:true});
   assert.equal(await delivery.isEnabled(),true);
   await delivery.click();
   assert.equal(await delivery.getAttribute("aria-pressed"),"true");
   assert.equal(await sellers.first().getAttribute("data-seller-id"),"store-2");
   assert.equal(await sellers.last().getAttribute("data-seller-id"),"store-3");
   const incomplete=page.locator('[data-seller-id="store-3"]');
   assert.equal(await incomplete.getByRole("button",{name:"انتخاب این فروشگاه"}).isDisabled(),true);
   assert.equal(await incomplete.getByTestId("preview-missing-item").count(),2);
   if(width===1440||width===390)await page.getByTestId("preview-comparison-content").screenshot({path:"artifacts/henna-landing-review/compare-"+width+".png",animations:"disabled"});
   await incomplete.locator('[data-original-id="yogurt"]').getByRole("button",{name:"تأیید جایگزینی"}).click();
   assert.equal(await incomplete.getByTestId("preview-missing-item").count(),1);
   assert.equal(await incomplete.getByRole("button",{name:"انتخاب این فروشگاه"}).isDisabled(),true);
   await incomplete.locator('[data-original-id="rice"]').getByRole("button",{name:"تأیید جایگزینی"}).click();
   assert.equal(await incomplete.getByTestId("preview-missing-item").count(),0);
   await incomplete.getByRole("button",{name:"انتخاب این فروشگاه"}).click();
   await page.getByRole("link",{name:"ادامه به بازبینی سبد"}).click();
   await page.getByTestId("preview-review-layout").waitFor();
   assert.equal(await page.getByTestId("preview-review-item").count(),3);
   assert.match(await page.getByTestId("preview-review-page").textContent(),/ماست همزده پرچرب \(برند جایگزین\)/);
   assert.match(await page.getByTestId("preview-review-page").textContent(),/برنج هاشمی \(بسته جایگزین\)/);
   assert.match(await page.getByTestId("preview-review-page").textContent(),/۷۲۰٬۰۰۰ تومان/);
   await page.getByRole("link",{name:"ادامه ثبت سفارش"}).click();
   await page.getByTestId("preview-checkout-layout").waitFor();
   assert.equal(await page.getByTestId("preview-checkout-total").textContent(),"۷۲۰٬۰۰۰ تومان");
   assert.deepEqual(mutations,[]);assert.deepEqual(errors,[]);
  }finally{await context.close();}
 }
 console.log("Review cards, image decoding, RTL desktop/mobile, add, count, quantity, totals, reload, removal and no mutations passed.");
}finally{if(browser)await browser.close();if(web?.pid){try{process.kill(-web.pid,"SIGTERM")}catch{}}}
