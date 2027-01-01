import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {mkdirSync} from "node:fs";
import {chromium} from "playwright";
import {assertResponsivePanel} from "./responsive-panel-test.mjs";
const base="http://127.0.0.1:3086",ACCOUNT="70000000-0000-4000-8000-000000000001",STAFF="70000000-0000-4000-8000-000000000002",LEAD="70000000-0000-4000-8000-000000000003";
let browser,web,logs="";
const json=(value,status=200)=>({status,contentType:"application/json",headers:{"Cache-Control":"no-store"},body:JSON.stringify(value)});
const paged=items=>({items,page:1,pageSize:20});
try{
 web=spawn("npm",["run","start","--workspace","@hana/web-marketplace","--","-p","3086","-H","127.0.0.1"],{detached:true,stdio:["ignore","pipe","pipe"],env:{...process.env,NEXT_TELEMETRY_DISABLED:"1"}});
 web.stdout.on("data",d=>logs+=d);web.stderr.on("data",d=>logs+=d);
 let ready=false;for(let i=0;i<60;i++){try{if((await fetch(base+"/cooperation")).ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,500));}
 assert.ok(ready,logs);browser=await chromium.launch({headless:true,...(process.env.HANA_BROWSER_EXECUTABLE?{executablePath:process.env.HANA_BROWSER_EXECUTABLE,args:["--no-sandbox"]}:{})});
 const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];page.on("pageerror",error=>errors.push(String(error)));
 mkdirSync("artifacts/henna-workforce",{recursive:true});
 let first=null,attempts=0;
 await page.route("**/api/cooperation",async route=>{
  const request=route.request();const intent={body:request.postData(),key:request.headers()["idempotency-key"]};
  assert.ok(intent.key);assert.equal(request.headers()["authorization"],undefined);
  assert.deepEqual(request.postDataJSON(),{organizationName:"شرکت نمونه",representativeName:"نماینده نمونه",representativeMobile:"09123456789",cooperationType:"BOTH",coveredPeople:50});
  attempts++;if(attempts===1){first=intent;return route.fulfill(json({message:"نامشخص"},503));}
  assert.deepEqual(intent,first);return route.fulfill(json({accepted:true},202));
 });
 let headerSession="anonymous";
 await page.route("**/api/auth/session",route=>{
  assert.equal(route.request().headers().authorization,undefined);
  return route.fulfill(headerSession==="active"?json({authenticated:true,accountId:ACCOUNT}):headerSession==="unknown"?json({},503):headerSession==="malformed"?json({authenticated:true,accountId:"unverified"}):json({authenticated:false},401));
 });
 const approvedCategories=["تخفیف‌های طلایی","کالابرگ الکترونیکی","طرح‌های ویژه حنا","همه دسته‌ها"];
 await page.goto(base+"/cooperation");await page.getByRole("heading",{name:"همکاری سازمانی",exact:true}).waitFor();
 const accountLink=page.getByTestId("landing-account-link");
 const assertAccount=async(state,label,href)=>{
  await page.waitForFunction(state=>document.querySelector('[data-testid="landing-account-link"]')?.getAttribute("data-account-state")===state,state);
  assert.equal(await accountLink.textContent(),label);assert.equal(await accountLink.getAttribute("href"),href);assert.equal(await accountLink.count(),1);
 };
 await assertAccount("anonymous","ورود یا ثبت‌نام","/auth");
 for(const width of [320,390,768,1440]){
  await page.setViewportSize({width,height:900});
  assert.deepEqual(await page.getByRole("navigation",{name:"دسته‌بندی اصلی",exact:true}).getByRole("link").allTextContents(),approvedCategories);
  const header=page.getByTestId("landing-header-top");
  const rects=await header.evaluate(el=>[...el.querySelectorAll('a[href="/cart"], [data-testid="landing-account-link"]')].map(a=>{const box=a.getBoundingClientRect(),icon=a.querySelector("svg").getBoundingClientRect();return {left:box.left,right:box.right,iconLeft:icon.left,iconRight:icon.right};}));
  assert.equal(rects.length,2);assert.ok(rects[0].right<=rects[1].left+1||rects[1].right<=rects[0].left+1,"cart/account cannot overlap at "+width);
  assert.ok(rects.every(r=>r.left>=0&&r.right<=width+1&&r.iconLeft>=r.left-1&&r.iconRight<=r.right+1),"icons stay inside their aligned controls at "+width);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  for(const name of ["footer-cooperation","footer-quick-links"]){
   const footerColumn=page.getByTestId(name);await footerColumn.waitFor();
   const alignment=await footerColumn.evaluate(el=>({direction:getComputedStyle(el).direction,right:el.getBoundingClientRect().right,children:[...el.querySelectorAll("h3,a")].map(node=>({right:node.getBoundingClientRect().right,align:getComputedStyle(node).textAlign}))}));
   assert.equal(alignment.direction,"rtl");assert.ok(alignment.children.every(child=>Math.abs(child.right-alignment.right)<=2&&child.align==="right"),`footer ${name} is right-aligned at ${width}`);
  }
 }
 for(const [mode,state,label,href] of [["active","authenticated","حساب کاربری","/account"],["unknown","unknown","بررسی حساب","/auth"],["malformed","unknown","بررسی حساب","/auth"]]){
  headerSession=mode;
  await Promise.all([page.waitForResponse(r=>r.url().endsWith("/api/auth/session")),page.reload()]);
  // Let the response parser and React update commit before checking the state.
  await page.waitForTimeout(100);
  await assertAccount(state,label,href);
 }
 headerSession="active";await page.reload();await assertAccount("authenticated","حساب کاربری","/account");
 headerSession="anonymous";await page.evaluate(()=>document.dispatchEvent(new Event("visibilitychange")));await assertAccount("anonymous","ورود یا ثبت‌نام","/auth");
 await assertResponsivePanel(page);
 await page.setViewportSize({width:1440,height:1000});await page.screenshot({path:"artifacts/henna-workforce/cooperation-desktop.png",fullPage:true});
 await page.setViewportSize({width:390,height:844});await page.screenshot({path:"artifacts/henna-workforce/cooperation-mobile.png",fullPage:true});
 assert.deepEqual(await page.getByLabel("نوع همکاری").locator("option").allTextContents(),["خرید سازمانی","حمایتی","هر دو"]);
 assert.equal(await page.getByText("همکاری تجاری",{exact:false}).count(),0);
 await page.getByLabel("نوع همکاری").selectOption("BOTH");
 await page.getByLabel("نام سازمان یا شرکت").fill("شرکت نمونه");
 await page.getByLabel("تعداد افراد تحت پوشش").fill("۵۰");await page.getByLabel("نام و نام خانوادگی نماینده").fill("نماینده نمونه");await page.getByLabel("شماره موبایل نماینده").fill("۰۹۱۲۳۴۵۶۷۸۹");
 await page.getByRole("button",{name:"ثبت درخواست همکاری"}).click();
 await page.getByRole("button",{name:"تلاش دوباره"}).click();
 await page.getByRole("heading",{name:"درخواست شما ثبت شد"}).waitFor();assert.equal(attempts,2);
 let admin=true,operatorMode=false,restrictionStatus="PENDING",restrictionSubmitted=false,active=["SUPPORT"],leadStatus="NEW",leadVersion=1,writeAttempts=0,writeIntent=null,profile={firstName:"کارمند",lastName:"نمونه",jobTitle:"پشتیبان حنا",operationsManager:false,version:1};
 await page.route("**/api/admin/workforce/**",async route=>{
  const request=route.request(),path=new URL(request.url()).pathname.split("/").at(-1);
  if(path==="capabilities")return route.fulfill(json({accountId:operatorMode?LEAD:ACCOUNT,admin,support:!operatorMode,operations:admin||operatorMode,finance:admin,operationsManager:operatorMode,displayName:admin?"مدیر نمونه حنا":operatorMode?"مدیر عملیات نمونه":"کارشناس پشتیبانی نمونه",jobTitle:admin?"مدیر کل حنا":operatorMode?"مدیر عملیات حنا":"پشتیبانی حنا"}));
  if(path==="buyer-restrictions"){return route.fulfill(json(paged(restrictionSubmitted&&(new URL(request.url()).searchParams.get("view")!=="PENDING"||restrictionStatus==="PENDING")?[{requestId:"70000000-0000-4000-8000-000000000046",accountId:STAFF,name:"خریدار نمونه",mobileMasked:"091••••6789",kind:"RESTRICT",durationHours:24,reason:"CI reason",caseReference:"CI case",createdAtUtc:"2026-12-30T12:00:00Z",status:restrictionStatus,requestedByName:"کارمند نمونه",decidedByName:restrictionStatus==="PENDING"?null:"مدیر عملیات",decisionReason:restrictionStatus==="PENDING"?null:"CI decision",decidedAtUtc:restrictionStatus==="PENDING"?null:"2026-12-30T12:30:00Z",restrictedUntilUtc:restrictionStatus==="APPROVED"?"2026-12-31T12:30:00Z":null,mayDecide:operatorMode&&restrictionStatus==="PENDING"}]:[])));}
  if(path==="find-restriction-target")return route.fulfill(json({accountId:STAFF,name:"خریدار نمونه",mobileMasked:"091••••6789",stateVersion:0,restrictedUntilUtc:null}));
  if(path==="request-buyer-restriction"){assert.equal(request.headers()["x-hana-expected-actor"],ACCOUNT);assert.equal(request.postDataJSON().accountId,STAFF);assert.equal(request.postDataJSON().durationHours,24);restrictionSubmitted=true;return route.fulfill(json({requestId:"70000000-0000-4000-8000-000000000046",accountId:STAFF,status:"PENDING"}));}
  if(path==="decide-buyer-restriction"){assert.equal(request.headers()["x-hana-expected-actor"],LEAD);assert.equal(request.postDataJSON().decision,"APPROVE");restrictionStatus="APPROVED";return route.fulfill(json({requestId:"70000000-0000-4000-8000-000000000046",accountId:STAFF,status:restrictionStatus}));}
  if(path==="dashboard")return route.fulfill(admin?json({users:180,activeSellers:8,activeOrganizations:3,orders:12,cancelled:2,collected:8,openIncidents:3,preparedSettlements:4,grossRial:12000000,supportConsumedRial:4300000,fixedFeeRial:400000,receivedRevenueRial:null,checkedAtUtc:"2026-12-30T12:00:00Z"}):json({},403));
  if(path==="staff")return route.fulfill(json(paged([{accountId:STAFF,administrator:false,verified:true,mobileMasked:"091••••6789",name:"کارمند نمونه",profile,permissions:active}])));
  if(path==="organization-leads")return route.fulfill(json(paged([{id:LEAD,organizationName:"شرکت نمونه",cooperationType:"COMMERCIAL",coveredPeople:50,representativeName:"نماینده نمونه",representativeMobile:"09123456789",status:leadStatus,version:leadVersion,createdAtUtc:"2026-12-28T12:00:00Z",updatedAtUtc:"2026-12-28T12:00:00Z",organizationId:null}])));
  if(path==="accounts"||path==="find-customer"){if(!admin)return route.fulfill(json({},403));const baseUser={verified:true,createdAtUtc:"2026-12-29T12:00:00Z",administrator:false,seller:false,corporate:false,organizationManager:false,organizationMember:false,permissions:[]};const users=[{...baseUser,accountId:STAFF,name:"کاربر نمونه",mobileMasked:"091••••6789",permissions:active},{...baseUser,accountId:LEAD,name:"فروشنده نمونه",mobileMasked:"093••••4321",seller:true},{...baseUser,accountId:"70000000-0000-4000-8000-000000000044",name:"خریدار نمونه",mobileMasked:"090••••1111",verified:false},{...baseUser,accountId:"70000000-0000-4000-8000-000000000045",name:"مدیر سازمان نمونه",mobileMasked:"092••••2222",organizationManager:true}];const params=new URL(request.url()).searchParams;const role=params.get("role")??"ALL",verification=params.get("verification")??"ALL";const filtered=users.filter(a=>(verification==="ALL"||verification==="VERIFIED"&&a.verified||verification==="PENDING"&&!a.verified)&&(role==="ALL"||role==="SELLER"&&a.seller||role==="STAFF"&&a.permissions.length||role==="ORGANIZATION"&&a.organizationManager||role==="REGULAR"&&!a.seller&&!a.organizationManager&&!a.permissions.length));return route.fulfill(json(path==="accounts"?paged(filtered):users[0]));}
  if(path==="shipments")return route.fulfill(json(paged([{orderId:LEAD,sellerId:STAFF,orderState:"PAID",fulfillmentMode:"DELIVERY"}])));
  if(path==="orders"||path==="stores")return route.fulfill(json(paged([])));
  if(path==="find-account")return route.fulfill(json({accountId:STAFF,administrator:false,name:"کارمند نمونه",profile,permissions:active}));
  if(path==="set-profile-access"){const now={key:request.headers()["idempotency-key"],body:request.postData()};
   assert.equal(request.headers()["x-hana-expected-actor"],ACCOUNT);writeAttempts++;
   if(writeAttempts===1){writeIntent=now;return route.fulfill(json({message:"unknown"},503));}
   assert.deepEqual(now,writeIntent);const body=request.postDataJSON();assert.equal(body.firstName,"کارمند");assert.equal(body.lastName,"نمونه");assert.equal(body.jobTitle,"پشتیبان حنا");assert.equal(body.expectedProfileVersion,profile.version);active=body.permissions;profile={...profile,operationsManager:body.operationsManager,version:profile.version+1};return route.fulfill(json({accountId:STAFF,permissions:active,profileVersion:profile.version}));}
  if(path==="lead-status"){assert.equal(request.postDataJSON().leadId,LEAD);leadStatus=request.postDataJSON().status;leadVersion++;return route.fulfill(json({leadId:LEAD,status:leadStatus,version:leadVersion}));}
  throw Error("Unexpected workforce route "+path);
 });
 await page.route("**/api/admin/operations/**",route=>{const p=new URL(route.request().url()).pathname;if(p.endsWith("/payout-batches")){const amounts={grossRial:12000000,refundRial:1000000,penaltyRial:50000,fixedFeeRial:100000,netRial:10850000};return route.fulfill(json({page:1,pageSize:20,items:[{...amounts,id:LEAD,cycleId:STAFF,sellerId:ACCOUNT,sellerName:"فروشگاه آزمایشی",businessDate:"2026-12-29",cutoffUtc:"2026-12-29T20:30:00Z",preparedAtUtc:"2026-12-29T20:35:00Z",state:"AWAITING_VERIFIED_BANK_DESTINATION",bankStatus:"AWAITING_VERIFIED_BANK_DESTINATION",bankConfirmedAtUtc:null,lines:[{...amounts,settlementId:LEAD,orderId:STAFF,feeVersion:"v1"}]}]}));}if(p.endsWith("/summary"))return route.fulfill(json({orders:12,cancelled:2,collected:8,openIncidents:3,preparedSettlements:4,grossRial:12000000}));if(p.endsWith("/integrity"))return route.fulfill(json({healthy:true,checkedAtUtc:"2026-12-30T12:00:00Z",violationCount:0,truncated:false,violations:[],counts:{wallets:4,credits:3,programs:2,orders:12,incidents:3,settlements:4,withdrawals:1,evidence:0}}));return route.fulfill(json([]));});
 await page.setViewportSize({width:1440,height:1000});await page.goto(base+"/admin/workforce");
 await page.getByRole("heading",{name:"مدیریت کارکنان"}).waitFor();await page.getByText("شرکت نمونه",{exact:true}).waitFor();await assertResponsivePanel(page);
 await page.setViewportSize({width:1440,height:1000});await page.screenshot({path:"artifacts/henna-workforce/workforce-desktop.png",fullPage:true});
 await page.getByRole("button",{name:"ویرایش",exact:true}).click();
 await page.getByLabel("عملیات",{exact:true}).check();
 await page.getByRole("button",{name:"ذخیره مشخصات و دسترسی"}).click();
 await page.getByRole("button",{name:"تکرار همان درخواست"}).click();
 await page.getByText("تغییر ثبت شد.",{exact:true}).waitFor();assert.equal(writeAttempts,2);
 admin=false;await page.reload();await page.getByText("شرکت نمونه",{exact:true}).waitFor();
 assert.equal(await page.getByRole("heading",{name:"مدیریت کارکنان"}).count(),0);
 await page.getByRole("button",{name:"شروع پیگیری"}).click();
 await page.getByRole("button",{name:"ثبت توافق"}).click();
 await page.getByText("توافق‌شده",{exact:true}).waitFor();
 assert.equal(await page.getByRole("button",{name:"ایجاد سازمان"}).count(),0);
 // Unified admin shell: role-specific navigation and direct-URL gate.
 await page.goto(base+"/admin/dashboard");
 await page.getByRole("heading",{name:"داشبورد مدیریت حنا"}).waitFor();
 const nav=page.getByRole("navigation",{name:"بخش‌های پنل مدیریت"});
 await nav.getByRole("link",{name:"سازمان‌ها",exact:true}).waitFor();
 assert.equal(await nav.getByRole("link",{name:"امور مالی",exact:true}).count(),0);
 assert.equal(await nav.getByRole("link",{name:"کاربران و کارکنان",exact:true}).count(),1);
 await page.goto(base+"/admin/finance");await page.getByRole("heading",{name:"دسترسی به این بخش فعال نیست"}).waitFor();
 await page.goto(base+"/admin/users");await page.getByRole("heading",{name:"رسیدگی به محدودیت خرید"}).waitFor();
 await page.getByLabel("شماره موبایل کاربر").fill("۰۹۱۲۳۴۵۶۷۸۹");await page.getByRole("button",{name:"جست‌وجو",exact:true}).click();
 await page.getByLabel("پرونده مرتبط").fill("CI case");await page.getByLabel("دلیل و توضیحات").fill("CI reason");await page.getByRole("button",{name:"ارسال برای تأیید عملیات"}).click();await page.getByText("نتیجه ثبت شد.",{exact:true}).waitFor();
 await page.getByRole("button",{name:"مشاهده پرونده"}).click();assert.equal(await page.getByRole("button",{name:"تأیید درخواست"}).count(),0);
 operatorMode=true;await page.reload();await page.getByRole("button",{name:"مشاهده پرونده"}).click();await page.getByLabel("دلیل تصمیم").fill("CI decision");await page.getByRole("button",{name:"تأیید درخواست"}).click();await page.getByText("نتیجه ثبت شد.",{exact:true}).waitFor();operatorMode=false;
 admin=true;await page.goto(base+"/admin/dashboard");
 await page.getByRole("heading",{name:"خلاصه عملکرد"}).waitFor();await page.getByText("۱٬۲۰۰٬۰۰۰ تومان",{exact:true}).waitFor();await page.getByText("۴۳۰٬۰۰۰ تومان",{exact:true}).waitFor();await page.getByText("۴۰٬۰۰۰ تومان",{exact:true}).waitFor();await page.getByText("تأیید بانکی ندارد",{exact:true}).waitFor();
 assert.equal(await nav.getByRole("link").count(),10);
 await page.setViewportSize({width:1440,height:1000});const sidebar=page.locator("aside").filter({has:nav});const menuBox=await sidebar.boundingBox();const logoutBox=await sidebar.getByRole("button",{name:"خروج",exact:true}).boundingBox();assert.ok(menuBox&&logoutBox&&Math.abs(menuBox.x+menuBox.width/2-logoutBox.x-logoutBox.width/2)<3,"Logout should be horizontally centered");await page.screenshot({path:"artifacts/henna-workforce/admin-dashboard-desktop.png"});await page.getByRole("region",{name:"عملکرد مالی و اجتماعی"}).scrollIntoViewIfNeeded();await page.screenshot({path:"artifacts/henna-workforce/admin-dashboard-finance-desktop.png"});await page.evaluate(()=>window.scrollTo(0,0));
 await page.setViewportSize({width:390,height:900});await page.screenshot({path:"artifacts/henna-workforce/admin-dashboard-mobile.png",fullPage:true});
 await page.getByRole("button",{name:"منوی مدیریت"}).click();await page.screenshot({path:"artifacts/henna-workforce/admin-menu-mobile.png"});
 await nav.getByRole("link",{name:"کاربران و کارکنان",exact:true}).click();
 await page.getByRole("heading",{name:"فهرست کاربران حنا"}).waitFor();await page.getByText("کاربر نمونه",{exact:true}).waitFor();await page.getByText("فروشنده نمونه",{exact:true}).waitFor();
 assert.equal(await page.getByRole("heading",{name:"مدیریت کارکنان"}).count(),0);
 await page.getByLabel("نوع کاربر",{exact:true}).selectOption("SELLER");await page.getByText("فروشنده نمونه",{exact:true}).waitFor();assert.equal(await page.getByText("کاربر نمونه",{exact:true}).count(),0);
 await page.getByLabel("نوع کاربر",{exact:true}).selectOption("ALL");await page.getByLabel("وضعیت احراز",{exact:true}).selectOption("PENDING");await page.getByText("خریدار نمونه",{exact:true}).waitFor();assert.equal(await page.getByText("فروشنده نمونه",{exact:true}).count(),0);
 await page.getByLabel("جست‌وجو با موبایل").fill("۰۹۱۲۳۴۵۶۷۸۹");await page.getByRole("button",{name:"جست‌وجوی کاربر"}).click();await page.getByText("کاربر نمونه",{exact:true}).waitFor();assert.equal(await page.getByText("خریدار نمونه",{exact:true}).count(),0);await page.getByRole("button",{name:"نمایش همه"}).click();await page.getByText("فروشنده نمونه",{exact:true}).waitFor();
 await page.screenshot({path:"artifacts/henna-workforce/admin-users-mobile.png",fullPage:true});
 await page.setViewportSize({width:1440,height:1000});await page.screenshot({path:"artifacts/henna-workforce/admin-users-desktop.png"});
 await page.getByRole("tab",{name:"کارکنان",exact:true}).click();await page.getByRole("heading",{name:"مدیریت کارکنان"}).waitFor();await page.getByText("کارمند نمونه",{exact:true}).waitFor();await page.screenshot({path:"artifacts/henna-workforce/admin-staff-desktop.png"});
 await page.getByRole("button",{name:"ویرایش",exact:true}).click();await page.getByRole("button",{name:"ذخیره مشخصات و دسترسی"}).waitFor();await page.screenshot({path:"artifacts/henna-workforce/admin-staff-edit-desktop.png"});await page.getByRole("tab",{name:"کاربران",exact:true}).click();await page.getByRole("tab",{name:"کارکنان",exact:true}).click();await page.getByRole("button",{name:"ذخیره مشخصات و دسترسی"}).waitFor();
 await page.setViewportSize({width:390,height:900});await page.screenshot({path:"artifacts/henna-workforce/admin-staff-mobile.png",fullPage:true});
 await page.setViewportSize({width:1440,height:1000});

 const ORDER_A="8a001001-0000-4000-8000-000000000001",ORDER_B="8a001002-0000-4000-8000-000000000002";
 const orderFixture=[{orderId:ORDER_A,orderReference:"8A001001",sellerName:"فروشگاه بهار",buyerName:"علی رضایی",invoiceNumber:701,orderState:"PREPARING",fulfillmentMode:"PICKUP",totalRial:3500000,refundState:"NONE",createdAtUtc:"2026-12-30T12:00:00Z",handoffRecorded:false},{orderId:ORDER_B,orderReference:"8A001002",sellerName:"فروشگاه فردا",buyerName:"سارا احمدی",invoiceNumber:702,orderState:"READY_FOR_PICKUP",fulfillmentMode:"DELIVERY",totalRial:2800000,refundState:"NONE",createdAtUtc:"2026-12-30T12:05:00Z",handoffRecorded:true}];
 await page.route("**/api/admin/order-directory/**",async route=>{
  const url=new URL(route.request().url()),parts=url.pathname.split("/"),kind=parts[4],id=parts[5];
  if(kind==="list"){const mode=url.searchParams.get("mode")||"ALL",state=url.searchParams.get("state")||"ALL",term=(url.searchParams.get("search")||"").toUpperCase(),seller=url.searchParams.get("sellerSearch")||"";return route.fulfill(json({...paged(orderFixture.filter(o=>(mode==="ALL"||o.fulfillmentMode===mode)&&(state==="ALL"||o.orderState===state)&&o.orderReference.startsWith(term)&&o.sellerName.includes(seller))),summary:{preparing:1,handedOff:1,collected:0,attention:0}}));}
  const o=orderFixture.find(x=>x.orderId===id);if(kind!=="detail"||!o)return route.fulfill(json({},404));
  return route.fulfill(json({order:o,items:[{productName:"کالای نمونه",quantity:1,unitPriceRial:o.totalRial,refundedQuantity:0}],history:[{code:"ORDER_CREATED",atUtc:o.createdAtUtc},{code:"PREPARING",atUtc:"2026-12-30T12:06:00Z"},...(o.handoffRecorded?[{code:"HANDOFF_RECORDED",atUtc:"2026-12-30T12:07:00Z"}]:[])],incidents:[],cancelledBy:null,cancellationReason:null,invoiceAvailable:true,deliveryResolution:null}));
 });
 await page.goto(base+"/admin/orders");await page.getByRole("heading",{name:"فهرست سفارش‌ها",exact:true}).waitFor();await page.getByText("فروشگاه بهار",{exact:true}).waitFor();

 await page.screenshot({path:"artifacts/henna-workforce/admin-orders-desktop.png"});
 await page.getByRole("row").filter({hasText:"فروشگاه بهار"}).getByRole("link",{name:"جزئیات",exact:true}).click();await page.getByRole("heading",{name:"تاریخچه سفارش",exact:true}).waitFor();await page.getByText("آماده‌سازی سفارش",{exact:true}).waitFor();await page.getByRole("link",{name:"مشاهده فاکتور",exact:true}).waitFor();await page.screenshot({path:"artifacts/henna-workforce/admin-order-detail-desktop.png",fullPage:true});await page.goto(base+"/admin/orders");await page.getByText("فروشگاه بهار",{exact:true}).waitFor();
 await page.setViewportSize({width:390,height:900});await page.screenshot({path:"artifacts/henna-workforce/admin-orders-mobile.png"});
 await page.route("**/api/support/commerce/orders/**/shipping",route=>route.fulfill(json({orderId:new URL(route.request().url()).pathname.split("/").at(-2),shippingState:"IN_TRANSIT"})));await page.goto(base+"/admin/orders/logistics");await page.getByRole("heading",{name:"لجستیک و وضعیت ارسال"}).waitFor();await page.getByRole("button",{name:"بررسی وضعیت ارسال"}).click();await page.getByText("در حال ارسال",{exact:true}).waitFor();await page.screenshot({path:"artifacts/henna-workforce/admin-logistics-mobile.png"});await page.setViewportSize({width:1440,height:1000});await page.screenshot({path:"artifacts/henna-workforce/admin-logistics-desktop.png"});await page.getByRole("link",{name:"جزئیات ارسال",exact:true}).click();await page.getByRole("button",{name:"بررسی مجدد ارسال",exact:true}).click();await page.getByText("در حال ارسال",{exact:true}).waitFor();await page.screenshot({path:"artifacts/henna-workforce/admin-shipment-detail-desktop.png",fullPage:true});
 // The approved finance workspace is exercised below with its new scoped routes.

 // Restricted onboarding views: exact BFF-scoped fixture; actual API ownership
 // and encrypted storage are independently exercised by CommerceTests.
 const ONBOARD="70000000-0000-4000-8000-000000000050",FILE_A="70000000-0000-4000-8000-000000000051",FILE_B="70000000-0000-4000-8000-000000000052",FILE_C="70000000-0000-4000-8000-000000000053";
 const now="2026-12-30T12:00:00Z";let fileCounter=0;
 let representativeBrowserAuthenticated=false;
 let caseData={onboardingId:ONBOARD,leadId:LEAD,organizationName:"سازمان نیکوکاری نمونه",cooperationType:"BOTH",representativeName:"علی رضایی",representativeMobileMasked:"091••••6789",state:"DRAFT",version:1,createdAtUtc:now,updatedAtUtc:now,nationalIdentifier:null,nationalIdentifierRegistered:false,contactDetails:"نشانی سازمان",additionalRequired:false,reviewNote:null,organizationId:null,messages:[],documents:["REGISTRATION","REPRESENTATIVE","ADDITIONAL"].map(kind=>({kind,fileId:null,state:"MISSING",uploadedAtUtc:null,note:null}))};

 const LEAD2="70000000-0000-4000-8000-000000000055",ORG1="70000000-0000-4000-8000-000000000056",ORG2="70000000-0000-4000-8000-000000000057",PENDING_ENROLL="70000000-0000-4000-8000-000000000058",MEMBER="70000000-0000-4000-8000-000000000059",NEW_MEMBER="70000000-0000-4000-8000-000000000060",MANUAL_CASE="70000000-0000-4000-8000-000000000061";
 let lead2={id:LEAD2,organizationName:"شرکت نمونه درخواست",cooperationType:"BOTH",coveredPeople:150,representativeName:"سارا احمدی",representativeMobile:"09123456789",status:"NEW",version:1,createdAtUtc:now,updatedAtUtc:now,organizationId:null,onboardingId:null,onboardingState:null,followUpNote:null,agreementReference:null,history:[]};
 let directoryMembers=[{recordId:MEMBER,membershipId:MEMBER,enrollmentId:null,accountId:LEAD,name:"محمد حسینی",mobileMasked:"091••••1234",group:"MANAGER",state:"ACTIVE",verified:true},{recordId:PENDING_ENROLL,membershipId:null,enrollmentId:PENDING_ENROLL,accountId:null,name:"کارمند نمونه سازمان",mobileMasked:"091••••5678",group:"EMPLOYEE",state:"PENDING",verified:false}];
 const directoryFixtures=[{organizationId:ORG1,name:"سازمان نیکوکاری فعال",cooperationType:"BOTH",managerCount:1,managers:[{name:"محمد حسینی",verified:true,mobileMasked:"091••••1234"}],employeeCount:120,supportRecipientCount:500,pendingCount:1},{organizationId:ORG2,name:"شرکت بهار",cooperationType:"COMMERCIAL",managerCount:0,managers:[],employeeCount:250,supportRecipientCount:0,pendingCount:0}];
 await page.route("**/api/admin/organization-directory/**",async route=>{
  const req=route.request(),url=new URL(req.url()),parts=url.pathname.split("/"),kind=parts[4],id=parts[5];
  if(req.method()==="GET"){
   const search=url.searchParams.get("search")||"";
   if(kind==="leads")return route.fulfill(json(paged([lead2].filter(x=>!search||x.organizationName.includes(search)||x.representativeName.includes(search)))));
   if(!admin)return route.fulfill(json({},403));
   if(kind==="list"){const type=url.searchParams.get("type")||"ALL";return route.fulfill(json({...paged(directoryFixtures.filter(x=>(!search||x.name.includes(search))&&(type==="ALL"||x.cooperationType===type))),summary:{supportive:0,commercial:1,both:1,unmanaged:1}}));}
   if(kind==="members"){assert.equal(id,ORG1);const group=url.searchParams.get("group")||"ALL",state=url.searchParams.get("state")||"ALL";return route.fulfill(json({organizationId:id,...paged(directoryMembers.filter(x=>(group==="ALL"||x.group===group)&&(state==="ALL"||x.state===state)&&(!search||x.name.includes(search))))}));}
   if(kind==="programs"){assert.equal(id,ORG1);return route.fulfill(json({organizationId:id,...paged([{programId:NEW_MEMBER,name:"طرح حمایت سازمان",programKind:"SUPPORTIVE",fundingOrigin:"HANA",allocationMode:"HANA_MODEL",fundedRial:1000000000,unallocatedRial:800000000,expiresAtUtc:"2027-03-20T12:00:00Z"}])}));}
   return route.fulfill(json({},404));
  }
  assert.equal(req.headers()["x-hana-expected-actor"],ACCOUNT);assert.ok(req.headers()["idempotency-key"]);const input=req.postDataJSON();
  if(kind==="lead-status"){assert.equal(input.leadId,LEAD2);assert.equal(input.expectedVersion,lead2.version);lead2={...lead2,status:input.status,version:lead2.version+1,followUpNote:input.note,history:[...lead2.history,{status:input.status,note:input.note,atUtc:now}]};return route.fulfill(json({leadId:LEAD2,status:lead2.status,version:lead2.version}));}
  if(kind==="manual"){assert.ok(admin);assert.equal(input.organizationName,"شرکت تازه");assert.equal(input.representativeMobile,"09123456789");return route.fulfill(json({onboardingId:MANUAL_CASE,state:"DRAFT",version:1,organizationId:null}));}
  if(kind==="grant"){assert.equal(input.organizationId,ORG1);assert.equal(input.accountId,STAFF);assert.equal(input.enrollmentId,PENDING_ENROLL);assert.equal(input.memberGroup,"EMPLOYEE");directoryMembers=directoryMembers.map(m=>m.enrollmentId===PENDING_ENROLL?{...m,recordId:NEW_MEMBER,membershipId:NEW_MEMBER,enrollmentId:null,accountId:STAFF,state:"ACTIVE",verified:true}:m);return route.fulfill(json({membershipId:NEW_MEMBER}));}
  if(kind==="revoke"){assert.equal(input.membershipId,NEW_MEMBER);directoryMembers=directoryMembers.map(m=>m.membershipId===NEW_MEMBER?{...m,state:"REVOKED"}:m);return route.fulfill(json({membershipId:NEW_MEMBER}));}
  throw Error("Unexpected organization directory route "+kind);
 });
 await page.route("**/api/organization/onboarding/**",async route=>{
  const req=route.request(),parts=new URL(req.url()).pathname.split("/"),reviewer=parts[4]==="reviewer",part=parts[5],actor=reviewer?ACCOUNT:STAFF;
  if(!reviewer&&!representativeBrowserAuthenticated)return route.fulfill(json({},401));
  if(req.method()==="GET"){
   const c={...caseData,nationalIdentifier:reviewer?null:caseData.nationalIdentifier};
   if(part==="list")return route.fulfill(json({accountId:actor,items:[c],page:1,pageSize:20}));
   if(part===ONBOARD)return route.fulfill(json(c));return route.fulfill(json({},404));
  }
  assert.equal(req.headers()["x-hana-expected-actor"],actor);assert.ok(req.headers()["idempotency-key"]);
  const b=req.postDataJSON();assert.equal(b.onboardingId,ONBOARD);assert.equal(b.expectedVersion,caseData.version);
  if(part==="details"){assert.ok(!reviewer);caseData={...caseData,organizationName:b.organizationName,representativeName:b.representativeName,nationalIdentifier:b.nationalIdentifier,nationalIdentifierRegistered:!!b.nationalIdentifier,contactDetails:b.contactDetails};}
  else if(part==="upload"){assert.ok(!reviewer);assert.equal(b.contentType,"application/pdf");const fileId=[FILE_A,FILE_B,FILE_C][fileCounter++];caseData.documents=caseData.documents.map(d=>d.kind===b.kind?{...d,state:"PENDING",fileId,uploadedAtUtc:now,note:null}:d);}
  else if(part==="submit"){assert.ok(!reviewer);caseData.state="SUBMITTED";}
  else if(part==="decide"){assert.ok(reviewer);caseData.state=b.decision==="APPROVE"?"APPROVED":b.decision;caseData.reviewNote=b.note;caseData.documents=caseData.documents.map(d=>{const v=b.documentDecisions.find(x=>x.kind===d.kind);return v?{...d,state:v.decision==="APPROVE"?"APPROVED":"CORRECTION",note:v.note}:d;});if(caseData.state==="APPROVED")caseData.organizationId="70000000-0000-4000-8000-000000000054";}
  else throw Error("Unexpected onboarding route "+part);
  caseData.version++;return route.fulfill(json({onboardingId:ONBOARD,state:caseData.state,version:caseData.version,organizationId:caseData.organizationId}));
 });
 await page.goto(base+"/admin/organizations?onboarding="+ONBOARD);
 await page.getByRole("link",{name:"https://hennamarket.ir/organization/onboarding",exact:true}).waitFor();
 assert.equal(await page.getByRole("link",{name:"https://hennamarket.ir/organization/onboarding",exact:true}).getAttribute("href"),"https://hennamarket.ir/organization/onboarding");
 await page.context().grantPermissions(["clipboard-read","clipboard-write"],{origin:base});
 await page.getByRole("button",{name:"کپی پیوند پنل",exact:true}).click();
 await page.getByText("پیوند کپی شد.",{exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),"https://hennamarket.ir/organization/onboarding");
 await page.goto(base+"/organization/onboarding");
 const loginToDocs=page.getByRole("link",{name:"ورود به حساب",exact:true});
 await loginToDocs.waitFor();
 assert.equal(await loginToDocs.getAttribute("href"),"/auth?returnTo=%2Forganization%2Fonboarding");
 assert.equal(await page.getByLabel("مدرک ثبت یا مجوز فعالیت").count(),0);
 representativeBrowserAuthenticated=true;
 await page.reload();
 await page.getByRole("heading",{name:"تکمیل پرونده سازمان",exact:true}).waitFor();
 assert.equal(await page.getByLabel("نوع سازمان",{exact:true}).inputValue(),"هر دو");
 assert.equal(await page.getByRole("navigation",{name:"مسیرهای پنل سازمان"}).count(),0);
 await page.screenshot({path:"artifacts/henna-workforce/organization-onboarding-desktop.png",fullPage:true});await page.setViewportSize({width:390,height:900});await page.screenshot({path:"artifacts/henna-workforce/organization-onboarding-mobile.png",fullPage:true});
 await page.getByLabel("نام حقوقی سازمان *").fill("سازمان نیکوکاری نمونه");
 await page.getByRole("button",{name:"ذخیره پیش‌نویس"}).click();await page.getByText("تغییر با موفقیت ثبت شد.",{exact:true}).waitFor();await page.waitForFunction(()=>[...document.querySelectorAll("button")].some(b=>b.textContent==="ذخیره پیش‌نویس"&&!b.disabled));
 const doc={name:"fixture.pdf",mimeType:"application/pdf",buffer:Buffer.from("%PDF-1.4\\nCI document\\n%%EOF")};
 await page.getByLabel("مدرک ثبت یا مجوز فعالیت",{exact:true}).setInputFiles(doc);
 await page.getByRole("link",{name:"مشاهده مدرک"}).first().waitFor();
 await page.getByLabel("معرفی‌نامه نماینده",{exact:true}).setInputFiles(doc);await page.getByRole("link",{name:"مشاهده مدرک"}).nth(1).waitFor();
 await page.getByRole("button",{name:"ارسال پرونده برای بررسی"}).click();await page.getByRole("heading",{name:"وضعیت پرونده سازمان",exact:true}).waitFor();
 await page.setViewportSize({width:1440,height:1000});await page.goto(base+"/admin/organizations?onboarding="+ONBOARD+"#onboarding-queue");
 await page.getByRole("heading",{name:"تصمیم بررسی نهایی",exact:true}).waitFor();
 await page.evaluate(()=>window.scrollTo(0,0));
 await page.screenshot({path:"artifacts/henna-workforce/organization-final-review-desktop.png",fullPage:true});
 assert.equal(caseData.state,"SUBMITTED");assert.equal(caseData.documents.filter(d=>d.state==="PENDING").length,2);await page.getByLabel("نتیجه بررسی مدرک ثبت یا مجوز فعالیت",{exact:true}).selectOption("APPROVE");await page.getByLabel("نتیجه بررسی معرفی‌نامه نماینده",{exact:true}).selectOption("CORRECTION");
 await page.getByLabel("توضیحات و دلیل تصمیم").fill("معرفی‌نامه نماینده نیازمند اصلاح است");
 await page.getByRole("button",{name:"درخواست اصلاح",exact:true}).click();await page.getByText("تغییر با موفقیت ثبت شد.",{exact:true}).waitFor();
 await page.goto(base+"/organization/onboarding");await page.getByRole("heading",{name:"تکمیل پرونده سازمان",exact:true}).waitFor();await page.getByRole("button",{name:"وضعیت بررسی",exact:true}).filter({visible:true}).click();
 await page.getByText("معرفی‌نامه نماینده نیازمند اصلاح است",{exact:true}).first().waitFor();await page.screenshot({path:"artifacts/henna-workforce/organization-correction-desktop.png",fullPage:true});
 await page.getByRole("button",{name:"اصلاح و ارسال مجدد"}).click();
 assert.equal(await page.getByLabel("مدرک ثبت یا مجوز فعالیت",{exact:true}).count(),0);
 await page.getByLabel("معرفی‌نامه نماینده",{exact:true}).setInputFiles(doc);await page.getByRole("button",{name:"ارسال پرونده برای بررسی"}).click();await page.getByRole("heading",{name:"وضعیت پرونده سازمان",exact:true}).waitFor();
 await page.goto(base+"/admin/organizations?onboarding="+ONBOARD+"#onboarding-queue");await page.getByRole("heading",{name:"تصمیم بررسی نهایی",exact:true}).waitFor();
 assert.equal(caseData.state,"SUBMITTED");await page.getByLabel("نتیجه بررسی معرفی‌نامه نماینده",{exact:true}).selectOption("APPROVE");await page.getByLabel("توضیحات و دلیل تصمیم").fill("مدارک کامل و تأیید شد");await page.getByRole("button",{name:"تأیید نهایی",exact:true}).click();await page.getByText("دسترسی پنل سازمان فعال شده است.",{exact:true}).waitFor();
 await page.goto(base+"/organization/onboarding");await page.getByRole("link",{name:"ورود به پنل سازمان"}).waitFor();
 // The normal admin route has the four approved tabs, not the stacked
 // technical identifier/JSON operations screen. Exercise scoped list actions.
 await page.goto(base+"/admin/organizations");await page.getByRole("heading",{name:"درخواست‌های همکاری",exact:true}).waitFor();
 assert.equal(await page.getByRole("tab").count(),4);
 assert.equal(await page.getByPlaceholder("UUID سازمان").count(),0);
 await page.getByText("شرکت نمونه درخواست",{exact:true}).waitFor();
 assert.ok(await page.getByRole("row").filter({hasText:"شرکت نمونه درخواست"}).getByText("هر دو",{exact:true}).count());
 await page.screenshot({path:"artifacts/henna-workforce/admin-organization-requests-desktop.png"});
 await page.getByRole("button",{name:"شروع پیگیری",exact:true}).click();
 await page.getByLabel("توضیحات و نتیجه پیگیری").fill("پیگیری اولیه انجام شد");
 await page.getByRole("button",{name:"شروع پیگیری",exact:true}).click();await page.getByRole("button",{name:"ثبت توافق",exact:true}).waitFor();
 await page.getByLabel("توضیحات و نتیجه پیگیری").fill("توافق همکاری تأیید شد");
 await page.getByRole("button",{name:"ثبت توافق",exact:true}).click();await page.getByRole("button",{name:"تأیید اولیه و تکمیل مدارک توسط سازمان",exact:true}).waitFor();
 await page.screenshot({path:"artifacts/henna-workforce/admin-organization-request-detail-desktop.png"});
 await page.getByRole("tab",{name:"سازمان‌ها",exact:true}).click();
 await page.getByRole("heading",{name:"سازمان‌های حنا",exact:true}).waitFor();await page.getByText("سازمان نیکوکاری فعال",{exact:true}).waitFor();
 assert.ok(await page.getByRole("row").filter({hasText:"سازمان نیکوکاری فعال"}).getByText("هر دو",{exact:true}).count());
 await page.screenshot({path:"artifacts/henna-workforce/admin-organization-directory-desktop.png"});
 const directoryTypeFilter=page.locator("select").filter({has:page.locator("option[value=UNCLASSIFIED]")});
 await directoryTypeFilter.selectOption("BOTH");
 await page.getByText("شرکت بهار",{exact:true}).waitFor({state:"hidden"});
 assert.equal(await page.getByText("سازمان نیکوکاری فعال",{exact:true}).count(),1);
 await directoryTypeFilter.selectOption("ALL");
 await page.getByText("شرکت بهار",{exact:true}).waitFor();
 await page.getByRole("button",{name:"تعریف سازمان جدید",exact:true}).click();await page.getByLabel("نام سازمان *",{exact:true}).fill("شرکت تازه");await page.getByLabel("نام و نام خانوادگی نماینده *").fill("سارا احمدی");await page.getByLabel("موبایل احراز‌شده نماینده *").fill("۰۹۱۲۳۴۵۶۷۸۹");await page.getByRole("button",{name:"جست‌وجوی نماینده",exact:true}).click();await page.getByText("حساب احراز‌شده نماینده",{exact:false}).waitFor();await page.getByLabel("تعداد افراد",{exact:true}).fill("۲۵۰");await page.getByLabel("مرجع توافق اولیه *").fill("توافق نمونه");
 await page.screenshot({path:"artifacts/henna-workforce/admin-organization-register-desktop.png"});await page.getByRole("button",{name:"ثبت اولیه سازمان",exact:true}).click();await page.getByText("تأیید اولیه ثبت شد.",{exact:false}).waitFor();
 await page.getByRole("button",{name:"کپی پیوند پنل",exact:true}).waitFor();
 await page.getByRole("row").filter({hasText:"سازمان نیکوکاری فعال"}).getByRole("button",{name:"مشاهده افراد"}).click();
 await page.getByRole("heading",{name:"مدیران و افراد سازمان",exact:true}).waitFor();await page.getByText("کارمند نمونه سازمان",{exact:true}).waitFor();
 await page.screenshot({path:"artifacts/henna-workforce/admin-organization-members-desktop.png"});await page.getByRole("button",{name:"بررسی هویت",exact:true}).click();await page.getByLabel("شماره موبایل حساب احراز‌شده").fill("۰۹۱۲۳۴۵۶۷۸۹");
 await page.locator("form").filter({has:page.getByLabel("شماره موبایل حساب احراز‌شده")}).getByRole("button",{name:"جست‌وجو",exact:true}).click();await page.getByLabel("مرجع بررسی هویت و عضویت").fill("مرجع معتبر نمونه");
 await page.screenshot({path:"artifacts/henna-workforce/admin-organization-membership-review-desktop.png"});await page.getByRole("button",{name:"ثبت عضویت تأیید‌شده",exact:true}).click();
 await page.getByRole("row").filter({hasText:"کارمند نمونه سازمان"}).getByRole("button",{name:"لغو عضویت",exact:true}).click();await page.getByRole("alertdialog",{name:"تأیید لغو عضویت"}).getByRole("button",{name:"تأیید لغو عضویت",exact:true}).click();
 await page.getByRole("row").filter({hasText:"کارمند نمونه سازمان"}).getByText("لغوشده",{exact:true}).waitFor();
 await page.getByRole("tab",{name:"طرح‌های سازمانی",exact:true}).click();await page.getByText("طرح حمایت سازمان",{exact:true}).waitFor();await page.getByText("۱۰۰٬۰۰۰٬۰۰۰ تومان",{exact:true}).waitFor();await page.screenshot({path:"artifacts/henna-workforce/admin-organization-programs-desktop.png"});
 await page.setViewportSize({width:390,height:900});await assertResponsivePanel(page);await page.screenshot({path:"artifacts/henna-workforce/admin-organization-programs-mobile.png",fullPage:true});
 admin=false;await page.goto(base+"/admin/organizations");await page.getByRole("heading",{name:"درخواست‌های همکاری",exact:true}).waitFor();assert.equal(await page.getByRole("tab").count(),1);admin=true;


 // Approved reference catalog, hierarchy and seller request screens.
 await page.setViewportSize({width:1440,height:1000});
 const CAT="70000000-0000-4000-8000-000000000120",P="70000000-0000-4000-8000-000000000121",REQ="70000000-0000-4000-8000-000000000122";
 let productRef={productId:P,name:"شیر کم‌چرب یک لیتری",brand:"برند نمونه",barcode:"123456789",packLabel:"۱ لیتر",unitName:"بسته",quantityScale:0,description:null,kind:"GOOD",state:"PUBLISHED",revision:1,categoryId:CAT,categoryName:"لبنیات",primaryMediaAssetId:null};
 let catRef={categoryId:CAT,name:"لبنیات",parentId:null,parentName:null,sortOrder:1,state:"PUBLISHED",revision:1};
 let catalogRequest={requestId:REQ,version:1,sellerName:"فروشگاه بهار",requestedName:"شیر نمونه",details:"کالای جدید فروشنده",categoryId:CAT,categoryName:"لبنیات",state:"PENDING",requestedAtUtc:now,linkedProductId:null,originalProductId:null,reviewNote:null,reviewedAtUtc:null,messages:[]};
 await page.route("**/api/admin/catalog/**",async route=>{
  const r=route.request(),u=new URL(r.url()),parts=u.pathname.split("/"),kind=parts[4],action=parts[5];
  if(r.method()==="GET"){
   if(kind==="products"&&parts.length===7)return route.fulfill(json(paged([])));
   if(kind==="products")return route.fulfill(json(paged([productRef])));
   if(kind==="categories")return route.fulfill(json(paged([catRef])));
   if(kind==="requests")return route.fulfill(json(paged([catalogRequest])));
   return route.fulfill(json({},404));
  }
  assert.equal(r.headers()["x-hana-expected-actor"],ACCOUNT);assert.ok(r.headers()["idempotency-key"]);const x=r.postDataJSON();
  if(action==="SAVE_REFERENCE_PRODUCT"){assert.equal(x.productId,P);assert.equal(x.expectedRevision,productRef.revision);assert.equal(x.name,"شیر کم‌چرب خانواده");productRef={...productRef,...x,revision:productRef.revision+1};delete productRef.expectedRevision;return route.fulfill(json(productRef));}
  if(action==="SAVE_REFERENCE_CATEGORY"){assert.equal(x.categoryId,CAT);assert.equal(x.expectedRevision,catRef.revision);assert.equal(x.sortOrder,2);catRef={...catRef,...x,revision:catRef.revision+1};delete catRef.expectedRevision;return route.fulfill(json(catRef));}
  if(action==="REVIEW_CATALOG_REQUEST"){assert.equal(x.requestId,REQ);assert.equal(x.expectedVersion,catalogRequest.version);assert.equal(x.productId,P);assert.equal(x.decision,"LINK_EXISTING");catalogRequest={...catalogRequest,version:catalogRequest.version+1,state:"APPROVED",linkedProductId:P,reviewNote:x.note};return route.fulfill(json({requestId:REQ,version:catalogRequest.version,state:"APPROVED",linkedProductId:P}));}
  throw Error("Unexpected catalog action "+action);
 });
 await page.goto(base+"/admin/orders/catalog");await page.getByRole("heading",{name:"کتابخانه کالا",exact:true}).waitFor();await page.getByText(productRef.name,{exact:true}).waitFor();
 assert.equal(await page.getByRole("navigation",{name:"بخش‌های کالا و سفارش‌ها"}).getByRole("link").count(),5);
 await page.screenshot({path:"artifacts/henna-workforce/admin-product-library-desktop.png"});
 await page.getByRole("row").filter({hasText:productRef.name}).getByRole("button",{name:"ویرایش",exact:true}).click();
 await page.getByRole("heading",{name:"مشخصات کالای مرجع",exact:true}).waitFor();await page.screenshot({path:"artifacts/henna-workforce/admin-product-edit-desktop.png",fullPage:true});
 await page.getByLabel("نام کالا *",{exact:true}).fill("شیر کم‌چرب خانواده");await page.getByRole("button",{name:"ذخیره مشخصات",exact:true}).click();await page.getByText("مشخصات کالا ذخیره شد.",{exact:true}).waitFor();
 await page.getByRole("button",{name:"بازگشت به فهرست ←",exact:true}).click();await page.getByText("شیر کم‌چرب خانواده",{exact:true}).waitFor();
 await page.getByRole("link",{name:"دسته‌بندی‌ها",exact:true}).click();await page.getByText("لبنیات",{exact:true}).waitFor();await page.getByRole("row").filter({hasText:"لبنیات"}).getByRole("button",{name:"ویرایش",exact:true}).click();
 await page.screenshot({path:"artifacts/henna-workforce/admin-category-edit-desktop.png",fullPage:true});await page.getByLabel("ترتیب نمایش",{exact:true}).fill("۲");await page.getByRole("button",{name:"ذخیره دسته",exact:true}).click();await page.getByRole("row").filter({hasText:"لبنیات"}).getByText("۲",{exact:true}).waitFor();
 await page.getByRole("link",{name:"درخواست کالای جدید",exact:true}).click();await page.getByText("شیر نمونه",{exact:true}).waitFor();await page.getByRole("button",{name:"بررسی درخواست",exact:true}).click();
 await page.getByRole("heading",{name:"بررسی درخواست فروشگاه بهار",exact:true}).waitFor();await page.screenshot({path:"artifacts/henna-workforce/admin-catalog-request-desktop.png",fullPage:true});
 await page.getByRole("button",{name:"انتخاب کنید ▾",exact:true}).click();await page.getByRole("button",{name:/شیر کم‌چرب خانواده/}).click();await page.getByLabel("دلیل / توضیحات نتیجه").fill("تطبیق با کالای مرجع تأیید شد");await page.getByRole("button",{name:"پیوند به کالای موجود",exact:true}).click();await page.getByRole("cell",{name:"تأییدشده",exact:true}).waitFor();
 await page.setViewportSize({width:390,height:900});await assertResponsivePanel(page);await page.screenshot({path:"artifacts/henna-workforce/admin-catalog-request-mobile.png",fullPage:true});

 // Approved five-tab financial workspace, with real-shaped, explicitly synthetic
 // response fixtures. No bank call or tax registration is performed.
 const FP="70000000-0000-4000-8000-000000000130",FR="70000000-0000-4000-8000-000000000131",FW="70000000-0000-4000-8000-000000000132",FPLAN="70000000-0000-4000-8000-000000000133",FALLOC="70000000-0000-4000-8000-000000000134",FORG="70000000-0000-4000-8000-000000000135";
 const fpayout={payoutId:FP,sellerName:"فروشگاه بهار",businessDate:"2026-12-30",preparedAtUtc:now,grossRial:40000000,refundRial:500000,penaltyRial:0,fixedFeeRial:500000,netRial:39000000,invoiceCount:1,bankStatus:"AWAITING_VERIFIED_BANK_DESTINATION",bankConfirmedAtUtc:null};
 const fline={orderId:FR,orderReference:"70000000",invoiceNumber:123,grossRial:40000000,refundRial:500000,penaltyRial:0,fixedFeeRial:500000,netRial:39000000,feeVersion:"CI"};
 const ffixture={days:1,startUtc:"2026-12-30T00:00:00Z",endUtc:now,grossRial:125000000,recordedFeeRial:2500000,operatingFeeRial:1250000,charityRecognizedRial:1250000,charityCollectedRial:700000,charityReservedRial:200000,charityAvailableRial:500000,preparedSellerNetRial:118500000,refundRial:4000000,preparedAwaitingBankRial:80000000,confirmedBankRial:38500000,bankTransferAvailable:false};
 const refundCase={caseId:FR,caseReference:"70000000",kind:"REFUND",buyerName:"سارا احمدی",amountRial:1200000,state:"REFUNDED",atUtc:now};
 const withdrawCase={caseId:FW,caseReference:"70000000",kind:"WITHDRAWAL",buyerName:"علی رضایی",amountRial:2000000,state:"FINANCE_REVIEW_PENDING",atUtc:now};
 let planSummary={requestId:FPLAN,organizationId:FORG,organizationName:"شرکت بهار",kind:"PLAN",name:"طرح رفاه کارکنان",programKind:"WELFARE",fundingOrigin:"ORGANIZATION",allocationMode:"ORGANIZATION_DEFINED",amountRial:800000000,state:"SUBMITTED",version:1,updatedAtUtc:now};
 let allocationSummary={...planSummary,requestId:FALLOC,kind:"ALLOCATION",amountRial:50000000,state:"SUBMITTED",version:1};
 let feePolicy={version:"نسخه ۱",fixedInvoiceFeeRial:50000,approvalReference:"مرجع نمونه"};let monoPolicy=null;let bnplPolicies=[];
 await page.route("**/api/admin/finance/**",async route=>{
  const req=route.request(),u=new URL(req.url()),parts=u.pathname.split("/"),kind=parts[4],id=parts[5],sub=parts[6];
  if(req.method()==="GET"){
   if(kind==="sponsored-bnpl")return route.fulfill(json({page:1,pageSize:20,providerAvailable:false,items:[{reservationId:FW,reference:"70000000",householdReference:"70000001",providerName:"تأمین‌کننده نمونه",reservedAtUtc:now,expiresAtUtc:"2027-01-30T12:00:00Z",maximumRial:40000000,unusedRial:10000000,consumedRial:30000000,dueRial:25000000,paidRial:5000000,releasedRial:0,overdueRial:5000000,state:"PURCHASE_CONFIRMED",installments:[{dueAtUtc:now,principalRial:10000000,paidRial:5000000,remainingRial:5000000},{dueAtUtc:"2027-01-30T12:00:00Z",principalRial:20000000,paidRial:0,remainingRial:20000000}]}]}));
   if(kind==="overview")return route.fulfill(json({...ffixture,days:Number(u.searchParams.get("days"))}));
   if(kind==="mono-partnership")return route.fulfill(json({...paged([]),policy:monoPolicy,suggestedRateBasisPoints:100,bankTransferAvailable:false}));
   if(kind==="bnpl-contracts")return route.fulfill(json({...paged([]),sellerId:null,providerAvailable:false,policies:bnplPolicies}));
   if(kind==="payouts")return route.fulfill(json(id?{batch:fpayout,...paged([fline])}:paged([fpayout])));
   if(kind==="unbatched-review")return route.fulfill(json(paged([])));
   if(kind==="cases"&&!id)return route.fulfill(json(paged([withdrawCase,refundCase])));
   if(kind==="cases"&&sub==="refund")return route.fulfill(json({orderId:FR,caseReference:"70000000",orderReference:"70000000",buyerName:"سارا احمدی",sellerName:"فروشگاه پارس",reason:"SELLER_CANCELLED",incidentTypes:[],refundRial:1200000,cashRial:500000,supportRial:700000,welfareRial:0,refundedAtUtc:now,couponState:"RESTORATION_RECORDED",settlementState:"NOT_PREPARED",settlementRefundRial:null,settlementOtherDeductionsRial:null,invoiceNumber:123}));
   if(kind==="cases"&&sub==="withdrawal")return route.fulfill(json({caseId:FW,caseReference:"70000000",buyerName:"علی رضایی",amountRial:2000000,state:"FINANCE_REVIEW_PENDING",requestedAtUtc:now,dueAtUtc:"2027-01-03T12:00:00Z",slaEscalated:false,ibanLastFour:"6789",ownershipVerifiedAtUtc:now,bankConfirmed:false}));
   if(kind==="organizations"&&!id)return route.fulfill(json(paged([planSummary,allocationSummary])));
   if(kind==="organizations"&&id===FPLAN)return route.fulfill(json({summary:planSummary,durationDays:30,categoryNames:["مواد غذایی","بهداشت و شوینده"],expiresAtUtc:planSummary.state==="SUBMITTED"?null:"2027-01-29T12:00:00Z",reviewNote:planSummary.state==="SUBMITTED"?null:"تأیید طرح",fundingNote:planSummary.state==="FUNDED_RECORDED"?"تأمین منابع مستند":null,fundedRial:planSummary.state==="FUNDED_RECORDED"?800000000:null,unallocatedRial:planSummary.state==="FUNDED_RECORDED"?800000000:null,members:[]}));
   if(kind==="organizations"&&id===FALLOC)return route.fulfill(json({summary:allocationSummary,durationDays:null,categoryNames:[],expiresAtUtc:"2027-01-29T12:00:00Z",reviewNote:null,fundingNote:null,fundedRial:800000000,unallocatedRial:800000000,members:[{membershipId:STAFF,displayName:"علی رضایی",memberGroup:"EMPLOYEE",amountRial:50000000,eligible:true}]}));
   if(kind==="policy")return route.fulfill(json({fee:feePolicy,issuer:{legalName:"نام حقوقی نمونه حنا",stampConfigured:false}}));
  }else{
   assert.equal(req.headers()["x-hana-expected-actor"],ACCOUNT);assert.ok(req.headers()["idempotency-key"]);const x=req.postDataJSON();
   if(id==="REVIEW_ORGANIZATION_PLAN"){assert.equal(x.requestId,FPLAN);assert.equal(x.expectedVersion,1);assert.ok(x.approve);planSummary={...planSummary,state:"APPROVED_PENDING_FUNDING",version:2};return route.fulfill(json({requestId:FPLAN,version:2,state:planSummary.state}));}
   if(id==="FUND_ORGANIZATION_PLAN"){assert.equal(x.requestId,FPLAN);assert.equal(x.expectedVersion,2);assert.equal(x.fundingReference,"مرجع تأمین نمونه");assert.equal(x.fundingNote,"تأمین منابع مستند");planSummary={...planSummary,state:"FUNDED_RECORDED",version:3};return route.fulfill(json({requestId:FPLAN,version:3,state:planSummary.state}));}
   if(id==="REVIEW_ORGANIZATION_ALLOCATION"){assert.equal(x.requestId,FALLOC);assert.equal(x.expectedVersion,1);assert.ok(x.approve);allocationSummary={...allocationSummary,state:"ALLOCATED",version:2};return route.fulfill(json({requestId:FALLOC,version:2,state:"ALLOCATED"}));}
   if(id==="SET_MONO_PARTNERSHIP_POLICY"){assert.equal(x.rateBasisPoints,50);assert.equal(x.expectedVersion,0);monoPolicy={version:1,rateBasisPoints:50,approvalReference:x.approvalReference,approvedAtUtc:now};return route.fulfill(json(monoPolicy));}
   if(id==="SET_BNPL_SELLER_POLICY"){assert.equal(x.rateBasisPoints,1100);assert.equal(x.expectedVersion,0);const p={policyId:FP,providerCode:x.providerCode,providerName:x.providerName,version:1,rateBasisPoints:x.rateBasisPoints,approvalReference:x.approvalReference,approvedAtUtc:now,accepted:false};bnplPolicies=[p];return route.fulfill(json(p));}
   if(id==="SET_FEE_POLICY"){assert.equal(x.fixedInvoiceFeeRial,70000);feePolicy={...x};return route.fulfill(json(feePolicy));}
  }
  throw Error("Unexpected finance route "+kind+"/"+id+"/"+sub);
 });
 await page.setViewportSize({width:1440,height:1000});await page.goto(base+"/admin/finance");
 await page.getByRole("heading",{name:"خلاصه مالی",exact:true}).waitFor();await page.getByText("۱۲٬۵۰۰٬۰۰۰ تومان",{exact:true}).waitFor();assert.equal(await page.getByRole("navigation",{name:"بخش‌های امور مالی"}).getByRole("link").count(),6);await page.getByRole("navigation",{name:"بخش‌های امور مالی"}).getByRole("link",{name:"طرح ویژه حنا",exact:true}).waitFor();
 await page.getByRole("heading",{name:"سهم نیکوکاری از کارمزد فاکتور (۵۰٪)"}).waitFor();await page.getByText("مانده قابل تخصیص",{exact:true}).waitFor();await page.screenshot({path:"artifacts/henna-workforce/admin-finance-overview-desktop.png",fullPage:true});
 await page.getByRole("link",{name:"حمایت اقساطی",exact:true}).click();await page.getByRole("row").filter({hasText:"تأمین‌کننده نمونه"}).waitFor();await page.getByText("نمایش اقساط",{exact:true}).click();await page.screenshot({path:"artifacts/henna-workforce/admin-finance-sponsored-bnpl-desktop.png",fullPage:true});
 await page.getByRole("link",{name:"تسویه فروشندگان",exact:true}).click();await page.getByRole("row").filter({hasText:"فروشگاه بهار"}).waitFor();await page.screenshot({path:"artifacts/henna-workforce/admin-finance-payouts-desktop.png",fullPage:true});
 await page.getByRole("row").filter({hasText:"فروشگاه بهار"}).getByRole("button",{name:"جزئیات",exact:true}).click();await page.getByRole("heading",{name:"ریز فاکتورهای تسویه (تومان)"}).waitFor();await page.getByRole("link",{name:"مشاهده",exact:true}).waitFor();await page.screenshot({path:"artifacts/henna-workforce/admin-finance-payout-detail-desktop.png",fullPage:true});
 await page.getByRole("link",{name:"برداشت و بازپرداخت",exact:true}).click();await page.getByRole("row").filter({hasText:"سارا احمدی"}).waitFor();await page.screenshot({path:"artifacts/henna-workforce/admin-finance-cases-desktop.png"});
 await page.getByRole("row").filter({hasText:"سارا احمدی"}).getByRole("button",{name:"جزئیات",exact:true}).click();await page.getByRole("heading",{name:"تفکیک منابع بازگشت وجه",exact:true}).waitFor();await page.screenshot({path:"artifacts/henna-workforce/admin-finance-refund-desktop.png",fullPage:true});
 await page.getByRole("button",{name:"بازگشت به فهرست ←",exact:true}).click();await page.getByRole("row").filter({hasText:"علی رضایی"}).getByRole("button",{name:"جزئیات",exact:true}).click();await page.getByText("تأییدشده · چهار رقم پایانی ۶۷۸۹",{exact:true}).waitFor();await page.screenshot({path:"artifacts/henna-workforce/admin-finance-withdrawal-desktop.png",fullPage:true});
 await page.getByRole("link",{name:"طرح‌های سازمانی",exact:true}).click();await page.getByRole("row").filter({hasText:"طرح رفاهی کارکنان"}).waitFor();await page.screenshot({path:"artifacts/henna-workforce/admin-finance-org-requests-desktop.png"});
 await page.getByRole("row").filter({hasText:"طرح رفاهی کارکنان"}).getByRole("button",{name:"بررسی",exact:true}).click();await page.getByRole("heading",{name:"تصمیم بررسی طرح"}).waitFor();await page.screenshot({path:"artifacts/henna-workforce/admin-finance-org-plan-review-desktop.png",fullPage:true});
 await page.getByLabel("مرجع و توضیح بررسی *").fill("تأیید طرح");await page.getByRole("button",{name:"تأیید طرح",exact:true}).click();await page.getByRole("heading",{name:"ثبت تأمین اعتبار تأییدشده"}).waitFor();
 await page.getByLabel("مرجع تأمین اعتبار *").fill("مرجع تأمین نمونه");await page.getByLabel("توضیحات بررسی",{exact:true}).fill("تأمین منابع مستند");await page.screenshot({path:"artifacts/henna-workforce/admin-finance-org-funding-desktop.png",fullPage:true});await page.getByRole("button",{name:"ثبت تأمین اعتبار تأییدشده"}).click();await page.getByText("تأمین منابع مستند",{exact:false}).waitFor();
 await page.getByRole("button",{name:"بازگشت به فهرست ←",exact:true}).click();await page.getByRole("row").filter({hasText:"تخصیص افراد"}).getByRole("button",{name:"بررسی",exact:true}).click();await page.getByRole("cell",{name:"علی رضایی",exact:true}).waitFor();await page.screenshot({path:"artifacts/henna-workforce/admin-finance-org-allocation-desktop.png",fullPage:true});
 await page.getByLabel("مرجع و توضیح بررسی مالی *").fill("مبلغ تأیید شد");await page.getByRole("button",{name:"تأیید مبالغ مصوب"}).click();await page.getByText("تخصیص انجام‌شده",{exact:true}).waitFor();
 await page.getByRole("link",{name:"کارمزد و فاکتور",exact:true}).click();await page.getByText("نام حقوقی نمونه حنا",{exact:true}).waitFor();await page.getByLabel("درصد سهم همکاری حنا").fill("۰٫۵");await page.getByLabel("مرجع قرارداد مصوب").fill("قرارداد نمونه مونو");await page.getByRole("button",{name:"ثبت نرخ همکاری مونو"}).click();await page.getByText("نرخ قرارداد همکاری ثبت شد.").waitFor();await page.getByText("۰٫۵٪",{exact:true}).waitFor();await page.screenshot({path:"artifacts/henna-workforce/admin-finance-mono-partnership-desktop.png",fullPage:true});await page.screenshot({path:"artifacts/henna-workforce/admin-finance-policy-desktop.png",fullPage:true});
