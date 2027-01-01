import test from "node:test";
import assert from "node:assert/strict";
import {parsePurchaseInvoice,purchaseInvoiceHtml,invoiceMoney,invoiceTaxStatus} from "../packages/buyer-commerce/purchase-invoice.ts";
import {parseCommerce} from "../packages/buyer-commerce/contracts.ts";
const ORDER="550e8400-e29b-41d4-a716-446655440000",INVOICE="55020000-e29b-41d4-a716-446655440001";
const raw={orderId:ORDER,invoiceId:INVOICE,number:12,issuedAtUtc:"2026-12-29T10:00:00Z",buyerName:"مشتری نمونه",sellerName:"فروشگاه نمونه",purchaseType:"PERSONAL",issuer:{legalName:"شرکت حنا (آزمایشی)",stampPngBase64:null},seller:{applicantType:"NATURAL",name:"فروشنده نمونه",storeName:"فروشگاه نمونه",legalNationalId:null,registrationNumber:null,economicCode:null,address:"نشانی فروشگاه نمونه",postalCode:"1234567890",businessPhone:"02112345678"},buyerAddress:"نشانی خریدار نمونه",company:null,
 items:[{productName:"پنیر <script>alert(1)</script>",quantity:2,unitPriceRial:250000}],totalRial:500000,cashPaidRial:400000,creditPaidRial:100000,state:"ISSUED",taxRegistrationState:"NOT_RECORDED"};
