import { assertResponsivePanel } from "./responsive-panel-test.mjs";
/** Actual shipping Next/Chromium interactions with explicitly isolated CI buyer API doubles. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";
const base="http://127.0.0.1:3022";
const A="60000000-0000-4000-8000-000000000001",B="60000000-0000-4000-8000-000000000002",SELLER="60000000-0000-4000-8000-000000000003",ADDRESS="60000000-0000-4000-8000-000000000004",GRANT="60000000-0000-4000-8000-000000000005",QUOTE="60000000-0000-4000-8000-000000000006",ORDER="60000000-0000-4000-8000-000000000007";
const product={id:A,categoryId:A,name:"کالای آزمایشی خریدار",kind:"GOOD",description:"شرح آزمون مسیر خرید"};
const cart={id:A,version:1,items:[{productId:B,quantity:1}]};
const qi={offerId:A,productId:A,quantity:2,unitPriceRial:1000,offerVersion:1};
const quote={id:QUOTE,sellerId:SELLER,purchaseType:"PERSONAL",fulfillmentMode:"PICKUP",items:[qi],unavailable:[{productId:B,quantity:1}],itemsTotalRial:2000,expiresAtUtc:new Date(Date.now()+600000).toISOString(),used:false};
const ALT_ADDRESS="60000000-0000-4000-8000-000000000019";
let savedAddresses=[{id:ALT_ADDRESS,cityId:A,text:"نشانی دوم نمونه",label:"محل کار",latitude:35.1,longitude:51.1,version:1,isDefault:false},{id:ADDRESS,cityId:A,text:"نشانی آزمایشی مشتری",label:"خانه",latitude:35,longitude:51,version:1,isDefault:true}];
let addressWrites=0,firstAddressIntent=null,comparisonAddresses=[];
let mismatchedDetail=false,pagedHistory=false,historyPages=[],order=null,firstAttempt=null,orderAttempts=0;
let currentCheckoutAccount=A,trackingMode="available",trackingReads=0,trackingTileReads=0,trackingTileFailed=false;
let cancellationAttempts=0;
let quoteRace=false,raceRejected=false,raceAttempts=0,atomicSelectionMode=false,atomicSelections=0;
const revisedQuote={...quote,id:"60000000-0000-4000-8000-000000000008",items:[{...qi,unitPriceRial:1200,offerVersion:2}],itemsTotalRial:2400};
let wrongCancelReply=null,quoteAttempts=0,firstQuoteAttempt=null,web,browser,logs="";
const json=(body,status=200)=>({status,contentType:"application/json",headers:{"Cache-Control":"no-store"},body:JSON.stringify(body)});
const tilePng=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=","base64");
async function main(){
 web=spawn("npm",["run","start","--workspace","@hana/web-marketplace","--","-p","3022","-H","127.0.0.1"],{detached:true,stdio:["ignore","pipe","pipe"],env:{...process.env,NEXT_TELEMETRY_DISABLED:"1"}});web.stdout.on("data",b=>logs+=b);web.stderr.on("data",b=>logs+=b);
 for(let i=0;i<45;i++){if(web.exitCode!==null)throw Error(logs);try{if((await fetch(base+"/auth")).ok)break;}catch{}await new Promise(r=>setTimeout(r,500));}
 browser=await chromium.launch({headless:true});const context=await browser.newContext({locale:"fa-IR",viewport:{width:1440,height:1020}});const page=await context.newPage();page.setDefaultTimeout(10000);const errors=[],requests=[];page.on("pageerror",e=>errors.push(e.message));page.on("request",r=>requests.push(r.url()));
 await context.route("https://tile.openstreetmap.org/**",route=>route.fulfill({status:200,contentType:"image/png",body:tilePng}));
 // Synthetic tiles are generated in this isolated browser only, never product imagery or actual geography.
 await page.goto(base+"/auth");
 const trackingTile=Buffer.from(await page.evaluate(()=>{
  const canvas=document.createElement("canvas");canvas.width=canvas.height=256;
  const c=canvas.getContext("2d");c.fillStyle="#f1efe6";c.fillRect(0,0,256,256);
  c.fillStyle="#dce8d3";c.fillRect(20,25,48,38);
  c.strokeStyle="#fff";c.lineWidth=12;
  for(let n=0;n<256;n+=64){c.beginPath();c.moveTo(n,0);c.lineTo(n,256);c.stroke();c.beginPath();c.moveTo(0,n);c.lineTo(256,n);c.stroke();}
  return canvas.toDataURL("image/png").split(",")[1];
 }),"base64");
 await context.route("**/tracking-tiles/**",route=>{
  trackingTileReads++;assert.equal(route.request().headers().authorization,undefined);
  return route.fulfill(trackingTileFailed?{status:503,body:"unavailable"}:{status:200,contentType:"image/png",body:trackingTile});
 });
 await context.route("**/api/catalog/products/*",route=>{const id=new URL(route.request().url()).pathname.split("/").at(-1);return route.fulfill(json(id===A?product:{...product,id:B,name:"قلم ناموجود آزمایشی"}));});
 await context.route("**/api/geography/provinces",route=>route.fulfill(json({items:[]})));
 await context.route("**/api/auth/session",route=>route.fulfill(json({authenticated:true,accountId:currentCheckoutAccount})));
 await context.route("**/api/buyer/commerce/**",async route=>{
  const r=route.request(),url=new URL(r.url()),path=url.pathname.replace("/api/buyer/commerce/","");
  if(r.method()==="GET"){
   if(path==="orders/"+ORDER+"/invoice")return route.fulfill(json({orderId:ORDER,invoiceId:GRANT,number:17,issuedAtUtc:order.createdAtUtc,buyerName:"خریدار آزمایشی",sellerName:"فروشگاه آزمایشی",purchaseType:"PERSONAL",issuer:{legalName:"شرکت حنا (آزمایشی)",stampPngBase64:null},seller:{applicantType:"NATURAL",name:"فروشنده آزمایشی",storeName:"فروشگاه آزمایشی",legalNationalId:null,registrationNumber:null,economicCode:null,address:"نشانی فروشگاه آزمایشی",postalCode:null,businessPhone:null},buyerAddress:"نشانی آزمایشی مشتری",company:null,items:order.items.map(i=>({productName:i.productName,quantity:i.quantity,unitPriceRial:i.unitPriceRial})),totalRial:order.totalRial,cashPaidRial:order.cashPaidRial,creditPaidRial:order.creditPaidRial,state:order.state==="CANCELLED"?"CANCELLED":"ISSUED",taxRegistrationState:"NOT_RECORDED"}));
   if(path==="orders/"+ORDER+"/shipping")return route.fulfill(json({id:ORDER,orderState:order.state,shippingState:"IN_TRANSIT"}));
   if(path==="orders/"+ORDER+"/tracking"){
    trackingReads++;
    const tracking={id:trackingMode==="wrong"?ADDRESS:ORDER,state:"AVAILABLE",missionStatus:"IN_TRANSIT",location:{latitude:35.7,longitude:51.4,accuracyMeters:null,observedAtUtc:new Date(Date.now()-(trackingMode==="old"?61000:1000)).toISOString()}};
    return route.fulfill(trackingMode==="outage"?json({},503):json(tracking));
   }
   if(path === "orders/"+ADDRESS && order) return route.fulfill(json({...order,id:ADDRESS,state:"PAID",refundState:"NONE",version:1}));
   if(path === "orders/"+ORDER && mismatchedDetail)
    return route.fulfill(json({...order,id:ADDRESS,items:[{...order.items[0],productName:"رکورد نامرتبط آزمایشی"}]}));
   if(path === "orders" && pagedHistory) { const requested=Number(url.searchParams.get("page"));historyPages.push(requested);return route.fulfill(json(requested === 1 ? Array.from({length:20},(_,i)=>({...order,id:`60000000-0000-4000-8000-${String(i+100).padStart(12,"0")}`})) : [])); }
   if(path==="comparison")comparisonAddresses.push(url.searchParams.get("addressId"));
   const data={cart,comparison:[{sellerId:SELLER,storeName:"فروشگاه آزمایشی",distanceMeters:1200,pickupAvailable:true,deliveryAvailable:false,substitutes:[],available:quoteRace&&raceRejected?revisedQuote.items:[qi],unavailable:quote.unavailable,itemsTotalRial:quoteRace&&raceRejected?2400:2000,...(atomicSelectionMode?{selectionFingerprint:"A".repeat(64)}:{})}],addresses:savedAddresses,credits:[{id:GRANT,availableRial:10000,expiresAtUtc:new Date(Date.now()+86400000).toISOString(),categoryIds:[A]}],wallet:{balanceRial:0},orders:order?[order]:[],["orders/"+ORDER]:order,offers:[{id:A,sellerId:SELLER,productId:A,priceRial:1000,stock:10,version:1,storeName:"فروشگاه آزمایشی"}]}[path];
   assert.notEqual(data,undefined,"unexpected buyer read: "+path);return route.fulfill(json(data));
  }
  assert.equal(r.headers()["content-type"],"application/json");assert.match(r.headers()["idempotency-key"],/^[a-f0-9-]{36}$/i);const body=r.postDataJSON();
  if(path==="cart-items"){assert.equal(body.expectedVersion,cart.version);cart.version++;const existing=cart.items.find(i=>i.productId===body.productId);if(existing)existing.quantity=body.quantity;else cart.items.push({productId:body.productId,quantity:body.quantity});return route.fulfill(json(cart));}
  if(["addresses","quotes","orders"].includes(path)) assert.equal(r.headers()["x-hana-expected-account"],A);
  if(path==="addresses"){addressWrites++;const prior=savedAddresses.find(a=>a.id===body.addressId);assert.ok(prior);assert.equal(body.expectedVersion,prior.version);assert.equal(body.cityId,prior.cityId);assert.equal(body.label,prior.label);assert.equal(body.text,"نشانی آزمایشی مشتری ویرایش‌شده");assert.ok(Number.isFinite(body.latitude)&&Number.isFinite(body.longitude));const request={body,key:r.headers()["idempotency-key"]};if(!firstAddressIntent){firstAddressIntent=request;return route.fulfill(json({},503));}assert.deepEqual(request,firstAddressIntent);const updated={...prior,text:body.text,latitude:body.latitude,longitude:body.longitude,version:prior.version+1};savedAddresses=savedAddresses.map(a=>a.id===updated.id?updated:a);return route.fulfill(json(updated));}
  if(path==="select-store"&&atomicSelectionMode){
   atomicSelections++;assert.equal(body.cartId,cart.id);assert.equal(body.expectedVersion,cart.version);assert.equal(body.selectionFingerprint,"A".repeat(64));assert.equal(body.sellerId,SELLER);
   assert.deepEqual(body.expectedMissing,[{productId:B,quantity:1}]);assert.deepEqual(body.expectedAvailable,[{productId:A,quantity:2}]);
   cart.items=[{productId:A,quantity:2}];cart.version++;
   return route.fulfill(json({cart,comparison:{sellerId:SELLER,storeName:"فروشگاه آزمایشی",distanceMeters:1200,pickupAvailable:true,deliveryAvailable:false,substitutes:[],available:revisedQuote.items,unavailable:[],itemsTotalRial:2400,selectionFingerprint:"B".repeat(64)},acceptedFingerprint:body.selectionFingerprint}));
  }
  if(path==="quotes"){
   if(quoteRace)return route.fulfill(json({...raceRejected?revisedQuote:quote,expiresAtUtc:new Date(Date.now()+3600000).toISOString()}));
   quoteAttempts++;
   assert.deepEqual(body,{sellerId:SELLER,addressId:ADDRESS,purchaseType:"PERSONAL",fulfillmentMode:"PICKUP"});
   const attempt={key:r.headers()["idempotency-key"],body:r.postData()};
   if(!firstQuoteAttempt){firstQuoteAttempt=attempt;return route.fulfill(json({message:"ambiguous quote"},503));}
   assert.deepEqual(attempt,firstQuoteAttempt,"quote reload retry must retain exact command");
   return route.fulfill(json(quote));
  }
  if(path==="orders"){
   if(quoteRace){raceAttempts++;if(!raceRejected){assert.equal(body.quoteId,QUOTE);raceRejected=true;return route.fulfill(json({code:"QUOTE_CHANGED"},409));}assert.equal(body.quoteId,revisedQuote.id);return route.fulfill(json({...order,fulfillmentMode:"PICKUP",state:"PAID",refundState:"NONE",totalRial:2400,cashPaidRial:0,creditPaidRial:2400,items:[{...order.items[0],unitPriceRial:1200}]}));}
   orderAttempts++;const attempt={key:r.headers()["idempotency-key"],body:r.postData()};
   assert.deepEqual(body,{quoteId:QUOTE,creditGrantId:GRANT,unavailableDisposition:"KEEP",confirmUnavailable:true,creditAmountRial:2000,walletAmountRial:0});
   if(!firstAttempt){firstAttempt=attempt;order={id:ORDER,sellerId:SELLER,fulfillmentMode:"PICKUP",state:"PAID",refundState:"NONE",version:1,totalRial:2000,cashPaidRial:0,creditPaidRial:2000,createdAtUtc:new Date().toISOString(),items:[{productId:A,productName:product.name,quantity:2,unitPriceRial:1000}]};cart.items=cart.items.filter(i=>i.productId!==A);cart.version++;return route.fulfill(json({message:"ambiguous response"},503));}
   assert.deepEqual(attempt,firstAttempt,"retry must retain the original command even after quote expiry");if(orderAttempts===2)return route.fulfill(json({message:"temporary rate limit"},429));return route.fulfill(json(order));
  }
  if(path==="orders/"+ORDER+"/cancel"){
   cancellationAttempts++;
   const received={key:r.headers()["idempotency-key"],body:r.postData()};
   if(!wrongCancelReply){
    assert.equal(body.expectedVersion,order.version);
    assert.equal(body.confirmCancellation,true);assert.equal(body.cashRefundRial,order.cashPaidRial);assert.equal(body.creditRefundRial,order.creditPaidRial);
    wrongCancelReply=received;
    order={...order,state:"CANCELLED",refundState:"REFUNDED",version:order.version+1};
    return route.fulfill(json({...order,id:ADDRESS,items:[{...order.items[0],productName:"رکورد نامرتبط پاسخ تغییر"}]}));
   }
   assert.deepEqual(received,wrongCancelReply,"wrong-order mutation reply and temporary throttling retain original idempotency key and command");
   if(cancellationAttempts===2) return route.fulfill(json({message:"temporary rate limit"},429));
   return route.fulfill(json(order));
  }
  if(path==="orders/"+ORDER+"/pickup-confirmation"){assert.equal(body.expectedVersion,order.version);order={...order,state:"COLLECTED",version:order.version+1};return route.fulfill(json(order));}
  throw Error("unexpected buyer write: "+path);
 });
 await page.goto(base+"/products/"+A);await page.getByRole("heading",{name:product.name}).waitFor();await page.getByRole("button",{name:"افزودن به سبد",exact:true}).click();await page.getByText("کالا به سبد اضافه شد.").waitFor();assert.equal(cart.items.find(i=>i.productId===A).quantity,1);
 await page.getByRole("link",{name:"مشاهده سبد خرید"}).click();await page.waitForURL(base+"/cart");await page.getByRole("link",{name:product.name,exact:true}).waitFor();const article=page.locator("article").filter({has:page.getByRole("link",{name:product.name,exact:true})});await article.getByRole("button",{name:"افزایش تعداد"}).click();await page.getByText("سبد به‌روز شد.").waitFor();assert.equal(cart.items.find(i=>i.productId===A).quantity,2);
 await page.getByRole("link",{name:"مقایسه فروشگاه‌ها و ادامه خرید"}).click();await page.waitForURL(base+"/checkout");
 await page.getByTestId("checkout-selected-address").getByText(/خانه.*نشانی آزمایشی مشتری.*پیش‌فرض/).waitFor();
 assert.equal(await page.getByRole("button",{name:"ثبت نشانی جدید"}).isVisible(),false);
 await page.getByRole("button",{name:"ویرایش یا تغییر نشانی"}).click();
 await page.getByRole("radio",{name:/محل کار.*نشانی دوم نمونه/}).check();
 await page.getByTestId("checkout-selected-address").getByText(/محل کار.*نشانی دوم نمونه/).waitFor();
 await page.getByRole("button",{name:"ویرایش یا تغییر نشانی"}).click();await page.getByRole("radio",{name:/خانه.*نشانی آزمایشی مشتری/}).check();
 await page.getByTestId("checkout-selected-address").getByText(/خانه.*نشانی آزمایشی مشتری/).waitFor();
 await page.getByRole("button",{name:"ویرایش یا تغییر نشانی"}).click();await page.getByRole("button",{name:"ثبت نشانی جدید"}).click();
 assert.equal(requests.some(u=>u.startsWith("https://tile.openstreetmap.org/")),false);
 await page.getByRole("button",{name:"باز کردن نقشه"}).click();
 const map=page.getByRole("application",{name:"انتخاب موقعیت نشانی خریدار روی نقشه"});
 await map.waitFor();await map.evaluate(el=>Promise.all([...el.querySelectorAll("img")].map(image=>image.decode())));const mapBox=await map.boundingBox();assert.ok(mapBox);
 await map.click({position:{x:mapBox.width*.68,y:mapBox.height*.42}});
 const lat=page.getByLabel("عرض جغرافیایی"),lon=page.getByLabel("طول جغرافیایی");
 await page.getByText("مختصات از روی نقشه انتخاب شد",{exact:false}).waitFor();
 assert.notEqual(await lat.inputValue(),"");assert.notEqual(await lon.inputValue(),"");
 assert.equal(requests.some(u=>u.startsWith("https://tile.openstreetmap.org/")),true);
 await page.getByRole("button",{name:"انصراف",exact:true}).click();
 await page.getByRole("button",{name:"ویرایش یا تغییر نشانی"}).click();
 await page.getByRole("button",{name:"انتخاب این فروشگاه"}).click();
 await page.getByRole("button",{name:"دریافت پیش‌فاکتور"}).waitFor();
 await page.getByRole("button",{name:"ویرایش یا تغییر نشانی"}).click();
 await page.getByRole("button",{name:"ویرایش نشانی خانه"}).click();
 const editor=page.getByTestId("checkout-address-editor");await editor.getByLabel("نشانی کامل").fill("نشانی آزمایشی مشتری ویرایش‌شده");
 assert.equal(await editor.getByLabel("عرض جغرافیایی").inputValue(),"۳۵");
 assert.equal(await editor.getByLabel("طول جغرافیایی").inputValue(),"۵۱");
 const beforeRerank=comparisonAddresses.length;
 await editor.getByRole("button",{name:"ذخیره نشانی"}).click();
 await page.getByRole("button",{name:"بررسی نتیجه درخواست قبلی"}).waitFor();
 assert.equal(addressWrites,1);
 await page.getByRole("button",{name:"بررسی نتیجه درخواست قبلی"}).click();
 await page.getByTestId("checkout-selected-address").getByText(/ویرایش‌شده/).waitFor();
 await page.getByRole("button",{name:"انتخاب این فروشگاه"}).waitFor();
 assert.equal(addressWrites,2);assert.ok(comparisonAddresses.length>beforeRerank);assert.equal(comparisonAddresses.at(-1),ADDRESS);assert.equal(await page.getByRole("button",{name:"دریافت پیش‌فاکتور"}).count(),0);
 await page.getByRole("button",{name:"انتخاب این فروشگاه"}).click();
 await page.getByRole("button",{name:"دریافت پیش‌فاکتور"}).click();
 const quoteRetry=page.getByRole("button",{name:"بررسی نتیجه درخواست قبلی"});
 await quoteRetry.waitFor();
 assert.equal(quoteAttempts,1);
 currentCheckoutAccount=B;
 await page.reload();
 await page.getByRole("button",{name:"انتخاب این فروشگاه"}).waitFor();
 assert.equal(await page.getByRole("button",{name:"بررسی نتیجه درخواست قبلی"}).count(),0);
 assert.equal(quoteAttempts,1);
 currentCheckoutAccount=A;
 await page.reload();
 const restoredQuoteRetry=page.getByRole("button",{name:"بررسی نتیجه درخواست قبلی"});
 await restoredQuoteRetry.waitFor();
 await restoredQuoteRetry.click();
 await page.getByRole("heading",{name:"بازبینی و ثبت سفارش"}).waitFor();
  await assertResponsivePanel(page);
 assert.equal(quoteAttempts,2);
 await page.getByLabel("اعتبار حمایتی",{exact:true}).selectOption(GRANT);const submit=page.getByRole("button",{name:"ثبت سفارش و کسر مبلغ"});assert.equal(await submit.isDisabled(),true);await page.getByLabel("در سبد بمانند").check();await page.getByLabel("خرید فقط اقلام موجود را تأیید می‌کنم").check();assert.equal(await submit.isEnabled(),true);await submit.click();const retry=page.getByRole("button",{name:"بررسی نتیجه درخواست قبلی"});await retry.waitFor();assert.equal(orderAttempts,1);assert.equal(await page.getByLabel("اعتبار حمایتی",{exact:true}).isDisabled(),true);
 await page.clock.install();await page.clock.fastForward(610000);await page.getByText("پیش‌فاکتور منقضی شده؛ پیش‌فاکتور تازه بگیرید.").waitFor();assert.equal(await retry.isEnabled(),true);await retry.click();
 await page.getByText("درخواست‌ها موقتاً محدود شده‌اند.",{exact:false}).waitFor();assert.equal(orderAttempts,2);
 assert.equal(await submit.isDisabled(),true);
 await page.reload();await retry.waitFor();assert.equal(orderAttempts,2);
 await retry.click();await page.waitForURL(base+"/orders/"+ORDER);await page.getByRole("heading",{name:"ثبت شده و پرداخت شده"}).waitFor();assert.equal(orderAttempts,3);
 await page.getByRole("link",{name:"مشاهده و دریافت فاکتور"}).click();
 await page.waitForURL(base+"/orders/"+ORDER+"/invoice");
 const invoiceFrame=page.frameLocator('iframe[title="فاکتور خرید حنا"]');
 await invoiceFrame.getByRole("heading",{name:"فاکتور خرید",exact:true}).waitFor();
 await invoiceFrame.getByRole("heading",{name:"مشخصات فروشنده"}).waitFor();
 await invoiceFrame.getByRole("heading",{name:"مشخصات خریدار"}).waitFor();
 assert.equal(await invoiceFrame.getByRole("img",{name:"حنا",exact:true}).evaluate(i=>i.complete&&i.naturalWidth>0),true);
 await invoiceFrame.getByText("نام خریدار: خریدار آزمایشی",{exact:true}).waitFor();
 await invoiceFrame.getByText("صادرکننده: شرکت حنا (آزمایشی)",{exact:true}).waitFor();
 await invoiceFrame.getByText("مهر شرکت",{exact:true}).waitFor();
 await invoiceFrame.getByText("ثبت در سامانه مؤدیان خارج از حنا انجام می‌شود؛ وضعیت ثبت در حنا تأیید نشده است.",{exact:true}).waitFor();
 assert.equal(await page.getByRole("button",{name:"چاپ یا ذخیره PDF فاکتور"}).isEnabled(),true);
 await page.getByRole("link",{name:"بازگشت به سفارش"}).click();
 await page.waitForURL(base+"/orders/"+ORDER);

 await page.getByRole("button",{name:"لغو سفارش و بازگشت مبلغ"}).click();
 assert.equal(cancellationAttempts,0,"opening confirmation never cancels");
 await page.getByText("آیا از لغو سفارش مطمئن هستید؟").waitFor();
 await page.getByText("در صورت استفاده از کد تخفیف، با لغو از طرف شما کد باطل می‌شود و دوباره قابل استفاده نیست.").waitFor();
 await page.getByRole("button",{name:"انصراف از لغو"}).click();assert.equal(cancellationAttempts,0);
 await page.getByRole("button",{name:"لغو سفارش و بازگشت مبلغ"}).click();
 await page.getByRole("button",{name:"تأیید نهایی لغو سفارش"}).click();
 const retryOrder=page.getByRole("button",{name:"بررسی نتیجه درخواست قبلی"});
 await retryOrder.waitFor();
 assert.equal(await page.getByText("رکورد نامرتبط پاسخ تغییر").count(),0);
 assert.equal(await page.getByRole("heading",{name:"لغو شده"}).count(),0);
 await retryOrder.click();
 await page.getByText("سرور موقتاً درخواست را نپذیرفت.",{exact:false}).waitFor();
 assert.equal(cancellationAttempts,2);
 await page.goto(base+"/orders/"+ADDRESS);
 await page.getByText("یک درخواست ناتمام برای سفارش دیگری وجود دارد",{exact:false}).waitFor();
 assert.equal(await retryOrder.count(),0);
 assert.equal(await page.getByRole("button",{name:"لغو سفارش و بازگشت مبلغ"}).isDisabled(),true);
 assert.equal(cancellationAttempts,2,"opening a different order must not replay");
 await page.goto(base+"/orders/"+ORDER);
 await retryOrder.waitFor();
 assert.equal(cancellationAttempts,2,"original order must also wait for explicit retry");
 await retryOrder.click();
 await page.getByText("وضعیت سفارش به‌روز شد.",{exact:true}).waitFor();
 assert.equal(cancellationAttempts,3);
 await page.getByRole("heading",{name:"لغو شده"}).waitFor();await page.getByText("مبلغ سفارش به منشأ پرداخت برگشت داده شده است.").waitFor();assert.equal(await page.getByRole("button",{name:"لغو سفارش و بازگشت مبلغ"}).count(),0);
 order={...order,state:"READY_FOR_PICKUP",refundState:"NONE",version:3};await page.reload();await page.getByRole("heading",{name:"آماده دریافت حضوری"}).waitFor();const pickup=page.getByRole("button",{name:"تأیید دریافت حضوری"});assert.equal(await pickup.isDisabled(),true);await page.getByLabel("سفارش را از فروشگاه تحویل گرفته‌ام").check();await pickup.click();await page.getByRole("heading",{name:"دریافت شده"}).waitFor();assert.equal(await page.getByRole("button",{name:"لغو سفارش و بازگشت مبلغ"}).count(),0);
 mismatchedDetail=true;await page.reload();
 await page.getByText("رکورد نامرتبط آزمایشی").waitFor({state:"hidden"});
 const retryRead=page.getByRole("button",{name:"تلاش دوباره"});
 await retryRead.waitFor();
 assert.equal(await page.getByRole("button",{name:"لغو سفارش و بازگشت مبلغ"}).count(),0);
 assert.equal(await page.getByText("رکورد نامرتبط آزمایشی").count(),0);
 mismatchedDetail=false;await retryRead.click();await page.getByRole("heading",{name:"دریافت شده"}).waitFor();
 // Real exact-order tracking layout with CI-only tile flag and synthetic same-origin raster responses.
 order={...order,fulfillmentMode:"DELIVERY",state:"PAID",refundState:"NONE",version:5};
 // Checkout recovery deliberately fast-forwarded the browser clock; restore wall-time for strict live-point freshness.
 await page.clock.setSystemTime(new Date());await page.bringToFront();await page.reload();assert.equal(await page.evaluate(()=>document.hidden),false);
 const trackingExternalBefore=requests.filter(u=>u.includes("tile.openstreetmap.org")).length;
 const tracking=page.getByTestId("buyer-live-tracking");try{await tracking.getByText("موقعیت به‌روز",{exact:true}).waitFor();await tracking.getByRole("listitem").filter({hasText:"پیک در مسیر شماست"}).waitFor();assert.equal(await tracking.getByRole("listitem").filter({hasText:"پیک در مسیر شماست"}).getAttribute("aria-current"),"step");}catch(e){console.error("Tracking synthetic browser diagnosis",JSON.stringify({trackingReads,trackingTileReads,errors,recent:requests.slice(-18),body:(await page.locator("body").innerText()).slice(0,2000),hidden:await page.evaluate(()=>document.hidden)}));throw e;}
 assert.equal(await tracking.getByRole("link",{name:"تماس با پیک"}).count(),0);
 assert.equal(await page.getByTestId("landing-header-top").count(),1);
 assert.equal(await page.getByTestId("landing-footer-top").count(),1);
 await page.getByRole("heading",{name:"سفارش شما در راه است",exact:true}).waitFor();
 await page.waitForFunction(()=>document.querySelector('[data-testid="landing-account-link"]')?.getAttribute("href")==="/account");
 assert.equal(await page.getByTestId("landing-account-link").getAttribute("href"),"/account");
 assert.deepEqual(await page.getByRole("navigation",{name:"دسته‌بندی اصلی"}).getByRole("link").allTextContents(),["تخفیف‌های طلایی","کالابرگ الکترونیکی","طرح‌های ویژه حنا","همه دسته‌ها"]);
 assert.equal(await page.locator('a[href="/cart"]').count(),1,"no duplicate cart link within detail");
 assert.equal(await tracking.getByRole("button",{name:"تماس با پیک",exact:true}).isDisabled(),true);
 const actionBar=page.getByRole("navigation",{name:"عملیات این سفارش"});
 assert.equal(await actionBar.getByRole("button",{name:"دریافت وضعیت تازه",exact:true}).count(),1);
 assert.equal(await actionBar.getByRole("link",{name:"تماس با پشتیبانی این سفارش",exact:true}).count(),1);
 const mapCard=tracking.getByRole("heading",{name:"رهگیری سفارش روی نقشه"}).locator("..").locator("..");
 const sideCard=tracking.getByRole("heading",{name:"پیک سفارش شما"}).locator("..");
 const mapRect=await mapCard.boundingBox(),sideRect=await sideCard.boundingBox();assert.ok(mapRect&&sideRect&&mapRect.x>sideRect.x+sideRect.width-2&&Math.abs(mapRect.y-sideRect.y)<2,"approved two-column arrangement");
 assert.ok(await actionBar.getByRole("button",{name:"دریافت وضعیت تازه"}).evaluate(el=>el.getBoundingClientRect().height>=42));
 await tracking.getByTestId("courier-map-pin").waitFor();
 assert.ok(trackingTileReads>0);
 assert.equal(requests.filter(u=>u.includes("tile.openstreetmap.org")).length,trackingExternalBefore);
 // Capture settled map, not an intermediate zoom-loading placeholder.
 const waitForPaintedMap=async()=>{
  await page.waitForTimeout(300);
  await tracking.getByTestId("courier-map-pin").waitFor();
  await tracking.getByRole("group",{name:"نقشه آخرین موقعیت تأییدشده پیک"}).evaluate(el=>Promise.all([...el.querySelectorAll("img")].map(image=>image.decode())));
  await page.evaluate(()=>document.fonts.ready);
 };
 if(process.env.CI){mkdirSync("artifacts/buyer-tracking",{recursive:true});await waitForPaintedMap();await page.screenshot({path:"artifacts/buyer-tracking/desktop.png",fullPage:true});}
 await page.setViewportSize({width:390,height:970});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 if(process.env.CI){await waitForPaintedMap();await page.screenshot({path:"artifacts/buyer-tracking/mobile-web.png",fullPage:true});}
 await page.setViewportSize({width:1440,height:1020});
 const tileBeforeZoom=trackingTileReads;
 await tracking.getByRole("button",{name:"بزرگ‌نمایی نقشه"}).click();
 await waitForPaintedMap();
 assert.ok(trackingTileReads>tileBeforeZoom);
 trackingTileFailed=true;await tracking.getByRole("button",{name:"کوچک‌نمایی نقشه"}).click();await tracking.getByText("نقشه در دسترس نیست",{exact:true}).waitFor();assert.equal(await tracking.getByTestId("courier-map-pin").count(),0);trackingTileFailed=false;
 for(const mode of ["wrong","old","outage"]){
  trackingMode=mode;const previous=trackingReads;await Promise.all([page.waitForResponse(r=>r.url().endsWith("/tracking")),page.reload()]);await tracking.waitFor();
  await page.waitForFunction(()=>document.querySelector('[data-testid="buyer-live-tracking"]')?.textContent?.includes("موقعیت پیک در دسترس نیست"));
  await page.waitForTimeout(300);
  assert.ok(trackingReads>previous);assert.equal(await tracking.getByText("موقعیت به‌روز",{exact:true}).count(),0);
 }
 order={...order,state:"CANCELLED"};const beforeTerminalTracking=trackingReads;await page.reload();await page.getByRole("heading",{name:"لغو شده"}).waitFor();
 assert.equal(await tracking.count(),0);assert.equal(trackingReads,beforeTerminalTracking);
 order={...order,fulfillmentMode:"PICKUP",state:"COLLECTED"};trackingMode="available";
 pagedHistory=true;await page.goto(base+"/orders");await page.getByRole("button",{name:"صفحه بعد",exact:true}).waitFor();await page.getByRole("link",{name:"جزئیات سفارش",exact:true}).nth(19).waitFor();assert.equal(await page.getByRole("link",{name:"جزئیات سفارش",exact:true}).count(),20);assert.equal(await page.getByRole("button",{name:"صفحه قبل",exact:true}).isDisabled(),true);
 await page.getByRole("button",{name:"صفحه بعد",exact:true}).click();await page.getByText("سفارش دیگری در این صفحه نیست.").waitFor();assert.equal(await page.getByRole("button",{name:"صفحه بعد",exact:true}).isDisabled(),true);await page.getByRole("button",{name:"صفحه قبل",exact:true}).click();await page.getByRole("button",{name:"صفحه بعد",exact:true}).waitFor();await page.getByRole("link",{name:"جزئیات سفارش",exact:true}).nth(19).waitFor();assert.equal(await page.getByRole("link",{name:"جزئیات سفارش",exact:true}).count(),20);assert.deepEqual(historyPages,[1,2,1]);
 await page.setViewportSize({width:390,height:970});await page.goto(base+"/cart");await page.getByRole("link",{name:"قلم ناموجود آزمایشی",exact:true}).waitFor();await page.evaluate(()=>document.fonts.ready);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);assert.equal(await page.evaluate(()=>[...document.fonts].some(f=>f.family.replaceAll('"','')==="HennaEstedad"&&f.status==="loaded")),true);
 const logo=page.getByRole("img",{name:"حنا",exact:true});await logo.waitFor();const box=await logo.boundingBox();assert.equal(Math.round(box.width),145);assert.equal(Math.round(box.height),48);assert.equal(await logo.evaluate(i=>i.naturalWidth>0),true);assert.equal(requests.some(u=>u.includes("figma.com")),false);
 if(process.env.CI)console.log("HANA_CART_SCREENSHOT="+(await page.screenshot({fullPage:true})).toString("base64"));
 // In a fresh checkout, the changed-price response is a terminal rejection, not an ambiguous retry.
 quoteRace=true;cart.items=[{productId:A,quantity:2},{productId:B,quantity:1}];cart.version++;
 await page.goto(base+"/checkout");await page.getByRole("button",{name:"انتخاب این فروشگاه"}).click();await page.getByRole("button",{name:"دریافت پیش‌فاکتور"}).click();
 const raceSubmit=page.getByRole("button",{name:"ثبت سفارش و کسر مبلغ"});await raceSubmit.waitFor();await page.getByLabel("اعتبار حمایتی",{exact:true}).selectOption(GRANT);await page.getByLabel("در سبد بمانند").check();await page.getByLabel("خرید فقط اقلام موجود را تأیید می‌کنم").check();await raceSubmit.click();
 await page.getByText("قیمت، موجودی یا وضعیت فروشگاه تغییر کرده است؛ پیش‌فاکتور تازه بگیرید.",{exact:true}).waitFor();await raceSubmit.waitFor({state:"hidden"});assert.equal(raceAttempts,1);assert.equal(await page.getByRole("button",{name:"بررسی نتیجه درخواست قبلی"}).count(),0);
 await page.getByRole("button",{name:"فروشگاه انتخاب شده"}).waitFor();await page.getByRole("button",{name:"دریافت پیش‌فاکتور"}).click();await raceSubmit.waitFor();await page.getByLabel("اعتبار حمایتی",{exact:true}).selectOption(GRANT);await page.getByLabel("در سبد بمانند").check();await page.getByLabel("خرید فقط اقلام موجود را تأیید می‌کنم").check();assert.equal(await raceSubmit.isDisabled(),true);assert.equal(raceAttempts,1);
 await page.getByLabel("قیمت و اقلام جدید را تأیید می‌کنم").check();assert.equal(await raceSubmit.isEnabled(),true);await raceSubmit.click();await page.waitForURL(base+"/orders/"+ORDER);assert.equal(raceAttempts,2);
 // Real comparison with a fingerprint uses the prequote atomic selection endpoint; the receipt binds the exact store.
 atomicSelectionMode=true;cart.items=[{productId:A,quantity:2},{productId:B,quantity:1}];cart.version++;
 await page.goto(base+"/checkout");await page.getByRole("button",{name:"نزدیک‌ترین",exact:true}).click();
 await page.getByText("با انتخاب این فروشگاه، اقلام ناموجودی که جایگزین نشده‌اند از سبد حذف می‌شوند.").waitFor();
 await page.getByRole("button",{name:"انتخاب این فروشگاه"}).click();
 await page.getByText("فروشگاه انتخاب شد؛ اقلام ناموجود از سبد حذف شدند.").waitFor();
 assert.equal(atomicSelections,1);assert.deepEqual(cart.items,[{productId:A,quantity:2}]);await page.getByRole("button",{name:"فروشگاه انتخاب شده"}).waitFor();
 assert.equal(requests.some(u=>u.includes("comparison?")&&u.includes("sort=NEAREST")),true);
 assert.deepEqual(errors,[]);console.log("Buyer browser flow passed: cart/quote/order lifecycle, interactive address map selection, safe retry, receipt confirmation and mobile RTL/font/logo.");
}
try{await main();}finally{await browser?.close();if(web?.pid){try{process.kill(-web.pid,"SIGTERM");}catch{}}}