await page.getByLabel("شناسه قراردادی تأمین‌کننده").fill("ci-provider");await page.getByLabel("نام تأمین‌کننده مالی").fill("تأمین‌کننده اقساطی نمونه");await page.getByLabel("درصد کارمزد فروشنده").fill("۱۱");await page.getByLabel("مرجع قرارداد تأمین مالی").fill("مرجع مصوب نمونه");await page.getByRole("button",{name:"ثبت قرارداد اقساطی"}).click();await page.getByText("شرایط قرارداد ثبت شد.").waitFor();await page.getByRole("cell",{name:"تأمین‌کننده اقساطی نمونه",exact:true}).waitFor();await page.screenshot({path:"artifacts/henna-workforce/admin-finance-bnpl-desktop.png",fullPage:true});await page.screenshot({path:"artifacts/henna-workforce/admin-finance-policy-desktop.png",fullPage:true});
 await page.getByLabel("نسخه سیاست *").fill("نسخه ۲");await page.getByLabel("کارمزد ثابت (تومان) *").fill("۷۰۰۰");await page.getByLabel("مرجع تصویب *").fill("تصویب نمونه");await page.getByRole("button",{name:"ثبت سیاست کارمزد"}).click();await page.getByText("سیاست کارمزد ثبت شد.",{exact:true}).waitFor();
 await page.setViewportSize({width:390,height:900});await assertResponsivePanel(page);await page.screenshot({path:"artifacts/henna-workforce/admin-finance-policy-mobile.png",fullPage:true});

 // Approved support screens, one actual route per tab and safe retry on the
 // exact actor-bound command after an uncertain response and browser reload.
 admin=false;operatorMode=false;await page.setViewportSize({width:1440,height:1000});
 const ST1="90000001-0000-4000-8000-000000000001",ST2="90000002-0000-4000-8000-000000000002",ST3="90000003-0000-4000-8000-000000000003",SO1="70000001-0000-4000-8000-000000000041",SI1="80000001-0000-4000-8000-000000000041",SI2="80000002-0000-4000-8000-000000000042";
 const supportTime="2026-12-30T13:00:00Z";
 const baseTicket={organizationId:null,userName:"علی رضایی",subject:"کسری سفارش",state:"NEW",createdAtUtc:supportTime,lastReplyAtUtc:null,orderId:SO1,orderReference:"70000001",messageCount:1,catalogRequest:false};
 let supportTickets=[{...baseTicket,ticketId:ST1,ticketReference:"90000001",origin:"BUYER"},{...baseTicket,ticketId:ST2,ticketReference:"90000002",origin:"SELLER",userName:"فروشگاه بهار",subject:"درخواست افزودن کالا",orderId:null,orderReference:null,catalogRequest:true},{...baseTicket,ticketId:ST3,ticketReference:"90000003",origin:"ORGANIZATION",organizationId:ORG1,userName:"سازمان نمونه",subject:"پیگیری مدارک",orderId:null,orderReference:null}];
 const supportOrder={orderId:SO1,orderReference:"70000001",sellerName:"فروشگاه بهار",buyerName:"علی رضایی",invoiceNumber:12,orderState:"PREPARING",fulfillmentMode:"DELIVERY",totalRial:3500000,refundState:"NONE",createdAtUtc:supportTime,handoffRecorded:true};
 const baseIncident={incidentId:SI1,orderId:SO1,orderReference:"70000001",sellerName:"فروشگاه بهار",type:"MISSING_ITEM",state:"UNDER_REVIEW",productName:"برنج",quantity:1,relatedRial:500000,refundRial:0,reportedAtUtc:supportTime,returnDueAtUtc:null,firstContactAtUtc:null,doorVisitAtUtc:null,collectedAtUtc:null,replacementOfferedAtUtc:null,replacementConfirmedAtUtc:null,penaltyApplied:false,evidenceId:STAFF};
 let supportIncidents=[baseIncident,{...baseIncident,incidentId:SI2,type:"DAMAGED_ITEM",state:"AWAITING_RETURN",refundRial:500000,returnDueAtUtc:"2026-12-31T13:00:00Z",firstContactAtUtc:supportTime,doorVisitAtUtc:supportTime}];
 let retrySupport=null,supportWrites=0;
 await page.route("**/api/admin/support/**",async route=>{
  const req=route.request(),url=new URL(req.url()),parts=url.pathname.split("/"),kind=parts[4],key=parts[5];assert.equal(req.headers()["x-hana-expected-actor"],ACCOUNT);
  if(kind==="tickets"){const origin=url.searchParams.get("origin"),state=url.searchParams.get("state"),q=(url.searchParams.get("search")??"").replace(/-/g,"");return route.fulfill(json({...paged(supportTickets.filter(t=>(!origin||origin==="ALL"||t.origin===origin)&&(!state||state==="ALL"||t.state===state)&&(!q||t.ticketId.replace(/-/g,"").startsWith(q)||t.orderId?.replace(/-/g,"").startsWith(q)))),summary:{new:3,inProgress:0,waiting:0,resolved:0}}));}
  if(kind==="incidents")return route.fulfill(json(paged(supportIncidents.filter(i=>url.searchParams.get("returnsOnly")!=="true"||i.returnDueAtUtc!==null))));
  if(kind==="orders")return route.fulfill(json(paged([supportOrder])));
  if(kind==="shipping")return route.fulfill(json({orderId:key,orderState:"PREPARING",shippingState:"IN_TRANSIT"}));
  if(kind==="thread")return route.fulfill(json({ticketId:key,state:"OPEN",items:[{id:"92000001-0000-4000-8000-000000000001",sender:"BUYER",message:"یک کالا را دریافت نکرده‌ام.",createdAtUtc:supportTime}],nextCursor:null}));
  if(kind==="organization-thread")return route.fulfill(json({organizationId:ORG1,ticket:{id:ST3,organizationId:ORG1,subject:"پیگیری مدارک",state:"OPEN",messageCount:1,openedAtUtc:supportTime,updatedAtUtc:supportTime},page:1,pageSize:20,items:[{id:"92000003-0000-4000-8000-000000000003",sequence:1,sender:"ORGANIZATION",message:"مراحل مدارک را پیگیری کنید.",createdAtUtc:supportTime}]}));
  if(kind==="commands"){const x=req.postDataJSON(),packet={key:req.headers()["idempotency-key"],body:req.postData()};assert.ok(packet.key);
   if(key==="REPLY_TICKET"){supportWrites++;if(supportWrites===1){retrySupport=packet;return route.fulfill(json({},503));}assert.deepEqual(packet,retrySupport);assert.equal(x.ticketId,ST1);assert.equal(x.expectedMessageCount,1);supportTickets[0]={...supportTickets[0],state:"WAITING",messageCount:2,lastReplyAtUtc:supportTime};return route.fulfill(json({ticketId:ST1,state:"ANSWERED"}));}
   if(key==="DECIDE_INCIDENT"){assert.equal(x.incidentId,SI1);supportIncidents[0]={...supportIncidents[0],state:"RESOLVED",refundRial:500000};return route.fulfill(json({incidentId:SI1,state:"RESOLVED",refundRial:500000}));}
   if(key==="VERIFY_UNAVAILABILITY"){assert.equal(x.incidentId,SI2);return route.fulfill(json({incidentId:SI2,state:"CUSTOMER_UNAVAILABLE_VERIFIED",refundRial:500000}));}
   if(key==="ASSESS_RETURN_SLA")return route.fulfill(json({assessed:0}));
  }
  return route.fulfill(json({},404));
 });
 await page.goto(base+"/admin/support");await page.getByRole("heading",{name:"فهرست تیکت‌ها"}).waitFor();await page.getByRole("cell",{name:"کسری سفارش",exact:true}).waitFor();
 assert.equal(await page.getByRole("tab").count(),4);await page.screenshot({path:"artifacts/henna-workforce/admin-support-tickets-desktop.png",fullPage:true});
 await page.getByRole("row").filter({hasText:"پیگیری مدارک"}).getByRole("button",{name:"جزئیات"}).click();await page.getByText("مراحل مدارک را پیگیری کنید.",{exact:true}).waitFor();await page.getByRole("button",{name:"بازگشت به فهرست ←"}).click();
 await page.getByRole("row").filter({hasText:"کسری سفارش"}).getByRole("button",{name:"جزئیات"}).click();await page.getByText("یک کالا را دریافت نکرده‌ام.",{exact:true}).waitFor();await page.screenshot({path:"artifacts/henna-workforce/admin-support-ticket-detail-desktop.png",fullPage:true});
 await page.getByRole("button",{name:"رسیدگی عدم تحویل"}).click();await page.getByLabel("مرجع معتبر بررسی عدم تحویل *").fill("CI-REFERENCE");await page.getByLabel("پاسخ نهایی به مشتری *").fill("بررسی مستند");await page.screenshot({path:"artifacts/henna-workforce/admin-support-nondelivery-desktop.png",fullPage:true});await page.getByRole("button",{name:"انصراف",exact:true}).click();
 await page.getByLabel("پاسخ جدید").fill("نتیجه بررسی");await page.getByRole("button",{name:"ارسال پاسخ",exact:true}).click();await page.getByRole("button",{name:"تکرار امن همان درخواست"}).waitFor();await page.reload();await page.getByRole("button",{name:"تکرار امن همان درخواست"}).click();await page.getByText("نتیجه رسیدگی ثبت شد.",{exact:true}).waitFor();assert.equal(supportWrites,2);
 await page.getByRole("tab",{name:"گزارش کالا و سفارش",exact:true}).click();await page.getByRole("cell",{name:"کسری کالا",exact:true}).waitFor();await page.screenshot({path:"artifacts/henna-workforce/admin-support-incidents-desktop.png",fullPage:true});
 await page.getByRole("row").filter({hasText:"کسری کالا"}).getByRole("button",{name:"بررسی"}).click();await page.getByLabel("دلیل تأیید یا رد *").fill("شواهد بررسی شد");await page.screenshot({path:"artifacts/henna-workforce/admin-support-incident-review-desktop.png",fullPage:true});await page.getByRole("button",{name:"تأیید گزارش"}).click();await page.getByText("نتیجه رسیدگی ثبت شد.",{exact:true}).waitFor();
 await page.getByRole("tab",{name:"مرجوعی‌ها"}).click();await page.getByRole("cell",{name:"ثبت‌شده",exact:true}).waitFor();await page.screenshot({path:"artifacts/henna-workforce/admin-support-returns-list-desktop.png",fullPage:true});
 await page.getByRole("row").filter({hasText:"در انتظار مرجوعی"}).getByRole("button",{name:"جزئیات"}).click();await page.getByLabel("دلیل و مستندات بررسی").fill("تماس و مراجعه ثبت شد");await page.screenshot({path:"artifacts/henna-workforce/admin-support-returns-desktop.png",fullPage:true});await page.getByRole("button",{name:"تأیید عدم حضور مشتری"}).click();await page.getByText("نتیجه رسیدگی ثبت شد.",{exact:true}).waitFor();
 await page.getByRole("tab",{name:"پیگیری ارسال"}).click();await page.getByLabel("شماره سفارش *").fill("۷۰۰۰۰۰۰۱");await page.getByRole("button",{name:"بررسی وضعیت",exact:true}).click();await page.getByRole("button",{name:"پیگیری",exact:true}).click();await page.getByText("در حال ارسال",{exact:true}).waitFor();await page.screenshot({path:"artifacts/henna-workforce/admin-support-shipping-desktop.png",fullPage:true});
 await page.setViewportSize({width:390,height:900});await assertResponsivePanel(page);await page.screenshot({path:"artifacts/henna-workforce/admin-support-shipping-mobile.png",fullPage:true});admin=true;

 // Approved content and settings screens use actor-bound actual command
 // contracts; publication is explicit, issuer information is versioned,
 // and all fixture service statuses remain unconfigured.
 await page.setViewportSize({width:1440,height:1000});
 const contentId="a0000001-0000-4000-8000-000000000001",auditId="a0000002-0000-4000-8000-000000000002";
 let contentRows=[{contentId,slug:"about",title:"درباره حنا",text:"حنا؛ حمایت‌های نوآورانه اجتماعی",published:true,version:2,liveVersion:2}];
 let issuerCurrent={version:0,legalName:null,nationalId:null,registrationNumber:null,address:null,economicCode:null,phone:null,taxInformation:null,stampConfigured:false,updatedAtUtc:null,source:"UNCONFIGURED"};
 let contentCommits=0,issuerCommits=0;
 await page.route("**/api/admin/settings/**",async route=>{
  const req=route.request(),url=new URL(req.url()),parts=url.pathname.split("/"),kind=parts[4],action=parts[5];assert.equal(req.headers()["x-hana-expected-actor"],ACCOUNT);
  if(kind==="content")return route.fulfill(json(paged(contentRows)));
  if(kind==="issuer")return route.fulfill(json(issuerCurrent));
  if(kind==="integrations")return route.fulfill(json({sms:{configured:false,requiredForPublicSignIn:true},sellerIdentity:{configured:false,requiredForNaturalSellerVerification:true},payment:{configured:false,requiredForExternalPayment:true},ibanOwnership:{configured:false,requiredForWithdrawalOwnership:true},logistics:{configured:false,requiredForDelivery:true},kalabarg:{configured:false},bnpl:{configured:false},customerSms:{configured:false},bankSettlement:{configured:false},allExternalReady:false}));
  if(kind==="audit")return route.fulfill(json(paged([{eventId:auditId,atUtc:"2026-12-30T13:00:00Z",actorName:"مدیر نمونه حنا",role:"ADMIN",action:"SAVE_INVOICE_ISSUER",result:"RECORDED"},{eventId:"a0000003-0000-4000-8000-000000000003",atUtc:"2026-12-30T12:00:00Z",actorName:"کارشناس نمونه",role:"UNKNOWN",action:"REPLY_TICKET",result:"RECORDED"}])));
  if(kind==="commands"){assert.ok(req.headers()["idempotency-key"]);const x=req.postDataJSON();
   if(action==="SAVE_CONTENT"){contentCommits++;assert.equal(x.expectedVersion,2);assert.equal(x.slug,"about");assert.equal(x.text,"متن جدید پیش‌نویس");contentRows[0]={...contentRows[0],text:x.text,published:false,version:3,liveVersion:2};return route.fulfill(json(contentRows[0]));}
   if(action==="PUBLISH_CONTENT"){contentCommits++;assert.equal(x.expectedVersion,3);assert.equal(x.published,true);contentRows[0]={...contentRows[0],published:true,version:4,liveVersion:4};return route.fulfill(json(contentRows[0]));}
   if(action==="SAVE_INVOICE_ISSUER"){issuerCommits++;assert.equal(x.expectedVersion,0);assert.equal(x.legalName,"نام حقوقی نمونه حنا");assert.equal(x.confirmed,true);issuerCurrent={...issuerCurrent,version:1,legalName:x.legalName,nationalId:x.nationalId,updatedAtUtc:"2026-12-30T13:00:00Z",source:"ADMIN"};return route.fulfill(json(issuerCurrent));}
  }
  return route.fulfill(json({},404));
 });
 await page.goto(base+"/admin/content");await page.getByRole("cell",{name:"درباره حنا",exact:true}).waitFor();await page.screenshot({path:"artifacts/henna-workforce/admin-content-list-desktop.png",fullPage:true});
 await page.getByRole("button",{name:"ویرایش",exact:true}).click();await page.locator("#admin-content-text").fill("متن جدید پیش‌نویس");await page.getByRole("button",{name:"پیش‌نمایش",exact:true}).click();await page.screenshot({path:"artifacts/henna-workforce/admin-content-editor-desktop.png",fullPage:true});
 assert.equal(await page.getByRole("button",{name:"انتشار مطلب",exact:true}).isDisabled(),true);
 await page.getByRole("button",{name:"ذخیره پیش‌نویس",exact:true}).click();await page.getByText("نتیجه ثبت شد.",{exact:true}).waitFor();
 page.once("dialog",d=>d.accept());await page.getByRole("button",{name:"انتشار مطلب",exact:true}).click();await page.getByText("نتیجه ثبت شد.",{exact:true}).waitFor();assert.equal(contentCommits,2);
 await page.goto(base+"/admin/settings");await page.getByRole("heading",{name:"مشخصات صادرکننده فاکتور"}).waitFor();await page.getByLabel("نام حقوقی حنا *").fill("نام حقوقی نمونه حنا");await page.getByLabel("شناسه ملی",{exact:true}).fill("۱۲۳۴۵۶۷۸۹۰۱");await page.getByRole("checkbox").check();await page.screenshot({path:"artifacts/henna-workforce/admin-settings-invoice-desktop.png",fullPage:true});
 await page.getByRole("button",{name:"ذخیره تنظیمات",exact:true}).click();await page.getByText("نتیجه ثبت شد.",{exact:true}).waitFor();assert.equal(issuerCommits,1);
 await page.getByRole("tab",{name:"اتصال سرویس‌ها"}).click();await page.getByRole("cell",{name:"بانک و تسویه",exact:true}).waitFor();await page.screenshot({path:"artifacts/henna-workforce/admin-settings-integrations-desktop.png",fullPage:true});
 await page.getByRole("tab",{name:"سوابق عملیات"}).click();await page.getByRole("cell",{name:"ویرایش مشخصات فاکتور",exact:true}).waitFor();await page.screenshot({path:"artifacts/henna-workforce/admin-settings-audit-desktop.png",fullPage:true});await page.setViewportSize({width:390,height:900});await assertResponsivePanel(page);await page.screenshot({path:"artifacts/henna-workforce/admin-settings-audit-mobile.png",fullPage:true});
 assert.deepEqual(errors,[]);
 console.log("Chromium cooperation form and scoped workforce controls OK; screenshots retained (synthetic data).");
}finally{if(browser)await browser.close();if(web?.pid){try{process.kill(-web.pid,"SIGTERM");}catch{}}}
