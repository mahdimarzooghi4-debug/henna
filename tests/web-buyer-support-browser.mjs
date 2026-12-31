import { assertResponsivePanel } from "./responsive-panel-test.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { get as httpGet } from "node:http";
import { chromium } from "playwright";

const base="http://127.0.0.1:3051";
const ORDER="83000000-0000-4000-8000-000000000022";
const ORDER_NOTICE="83000000-0000-4000-8000-000000000023";
const ID="83000000-0000-4000-8000-000000000001";
let web,browser,logs="",ticketAttempts=0,firstTicket=null;
let notificationRead=false,tickets=[], addressesSignedOut=false,followupCount=0;const addressPageReads=[];
const initialMessageId="83000000-0000-4000-8000-000000000031",followupMessageId="83000000-0000-4000-8000-000000000032";
let buyerProfile={name:"کاربر نمونه",version:1,mobile:"09123456789",supportiveCreditIdentity:"VERIFICATION_REQUIRED",company:null};

const json=(body,status=200)=>({
 status,contentType:"application/json",
 headers:{"Cache-Control":"no-store"},body:JSON.stringify(body),
});

async function start(){
 web=spawn("npm",["run","start","--workspace","@hana/web-marketplace",
  "--","-p","3051","-H","127.0.0.1"],{
   detached:true,stdio:["ignore","pipe","pipe"],
   env:{...process.env,NEXT_TELEMETRY_DISABLED:"1"},
 });
 web.stdout.on("data",v=>logs+=v);web.stderr.on("data",v=>logs+=v);
 for(let i=0;i<45;i++){
  if(web.exitCode!==null)throw Error(logs);
  try{if((await fetch(base+"/auth")).ok)return;}catch{}
  await new Promise(resolve=>setTimeout(resolve,500));
 }
 throw Error(logs);
}

