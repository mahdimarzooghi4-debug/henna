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
