/** Real Chromium regression: direct buyer/seller APK URLs and mobile layout. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chromium } from "playwright";

const base="http://127.0.0.1:3023";
const buyer="https://github.com/mahdimarzooghi4-debug/henna/releases/download/hana-review-1ee7945/hana-buyer-preview.apk";
const seller="https://github.com/mahdimarzooghi4-debug/henna/releases/download/hana-review-1ee7945/hana-seller-preview.apk";
let server, browser, logs="";
async function startWeb(){
 server=spawn("npm",["run","start","--workspace","@hana/web-marketplace","--","-p","3023","-H","127.0.0.1"],{
  detached:true,stdio:["ignore","pipe","pipe"],
  env:{...process.env,NEXT_TELEMETRY_DISABLED:"1",HANA_AUTH_UI_PREVIEW:"1"},
 });
 server.stdout.on("data",b=>{logs+=b.toString();});
 server.stderr.on("data",b=>{logs+=b.toString();});
 for(let n=0;n<45;n++){
  if(server.exitCode!==null) throw Error("Next exited: "+logs);
  try{if((await fetch(base+"/download",{signal:AbortSignal.timeout(1000)})).ok)return;}catch{}
  await new Promise(resolve=>setTimeout(resolve,1000));
 }
 throw Error("Next not ready: "+logs);
}
async function main(){
 await startWeb();
 browser=await chromium.launch({headless:true});
 const page=await browser.newPage({viewport:{width:1440,height:900},locale:"fa-IR"});
 const errors=[];
 page.on("pageerror",e=>errors.push(e.message));
 for(const width of [320,360,390,560,768,900,1440]){
  await page.setViewportSize({width,height:900});
  await page.goto(base+"/download");
  await page.getByTestId("download-app-page").waitFor();
  const buyerLink=page.getByTestId("download-android-buyer");
  const sellerLink=page.getByTestId("download-android-seller");
  assert.equal(await buyerLink.getAttribute("href"),buyer);
  assert.equal(await sellerLink.getAttribute("href"),seller);
  assert.equal(await buyerLink.getAttribute("target"),null,"Android download stays in the same tab");
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true,
    "horizontal overflow on /download at "+width);
  const rect=await buyerLink.boundingBox();
  assert.ok(rect && rect.x>=0 && rect.x+rect.width<=width+1 && rect.height>=44,
    "buyer download must be touchable within viewport at "+width);
  assert.equal(await page.getByRole("heading",{name:"دریافت اپلیکیشن حنا"}).isVisible(),true);
 }
 for(const width of [320,390,760,1440]){
  await page.setViewportSize({width,height:900});
  await page.goto(base+"/");
  assert.equal(await page.title(),"حنا","approved homepage browser title");
  const tabIcon=page.locator('link[rel="icon"]');
  assert.equal(await tabIcon.count(),1,"one tab icon");
  assert.equal(await tabIcon.getAttribute("type"),"image/png");
  assert.match(await tabIcon.getAttribute("href"),/^\/icon\.png(?:\?|$)/);
  if(width===320){
   const iconResponse=await page.request.get(base+await tabIcon.getAttribute("href"));
   assert.equal(iconResponse.status(),200);
   assert.match(iconResponse.headers()["content-type"],/^image\/png/);
   assert.equal((await iconResponse.body()).subarray(0,8).toString("hex"),"89504e470d0a1a0a");
  }
  // Recover the owner-approved homepage-only navigation assertions from legacy #203.
  // Destinations reflect the current collection contract, not obsolete landing anchors.
  const navigation=page.getByRole("navigation",{name:"دسته‌بندی اصلی",exact:true});
  await navigation.waitFor();
  const links=navigation.getByRole("link");
  assert.deepEqual(await links.allTextContents(),[
   "تخفیف‌های طلایی","کالابرگ الکترونیکی","طرح‌های ویژه حنا","همه دسته‌ها",
  ],"approved homepage links at "+width);
  assert.deepEqual(await links.evaluateAll(nodes=>nodes.map(node=>node.getAttribute("href"))),[
   "/products?collection=golden","/products?collection=kalabarg",
   "/products?collection=henna","/products",
  ],"current authoritative collection routes at "+width);
  // The existing responsive chrome hides the header seller CTA at <=640px.
  // Verify its DOM contract at every width, and the actual visible signup path.
  const header=page.getByTestId("landing-header-top");
  const signup=header.locator('a[href="/seller/register"]');
  assert.equal(await signup.count(),1,"one seller signup destination in header at "+width);
  assert.equal((await signup.textContent()).trim(),"ثبت‌نام فروشگاه‌ها","approved header signup label at "+width);
  assert.equal(await signup.isVisible(),width>640,"existing header signup visibility at "+width);
  if(width>640){
   assert.equal(await header.getByRole("link",{name:"ثبت‌نام فروشگاه‌ها",exact:true}).count(),1);
  }else{
   const footerSignup=page.getByTestId("landing-footer-top").getByRole("link",{name:"ثبت فروشگاه جدید",exact:true});
   assert.equal(await footerSignup.count(),1,"one accessible footer signup link at "+width);
   assert.equal(await footerSignup.isVisible(),true,"mobile footer signup remains visible at "+width);
   assert.equal(await footerSignup.getAttribute("href"),"/seller/register");
  }
  for(const removed of ["نیازمندی‌های محلی","فروشندگان و ارائه‌دهندگان","کالاها و خدمات"]){
   assert.equal(await navigation.getByRole("link",{name:removed,exact:true}).count(),0);
  }
  const cta=page.getByRole("heading",{name:"حنا؛ بازارگاه گرم و عادلانه محله شما"});
  await cta.waitFor();
  assert.equal(await cta.isVisible(),true,"mobile home CTA visible at "+width);
  const ctaLink=page.getByRole("link",{name:"شروع پر کردن سبد خرید"});
  const rect=await ctaLink.boundingBox();
  assert.ok(rect && rect.height>=44 && rect.width>=100 && rect.x>=0 && rect.x+rect.width<=width+1,
    "mobile CTA action touchable and not clipped at "+width);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true,
    "horizontal overflow on homepage at "+width);
 }
 await page.setViewportSize({width:390,height:900});
 await page.route("**/releases/download/hana-review-1ee7945/*.png",r=>r.abort());
 await page.goto(base+"/review");
 await page.getByRole("heading",{name:"بازبینی تصویری حنا",exact:true}).waitFor();
 assert.equal(await page.getByText("این صفحه فقط برای بررسی ظاهر است.",{exact:false}).isVisible(),true);
 assert.equal(await page.locator("details").count(),45);
 await page.getByText("تخصیص حمایتی اقساطی",{exact:true}).click();
 const shown=page.locator("details[open] img");
 assert.equal(await shown.getAttribute("src"),"https://github.com/mahdimarzooghi4-debug/henna/releases/download/hana-review-1ee7945/ai-admin-ai-sponsored-credit-preview-desktop.png");
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
 assert.deepEqual(errors,[]);
 console.log("Buyer/seller APK links and 320/360/390/560/768/900/1440px responsive layouts passed");
}
try{await main();}
finally{
 if(browser)await browser.close();
 if(server?.pid){try{process.kill(-server.pid,"SIGTERM");}catch{}}
}