async function main(){
 await start();
 browser=await chromium.launch({headless:true});
 const context=await browser.newContext({locale:"fa-IR"});
 const page=await context.newPage();
 const pageErrors=[];page.on("pageerror",e=>pageErrors.push(String(e)));

 await page.route("**/api/auth/session",route=>route.fulfill(json({authenticated:true,accountId:ID})));
 await page.route("**/api/buyer/commerce/**",async route=>{
  const req=route.request(),url=new URL(req.url());
  const path=url.pathname.replace("/api/buyer/commerce/","");
  if(req.method()==="GET"&&path==="profile")return route.fulfill(json(buyerProfile));
  if(req.method()==="GET"&&path==="company-invoices")return route.fulfill(json([]));
  if(req.method()==="POST"&&path==="profile"){assert.equal(req.headers()["x-hana-expected-account"],ID);assert.deepEqual(req.postDataJSON(),{name:"کاربر آزمایشی",expectedVersion:1});buyerProfile={...buyerProfile,name:"کاربر آزمایشی",version:2};return route.fulfill(json({saved:true,version:2}));}
  if(req.method()==="GET"&&path==="addresses"){
   addressPageReads.push(url.searchParams.get("page"));
   if(addressesSignedOut)return route.fulfill(json({},401));
   return route.fulfill(json(url.searchParams.get("page")==="1"
    ? Array.from({length:20},(_,i)=>({id:"83000000-0000-4000-8000-"+String(i+10).padStart(12,"0"),text:"نشانی ساختگی "+(i+1),latitude:35,longitude:51}))
    : [{id:ID,text:"نشانی صفحهٔ دوم",latitude:35,longitude:51}]));
  }
  if(req.method()==="GET"&&path==="orders")return route.fulfill(json([]));
  if(req.method()==="GET"&&path==="orders/"+ORDER)return route.fulfill(json({
   id:ORDER,state:"PREPARING",refundState:"NONE",version:2,
   createdAtUtc:"2026-10-05T10:00:00Z",totalRial:1000,cashPaidRial:1000,creditPaidRial:0,
   items:[{productId:ID,productName:"کالای آزمایشی اعلان",quantity:1,unitPriceRial:1000}],
  }));
  if(req.method()==="GET"&&path==="notifications"){
   assert.equal(url.searchParams.get("page"),"1");
   return route.fulfill(json([{
    id:ID,code:"REPLY_TICKET",resourceId:ID,
    createdAtUtc:"2026-10-05T10:00:00Z",read:notificationRead,
   },{id:ORDER_NOTICE,code:"SELLER_ORDER_STATE",resourceId:ORDER,
    createdAtUtc:"2026-10-05T10:03:00Z",read:true,
   }]));
  }
  if(req.method()==="GET"&&path==="tickets"){
   assert.equal(url.searchParams.get("page"),"1");
   return route.fulfill(json(tickets));
  }
  if(path==="tickets/"+ID+"/messages"){
   if(req.method()==="POST"){
    assert.deepEqual(req.postDataJSON(),{message:"هنوز مشکل دارم"});followupCount++;
    return route.fulfill(json(tickets[0]));
   }
   return route.fulfill(json({ticketId:ID,state:"OPEN",items:[{id:initialMessageId,sender:"BUYER",message:"شرح ثابت برای پشتیبانی",createdAtUtc:"2026-10-05T10:05:00Z"},...(followupCount?[{id:followupMessageId,sender:"BUYER",message:"هنوز مشکل دارم",createdAtUtc:"2026-10-05T10:06:00Z"}]:[])],nextCursor:null}));
  }
  if(req.method()==="POST"&&path==="tickets"){
   ticketAttempts++;
   const current={
    key:req.headers()["idempotency-key"],
    body:req.postData(),
   };
   assert.match(current.key,
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
   if(ticketAttempts===1){
    firstTicket=current;
    return route.fulfill(json({message:"unknown"},503));
   }
   assert.deepEqual(current,firstTicket,
    "reload retry must retain exact support command");
   assert.deepEqual(req.postDataJSON(),{
    subject:"پیگیری سفارش",message:"شرح ثابت برای پشتیبانی",
   });
   const ticket={id:ID,subject:"پیگیری سفارش",
    message:"شرح ثابت برای پشتیبانی",state:"OPEN",
    createdAtUtc:"2026-10-05T10:05:00Z",reply:null};
   tickets=[ticket];
   return route.fulfill(json(ticket));
  }
  if(req.method()==="POST"&&path===`notifications/${ID}/read`){
   assert.deepEqual(req.postDataJSON(),{});
   notificationRead=true;
   return route.fulfill(json({
    id:ID,code:"REPLY_TICKET",resourceId:ID,
    createdAtUtc:"2026-10-05T10:00:00Z",read:true,
   }));
  }
  throw Error("Unexpected buyer account request: "+req.method()+" "+path);
 });

 // Normal buyer navigation must never go to the preview stack or staff support.
 for (const [alias, live] of [
  ["account","/account"], ["orders","/orders"], ["support","/account"], ["tracking","/orders"],
 ]) {
  const ordinary=await fetch(base+"/buyer/"+alias,{redirect:"manual"});
  assert.equal(ordinary.status,307);
  assert.equal(new URL(ordinary.headers.get("location"),base).pathname,live);
  const production=await new Promise((resolve,reject)=>{
   httpGet(base+"/buyer/"+alias+"?mode=preview",{headers:{Host:"hennamarket.ir"}},res=>{
    res.resume();
    resolve({status:res.statusCode,location:res.headers.location});
   }).on("error",reject);
  });
  assert.equal(production.status,307);
  assert.equal(new URL(production.location,base).pathname,live);
 }
 await page.goto(base+"/buyer/orders?mode=preview");
 await page.getByTestId("preview-orders").waitFor();
 await page.goto(base+"/buyer/payments");
 const buyerNav=page.getByTestId("buyer-account-nav");
 await buyerNav.getByRole("link",{name:"سفارش‌های من",exact:true}).click();
 await page.waitForURL(base+"/orders");
 assert.equal(await page.getByTestId("preview-orders").count(),0);
 await page.goto(base+"/buyer/payments");
 await buyerNav.getByRole("link",{name:"آدرس‌های من",exact:true}).click();
 await page.waitForURL(base+"/account/addresses");
  // Saved addresses now load every page and preserve all choices in one list.
  await page.getByText("نشانی ساختگی 1",{exact:true}).waitFor();
  await page.getByText("نشانی صفحهٔ دوم",{exact:true}).waitFor();
  await assertResponsivePanel(page);
  assert.equal(await page.getByText("نشانی ساختگی 1",{exact:true}).count(),1);
  assert.ok(addressPageReads.includes("1")&&addressPageReads.includes("2"),"both address pages loaded");
 addressesSignedOut=true;
 await page.reload();
 const login=page.getByRole("link",{name:"ورود به حساب"});
 assert.equal(new URL(await login.getAttribute("href"),base).searchParams.get("returnTo"),"/account/addresses");
 assert.equal(await page.getByText("نشانی صفحهٔ دوم",{exact:true}).count(),0);
 await page.goto(base+"/buyer/payments");
 await buyerNav.getByRole("link",{name:"پشتیبانی",exact:true}).click();
 await page.waitForURL(base+"/account");
 assert.equal(await page.getByTestId("preview-support").count(),0);
 await page.getByRole("heading",{name:"اعلان‌ها و پشتیبانی"}).waitFor();
  await assertResponsivePanel(page);
 await page.getByText("پشتیبانی به تیکت شما پاسخ داد.",{exact:true}).waitFor();
 await page.goto(base+"/buyer/profile");
 await page.getByRole("heading",{name:"مشخصات شخصی"}).waitFor();
 await page.getByLabel("نام و نام خانوادگی").fill("کاربر آزمایشی");
 await page.getByRole("button",{name:"ذخیره اطلاعات"}).click();
 await page.getByText("اطلاعات ذخیره شد.",{exact:true}).waitFor();
 assert.equal(await page.getByLabel("نام و نام خانوادگی").inputValue(),"کاربر آزمایشی");
 assert.equal(await page.getByLabel("کد ملی",{exact:true}).count(),0);
 await page.goto(base+"/buyer/notifications");
 await page.waitForURL(base+"/account#notifications");
 const orderLink=page.getByRole("link",{name:"مشاهدهٔ سفارش",exact:true});
 await orderLink.waitFor();
 assert.equal(await orderLink.count(),1);
 assert.equal(await orderLink.getAttribute("href"),"/orders/"+ORDER);
 await orderLink.click();
 await page.waitForURL(base+"/orders/"+ORDER);
 await page.getByRole("heading",{name:"سفارش شما",exact:true}).waitFor();
 await page.getByText("کالای آزمایشی اعلان",{exact:false}).waitFor();
  await assertResponsivePanel(page);
 await page.goto(base+"/account");

 await page.getByPlaceholder("موضوع درخواست").fill("پیگیری سفارش");
 await page.getByPlaceholder("مسئله را برای پشتیبانی توضیح دهید.")
  .fill("شرح ثابت برای پشتیبانی");
 await page.getByRole("button",{name:"ثبت تیکت"}).click();
 await page.getByText("نتیجه درخواست قطعی نیست",{exact:false}).waitFor();
 assert.equal(ticketAttempts,1);

 await page.reload();
 await page.getByRole("button",{name:"تکرار امن همان درخواست"}).waitFor();
 assert.equal(await page.getByPlaceholder("موضوع درخواست").inputValue(),
  "پیگیری سفارش");
 await page.getByRole("button",{name:"تکرار امن همان درخواست"}).click();
 await page.getByText("تیکت برای پشتیبانی حنا ثبت شد.",{exact:true}).waitFor();
 await page.getByText("پیگیری سفارش",{exact:true}).first().waitFor();
 assert.equal(ticketAttempts,2);
 await page.getByRole("button",{name:"مشاهده گفتگو"}).click();
 await page.getByPlaceholder("پیام جدید").fill("هنوز مشکل دارم");
 await page.getByRole("button",{name:"ارسال پیام",exact:true}).click();
 await page.getByText("پیام در همین تیکت ثبت شد.",{exact:true}).waitFor();
 await page.getByText("هنوز مشکل دارم",{exact:true}).waitFor();
 assert.equal(followupCount,1);assert.equal(ticketAttempts,2);


 await page.getByRole("button",{name:"خوانده شد"}).click();
 await page.getByText("اعلان به‌عنوان خوانده‌شده ثبت شد.",{exact:true}).waitFor();
 assert.equal(notificationRead,true);
 assert.equal(await page.getByRole("button",{name:"خوانده شد"}).count(),0);
 assert.deepEqual(pageErrors,[]);

 await context.close();
 console.log("Buyer account Chromium: notification read and durable support ticket retry OK");
}

try{await main();}finally{
 if(browser)await browser.close();
 if(web?.pid){try{process.kill(-web.pid,"SIGTERM");}catch{}}
}
