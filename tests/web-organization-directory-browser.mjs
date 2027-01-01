import { assertResponsivePanel } from "./responsive-panel-test.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync,readFileSync } from "node:fs";
import { chromium } from "playwright";

const base = "http://127.0.0.1:3032";
const ids = Array.from({length: 5}, (_, i) => "60000000-0000-4000-8000-00000000003" + (i+1));
const [ORG, OTHER, PROGRAM, SECOND, FOREIGN] = ids;
const organizations = [
  {id:ORG, name:"سازمان پایدار", cooperationType:"SUPPORTIVE",enrollmentPendingCount:2,enrollmentLinkedCount:3,enrollmentRevokedCount:1, managerCount:1, beneficiaryCount:7, programCount:1},
  {id:OTHER, name:"سازمان دوم", cooperationType:"COMMERCIAL",enrollmentPendingCount:1,enrollmentLinkedCount:2,enrollmentRevokedCount:0, managerCount:2, beneficiaryCount:0, programCount:1},
];
const programs = [
  {id:PROGRAM, organizationId:ORG, name:"طرح قدیمی", fundedRial:5000, unallocatedRial:2000,
    expiresAtUtc:"2000-01-01T00:00:00Z", categoryCount:1,usage:{allocatedRial:3000,availableRial:2000,consumedRial:1000,chargedRial:1500,refundedRial:500,grantCount:3,orderCount:2,months:[{year:1405,month:9,fundedRial:5000,allocatedRial:3000,chargedRial:1500,refundedRial:500}]}},
  {id:SECOND, organizationId:OTHER, name:"طرح آینده", fundedRial:10000, unallocatedRial:3000,
    expiresAtUtc:"2099-01-01T00:00:00Z", categoryCount:2,programKind:"WELFARE",fundingOrigin:"ORGANIZATION",allocationMode:"ORGANIZATION_DEFINED",usage:{allocatedRial:7000,availableRial:5000,consumedRial:2000,chargedRial:2500,refundedRial:500,grantCount:5,orderCount:4,months:[{year:1405,month:10,fundedRial:10000,allocatedRial:7000,chargedRial:2500,refundedRial:500}]}},
];
let web, browser, logs = "", accessStatus = 200, calls = 0;let enrollmentItems=[],previewGroup="EMPLOYEE",previewBulk=false;
let monthlyConfirmed=false,modelTestActive=false,modelAllocationRequest=null,monthlyVersion=1;const monthlyScores={health:1,hardship:2,age:1,size:2,care:1,education:1},monthlyIndicators={health:'نیاز ثبت‌شده',hardship:'معیشت ثبت‌شده',age:'سن ثبت‌شده',size:'خانوار ثبت‌شده',care:'مراقبت ثبت‌شده',education:'تحصیل ثبت‌شده'};
let supportTicket=null,supportMessages=[],notices=[];const supportTicketId="60000000-0000-4000-8000-000000000091",noticeId="60000000-0000-4000-8000-000000000092",stamp="2026-12-30T12:00:00Z";
try {
  web = spawn("npm", ["run","start","--workspace","@hana/web-marketplace","--","-p","3032","-H","127.0.0.1"], {
    detached:true, stdio:["ignore","pipe","pipe"], env:{...process.env,NEXT_TELEMETRY_DISABLED:"1"},
  });
  web.stdout.on("data", b => logs += b);
  web.stderr.on("data", b => logs += b);
  let ready = false;
  for (let i=0; i<45; i++) {
    if (web.exitCode !== null) throw Error(logs);
    try { if ((await fetch(base+"/organization",{signal:AbortSignal.timeout(1000)})).ok) {ready = true; break;} } catch {}
    await new Promise(resolve => setTimeout(resolve, 700));
  }
  assert.ok(ready, logs);
  browser = await chromium.launch({headless:true});
  const page = await browser.newPage({locale:"fa-IR", viewport:{width:390,height:844}});
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  // Browser renders real Next routes and consumes a synthetic bounded dashboard; the isolated HTTPS
  // gateway and PostgreSQL tenant-authorization tests already verify the unmocked access boundary.
  const orgPlanId="60000000-0000-4000-8000-000000000081",orgAllocId="60000000-0000-4000-8000-000000000082",memberId="60000000-0000-4000-8000-000000000083",categoryId="60000000-0000-4000-8000-000000000084";let planRequest=null,allocationRequest=null;
  await page.route("**/api/geography/provinces",route=>route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({items:[{id:PROGRAM,name:"تهران",slug:"tehran"}]})}));
  await page.route("**/api/geography/cities?*",route=>{assert.equal(new URL(route.request().url()).searchParams.get("provinceId"),PROGRAM);return route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({items:[{id:SECOND,provinceId:PROGRAM,name:"تهران",slug:"tehran-city"}]})});});
  await page.route("**/api/catalog/categories",route=>route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({items:[{id:categoryId,name:"مواد غذایی",slug:"food"}]})}));
  await page.route("**/api/organization/**", async route => {
    const url = new URL(route.request().url());
    if(url.pathname==="/api/organization/identity")return route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({accountId:FOREIGN,displayName:"مدیر نمونه سازمان",jobTitle:"مدیر سازمان"})});
    if(url.pathname.startsWith("/api/organization/credit-workspace/")){
      const answer=value=>route.fulfill({status:200,contentType:"application/json",body:JSON.stringify(value)});
      const seg=url.pathname.split("/").filter(Boolean).slice(3),scope=seg[0],org=seg[1],action=seg[2],req=route.request();
      if(req.method()==="POST"){
        assert.ok(req.headers()["idempotency-key"]);const input=req.postDataJSON();if(action==="previewModel"){assert.equal(org,ORG);assert.equal(input.programId,PROGRAM);assert.deepEqual(input.membershipIds,[FOREIGN]);assert.equal(input.poolRial,1000);return answer({programId:PROGRAM,poolRial:1000,allocatedRial:1000,unallocatedRial:0,formulaVersion:"baseline",items:[{membershipId:FOREIGN,amountRial:1000}],digest:"c".repeat(64)});}
        if(action==="allocateModel"){assert.equal(org,ORG);assert.equal(input.digest,"c".repeat(64));modelAllocationRequest={id:"60000000-0000-4000-8000-000000000085",organizationId:ORG,programId:PROGRAM,lines:[{membershipId:FOREIGN,amountRial:1000}],totalRial:1000,state:"SUBMITTED",version:1,createdAtUtc:stamp,updatedAtUtc:stamp,reviewNote:null};return answer(modelAllocationRequest);}assert.equal(org,OTHER);
        if(action==="save"){assert.equal(scope,"manager");assert.equal(input.programKind,"WELFARE");assert.equal(input.fundingOrigin,"ORGANIZATION");assert.equal(input.allocationMode,"ORGANIZATION_DEFINED");planRequest={id:orgPlanId,organizationId:OTHER,name:input.name,programKind:input.programKind,fundingOrigin:input.fundingOrigin,allocationMode:input.allocationMode,requestedRial:input.requestedRial,durationDays:input.durationDays,categoryIds:input.categoryIds,state:"DRAFT",version:1,createdAtUtc:stamp,updatedAtUtc:stamp,expiresAtUtc:null,reviewNote:null,programId:null};return answer(planRequest);}
        if(action==="submit"){assert.equal(input.requestId,orgPlanId);planRequest={...planRequest,state:"SUBMITTED",version:2,expiresAtUtc:"2099-01-01T00:00:00Z"};return answer(planRequest);}
        if(action==="review"){assert.equal(scope,"finance");assert.equal(input.expectedVersion,2);planRequest={...planRequest,state:"APPROVED_PENDING_FUNDING",version:3,reviewNote:input.note};return answer(planRequest);}
        if(action==="fund"){assert.equal(scope,"finance");assert.equal(input.expectedVersion,3);planRequest={...planRequest,state:"FUNDED_RECORDED",version:4,programId:SECOND};return answer(planRequest);}
        if(action==="allocate"){assert.equal(scope,"manager");assert.equal(input.programId,SECOND);assert.equal(input.lines[0].membershipId,memberId);assert.equal(input.lines[0].amountRial,1000);allocationRequest={id:orgAllocId,organizationId:OTHER,programId:SECOND,lines:input.lines,totalRial:1000,state:"SUBMITTED",version:1,createdAtUtc:stamp,updatedAtUtc:stamp,reviewNote:null};return answer(allocationRequest);}
        if(action==="reviewAllocation"){assert.equal(scope,"finance");assert.equal(input.requestId,orgAllocId);allocationRequest={...allocationRequest,state:"ALLOCATED",version:2,reviewNote:input.note};return answer(allocationRequest);}
        throw Error("unexpected credit action "+action);
      }
      if(action==="candidates"&&org===ORG&&modelTestActive){assert.equal(seg[3],PROGRAM);return answer({organizationId:ORG,programId:PROGRAM,page:1,pageSize:20,hasMore:false,items:[{membershipId:FOREIGN,displayName:"خانوار مدل نمونه",mobileMasked:"091••••9999",memberGroup:"SUPPORT_RECIPIENT",eligible:true}]});}
      if(action==="candidates"){assert.equal(org,OTHER);assert.equal(seg[3],SECOND);return answer({organizationId:OTHER,programId:SECOND,page:1,pageSize:20,hasMore:false,items:[{membershipId:memberId,displayName:"کارمند آزمایشی",mobileMasked:"091••••2345",memberGroup:"EMPLOYEE",eligible:true}]});}
      if(org===ORG&&modelTestActive)return answer({organizationId:ORG,page:1,pageSize:20,plans:[],allocations:modelAllocationRequest?[{organizationName:"سازمان پایدار",request:modelAllocationRequest,members:[{membershipId:FOREIGN,displayName:"خانوار مدل نمونه",mobileMasked:"091••••9999",amountRial:1000}]}]:[]});
      const visible=scope==="finance"||org===OTHER;
      return answer({organizationId:scope==="finance"?null:org,page:1,pageSize:20,plans:visible&&planRequest&&!(scope==="finance"&&planRequest.state==="DRAFT")?[{organizationName:"سازمان دوم",request:planRequest}]:[],allocations:visible&&allocationRequest?[{organizationName:"سازمان دوم",request:allocationRequest,members:[{membershipId:memberId,displayName:"کارمند آزمایشی",mobileMasked:"091••••2345",amountRial:1000}]}]:[]});
    }
    if(url.pathname.startsWith("/api/organization/workspace/")){
      const answer=value=>route.fulfill({status:200,contentType:"application/json",body:JSON.stringify(value)});
      const seg=url.pathname.split("/").filter(Boolean).slice(3),scope=seg[0],org=seg[1],action=seg[2],req=route.request();
      if(req.method()==="POST"){
        assert.ok(req.headers()["idempotency-key"]);const input=req.postDataJSON();
        if(action==="open"){assert.equal(scope,"manager");assert.equal(org,ORG);supportTicket={id:supportTicketId,organizationId:ORG,subject:input.subject,state:"OPEN",messageCount:1,openedAtUtc:stamp,updatedAtUtc:stamp};supportMessages=[{id:"60000000-0000-4000-8000-000000000093",sequence:1,sender:"ORGANIZATION",message:input.message,createdAtUtc:stamp}];return answer(supportTicket);}
        if(action==="reply"||action==="followup"){assert.equal(org,ORG);assert.equal(input.ticketId,supportTicketId);assert.equal(input.expectedMessageCount,supportTicket.messageCount);supportTicket={...supportTicket,messageCount:supportTicket.messageCount+1,state:action==="reply"?"ANSWERED":"OPEN"};supportMessages.push({id:"60000000-0000-4000-8000-00000000009"+(3+supportMessages.length),sequence:supportTicket.messageCount,sender:action==="reply"?"SUPPORT":"ORGANIZATION",message:input.message,createdAtUtc:stamp});if(action==="reply")notices=[{id:noticeId,organizationId:ORG,ticketId:supportTicketId,code:"TICKET_REPLY",createdAtUtc:stamp,read:false}];return answer(supportTicket);}
        if(action==="read"){assert.equal(input.noticeId,noticeId);notices=notices.map(n=>({...n,read:true}));return answer({organizationId:ORG,noticeId,read:true});}
        throw Error("unexpected support action "+action);
      }
      if(scope==="support"&&org==="list")return answer({page:1,pageSize:20,items:supportTicket?[{ticket:supportTicket,organizationName:"سازمان پایدار"}]:[]});
      if(action==="list")return answer({organizationId:org,page:1,pageSize:20,tickets:org===ORG&&supportTicket?[supportTicket]:[],notices:org===ORG?notices:[],openTickets:org===ORG&&supportTicket?1:0,unreadNotifications:org===ORG?notices.filter(n=>!n.read).length:0});
      if(action==="tickets"&&seg[3]===supportTicketId)return answer({organizationId:ORG,ticket:supportTicket,page:1,pageSize:20,items:supportMessages});
      throw Error("unexpected support path "+url.pathname);
    }
    if(url.pathname==="/api/organization/roster/"+OTHER+"/member-usage/"+SECOND){const all=url.searchParams.get("all")==="true";return route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({organizationId:OTHER,programId:SECOND,programName:"طرح آینده",page:1,pageSize:all?1:20,total:1,all,items:[{id:"60000000-0000-4000-8000-000000000075",displayName:"کارمند نمونه",mobileMasked:"091••••2345",fundKind:"WELFARE",grantedRial:7000,availableRial:5000,consumedRial:2000}]})});}
    if(url.pathname.startsWith("/api/organization/roster/"+ORG)){
      const answer=value=>route.fulfill({status:200,contentType:"application/json",body:JSON.stringify(value)});
      if(url.pathname==="/api/organization/roster/"+ORG)return answer({organizationId:ORG,page:1,pageSize:20,items:[]});
      if(url.pathname.endsWith("/monthly-support/import")){assert.equal(route.request().method(),"POST");return answer({year:1405,month:10,count:1,rows:[{membershipId:FOREIGN,provinceId:PROGRAM,cityId:SECOND,scores:monthlyScores,indicators:monthlyIndicators,evidenceReference:"سند نمونه",expectedVersion:monthlyVersion}]});}
      if(url.pathname.endsWith("/monthly-support")){
        if(route.request().method()==="POST"){const input=route.request().postDataJSON();assert.equal(input.rows.length,1);assert.equal(input.rows[0].membershipId,FOREIGN);assert.equal(input.rows[0].provinceId,PROGRAM);assert.equal(input.rows[0].cityId,SECOND);assert.equal(input.rows[0].expectedVersion,monthlyVersion);assert.deepEqual(input.rows[0].scores,monthlyScores);assert.deepEqual(input.rows[0].indicators,monthlyIndicators);assert.ok(route.request().headers()["idempotency-key"]);monthlyVersion++;monthlyConfirmed=false;return answer({saved:1});}
        if(route.request().method()==="PUT"){assert.equal(route.request().postDataJSON().digest,"b".repeat(64));monthlyConfirmed=true;return answer({confirmed:true,year:1405,month:10});}
        return answer({year:1405,month:10,digest:"b".repeat(64),total:1,ready:1,confirmed:monthlyConfirmed,confirmedAtUtc:monthlyConfirmed?stamp:null,rows:[{membershipId:FOREIGN,name:"خانوار نمونه",version:monthlyVersion,ready:true,provinceId:PROGRAM,cityId:SECOND,scores:monthlyScores,indicators:monthlyIndicators,evidenceReference:"سند نمونه"}]});
      }
      if(url.pathname.endsWith("/enrollments")){const all=url.searchParams.get("all")==="true";return answer({organizationId:ORG,page:1,pageSize:all?enrollmentItems.length:20,...(all?{all:true,total:enrollmentItems.length}:{}),items:enrollmentItems});}
      const req=route.request(),bulk=(req.headers()["content-type"]??"").startsWith("multipart/form-data");
      if(url.pathname.endsWith("/preview")){
        previewGroup=bulk?"EMPLOYEE":req.postDataJSON().memberGroup;previewBulk=bulk;
        return answer({organizationId:ORG,memberGroup:previewGroup,totalRows:1,valid:true,previewToken:"a".repeat(64),rows:[{row:1,displayName:bulk?"کارمند نمونه":"مددجوی نمونه",mobileMasked:"091••••1234"}],errors:[]});
      }
      if(url.pathname.endsWith("/commit")){
        assert.ok(req.headers()["idempotency-key"]);
        assert.equal(bulk,previewBulk);
        const item={id:bulk?SECOND:PROGRAM,displayName:bulk?"کارمند نمونه":"مددجوی نمونه",memberGroup:previewGroup,mobileMasked:"091••••1234",state:"PENDING_VERIFICATION",createdAtUtc:"2026-12-30T12:00:00Z"};
        enrollmentItems=[...enrollmentItems,item];return answer({organizationId:ORG,createdCount:1,items:[item]});
      }
      throw Error("Unexpected enrollment route "+url.pathname);
    }
    assert.equal(url.pathname, "/api/organization/dashboard");
    assert.equal(url.search, "");
    assert.equal(route.request().method(), "GET");
    calls++;
    return route.fulfill({status:accessStatus, contentType:"application/json", body:JSON.stringify(accessStatus !== 200
      ? {message:accessStatus === 401 ? "نشست شما معتبر نیست؛ دوباره وارد شوید." : "عضویت مدیر سازمان برای این حساب فعال نیست."}
      : {organizations,programs:modelTestActive?[{...programs[0],expiresAtUtc:"2099-01-01T00:00:00Z",programKind:"SUPPORTIVE",fundingOrigin:"ORGANIZATION",allocationMode:"HANA_MODEL"},programs[1]]:programs,unreadNotifications:0,openTickets:0})});
  });
  mkdirSync("artifacts/henna-organization",{recursive:true});
  async function capture(name,focus){
    const original=page.viewportSize();
    for(const [suffix,width,height] of [["mobile",390,900],["desktop",1440,1000]]){
      await page.setViewportSize({width,height});await page.evaluate(()=>document.fonts.ready);
      if(focus){await focus.waitFor();await focus.evaluate(el=>window.scrollTo(0,Math.max(0,el.getBoundingClientRect().top+window.scrollY-(innerWidth<851?68:20))));}
      else await page.evaluate(()=>window.scrollTo(0,0));
      await page.screenshot({path:"artifacts/henna-organization/"+name+"-"+suffix+".png"});
    }
    await page.setViewportSize(original);
  }
  await page.goto(base+"/organization");await page.getByRole("heading",{name:"داشبورد سازمان‌های تحت مدیریت"}).waitFor();
  const nav=page.getByRole("navigation",{name:"مسیرهای پنل سازمان",exact:true});
  assert.equal(await nav.getByRole("link").count(),6);
  assert.equal(await nav.getByRole("link",{name:"داشبورد",exact:true}).getAttribute("aria-current"),"page");
  await page.evaluate(()=>document.fonts.ready);
  await assertResponsivePanel(page);await capture("dashboard");
  await capture("dashboard-organizations",page.getByRole("heading",{name:"سازمان‌ها",exact:true}));
  await nav.getByRole("link",{name:"امور مالی",exact:true}).click();
  await page.getByRole("heading",{name:"امور مالی سازمان",exact:true}).waitFor();
  await page.getByRole("heading",{name:"اعتبار ثبت‌شده و مانده تخصیص",exact:true}).waitFor();
  await assertResponsivePanel(page);await capture("finance");
  await nav.getByRole("link",{name:"طرح‌های اعتبار",exact:true}).click();
  await page.getByRole("heading",{name:"فهرست طرح‌های سازمانی"}).waitFor();
  await page.getByRole("link",{name:"طرح قدیمی",exact:true}).waitFor();
  await page.getByRole("link",{name:"طرح آینده",exact:true}).waitFor();
  await capture("programs");
  await assertResponsivePanel(page);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.getByLabel("تاریخ انقضا",{exact:true}).selectOption("not-expired");
  assert.equal(await page.getByRole("link",{name:"طرح قدیمی",exact:true}).count(),0);
  await page.getByLabel("نام طرح",{exact:true}).fill("نام پیدا نمی‌شود");
  await page.getByText("طرحی با این فیلترها پیدا نشد.").waitFor();
  await page.getByLabel("نام طرح",{exact:true}).fill("آینده");
  await page.getByLabel("سازمان",{exact:true}).selectOption(OTHER);
  await page.getByRole("link",{name:"طرح آینده",exact:true}).click();
  await page.getByRole("heading",{name:"طرح آینده",exact:true}).waitFor();
  await capture("program-detail");
  await page.getByText("هنوز منقضی نشده",{exact:true}).waitFor();
  assert.equal(await page.getByRole("heading",{name:"طرح قدیمی",exact:true}).count(),0);
  await page.goto(base+"/organization/programs/"+FOREIGN);
  await page.getByText("این طرح در دسترس نیست.",{exact:true}).waitFor();
  await page.getByRole("link",{name:"بازگشت به فهرست طرح‌ها",exact:true}).click();
  await page.getByRole("link",{name:"وضعیت سازمان‌ها",exact:true}).click();
  await page.getByRole("heading",{name:"وضعیت سازمان‌های تحت مدیریت"}).waitFor();
  await page.getByLabel("سازمان",{exact:true}).selectOption(ORG);
  await page.getByRole("heading",{name:"سازمان پایدار",exact:true}).waitFor();
  assert.equal(await page.getByRole("heading",{name:"سازمان دوم",exact:true}).count(),0);
  await page.getByText("طرح منقضی",{exact:true}).waitFor();
  await page.goto(base+"/organization/reports");
  await page.getByRole("heading",{name:"گزارش‌های سازمانی"}).waitFor();
  await page.getByRole("heading",{name:"سازمان پایدار",exact:true}).waitFor();
  assert.equal(await page.getByRole("heading",{name:"سازمان دوم",exact:true}).count(),0);
  await page.getByLabel("سازمان گزارش",{exact:true}).selectOption(OTHER);
  await page.getByRole("heading",{name:"سازمان دوم",exact:true}).waitFor();
  const report = page.getByRole("region",{name:"گزارش ثبت‌شدهٔ سازمان"});
  await report.getByText("عضویت مشمولان",{exact:true}).waitFor();
  await assertResponsivePanel(page);
  const capabilities = page.getByRole("region",{name:"تطبیق افراد ثبت‌شده"});
  await capabilities.getByText("در انتظار احراز",{exact:true}).waitFor();
  await page.getByRole("region",{name:"روند ماهانه اعتبار"}).getByRole("heading",{name:"دی ۱۴۰۵",exact:true}).waitFor();
  await page.getByRole("link",{name:"مصرف و وضعیت اعتبار",exact:true}).click();
  await page.getByRole("heading",{name:"مصرف و وضعیت اعتبار"}).waitFor();
  await page.getByLabel("سازمان گزارش",{exact:true}).selectOption(OTHER);
  await page.getByText("اعتبار مصرف‌شده",{exact:true}).waitFor();
  await assertResponsivePanel(page);
  await page.getByRole("region",{name:"روند ماهانه اعتبار"}).getByRole("heading",{name:"دی ۱۴۰۵",exact:true}).waitFor();
  const usage=page.getByRole("region",{name:"گزارش مصرف اعتبار"});
  await usage.getByText("۲۰۰ تومان",{exact:true}).first().waitFor();
  const download=page.waitForEvent("download");await page.getByRole("button",{name:"دریافت گزارش اکسل"}).click();const workbook=await download;await workbook.saveAs("artifacts/henna-organization/usage-report.xlsx");
  const xlsx=readFileSync("artifacts/henna-organization/usage-report.xlsx");assert.equal(xlsx.readUInt32LE(0),0x04034b50);assert.ok(xlsx.includes(Buffer.from("طرح آینده")));assert.ok(!xlsx.includes(Buffer.from("طرح قدیمی")));assert.ok(xlsx.includes(Buffer.from('t="n"><v>200</v>')));
  await capture("usage");await capture("usage-months",page.getByRole("region",{name:"روند ماهانه اعتبار"}));
  await page.getByLabel("طرح گزارش افراد",{exact:true}).selectOption(SECOND);await page.getByRole("region",{name:"مصرف افراد سازمان"}).getByText("کارمند نمونه",{exact:true}).waitFor();
  const memberDownload=page.waitForEvent("download");await page.getByRole("button",{name:"خروجی اکسل افراد",exact:true}).click();const memberWorkbook=await memberDownload;await memberWorkbook.saveAs("artifacts/henna-organization/member-usage.xlsx");const mx=readFileSync("artifacts/henna-organization/member-usage.xlsx");assert.ok(mx.includes(Buffer.from("کارمند نمونه")));assert.ok(!mx.includes(Buffer.from("0012345679")));await capture("member-usage",page.getByRole("region",{name:"مصرف افراد سازمان"}));
  assert.equal(await page.getByText("۲٬۰۰۰ ریال",{exact:true}).count(),0);
  assert.equal(await page.getByText("طرح قدیمی",{exact:true}).count(),0);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  accessStatus = 403;
  await page.locator("header button.seller-commerce__refresh").filter({hasText:"تازه‌سازی"}).click();
  await page.getByRole("alert").filter({hasText:"عضویت مدیر سازمان برای این حساب فعال نیست."}).waitFor();
  assert.equal(await page.getByRole("heading",{name:"مصرف و وضعیت اعتبار"}).count(),0);
  assert.equal(await capabilities.count(),0);
  assert.equal(await page.getByRole("link",{name:"ورود به حساب سازمانی"}).count(),0);

  // The actual detail route offers an exact internal return after a confirmed
  // 401. Exercise the real Next login UI with synthetic challenge responses.
  accessStatus = 401;
  let requests = 0, verifications = 0;
  await page.route("**/api/auth/session", route =>
    route.fulfill({status:401, contentType:"application/json", body:"{}"}));
  await page.route("**/api/auth/otp/request", route => {
    requests++;
    return route.fulfill({status:202, contentType:"application/json",
      body:JSON.stringify({challengeId:ORG})});
  });
  await page.route("**/api/auth/otp/verify", route => {
    verifications++;
    accessStatus = 200;
    return route.fulfill({status:200, contentType:"application/json", body:'{"authenticated":true}'});
  });
  const detailPath = "/organization/programs/" + SECOND;
  await page.goto(base + detailPath);
  const signIn = page.getByRole("link",{name:"ورود به حساب سازمانی"});
  const destination = new URL(await signIn.getAttribute("href"),base);
  assert.equal(destination.searchParams.get("returnTo"),detailPath);
  await signIn.click();
  await page.getByLabel("شماره موبایل").fill("09120000000");
  await page.getByRole("button",{name:"دریافت کد تأیید"}).click();
  await page.getByLabel("کد تأیید").fill("123456");
  await page.getByRole("button",{name:"تأیید کد و ورود"}).click();
  await page.waitForURL(base + detailPath);
  await page.getByRole("heading",{name:"طرح آینده",exact:true}).waitFor();
  await page.getByRole("navigation",{name:"مسیرهای پنل سازمان"}).getByRole("link",{name:"افراد سازمان",exact:true}).click();
  await page.getByRole("heading",{name:"تعریف افراد سازمان",exact:true}).waitFor();
  await page.getByLabel("گروه فرد",{exact:true}).selectOption("SUPPORT_RECIPIENT");
  await page.getByLabel("نام و نام خانوادگی",{exact:true}).fill("مددجوی نمونه");
  await page.getByLabel("شماره موبایل",{exact:true}).fill("09129999123");
  await page.getByLabel("کد ملی",{exact:true}).fill("0012345679");
  await page.getByRole("button",{name:"بررسی پیش از ثبت"}).click();
  await page.getByRole("heading",{name:"پیش‌نمایش ۱ ردیف"}).waitFor();
  await page.setViewportSize({width:390,height:1040});
  await page.evaluate(()=>window.scrollTo(0,0));
  await page.getByRole("heading",{name:"تعریف افراد سازمان",exact:true}).evaluate(el=>window.scrollTo(0,Math.max(0,el.getBoundingClientRect().top+window.scrollY-80)));
  await page.screenshot({path:"artifacts/henna-organization/enrollment-manual.png"});
  await page.setViewportSize({width:1440,height:1000});await page.evaluate(()=>window.scrollTo(0,0));
  await page.screenshot({path:"artifacts/henna-organization/enrollment-manual-desktop.png"});
  await page.setViewportSize({width:390,height:844});
  await page.getByRole("button",{name:"تأیید نهایی ثبت"}).click();
  await page.getByText("۱ فرد ثبت شد و در انتظار احراز است.").waitFor();
  await page.getByRole("button",{name:"ثبت گروهی اکسل"}).click();
  await page.getByLabel("گروه فرد",{exact:true}).selectOption("EMPLOYEE");
  await page.getByLabel("فایل افراد (XLSX یا CSV)").setInputFiles({name:"people.csv",mimeType:"text/csv",buffer:Buffer.from("displayName,externalReference,phone\nکارمند نمونه,0001,09129999124")});
  await page.getByRole("button",{name:"بررسی پیش از ثبت"}).click();
  await page.getByRole("heading",{name:"پیش‌نمایش ۱ ردیف"}).waitFor();
  await page.setViewportSize({width:390,height:1040});
  await page.evaluate(()=>window.scrollTo(0,0));
  await page.getByRole("heading",{name:"تعریف افراد سازمان",exact:true}).evaluate(el=>window.scrollTo(0,Math.max(0,el.getBoundingClientRect().top+window.scrollY-80)));
  await page.screenshot({path:"artifacts/henna-organization/enrollment-bulk.png"});
  await page.setViewportSize({width:1440,height:1000});await page.evaluate(()=>window.scrollTo(0,0));
  await page.screenshot({path:"artifacts/henna-organization/enrollment-bulk-desktop.png"});
  await page.setViewportSize({width:390,height:844});
  await page.getByRole("button",{name:"تأیید نهایی ثبت"}).click();
  await page.getByText("۱ فرد ثبت شد و در انتظار احراز است.").waitFor();
  await page.getByText("کارمند نمونه",{exact:true}).waitFor();
  assert.equal(enrollmentItems.length,2);
  const rosterDownload=page.waitForEvent("download");await page.getByRole("button",{name:"خروجی اکسل فهرست افراد",exact:true}).click();const rosterWorkbook=await rosterDownload;await rosterWorkbook.saveAs("artifacts/henna-organization/roster.xlsx");const rosterBytes=readFileSync("artifacts/henna-organization/roster.xlsx");assert.ok(rosterBytes.includes(Buffer.from("مددجوی نمونه")));assert.ok(rosterBytes.includes(Buffer.from("کارمند نمونه")));assert.ok(!rosterBytes.includes(Buffer.from("0012345679")));await assertResponsivePanel(page);
  const monthlyHeading=page.getByRole("heading",{name:"بازبینی ماهانه مددجویان"});await monthlyHeading.waitFor();
  await page.getByLabel("مددجو",{exact:true}).selectOption(FOREIGN);
  await page.getByLabel("شهر یا منطقه غیرشهری",{exact:true}).selectOption(SECOND);
  await page.getByRole("button",{name:"ثبت اطلاعات مددجو",exact:true}).waitFor();
  assert.equal(await page.getByText("استان‌ها دریافت نشدند.",{exact:true}).count(),0);
  await capture("monthly-support",monthlyHeading);
  await Promise.all([page.waitForResponse(r=>r.url().endsWith("/monthly-support")&&r.request().method()==="POST"&&r.ok()),page.getByRole("button",{name:"ثبت اطلاعات مددجو",exact:true}).click()]);
  await page.getByLabel("مددجو",{exact:true}).waitFor();assert.equal(monthlyVersion,2);
  await page.getByLabel("فایل XLSX یا CSV",{exact:true}).setInputFiles({name:"monthly-support.csv",mimeType:"text/csv",buffer:Buffer.from("fixture")});
  await page.getByRole("button",{name:"بررسی فایل",exact:true}).click();
  await page.getByText("تعداد پرونده‌های معتبر: ۱",{exact:true}).waitFor();
  await capture("monthly-support-bulk",page.getByRole("heading",{name:"ثبت گروهی از اکسل",exact:true}));
  await Promise.all([page.waitForResponse(r=>r.url().endsWith("/monthly-support")&&r.request().method()==="POST"&&r.ok()),page.getByRole("button",{name:"ثبت اطلاعات پیش‌نمایش‌شده",exact:true}).click()]);
  await page.getByLabel("صحت و به‌روز بودن فهرست همین ماه را تأیید می‌کنم.").check();assert.equal(monthlyVersion,3);
  await page.getByRole("button",{name:"تأیید نهایی فهرست ماهانه"}).click();
  await page.getByText("ماه ۱۴۰۵/۱۰ · ۱ از ۱ پرونده آماده · تأیید شده",{exact:true}).waitFor();
  assert.equal(monthlyConfirmed,true);
  await page.getByRole("navigation",{name:"مسیرهای پنل سازمان"}).getByRole("link",{name:"پشتیبانی",exact:true}).click();
  await page.getByLabel("موضوع",{exact:true}).fill("درخواست آزمایشی سازمان");
  await page.getByLabel("شرح درخواست",{exact:true}).fill("سوال درباره اعتبار سازمان");
  await page.getByRole("button",{name:"ثبت درخواست",exact:true}).click();
  await page.getByText("سوال درباره اعتبار سازمان",{exact:true}).waitFor();
  await page.getByLabel("پیام جدید",{exact:true}).fill("پیگیری در همین گفتگو");
  await page.getByRole("button",{name:"ارسال پاسخ",exact:true}).click();
  await page.getByText("پیگیری در همین گفتگو",{exact:true}).waitFor();
  await assertResponsivePanel(page);await capture("support",page.getByRole("heading",{name:"درخواست جدید",exact:true}));await capture("support-thread",page.getByRole("heading",{name:"گفتگوی درخواست",exact:true}));
  await page.goto(base+"/support/organizations");
  await page.getByRole("button",{name:"مشاهده گفتگو",exact:true}).click();
  await page.getByText("پیگیری در همین گفتگو",{exact:true}).waitFor();
  await page.getByLabel("پیام جدید",{exact:true}).fill("پاسخ آزمایشی از حنا");
  await page.getByRole("button",{name:"ارسال پاسخ",exact:true}).click();
  await page.getByText("پاسخ آزمایشی از حنا",{exact:true}).waitFor();
  await page.goto(base+"/organization/notifications");
  await page.getByText("پاسخ جدید پشتیبانی",{exact:true}).waitFor();
  await page.getByRole("button",{name:"خواندم",exact:true}).click();
  await page.getByText("خوانده شده",{exact:true}).waitFor();
  await assertResponsivePanel(page);await capture("notifications");
  assert.equal(supportMessages.length,3);
  await page.goto(base+"/organization/programs/requests");
  await page.getByLabel("سازمان طرح",{exact:true}).selectOption(OTHER);
  await page.getByLabel("نام طرح",{exact:true}).fill("طرح رفاه آزمایشی");
  await page.getByLabel("بودجه پیشنهادی (تومان)",{exact:true}).fill("1000");
  await page.getByLabel("مواد غذایی",{exact:true}).check();
  await page.getByRole("button",{name:"ذخیره پیش‌نویس",exact:true}).click();
  await page.getByText("طرح رفاه آزمایشی",{exact:true}).waitFor();
  await page.getByRole("button",{name:"ارسال برای بررسی",exact:true}).click();
  await page.getByText("در انتظار بررسی حنا",{exact:true}).waitFor();
  await page.goto(base+"/admin/workforce/organization-credit-requests");
  await page.getByRole("button",{name:"بررسی طرح",exact:true}).click();
  await page.getByLabel("توضیح و مرجع بررسی",{exact:true}).fill("تأیید شرایط طرح");
  await page.getByRole("button",{name:"تأیید",exact:true}).click();
  await page.getByText("تأیید طرح، در انتظار ثبت منابع",{exact:true}).waitFor();
  await page.getByRole("button",{name:"بررسی طرح",exact:true}).click();
  await page.getByLabel("مرجع تأمین اعتبار تأییدشده",{exact:true}).fill("CI funding");
  await page.getByRole("button",{name:"ثبت تأمین اعتبار تأییدشده",exact:true}).click();
  await page.getByText("منابع ثبت‌شده",{exact:true}).waitFor();
  await page.goto(base+"/organization/programs/requests");
  await page.getByLabel("سازمان طرح",{exact:true}).selectOption(OTHER);
  await page.getByLabel("طرح برای تخصیص",{exact:true}).selectOption(SECOND);
  await page.getByText("کارمند آزمایشی",{exact:true}).waitFor();
  await page.getByLabel("مبلغ (تومان)",{exact:true}).fill("100");
  await page.getByRole("button",{name:"ارسال مبالغ برای تأیید مالی",exact:true}).click();
  await page.getByText("در انتظار بررسی حنا",{exact:true}).waitFor();
  await assertResponsivePanel(page);await capture("credit-requests",page.getByRole("heading",{name:"طرح‌های پیشنهادی",exact:true}));await capture("credit-allocation",page.getByRole("heading",{name:"درخواست‌های تخصیص",exact:true}));
  await page.goto(base+"/admin/workforce/organization-credit-requests");
  await page.getByRole("button",{name:"بررسی مبالغ",exact:true}).click();
  await page.getByLabel("توضیح و مرجع بررسی",{exact:true}).fill("تأیید مبالغ سازمان");
  await page.getByRole("button",{name:"تأیید",exact:true}).click();
  await page.getByText("تخصیص انجام شده",{exact:true}).waitFor();


  modelTestActive=true;await page.goto(base+"/organization/programs/requests");await page.getByLabel("سازمان طرح",{exact:true}).selectOption(ORG);await page.getByLabel("طرح برای تخصیص",{exact:true}).selectOption(PROGRAM);await page.getByLabel("انتخاب برای مدل حنا").check();await page.getByLabel("بودجه تخصیص مدل (تومان)",{exact:true}).fill("100");await page.getByRole("button",{name:"محاسبه تخصیص هوشمند",exact:true}).click();await page.getByRole("heading",{name:"پیش‌نمایش مدل حنا",exact:true}).waitFor();await capture("organization-model-preview",page.getByRole("heading",{name:"پیش‌نمایش مدل حنا",exact:true}));await page.getByRole("button",{name:"ثبت تخصیص هوشمند برای تأیید مالی",exact:true}).click();await page.getByText("در انتظار بررسی حنا",{exact:true}).waitFor();assert.ok(modelAllocationRequest);modelTestActive=false;
  await page.goto(base+"/organization/reports");await page.getByRole("heading",{name:"گزارش‌های سازمانی"}).waitFor();await capture("reports");
  await page.goto(base+"/organization/account");await page.getByRole("heading",{name:"اطلاعات و دسترسی‌ها",exact:true}).waitFor();await capture("account");
  let signouts=0;await page.route("**/api/auth/session",route=>{if(route.request().method()==="DELETE"){signouts++;return route.fulfill({status:204});}return route.fulfill({status:401,contentType:"application/json",body:"{}"});});
  await page.getByRole("button",{name:"خروج از حساب",exact:true}).last().click();await page.waitForURL(/\/auth\?returnTo=%2Forganization/);assert.equal(signouts,1);
  assert.equal(requests,1);
  assert.equal(verifications,1);
  assert.ok(calls >= 10);
  assert.deepEqual(errors,[]);
  console.log("Organization directory, reports, and usage browser journeys: OK (synthetic scoped snapshot).");
} finally {
  if (browser) await browser.close();
  if (web?.pid) { try { process.kill(-web.pid, "SIGTERM"); } catch {} }
}
