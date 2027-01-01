/** Buyer header geometry: preview and authenticated real session, with no API mutations. */
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {mkdir} from "node:fs/promises";
import {chromium} from "playwright";
const servers=[];
async function start(port,preview){
 const env={...process.env,NEXT_TELEMETRY_DISABLED:"1",HANA_BUYER_REVIEW_TEST:preview?"1":"0"};
 delete env.HANA_API_BASE_URL;
 const child=spawn("npm",["run","start","--workspace","@hana/web-marketplace","--","-p",String(port),"-H","127.0.0.1"],{env,detached:true,stdio:["ignore","pipe","pipe"]});
 servers.push(child);let logs="";child.stdout.on("data",x=>logs+=x);child.stderr.on("data",x=>logs+=x);
 const base="http://127.0.0.1:"+port;
 for(let i=0;i<45;i++){if(child.exitCode!==null)throw Error(logs);try{if((await fetch(base,{signal:AbortSignal.timeout(1000)})).ok)return base;}catch{}await new Promise(r=>setTimeout(r,1000));}throw Error(logs);
}
const widths=[1920,1440,1101,1024,390,320],root="artifacts/henna-header-account";
async function assertHeader(page,width,{preview=true,long=false,home=false}={}){
 const header=page.getByTestId(home?"landing-header-top":"marketplace-header-top"),account=header.getByTestId(preview?"review-account-link":"landing-account-link");
 await account.waitFor();await page.evaluate(()=>document.fonts.ready);
 if(!preview)await account.locator('[data-account-label]').getByText("حساب کاربری",{exact:true}).waitFor();
 const geometry=await header.evaluate((h,{preview})=>{
  const r=e=>{const b=e.getBoundingClientRect();return {x:b.x,y:b.y,right:b.right,bottom:b.bottom,width:b.width,height:b.height}};
  const a=h.querySelector(preview?'[data-testid="review-account-link"]':'[data-testid="landing-account-link"]');
  const cart=[...h.querySelectorAll("a")].find(e=>e.textContent.includes("سبد خرید"));
  const name=a.querySelector("[data-account-name]"),suffix=a.querySelector("[data-account-suffix]"),label=a.querySelector("[data-account-label]"),brand=h.querySelector('a[aria-label="حنا، صفحه اصلی"]');
  return {header:r(h),account:r(a),cart:r(cart),label:r(label),suffix:suffix?r(suffix):null,name:name?r(name):null,nameClipped:name?name.scrollWidth>name.clientWidth+1:false,nowrap:getComputedStyle(label).whiteSpace==="nowrap",suffixFullyVisible:suffix?suffix.scrollWidth<=suffix.clientWidth+1:true,brand:r(brand),documentWidth:document.documentElement.scrollWidth,viewport:innerWidth};
 },{preview});
 const {account:a,cart:c,header:h,brand:b,label:l,suffix:s}=geometry;
 assert.ok(Math.abs(a.height-c.height)<=1&&Math.abs(a.y-c.y)<=1,"cart and account boxes share height and baseline "+JSON.stringify(geometry));
 assert.ok(geometry.nowrap&&l.height<=a.height&&l.y>=a.y-1&&l.bottom<=a.bottom+1,"label remains a single line");
 assert.ok(c.right<=a.x+1,"account and cart do not overlap");
 assert.ok(a.right<=b.x+1,"account and logo do not overlap");
 assert.ok(a.right<=h.right+1&&c.x>=h.x-1&&geometry.documentWidth<=width+1,"header remains inside responsive canvas");
 if(preview){assert.ok(s&&geometry.suffixFullyVisible&&s.x>=a.x-1&&s.right<=a.right+1,"account CTA must remain visible even for a long name");if(long)assert.ok(geometry.nameClipped,"long name should be visually truncated, not wrap");else if(width>=1440)assert.equal(geometry.nameClipped,false,"ordinary desktop account name must remain fully visible "+page.url()+" "+JSON.stringify(geometry));}
}
let browser;
try{
 await mkdir(root,{recursive:true});
 const base=await start(3036,true);
 browser=await chromium.launch({headless:true,...(process.env.HANA_TEST_CHROMIUM_PATH?{executablePath:process.env.HANA_TEST_CHROMIUM_PATH}:{})});
 const context=await browser.newContext({locale:"fa-IR",viewport:{width:1440,height:900}});const page=await context.newPage();
 const mutations=[];page.on("request",r=>{if(new URL(r.url()).pathname.startsWith("/api/")&&!["GET","HEAD","OPTIONS"].includes(r.method()))mutations.push(r.url())});
 await page.goto(base+"/");await page.locator('button[data-product-id="cheese"]').click();
 await page.getByRole("link",{name:"سبد خرید",exact:true}).first().click();await page.getByRole("link",{name:"مشاهده مقایسه فروشگاه‌ها"}).click();
 await page.getByTestId("auth-ui-preview").waitFor();await page.getByLabel("شماره موبایل").fill("09120000000");await page.getByRole("button",{name:"دریافت کد تأیید"}).click();
 await page.getByLabel("کد آزمایشی").fill("۱۲۳۴۵۶");await page.getByRole("button",{name:"ورود و ادامه"}).click();await page.getByTestId("preview-seller-list").waitFor();
 await page.getByTestId("review-account-link").getByText("کاربر نمونه | حساب من",{exact:true}).waitFor();
 await page.getByTestId("preview-seller-card").first().getByRole("button",{name:"انتخاب این فروشگاه"}).click();await page.getByTestId("preview-checkout-layout").waitFor();
 for(const width of widths){
  await page.setViewportSize({width,height:900});
  for(const [route,home] of [["/",true],["/buyer/cart?mode=preview",false],["/buyer/compare?mode=preview",false],["/buyer/checkout?mode=preview",false]]){
   await page.goto(base+route);await page.getByTestId("review-account-link").getByText("کاربر نمونه | حساب من",{exact:true}).waitFor();await assertHeader(page,width,{home});
   if([1440,390].includes(width)&&route.includes("checkout"))await page.getByTestId("marketplace-header-top").screenshot({path:root+"/preview-"+width+".png"});
  }
  const longName="نام بسیار طولانی برای آزمون نمایش کامل حساب کاربری و جلوگیری از شکستن چیدمان سربرگ مشتری";
  await page.evaluate(name=>{const key="henna:review-buyer:v1",buyer=JSON.parse(sessionStorage.getItem(key));sessionStorage.setItem(key,JSON.stringify({...buyer,name}));dispatchEvent(new Event("henna:review-buyer-changed"));},longName);
  await page.getByTestId("review-account-link").getByText(longName+" | حساب من",{exact:true}).waitFor();
  await assertHeader(page,width,{long:true});
  if([1440,390].includes(width))await page.getByTestId("marketplace-header-top").screenshot({path:root+"/long-"+width+".png"});
  await page.goto(base+"/");await assertHeader(page,width,{long:true,home:true});
  await page.evaluate(()=>{const key="henna:review-buyer:v1",buyer=JSON.parse(sessionStorage.getItem(key));sessionStorage.setItem(key,JSON.stringify({...buyer,name:"کاربر نمونه"}));dispatchEvent(new Event("henna:review-buyer-changed"));});
 }
 assert.deepEqual(mutations,[]);await context.close();
 // Real account control: verified, mocked session only; no real customer data or provider calls.
 const real=await start(3038,false);const realContext=await browser.newContext({locale:"fa-IR"}),r=await realContext.newPage();
 await r.route("**/api/auth/session",route=>route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({authenticated:true,accountId:"a1234567-0101-4123-8123-000000000001"})}));
 for(const width of widths){await r.setViewportSize({width,height:900});for(const [route,home] of [["/",true],["/products",false]]){
  await r.goto(real+route);await r.getByTestId("landing-account-link").getByText("حساب کاربری",{exact:true}).waitFor();
  assert.equal(await r.getByTestId("landing-account-link").getAttribute("href"),"/account");await assertHeader(r,width,{preview:false,home});
  if([1440,390].includes(width)&&!home)await r.getByTestId("marketplace-header-top").screenshot({path:root+"/real-"+width+".png"});
 }}
 await realContext.close();console.log("buyer account header browser checks passed");
}finally{await browser?.close();for(const child of servers)if(child.exitCode===null)try{process.kill(-child.pid,"SIGTERM");}catch{}}
