/** CI-only Chromium verification of approved admin content panel. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";
const base="http://127.0.0.1:3056";
const orderId="01234567-89ab-4cde-8fab-0123456789ab";
const requestId="drq_0123456789abcdef0123456789abcdef";
const missionId="mis_0123456789abcdef0123456789abcdef";
let web,browser,logs="",calls=0,mode="ok";
const readiness={sms:{configured:false,requiredForPublicSignIn:true},sellerIdentity:{configured:false,requiredForNaturalSellerVerification:true},payment:{configured:false,requiredForExternalPayment:true},ibanOwnership:{configured:false,requiredForWithdrawalOwnership:true},logistics:{configured:false,requiredForDelivery:true},allExternalReady:false};
const valid={orderId,correlationState:"MISSION_LINKED",deliveryRequestId:requestId,providerStatus:"RECEIVED",missionId,missionStatus:"IN_TRANSIT",committedDeliveryAt:"2026-12-11T15:00:00Z",correlationUpdatedAtUtc:"2026-12-11T12:00:00Z",correlationRevision:2,quote:{quoteId:"qte_test",version:1,expiresAt:"2026-12-11T12:15:00Z",isExpired:true,distanceMeters:4999.999,hanaDistanceMetersExact:"4999.999",hanaDistanceEligible:true,hanaDisplayWholeKilometers:4,fareToman:35000,buyerShareToman:17500,sellerShareToman:17500},promise:{promiseId:"prm_test",version:1,committedDeliveryAt:"2026-12-11T15:00:00Z",outcome:"ACCEPTED"}};
const json=(body,status=200)=>({status,contentType:"application/json",body:JSON.stringify(body)});
async function main(){
  web=spawn("npm",["run","start","--workspace","@hana/web-marketplace","--","-p","3056","-H","127.0.0.1"],{detached:true,stdio:["ignore","pipe","pipe"],env:{...process.env,NEXT_TELEMETRY_DISABLED:"1"}});
  web.stdout.on("data",v=>logs+=v);web.stderr.on("data",v=>logs+=v);
  let ready=false;
  for(let i=0;i<45;i++){if(web.exitCode!==null)throw Error(logs);try{if((await fetch(base+"/auth")).ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,500));}
  assert.equal(ready,true,logs);
  browser=await chromium.launch({headless:true});
  const page=await browser.newPage({viewport:{width:1440,height:1000}});
  const pageErrors=[];page.on("pageerror",e=>pageErrors.push(String(e)));
  await page.route("**/api/**",async route=>{
    const url=new URL(route.request().url());
    if(url.pathname==="/api/admin/integrations/status")return route.fulfill(json(readiness));
    if(url.pathname!=="/api/admin/integrations/mono/order-status")return route.abort();
    calls++;assert.equal(route.request().method(),"GET");
    assert.deepEqual([...url.searchParams.entries()],[["orderId",orderId]]);
    if(mode==="forbidden")return route.fulfill(json({message:"SECRET"},403));
    if(mode==="missing")return route.fulfill(json({message:"SECRET"},404));
    if(mode==="conflict")return route.fulfill(json({message:"SECRET"},409));
    if(mode==="mismatch")return route.fulfill(json({...valid,orderId:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"}));
    if(mode==="exact-limit")return route.fulfill(json({...valid,quote:{...valid.quote,distanceMeters:5000,hanaDistanceMetersExact:"5000",hanaDistanceEligible:false,hanaDisplayWholeKilometers:null}}));
    if(mode==="wrong-limit")return route.fulfill(json({...valid,quote:{...valid.quote,distanceMeters:5000,hanaDistanceMetersExact:"5000"}}));
    if(mode==="precise-edge")return route.fulfill(json({...valid,quote:{...valid.quote,distanceMeters:5000,hanaDistanceMetersExact:"4999.99999999999999"}}));
    if(mode==="subkm")return route.fulfill(json({...valid,quote:{...valid.quote,distanceMeters:999.999,hanaDistanceMetersExact:"999.999",hanaDistanceEligible:true,hanaDisplayWholeKilometers:0}}));
    if(mode==="prepared")return route.fulfill(json({...valid,correlationState:"PREPARED",deliveryRequestId:null,providerStatus:null,missionId:null,missionStatus:null,committedDeliveryAt:null,quote:null,promise:null}));
    return route.fulfill(json({...valid,courierLocation:{latitude:35,longitude:51},providerPayload:"SECRET"}));
  });
  await page.goto(base+"/admin/integrations");
  const panel=page.getByRole("region",{name:"رهگیری وضعیت ارسال سفارش"});
  await panel.waitFor();assert.equal(calls,0);
  const field=panel.getByLabel("شناسه سفارش حنا");
  const submit=panel.getByRole("button",{name:"مشاهده وضعیت"});
  await field.fill("bad");await submit.click();
  await panel.getByRole("alert").waitFor();assert.equal(calls,0);
  await field.fill(orderId);await submit.click();
  await panel.getByText("IN_TRANSIT",{exact:true}).waitFor();
  await panel.getByText("منقضی در زمان دریافت",{exact:false}).waitFor();
  await panel.getByText("۴ کیلومتر",{exact:true}).waitFor();
  mode="exact-limit";await submit.click();
  await panel.getByText("شرط مسافت حنا برقرار نیست.",{exact:true}).waitFor();
  assert.equal(await panel.getByText("۴ کیلومتر",{exact:true}).count(),0);
  mode="wrong-limit";await submit.click();
  await panel.getByRole("alert").filter({hasText:"قابل تأیید نیست"}).waitFor();
  mode="precise-edge";await submit.click();
  await panel.getByText("۴ کیلومتر",{exact:true}).waitFor();
  mode="subkm";await submit.click();
  await panel.getByText("کمتر از ۱ کیلومتر",{exact:true}).waitFor();
  assert.equal(calls,5);assert.equal((await panel.innerText()).includes("SECRET"),false);
  assert.equal(await panel.locator("canvas, iframe").count(),0);
  for(const [next,message] of [["missing","سابقه ارسال ثبت نشده"],["forbidden","مجوز مشاهده"],["conflict","هم‌بستگی سفارش"],["mismatch","قابل تأیید نیست"]]){
    mode=next;await submit.click();await panel.getByRole("alert").filter({hasText:message}).waitFor();
    assert.equal(await panel.getByText("IN_TRANSIT",{exact:true}).count(),0);
  }
  mode="prepared";await submit.click();await panel.getByText("PREPARED",{exact:true}).waitFor();
  await panel.getByText("فقط آماده‌سازی محلی",{exact:false}).waitFor();
  assert.equal(await panel.getByText("IN_TRANSIT",{exact:true}).count(),0);
  mode="ok";await submit.click();await panel.getByText("IN_TRANSIT",{exact:true}).waitFor();
  mkdirSync("artifacts/mono-admin-status",{recursive:true});
  await page.evaluate(()=>document.fonts.ready);
  for(const width of [1440,390]){
    await page.setViewportSize({width,height:1000});
    await panel.screenshot({path:"artifacts/mono-admin-status/"+width+".png",animations:"disabled"});
    assert.equal(await panel.evaluate(n=>n.scrollWidth<=n.clientWidth+1),true);
    assert.equal(await panel.evaluate(n=>Array.from(n.querySelectorAll("dt,dd,input,button")).every(c=>c.getBoundingClientRect().right<=n.getBoundingClientRect().right+1&&c.getBoundingClientRect().left>=n.getBoundingClientRect().left-1)),true);
  }
  await field.fill("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
  assert.equal(await panel.getByText("IN_TRANSIT",{exact:true}).count(),0);
  assert.equal(calls,11);assert.deepEqual(pageErrors,[]);
  console.log("Approved Mono admin status panel: manual lookup, error states, order binding, no coordinate exposure, responsive geometry passed.");
}
try{await main();}finally{await browser?.close();if(web?.pid){try{process.kill(-web.pid,"SIGTERM");}catch{}}}
