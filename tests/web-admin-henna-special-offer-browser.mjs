import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {chromium} from "playwright";

const port=3037,base="http://127.0.0.1:"+port;
const id=n=>"a1234567-0101-4123-8123-"+String(n).padStart(12,"0"),actor=id(10);
const candidates=[
 {offerId:id(1),sellerId:id(2),sellerName:"فروشگاه آفتاب",productId:id(3),productName:"ماست همزده",regularUnitPriceRial:1000000,offerVersion:4,stock:6},
 {offerId:id(4),sellerId:id(5),sellerName:"فروشگاه بهار",productId:id(6),productName:"پنیر تازه",regularUnitPriceRial:800000,offerVersion:2,stock:9},
];
const json=(body,status=200)=>({status,contentType:"application/json; charset=utf-8",headers:{"Cache-Control":"no-store"},body:JSON.stringify(body)});
const assertVisible=async locator=>{await locator.waitFor({state:"visible"});assert.ok(await locator.isVisible());};
let web,browser,logs="",plan=null,firstSave=null,writeCount=0,reads=0,authorized=true;
try{
 web=spawn("npm",["run","start","--workspace","@hana/web-marketplace","--","-p",String(port),"-H","127.0.0.1"],{detached:true,stdio:["ignore","pipe","pipe"],env:{...process.env,NEXT_TELEMETRY_DISABLED:"1"}});
 web.stdout.on("data",d=>logs+=d);web.stderr.on("data",d=>logs+=d);
 let ready=false;for(let i=0;i<60;i++){if(web.exitCode!==null)throw Error(logs);try{if((await fetch(base+"/auth")).ok){ready=true;break;}}catch{}await new Promise(resolve=>setTimeout(resolve,500));}if(!ready)throw Error("web not ready "+logs);
 browser=await chromium.launch({headless:true});const context=await browser.newContext({viewport:{width:1366,height:900}}),page=await context.newPage(),errors=[];
 page.on("pageerror",err=>errors.push(String(err)));
 await page.route("**/api/**",async route=>{
  const req=route.request(),u=new URL(req.url()),path=u.pathname;
  if(path==="/api/admin/workforce/capabilities")return route.fulfill(json({accountId:actor,admin:false,support:!authorized,operations:false,finance:authorized}));
  if(!path.startsWith("/api/admin/finance/henna-special-offer/"))return route.fulfill(json({},503));
  assert.equal(authorized,true,"denied account attempted to fetch special offer data");
  const suffix=path.split("/henna-special-offer/")[1];
  if(req.method()==="GET"){
   reads++;assert.equal(u.searchParams.get("page"),"1");
   if(suffix==="candidates"){const search=u.searchParams.get("search")??"";return route.fulfill(json({items:candidates.filter(c=>(c.sellerName+" "+c.productName).includes(search)),page:1,pageSize:20}));}
   assert.equal(suffix,"plans");return route.fulfill(json({items:plan?[plan]:[],page:1,pageSize:20,operationallyAvailable:false}));
  }
  assert.equal(req.method(),"POST");const input=req.postDataJSON(),key=req.headers()["idempotency-key"];
  assert.match(key,/^[a-f0-9-]{36}$/i);assert.equal(req.headers()["x-hana-expected-actor"],actor);writeCount++;
  if(suffix==="plans"){
   assert.equal(input.expectedVersion,0);assert.equal(input.name,"طرح مرورگر");assert.equal(input.budgetRial,5000000);assert.equal(input.terms.length,1);
   assert.deepEqual(input.terms[0],{offerId:candidates[0].offerId,expectedOfferVersion:4,buyerUnitPriceRial:700000,quantityCap:10});
   assert.ok(Date.parse(input.endUtc)>Date.parse(input.startUtc));
   if(!firstSave){firstSave={input,key};return route.fulfill(json({},503));}
   assert.deepEqual({input,key},firstSave,"retry must retain exact plan identity and idempotency key");
   const {stock,...c}=candidates[0];plan={planId:input.planId,version:1,state:"DRAFT",name:input.name,startUtc:input.startUtc,endUtc:input.endUtc,budgetRial:input.budgetRial,reservedRial:0,remainingRial:input.budgetRial,terms:[{...c,buyerUnitPriceRial:700000,quantityCap:10}],approvalReference:null,approvedAtUtc:null,updatedAtUtc:"2027-01-01T00:00:00Z"};
  }else if(suffix==="plans/approve"){
   assert.deepEqual(input,{planId:plan.planId,expectedVersion:1,approvalReference:"مصوبه تست"});plan={...plan,version:2,state:"APPROVED",approvalReference:input.approvalReference,approvedAtUtc:"2027-01-01T00:01:00Z"};
  }else if(suffix==="plans/disable"){
   assert.deepEqual(input,{planId:plan.planId,expectedVersion:2});plan={...plan,version:3,state:"DISABLED"};
  }else throw Error("unexpected special-offer action "+suffix);
  return route.fulfill(json(plan));
 });
 await page.goto(base+"/admin/finance");
 await page.getByRole("link",{name:"طرح ویژه حنا",exact:true}).click();
 await page.waitForURL("**/admin/finance/henna-special-offer");
 await assertVisible(page.getByRole("heading",{name:"طرح ویژه حنا",exact:true}));
 await assertVisible(page.getByText("فروشگاه بهار",{exact:true}));
 await page.getByLabel("جست‌وجوی نام فروشگاه یا کالا").fill("آفتاب");
 await page.getByRole("button",{name:"جست‌وجو",exact:true}).click();
 await assertVisible(page.getByText("فروشگاه آفتاب",{exact:true}));
 await page.getByText("فروشگاه بهار",{exact:true}).waitFor({state:"hidden"});
 await page.getByRole("button",{name:"پاک کردن جست‌وجو"}).click();
 await assertVisible(page.getByText("فروشگاه بهار",{exact:true}));
 await page.getByRole("row").filter({hasText:"فروشگاه آفتاب"}).getByRole("button",{name:"افزودن به طرح"}).click();
 await page.getByLabel("نام طرح",{exact:true}).fill("طرح مرورگر");
 await page.getByLabel("بودجه کل طرح (تومان)",{exact:true}).fill("۵۰۰٬۰۰۰");
 await page.getByLabel("شروع طرح، تاریخ و ساعت تهران").fill("۱۴۹۰/۰۱/۰۱ ۰۹:۰۰");
 await page.getByLabel("پایان طرح، تاریخ و ساعت تهران").fill("۱۴۹۰/۰۱/۰۲ ۲۳:۵۹");
 await page.getByLabel("قیمت مشتری (تومان)",{exact:true}).fill("۱۰۰٬۰۰۰");
 await page.getByLabel("سقف تعداد در طرح").fill("۱۰");
 assert.ok(await page.getByRole("button",{name:"ثبت پیش‌نویس طرح"}).isDisabled(),"no subsidy when price equals regular");
 await page.getByLabel("قیمت مشتری (تومان)",{exact:true}).fill("۷۰٬۰۰۰");
 await assertVisible(page.getByText("سقف جمع پیشنهادی کالاها:",{exact:false}));
 await assertVisible(page.getByRole("cell",{name:"۳۰۰٬۰۰۰ تومان",exact:true}));
 await page.getByRole("button",{name:"ثبت پیش‌نویس طرح"}).click();
 await assertVisible(page.getByRole("alert").filter({hasText:"ثبت طرح تأیید نشد"}));
 await page.getByRole("button",{name:"ثبت پیش‌نویس طرح"}).click();
 await assertVisible(page.getByText("پیش‌نویس طرح ثبت شد.",{exact:true}));
 await assertVisible(page.getByText("ایجاد بدهی نیست.",{exact:false}));
 await assertVisible(page.getByRole("button",{name:"ثبت تأیید اداری"}));
 assert.ok(await page.getByRole("button",{name:"ثبت تأیید اداری"}).isDisabled());
 await page.getByLabel("مرجع تصویب بودجه و توافق").fill("مصوبه تست");
 await page.getByRole("button",{name:"ثبت تأیید اداری"}).click();
 await assertVisible(page.getByText("تأیید اداری ثبت شد؛ اجرای طرح همچنان غیرفعال است.",{exact:true}));
 await assertVisible(page.getByRole("cell",{name:"تأیید اداری؛ اجرا غیرفعال",exact:true}));
 await page.getByRole("button",{name:"توقف طرح",exact:true}).click();
 assert.equal(writeCount,3,"stop must require confirmation");
 await page.getByRole("button",{name:"تأیید توقف",exact:true}).click();
 await assertVisible(page.getByText("توقف طرح ثبت شد.",{exact:true}));
 await assertVisible(page.getByRole("cell",{name:"متوقف‌شده",exact:true}));
 assert.equal(writeCount,4);
 // Responsive layout: the tables may scroll internally, never overflow the document.
 await page.setViewportSize({width:390,height:844});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 // A non-finance staff member cannot fetch even the administrative plan surface.
 authorized=false;const priorReads=reads;await page.reload();await assertVisible(page.getByRole("heading",{name:"دسترسی به این بخش فعال نیست"}));assert.equal(reads,priorReads);assert.equal(writeCount,4);
 assert.deepEqual(errors,[]);console.log("admin Hena special offer mocked browser smoke passed");
}finally{await browser?.close();if(web&&web.exitCode===null)try{process.kill(-web.pid,"SIGTERM");}catch{}}