test("receipt binds exact order and immutable actual totals, accepts personal and company only",()=>{
 const parsed=parsePurchaseInvoice(raw,ORDER);assert.deepEqual(parsed,raw);
 assert.deepEqual(parseCommerce("orders/"+ORDER+"/invoice","GET",raw),raw);
 for(const wrong of [{...raw,orderId:INVOICE},{...raw,totalRial:400000},{...raw,cashPaidRial:300000},{...raw,items:[{...raw.items[0],quantity:3}]},{...raw,taxRegistrationState:"REGISTERED"},{...raw,purchaseType:"LEGAL"},{...raw,seller:null},{...raw,seller:{...raw.seller,legalNationalId:"00123456789"}},{...raw,issuer:null},{...raw,issuer:{legalName:"",stampPngBase64:null}},{...raw,issuer:{legalName:"حنا",stampPngBase64:"https://other.invalid/stamp.png"}}])assert.equal(parsePurchaseInvoice(wrong,ORDER),null);
 const company={name:"شرکت نمونه",nationalId:"10000123456",registrationNumber:"123",economicCode:"",postalCode:"",address:"آدرس ثبت شرکت",version:1};
 assert.equal(parsePurchaseInvoice({...raw,purchaseType:"LEGAL",company},ORDER).company.name,company.name);
 assert.equal(parsePurchaseInvoice({...raw,state:"CANCELLED"},ORDER).state,"CANCELLED");
});
test("print document escapes product names, identifies actual issuer and tax status separately; no rounding",()=>{
 const parsed=parsePurchaseInvoice(raw,ORDER);const h=purchaseInvoiceHtml(parsed);
 assert.ok(h.includes("فاکتور خرید")&&h.includes("فروشگاه نمونه")&&h.includes(invoiceTaxStatus));
 assert.ok(h.includes("صادرکننده: شرکت حنا (آزمایشی)")&&h.includes("مهر شرکت")&&h.includes("alt=\"حنا\""));
 assert.ok(h.includes("مشخصات فروشنده")&&h.includes("مشخصات خریدار")&&h.includes("نشانی فروشگاه نمونه"));
 assert.equal((h.match(/data:image\/png/g)||[]).length,1);
 assert.ok(h.indexOf('<img class="logo"')<h.indexOf('<div class="invoice-meta">'));
 assert.match(h,/\.header-top\{display:flex;flex-direction:column;align-items:flex-start;/);
 assert.match(h,/\.invoice-meta\{text-align:right;/);
 assert.ok(h.includes("&lt;script&gt;"));assert.ok(!h.includes("<script>"));
 assert.ok(h.includes("۵۰٬۰۰۰ تومان"));
 assert.equal(invoiceMoney(1),"۱ ریال");
 assert.ok(purchaseInvoiceHtml({...parsed,state:"CANCELLED"}).includes("لغو شده"));
});

test("verified tracking code prints in Persian and remains separate from the invoice sequence",()=>{
 const trackingCode="123456789012";
 const parsed=parsePurchaseInvoice({...raw,number:1000,trackingCode},ORDER);
 assert.equal(parsed.trackingCode,trackingCode);
 const html=purchaseInvoiceHtml(parsed);
 assert.ok(html.includes("۱۰۰۰") && html.includes("۱۲۳۴۵۶۷۸۹۰۱۲"));
 assert.ok(!html.includes(ORDER));
 for(const bad of ["123","012345678901",123456789012,"۱۲۳۴۵۶۷۸۹۰۱۲","12345678901<script>"])assert.equal(parsePurchaseInvoice({...raw,trackingCode:bad},ORDER),null);
 assert.equal(parsePurchaseInvoice({...raw,trackingCode:null},ORDER).trackingCode,undefined);
 assert.ok(purchaseInvoiceHtml(parsePurchaseInvoice(raw,ORDER)).includes("ثبت نشده"));
});

import {parsePreviewOrder,readPreviewOrder,readPreviewOrders,displayReviewInvoiceNumber} from "../apps/web-marketplace/lib/review-order-summary.ts";
import {displayOrderTrackingCode} from "../packages/buyer-commerce/order-identifiers.ts";
const firstPreviewOrder={id:ORDER,createdAt:"2026-12-31T12:00:00Z",trackingCode:"123456789012",invoiceNumber:1000,total:54000,sellerName:"فروشگاه نمونه",address:"نشانی نمونه",deliveryMethod:"pickup",deliveryFee:0,legal:false,items:[{productId:"cheese",quantity:1}]};
test("review snapshot preserves the exact tracking code, invoice number and safe legacy absence",()=>{
 const parsed=parsePreviewOrder(firstPreviewOrder);assert.ok(parsed);
 assert.equal(parsed.trackingCode,"123456789012");assert.equal(parsed.invoiceNumber,1000);
 assert.equal(displayOrderTrackingCode(parsed.trackingCode),"۱۲۳۴۵۶۷۸۹۰۱۲");assert.equal(displayReviewInvoiceNumber(parsed.invoiceNumber),"۱۰۰۰");
 const legacy=parsePreviewOrder({...firstPreviewOrder,trackingCode:undefined,invoiceNumber:undefined});assert.ok(legacy);
 assert.equal(displayOrderTrackingCode(legacy.trackingCode),"ثبت نشده");assert.equal(displayReviewInvoiceNumber(legacy.invoiceNumber),"ثبت نشده");
 for(const bad of [{trackingCode:"012345678901"},{trackingCode:"12345678901"},{trackingCode:123456789012},{invoiceNumber:999},{invoiceNumber:1000.5},{invoiceNumber:"1000"},{id:"order-one"},{items:[...firstPreviewOrder.items,...firstPreviewOrder.items]}])assert.equal(parsePreviewOrder({...firstPreviewOrder,...bad}),null);
});
test("review tracking/invoice select the same saved order by UUID and never fall back to the most recent order",()=>{
 const recent={...firstPreviewOrder,id:INVOICE,trackingCode:"123456789013",invoiceNumber:1001,total:108000,items:[{productId:"cheese",quantity:2}]};
 const storage=new Map([["henna:review-order-history:v1",JSON.stringify([recent,firstPreviewOrder])],["henna:figma-preview-order:v1",JSON.stringify(recent)]]);
 const savedWindow=Object.getOwnPropertyDescriptor(globalThis,"window"),savedSession=Object.getOwnPropertyDescriptor(globalThis,"sessionStorage");
 const location={search:"?mode=preview&order="+ORDER};
 Object.defineProperty(globalThis,"window",{configurable:true,value:{location}});Object.defineProperty(globalThis,"sessionStorage",{configurable:true,value:{getItem:k=>storage.get(k)??null}});
 try{
  assert.equal(readPreviewOrders().length,2);assert.equal(readPreviewOrder().trackingCode,firstPreviewOrder.trackingCode);assert.equal(readPreviewOrder().invoiceNumber,1000);
  location.search="?mode=preview&order="+INVOICE;assert.equal(readPreviewOrder().trackingCode,recent.trackingCode);
  location.search="?mode=preview&order=550e8400-e29b-41d4-a716-446655440099";assert.equal(readPreviewOrder(),null);
  location.search="?mode=preview&order=";assert.equal(readPreviewOrder(),null);
  location.search="?mode=preview";assert.equal(readPreviewOrder().trackingCode,recent.trackingCode);
 }finally{if(savedWindow)Object.defineProperty(globalThis,"window",savedWindow);else delete globalThis.window;if(savedSession)Object.defineProperty(globalThis,"sessionStorage",savedSession);else delete globalThis.sessionStorage;}
});

test("review checkout totals preserve the saved advertised discount, delivery fee and payment breakdown",()=>{
 const paid={...firstPreviewOrder,deliveryMethod:"courier",recipient:"کاربر نمونه",recipientPhone:"09120000000",gross:65000,discount:11000,deliveryFee:25000,total:79000,paymentBreakdown:{kalabarg:0,support:0,wallet:0,bnpl:0,online:79000}};
 assert.deepEqual(parsePreviewOrder(paid).paymentBreakdown,paid.paymentBreakdown);
 assert.equal(parsePreviewOrder(paid).discount,11000);assert.equal(parsePreviewOrder(paid).recipientPhone,"09120000000");
 assert.equal(parsePreviewOrder({...paid,total:78000}),null);
 assert.equal(parsePreviewOrder({...paid,paymentBreakdown:{...paid.paymentBreakdown,online:78000}}),null);
});
