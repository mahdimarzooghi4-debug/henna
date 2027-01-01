import {HANA_INVOICE_LOGO_DATA_URI} from "./hana-invoice-logo.ts";
import { displayOrderTrackingCode, isOrderTrackingCode } from "./order-identifiers.ts";
import {type BuyerCompanyProfile,validBuyerCompany,companyFields} from "./profile.ts";
export type PurchaseInvoiceSeller={applicantType:"NATURAL"|"LEGAL";name:string;storeName:string;legalNationalId:string|null;registrationNumber:string|null;economicCode:string|null;address:string;postalCode:string|null;businessPhone:string|null};
export type PurchaseInvoiceRead={
 orderId:string;invoiceId:string;trackingCode?:string;number:number;issuedAtUtc:string;buyerName:string;sellerName:string;purchaseType:"PERSONAL"|"LEGAL";
 issuer:{legalName:string;stampPngBase64:string|null;nationalId?:string;registrationNumber?:string;address?:string;economicCode?:string;phone?:string};seller:PurchaseInvoiceSeller;buyerAddress:string;company:BuyerCompanyProfile|null;items:{productName:string;quantity:number;unitPriceRial:number}[];
 totalRial:number;cashPaidRial:number;creditPaidRial:number;creditFundKind?:"WELFARE";state:"ISSUED"|"CANCELLED"|"REFUND_REVIEW_REQUIRED";taxRegistrationState:"NOT_RECORDED";
};
const obj=(x:unknown):x is Record<string,unknown>=>x!==null&&typeof x==="object"&&!Array.isArray(x);
const uuid=(x:unknown):x is string=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(x);
const positive=(x:unknown,min=1):x is number=>typeof x==="number"&&Number.isSafeInteger(x)&&x>=min;
const words=(x:unknown,max:number):x is string=>typeof x==="string"&&x.trim().length>0&&x.length<=max&&!/[\u0000-\u001f\u007f]/.test(x);
export function parsePurchaseInvoice(x:unknown,expectedOrder:string):PurchaseInvoiceRead|null {
 if(!obj(x)||!uuid(x.orderId)||!uuid(expectedOrder)||x.orderId.toLowerCase()!==expectedOrder.toLowerCase()||!uuid(x.invoiceId)||
   (x.trackingCode!=null&&!isOrderTrackingCode(x.trackingCode))||!positive(x.number)||typeof x.issuedAtUtc!=="string"||!Number.isFinite(Date.parse(x.issuedAtUtc))||
   !words(x.buyerName,120)||!words(x.sellerName,500)||!(x.purchaseType==="LEGAL"||x.purchaseType==="PERSONAL")||
   !positive(x.totalRial)||!positive(x.cashPaidRial,0)||!positive(x.creditPaidRial,0)||(x.creditFundKind!=null&&x.creditFundKind!=="SUPPORT"&&x.creditFundKind!=="WELFARE")||
   x.cashPaidRial+x.creditPaidRial!==x.totalRial||
   !(x.state==="ISSUED"||x.state==="CANCELLED"||x.state==="REFUND_REVIEW_REQUIRED")||x.taxRegistrationState!=="NOT_RECORDED"||
   !Array.isArray(x.items)||!x.items.length||x.items.length>500)return null;
 if(!obj(x.issuer)||!words(x.issuer.legalName,240)||
   !(x.issuer.stampPngBase64===null||typeof x.issuer.stampPngBase64==="string"&&x.issuer.stampPngBase64.length<=65536&&
      x.issuer.stampPngBase64.length%4===0&&/^iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(x.issuer.stampPngBase64)))return null;
 const issuer:PurchaseInvoiceRead["issuer"]={legalName:x.issuer.legalName,stampPngBase64:x.issuer.stampPngBase64 as string|null};
 for(const [k,max] of [["nationalId",11],["registrationNumber",40],["address",500],["economicCode",40],["phone",40]] as const){const v=x.issuer[k];if(v!=null){if(!words(v,max)||k==="nationalId"&&!/^\d{11}$/.test(v))return null;issuer[k]=v;}}
 const optional=(v:unknown,max:number):v is string|null=>v===null||typeof v==="string"&&v.length<=max&&!/[\u0000-\u001f\u007f]/.test(v);
 if(!words(x.buyerAddress,1000)||!obj(x.seller)||!(x.seller.applicantType==="NATURAL"||x.seller.applicantType==="LEGAL")||
    !words(x.seller.name,240)||!words(x.seller.storeName,500)||x.seller.storeName!==x.sellerName||!words(x.seller.address,1000)||
    !optional(x.seller.postalCode,20)||!optional(x.seller.businessPhone,40)||
    !optional(x.seller.registrationNumber,20)||!optional(x.seller.economicCode,20)||
    (x.seller.applicantType==="LEGAL"?typeof x.seller.legalNationalId!=="string"||!/^\d{11}$/.test(x.seller.legalNationalId):x.seller.legalNationalId!==null))return null;
 const seller:PurchaseInvoiceSeller={applicantType:x.seller.applicantType,name:x.seller.name,storeName:x.seller.storeName,
  legalNationalId:x.seller.legalNationalId as string|null,registrationNumber:x.seller.registrationNumber,economicCode:x.seller.economicCode,address:x.seller.address,
  postalCode:x.seller.postalCode,businessPhone:x.seller.businessPhone};
 let company:BuyerCompanyProfile|null=null;
 if(x.purchaseType==="LEGAL"){
  if(!obj(x.company)||!positive(x.company.version))return null;
  const c=x.company;if(!companyFields.every(([key])=>typeof c[key]==="string"))return null;
  const fields=Object.fromEntries(companyFields.map(([key])=>[key,c[key]])) as Omit<BuyerCompanyProfile,"version">;
  if(!validBuyerCompany(fields))return null;company={...fields,version:c.version as number};
 }else if(x.company!==null)return null;
 let sum=0;const items:PurchaseInvoiceRead["items"]=[];
 for(const a of x.items){
  if(!obj(a)||!words(a.productName,200)||!positive(a.quantity)||!positive(a.unitPriceRial))return null;
  sum+=a.quantity*a.unitPriceRial;if(!Number.isSafeInteger(sum))return null;
  items.push({productName:a.productName,quantity:a.quantity,unitPriceRial:a.unitPriceRial});
 }
 if(sum!==x.totalRial)return null;
 return{orderId:x.orderId,invoiceId:x.invoiceId,...(isOrderTrackingCode(x.trackingCode)?{trackingCode:x.trackingCode}:{}),number:x.number,issuedAtUtc:x.issuedAtUtc,buyerName:x.buyerName,sellerName:x.sellerName,
 purchaseType:x.purchaseType,issuer,seller,buyerAddress:x.buyerAddress,company,items,totalRial:x.totalRial,cashPaidRial:x.cashPaidRial,creditPaidRial:x.creditPaidRial,...(x.creditFundKind==="WELFARE"?{creditFundKind:"WELFARE" as const}:{}),state:x.state,taxRegistrationState:x.taxRegistrationState};
}
export const invoiceStates={ISSUED:"صادر شده",CANCELLED:"لغو شده",REFUND_REVIEW_REQUIRED:"بازپرداخت ثبت شده؛ نیازمند بررسی اصلاح فاکتور"} as const;
export const invoiceTaxStatus="ثبت در سامانه مؤدیان خارج از حنا انجام می‌شود؛ وضعیت ثبت در حنا تأیید نشده است.";
export const invoiceNumber=(n:number)=>new Intl.NumberFormat("fa-IR",{useGrouping:false}).format(n);
export function invoiceMoney(rial:number){
 // Do not round a fractional Toman in a financial document.
 return new Intl.NumberFormat("fa-IR",{maximumFractionDigits:0}).format(rial%10===0?rial/10:rial)+(rial%10===0?" تومان":" ریال");
}
export function invoiceDate(iso:string){
 return new Intl.DateTimeFormat("fa-IR-u-ca-persian",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Tehran"}).format(new Date(iso));
}
const html=(s:string)=>s.replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]!));
export function purchaseInvoiceHtml(i:PurchaseInvoiceRead):string {
 const company=i.company,seller=i.seller;
 const digits=(s:string)=>html(s.replace(/\d/g,d=>"۰۱۲۳۴۵۶۷۸۹"[Number(d)]));
 const field=(label:string,value:string|null|undefined,numeric=false)=>`<p><span>${label}:</span> ${value&&(numeric?digits(value):html(value))||"ثبت نشده"}</p>`;
 const sellerRows=field("نام فروشگاه",seller.storeName)+field(seller.applicantType==="LEGAL"?"نام حقوقی":"نام فروشنده",seller.name)+
   (seller.applicantType==="LEGAL"?field("شناسه ملی",seller.legalNationalId,true)+field("شماره ثبت",seller.registrationNumber,true)+field("کد اقتصادی",seller.economicCode,true):"")+
   field("نشانی",seller.address)+field("کد پستی",seller.postalCode,true)+field("تلفن کاری",seller.businessPhone,true);
 const buyerRows=field("نام خریدار",i.buyerName)+(company?field("نام حقوقی",company.name)+field("شناسه ملی",company.nationalId,true)+
   field("شماره ثبت",company.registrationNumber,true)+field("کد اقتصادی",company.economicCode,true)+field("نشانی",company.address||i.buyerAddress)+field("کد پستی",company.postalCode,true):field("نشانی سفارش",i.buyerAddress));
 return `<!DOCTYPE html><html lang="fa" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>فاکتور خرید حنا</title>
 <style>@page{size:A4;margin:14mm}body{font-family:Tahoma,Arial,sans-serif;color:#213b35;margin:0;padding:16px;direction:rtl;font-size:12px;line-height:1.75}h1{color:#a65540;font-size:23px;margin:0}header{border-bottom:2px solid #a65540;padding-bottom:12px}.header-top{display:flex;flex-direction:column;align-items:flex-start;gap:5px}.invoice-meta{text-align:right;min-width:0;width:100%}.logo{width:145px;height:auto;object-fit:contain;flex-shrink:0}.parties{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin:12px 0;break-inside:avoid}.party{border:1px solid #ddd6cc;border-radius:8px;padding:10px;overflow-wrap:anywhere;min-width:0}.party h2{color:#213b35;font-size:14px;margin:0 0 6px;border-bottom:1px solid #e5ddd3;padding-bottom:5px}.party p span{font-weight:bold}p{margin:4px 0}table{width:100%;border-collapse:collapse;table-layout:fixed;margin:14px 0}th,td{text-align:right;border:1px solid #ddd6cc;padding:8px;overflow-wrap:anywhere;vertical-align:top}th{background:#f5eee7}thead{display:table-header-group}tr{break-inside:avoid}footer{margin-top:16px;border-top:1px solid #ddd6cc;padding-top:10px;font-size:11px;color:#444}strong{font-weight:bold}.status{border:1px solid #a65540;border-radius:6px;padding:8px;background:#fff8f1}.totals{break-inside:avoid}.id{overflow-wrap:anywhere}.issuer{font-size:14px;font-weight:bold;margin:5px 0 8px}.stamp-area{display:flex;justify-content:flex-end;margin-top:18px;break-inside:avoid}.stamp-box{width:140px;min-height:105px;border:1px dashed #b9a89a;border-radius:6px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;padding:8px;color:#444;font-size:12px}.stamp-box img{display:block;max-width:125px;max-height:85px;object-fit:contain}</style>
 <header><div class="header-top"><img class="logo" src="${HANA_INVOICE_LOGO_DATA_URI}" alt="حنا"><div class="invoice-meta"><h1>فاکتور خرید</h1><p class="issuer">صادرکننده: ${html(i.issuer.legalName)}</p>${i.issuer.nationalId?`<p>شناسه ملی: ${digits(i.issuer.nationalId)}</p>`:""}${i.issuer.registrationNumber?`<p>شماره ثبت: ${digits(i.issuer.registrationNumber)}</p>`:""}${i.issuer.economicCode?`<p>کد اقتصادی: ${digits(i.issuer.economicCode)}</p>`:""}${i.issuer.address?`<p>نشانی حقوقی: ${html(i.issuer.address)}</p>`:""}${i.issuer.phone?`<p>تماس: ${digits(i.issuer.phone)}</p>`:""}<p>شماره فاکتور: <strong>${invoiceNumber(i.number)}</strong></p><p>تاریخ صدور: ${html(invoiceDate(i.issuedAtUtc))}</p><p class="id">کد رهگیری سفارش: <bdi dir="ltr">${html(displayOrderTrackingCode(i.trackingCode))}</bdi></p></div></div></header>
 <section class="parties"><div class="party"><h2>مشخصات فروشنده</h2>${sellerRows}</div><div class="party"><h2>مشخصات خریدار</h2>${buyerRows}</div></section>
 <div class="status">وضعیت فعلی: ${html(invoiceStates[i.state])}</div>
 <table><thead><tr><th style="width:7%">ردیف</th><th style="width:36%">شرح کالا</th><th style="width:10%">تعداد</th><th style="width:21%">قیمت واحد</th><th style="width:26%">مبلغ</th></tr></thead><tbody>
 ${i.items.map((row,n)=>`<tr><td>${invoiceNumber(n+1)}</td><td>${html(row.productName)}</td><td>${invoiceNumber(row.quantity)}</td><td>${invoiceMoney(row.unitPriceRial)}</td><td>${invoiceMoney(row.unitPriceRial*row.quantity)}</td></tr>`).join("")}</tbody></table>
 <section class="totals"><p>جمع مبلغ زمان صدور: <strong>${invoiceMoney(i.totalRial)}</strong></p><p>پرداخت از کیف پول: ${invoiceMoney(i.cashPaidRial)}</p><p>پرداخت از ${i.creditFundKind==="WELFARE"?"اعتبار رفاهی":"اعتبار حمایتی"}: ${invoiceMoney(i.creditPaidRial)}</p></section>
 <section class="stamp-area"><div class="stamp-box"><strong>مهر شرکت</strong>${i.issuer.stampPngBase64?`<img alt="مهر شرکت" src="data:image/png;base64,${html(i.issuer.stampPngBase64)}">`:""}</div></section>
 <footer>${html(invoiceTaxStatus)}${i.state!=="ISSUED"?" مبالغ فوق مربوط به زمان صدور اولیه‌اند؛ وضعیت اصلاح یا لغو باید جداگانه بررسی شود.":""}</footer></html>`;
}
