/** Isolated owner review only. No seller commerce, account or session calls. */
import assert from "node:assert/strict";
import http from "node:http";
import {spawn} from "node:child_process";
import {mkdir} from "node:fs/promises";
import {chromium} from "playwright";
const base="http://127.0.0.1:3045", seller=base+"/seller?mode=preview";
let web,backendConfiguredWeb,browser,logs="";
const nav=["seller-dashboard","seller-orders","seller-offers","seller-inventory","seller-pricing","seller-settlements","seller-reports","seller-notifications","seller-profile","seller-activity","seller-support"];
try {
 web=spawn("npm",["run","start","--workspace","@hana/web-marketplace","--","-p","3045","-H","127.0.0.1"],{detached:true,stdio:["ignore","pipe","pipe"],env:{...process.env,HANA_BUYER_REVIEW_TEST:"1",NEXT_PUBLIC_HANA_LANDING_CART_PREVIEW:"true",HANA_API_BASE_URL:"",NEXT_TELEMETRY_DISABLED:"1"}});
 web.stdout.on("data",b=>logs+=b);web.stderr.on("data",b=>logs+=b);
 let ready=false;for(let i=0;i<45;i++){if(web.exitCode!==null)throw Error(logs);try{if((await fetch(seller,{signal:AbortSignal.timeout(1000)})).ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,1000));}assert.ok(ready,logs);
 const getHtml=(url,host)=>new Promise((resolve,reject)=>{http.get(url,{headers:{Host:host}},r=>{let body="";r.on("data",b=>body+=b);r.on("end",()=>resolve(body));}).on("error",reject)});
 const outside=await getHtml(seller,"untrusted.example");
 assert.doesNotMatch(outside,/data-testid="review-seller-panel"/);assert.doesNotMatch(outside,/فروشگاه نمونه حنا/);
 for(const host of ["henna-main-review.onrender.com","hennamarket.ir"]){const html=await getHtml(base+"/seller",host);assert.match(html,/data-testid="review-seller-panel"/,host+": direct owner review route");}
 assert.doesNotMatch(await getHtml(seller,"henna-main-review.onrender.com.evil.example"),/data-testid="review-seller-panel"/);
 assert.doesNotMatch(await getHtml(base+"/seller/orders/11111111-1111-4111-8111-111111111111/invoice?mode=preview","untrusted.example"),/data-testid="review-seller-invoice"/);
 browser=await chromium.launch({headless:true,...(process.env.HANA_TEST_CHROMIUM_PATH?{executablePath:process.env.HANA_TEST_CHROMIUM_PATH}:{})});
 await mkdir("artifacts/henna-seller-review",{recursive:true});
 for(const width of [1440,390]){
  const context=await browser.newContext({viewport:{width,height:900},locale:"fa-IR",timezoneId:"Asia/Tehran"});
  try {
   const page=await context.newPage(),api=[],errors=[];page.on("request",r=>{if(new URL(r.url()).pathname.startsWith("/api/"))api.push(r.method()+" "+r.url())});page.on("pageerror",e=>errors.push(e.message));
   await page.goto(seller);
   await page.getByTestId("review-seller-panel").waitFor();
   await page.getByTestId("review-seller-disclosure").waitFor();
   assert.equal((await context.cookies()).length,0,"preview must not create credentials");
   const menu=page.getByRole("navigation",{name:"ناوبری پنل فروشنده",includeHidden:true});
   assert.equal(await menu.locator("a").count(),nav.length);
   const pageHeadings={"seller-dashboard":"پیشخوان مدیریت کسب‌وکار","seller-orders":"سفارش‌های فروشگاه","seller-offers":"کالاهای فروشگاه","seller-inventory":"موجودی کالاها","seller-pricing":"قیمت‌گذاری کالاها","seller-settlements":"ریز تسویه فاکتورها","seller-reports":"گزارش عملیاتی فروشگاه","seller-notifications":"اعلان‌های داخلی","seller-profile":"اطلاعات کسب‌وکار","seller-activity":"محدوده فعالیت","seller-support":"پشتیبانی"};
   for(const anchor of nav){
    if(width===390)await page.getByRole("button",{name:"منو",exact:true}).click();
    const link=menu.locator('a[href="#'+anchor+'"]');
    await link.click();
    await page.waitForURL(new RegExp("#"+anchor+"$"));
    await page.locator("#"+anchor).waitFor();
    await page.getByRole("heading",{name:pageHeadings[anchor],exact:true}).waitFor();
    assert.equal(await link.getAttribute("aria-current"),"location");
    if(anchor!=="seller-dashboard")assert.equal(await page.locator("#seller-dashboard").count(),0);
    assert.equal(await page.getByTestId("review-seller-sections").count(),0,"must use actual production components, not duplicate cards");
    if(anchor==="seller-orders"){
      await page.getByRole("button",{name:"شروع آماده‌سازی"}).waitFor();
      assert.ok(await page.getByRole("button",{name:"شروع آماده‌سازی"}).isDisabled());
      assert.ok(await page.getByRole("button",{name:"لغو سفارش"}).isDisabled());
    }
    if(anchor==="seller-offers"){
      const input=page.getByPlaceholder("نام کالا",{exact:true});await input.fill("ماست");
      await input.locator("xpath=ancestor::form").getByRole("button",{name:"جست‌وجو"}).click();
      const product=page.getByRole("button",{name:/ماست همزده نمونه/});await product.waitFor();await product.click();
      assert.ok(await page.getByRole("button",{name:"ثبت پیشنهاد",exact:true}).isDisabled());
      await page.waitForFunction(()=>Array.from(document.querySelectorAll(".seller-offer-result img")).some(img=>img.complete&&img.naturalWidth>0));
      await page.getByRole("button",{name:"بارگیری کالاهای بسته‌بندی"}).click();
      await page.getByLabel("شناسه کالا از فهرست کالاهای منتشرشده").selectOption({label:"ماست همزده نمونه"});
      assert.ok(await page.getByRole("button",{name:"ذخیره مشخصات",exact:true}).isDisabled());
      const packaging=page.locator('section[data-figma-node="886:2"]');
      await packaging.getByLabel("تعداد کیسه برای هر واحد (الزامی)").waitFor({state:"visible"});
      assert.ok(await packaging.getByLabel("تعداد کیسه برای هر واحد (الزامی)").isDisabled());
      await packaging.getByLabel("رده بار (الزامی)").scrollIntoViewIfNeeded();
      await page.screenshot({path:"artifacts/henna-seller-review/seller-packaging-fields-"+width+".png",animations:"disabled"});
    }
    if(anchor==="seller-inventory"){await page.getByRole("button",{name:"توقف موقت سفارش‌های جدید"}).waitFor();assert.ok(await page.getByRole("button",{name:"توقف موقت سفارش‌های جدید"}).isDisabled());}
    if(anchor==="seller-settlements"){await page.getByRole("heading",{name:"تسویه تجمیعی روزانه"}).waitFor();await page.getByRole("button",{name:"تأیید شرایط و نرخ قرارداد"}).waitFor();assert.ok(await page.getByRole("button",{name:"تأیید شرایط و نرخ قرارداد"}).isDisabled());}
    if(anchor==="seller-support"){await page.getByRole("button",{name:"ثبت تیکت",exact:true}).waitFor();assert.ok(await page.getByRole("button",{name:"ثبت تیکت",exact:true}).isDisabled());}
    assert.equal(await page.getByText("جمع مبالغ گزارش تأیید نشد؛ دوباره تلاش کنید.").count(),0);
    assert.equal(await page.getByText("جمع مبالغ این تسویه تأیید نشد.").count(),0);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await page.evaluate(()=>window.scrollTo({top:0,behavior:"instant"}));
    await page.waitForFunction(()=>window.scrollY===0);
    if(width===390)assert.ok(await page.getByRole("button",{name:"منو",exact:true}).isVisible());
    await page.screenshot({path:"artifacts/henna-seller-review/"+anchor+"-"+width+".png",animations:"disabled",fullPage:true});
   }
   await page.goto(seller+"#seller-orders");await page.getByRole("link",{name:"مشاهده فاکتور",exact:true}).click();
   await page.getByTestId("review-seller-invoice").waitFor();
   await page.getByRole("heading",{name:"فاکتور نمونه آزمایشی — فاقد اعتبار مالی"}).waitFor();
   assert.equal(await page.locator("iframe[title=\"فاکتور نمونه حنا\"]").getAttribute("sandbox"),"");
   await page.getByRole("link",{name:"بازگشت به سفارش‌ها"}).click();
   await page.waitForURL(/\/seller\?mode=preview#seller-orders$/);
   await page.getByTestId("review-seller-panel").waitFor();
   await page.goto(base+"/seller/orders/44444444-4444-4444-8444-444444444444/invoice?mode=preview");
   assert.equal(await page.getByTestId("review-seller-invoice").count(),0,"unrelated invoice cannot be read in review");
   await page.goto(seller);
   await page.getByTestId("review-seller-panel").waitFor();
   await page.screenshot({path:"artifacts/henna-seller-review/seller-"+width+".png",animations:"disabled"});
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   assert.deepEqual(api,[]);assert.deepEqual(errors,[]);assert.deepEqual(await page.evaluate(()=>({local:localStorage.length,session:sessionStorage.length})),{local:0,session:0});
  }finally{await context.close();}
 }
 backendConfiguredWeb=spawn("npm",["run","start","--workspace","@hana/web-marketplace","--","-p","3046","-H","127.0.0.1"],{detached:true,stdio:["ignore","pipe","pipe"],env:{...process.env,HANA_BUYER_REVIEW_TEST:"1",NEXT_PUBLIC_HANA_LANDING_CART_PREVIEW:"true",HANA_API_BASE_URL:"https://unavailable.invalid",NEXT_TELEMETRY_DISABLED:"1"}});
 let gateLogs="";backendConfiguredWeb.stdout.on("data",b=>gateLogs+=b);backendConfiguredWeb.stderr.on("data",b=>gateLogs+=b);
 let gateReady=false;for(let i=0;i<45;i++){if(backendConfiguredWeb.exitCode!==null)throw Error(gateLogs);try{if((await fetch("http://127.0.0.1:3046/seller",{signal:AbortSignal.timeout(1000)})).ok){gateReady=true;break;}}catch{}await new Promise(r=>setTimeout(r,1000));}assert.ok(gateReady,gateLogs);
 assert.doesNotMatch(await getHtml("http://127.0.0.1:3046/seller?mode=preview","hennamarket.ir"),/data-testid="review-seller-panel"/,"backend configured disables demo even on review domain");
 assert.doesNotMatch(await getHtml("http://127.0.0.1:3046/seller/orders/11111111-1111-4111-8111-111111111111/invoice?mode=preview","hennamarket.ir"),/data-testid="review-seller-invoice"/,"backend configured disables demo invoice");
 console.log("Seller preview: 11 owner review sections, sample invoice, disabled writes, strict host gate and API-free desktop/mobile passed.");
}finally{if(browser)await browser.close();if(web?.pid)try{process.kill(-web.pid,"SIGTERM")}catch{}if(backendConfiguredWeb?.pid)try{process.kill(-backendConfiguredWeb.pid,"SIGTERM")}catch{}}
