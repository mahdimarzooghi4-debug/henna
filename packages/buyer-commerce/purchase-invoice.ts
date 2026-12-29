import {type BuyerCompanyProfile,validBuyerCompany,companyFields} from "./profile.ts";
export type PurchaseInvoiceRead={
 orderId:string;invoiceId:string;number:number;issuedAtUtc:string;buyerName:string;sellerName:string;purchaseType:"PERSONAL"|"LEGAL";
 company:BuyerCompanyProfile|null;items:{productName:string;quantity:number;unitPriceRial:number}[];
 totalRial:number;cashPaidRial:number;creditPaidRial:number;state:"ISSUED"|"CANCELLED"|"REFUND_REVIEW_REQUIRED";taxRegistrationState:"NOT_RECORDED";
};
const obj=(x:unknown):x is Record<string,unknown>=>x!==null&&typeof x==="object"&&!Array.isArray(x);
const uuid=(x:unknown):x is string=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(x);
const positive=(x:unknown,min=1):x is number=>typeof x==="number"&&Number.isSafeInteger(x)&&x>=min;
const words=(x:unknown,max:number):x is string=>typeof x==="string"&&x.trim().length>0&&x.length<=max&&!/[\u0000-\u001f\u007f]/.test(x);
export function parsePurchaseInvoice(x:unknown,expectedOrder:string):PurchaseInvoiceRead|null {
 if(!obj(x)||!uuid(x.orderId)||!uuid(expectedOrder)||x.orderId.toLowerCase()!==expectedOrder.toLowerCase()||!uuid(x.invoiceId)||
   !positive(x.number)||typeof x.issuedAtUtc!=="string"||!Number.isFinite(Date.parse(x.issuedAtUtc))||
   !words(x.buyerName,120)||!words(x.sellerName,500)||!(x.purchaseType==="LEGAL"||x.purchaseType==="PERSONAL")||
   !positive(x.totalRial)||!positive(x.cashPaidRial,0)||!positive(x.creditPaidRial,0)||
   x.cashPaidRial+x.creditPaidRial!==x.totalRial||
   !(x.state==="ISSUED"||x.state==="CANCELLED"||x.state==="REFUND_REVIEW_REQUIRED")||x.taxRegistrationState!=="NOT_RECORDED"||
   !Array.isArray(x.items)||!x.items.length||x.items.length>500)return null;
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
 return{orderId:x.orderId,invoiceId:x.invoiceId,number:x.number,issuedAtUtc:x.issuedAtUtc,buyerName:x.buyerName,sellerName:x.sellerName,
 purchaseType:x.purchaseType,company,items,totalRial:x.totalRial,cashPaidRial:x.cashPaidRial,creditPaidRial:x.creditPaidRial,state:x.state,taxRegistrationState:x.taxRegistrationState};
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
 const company=i.company;
 const companyRows=company?`<p>نام شرکت: ${html(company.name)}</p><p>شناسه ملی: ${html(company.nationalId)} · شماره ثبت: ${html(company.registrationNumber)}</p>${company.economicCode?`<p>کد اقتصادی: ${html(company.economicCode)}</p>`:""}${company.postalCode?`<p>کد پستی: ${html(company.postalCode)}</p>`:""}${company.address?`<p>نشانی: ${html(company.address)}</p>`:""}`:"";
 return `<!DOCTYPE html><html lang="fa" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>فاکتور خرید حنا</title>
 <style>@page{size:A4;margin:14mm}body{font-family:Tahoma,Arial,sans-serif;color:#213b35;margin:0;padding:16px;direction:rtl;font-size:12px;line-height:1.75}h1{color:#a65540;font-size:23px;margin:0}header{border-bottom:2px solid #a65540;padding-bottom:12px}p{margin:4px 0}table{width:100%;border-collapse:collapse;table-layout:fixed;margin:14px 0}th,td{text-align:right;border:1px solid #ddd6cc;padding:8px;overflow-wrap:anywhere;vertical-align:top}th{background:#f5eee7}thead{display:table-header-group}tr{break-inside:avoid}footer{margin-top:16px;border-top:1px solid #ddd6cc;padding-top:10px;font-size:11px;color:#444}strong{font-weight:bold}.status{border:1px solid #a65540;border-radius:6px;padding:8px;background:#fff8f1}.totals{break-inside:avoid}.id{overflow-wrap:anywhere}</style>
 <header><h1>حنا | فاکتور خرید</h1><p>شماره فاکتور: <strong>${invoiceNumber(i.number)}</strong></p><p>تاریخ صدور: ${html(invoiceDate(i.issuedAtUtc))}</p><p class="id">شناسه سفارش: <bdi dir="ltr">${html(i.orderId)}</bdi></p></header>
 <section><p>فروشگاه: ${html(i.sellerName)}</p><p>خریدار: ${html(i.buyerName)}</p>${companyRows}</section>
 <div class="status">وضعیت فعلی: ${html(invoiceStates[i.state])}</div>
 <table><thead><tr><th style="width:7%">ردیف</th><th style="width:36%">شرح کالا</th><th style="width:10%">تعداد</th><th style="width:21%">قیمت واحد</th><th style="width:26%">مبلغ</th></tr></thead><tbody>
 ${i.items.map((row,n)=>`<tr><td>${invoiceNumber(n+1)}</td><td>${html(row.productName)}</td><td>${invoiceNumber(row.quantity)}</td><td>${invoiceMoney(row.unitPriceRial)}</td><td>${invoiceMoney(row.unitPriceRial*row.quantity)}</td></tr>`).join("")}</tbody></table>
 <section class="totals"><p>جمع مبلغ زمان صدور: <strong>${invoiceMoney(i.totalRial)}</strong></p><p>پرداخت از کیف پول: ${invoiceMoney(i.cashPaidRial)}</p><p>پرداخت از اعتبار حمایتی: ${invoiceMoney(i.creditPaidRial)}</p></section>
 <footer>${html(invoiceTaxStatus)}${i.state!=="ISSUED"?" مبالغ فوق مربوط به زمان صدور اولیه‌اند؛ وضعیت اصلاح یا لغو باید جداگانه بررسی شود.":""}</footer></html>`;
}
