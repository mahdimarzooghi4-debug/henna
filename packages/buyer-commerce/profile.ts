export type BuyerCompanyFields={name:string;nationalId:string;registrationNumber:string;economicCode:string;postalCode:string;address:string};
export type BuyerCompanyProfile=BuyerCompanyFields&{version:number};
export type BuyerProfile={name:string;version:number;mobile:string;supportiveCreditIdentity:"VERIFIED"|"VERIFICATION_REQUIRED";company:BuyerCompanyProfile|null};
export type BuyerCompanyInvoice={orderId:string;companyName:string;totalRial:number;requestedAtUtc:string;state:"ISSUED"|"AWAITING_FISCAL_PROVIDER"|"CANCELLED"|"REFUND_REVIEW_REQUIRED"};
export const buyerInvoiceLabels={ISSUED:"صادر شده در حنا",AWAITING_FISCAL_PROVIDER:"درخواست قبلی، فاکتور صادر نشده",CANCELLED:"سفارش لغو شده",REFUND_REVIEW_REQUIRED:"در انتظار بررسی بازپرداخت"} as const;
export const emptyBuyerCompany:BuyerCompanyFields={name:"",nationalId:"",registrationNumber:"",economicCode:"",postalCode:"",address:""};
const digits=(s:string)=>s.replace(/[۰-۹٠-٩]/g,c=>String(c.charCodeAt(0)-(c<="٩"?0x660:0x6f0)));
export function normalizeBuyerCompany(c:BuyerCompanyFields):BuyerCompanyFields{
 return {name:c.name.trim(),nationalId:digits(c.nationalId).trim(),registrationNumber:digits(c.registrationNumber).trim(),economicCode:digits(c.economicCode).trim(),postalCode:digits(c.postalCode).trim(),address:c.address.trim()};
}
export function validBuyerName(s:string){return s.trim().length>0&&s.trim().length<=120&&/\p{L}/u.test(s)&&!/[\u0000-\u001f\u007f]/.test(s);}
export function validBuyerCompany(c:BuyerCompanyFields){const x=normalizeBuyerCompany(c);return x.name.length>0&&x.name.length<=200&&/^\d{11}$/.test(x.nationalId)&&!/^([0-9])\1+$/.test(x.nationalId)&&/^\d{1,20}$/.test(x.registrationNumber)&&(!x.economicCode||/^\d{1,20}$/.test(x.economicCode))&&(!x.postalCode||/^\d{10}$/.test(x.postalCode))&&x.address.length<=500;}
export const companyFields=[["name","نام شرکت",200],["nationalId","شناسه ملی شرکت",11],["registrationNumber","شماره ثبت",20],["economicCode","کد اقتصادی (اختیاری)",20],["postalCode","کد پستی (اختیاری)",10],["address","نشانی شرکت (اختیاری)",500]] as const;
const object=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==="object"&&!Array.isArray(x);
const version=(x:unknown,min=0):x is number=>typeof x==="number"&&Number.isSafeInteger(x)&&x>=min;
export function parseBuyerProfile(x:unknown):BuyerProfile|null{
 if(!object(x)||!version(x.version)||typeof x.name!=="string"||(x.version===0?x.name!=="":!validBuyerName(x.name))||typeof x.mobile!=="string"||!/^09\d{9}$/.test(x.mobile)||!(x.supportiveCreditIdentity==="VERIFIED"||x.supportiveCreditIdentity==="VERIFICATION_REQUIRED"))return null;
 let company:BuyerCompanyProfile|null=null;
 if(x.company!==null){if(!object(x.company)||!version(x.company.version,1))return null;
  const c=x.company;if(!companyFields.every(([key])=>typeof c[key]==="string"))return null;
  const fields=Object.fromEntries(companyFields.map(([key])=>[key,c[key]])) as BuyerCompanyFields;
  if(!validBuyerCompany(fields))return null;company={...fields,version:c.version as number};}
 return {name:x.name,version:x.version,mobile:x.mobile,supportiveCreditIdentity:x.supportiveCreditIdentity,company};
}
export function parseBuyerProfileSaved(x:unknown){return object(x)&&x.saved===true&&version(x.version,1)?{saved:true,version:x.version}:null;}
export function parseBuyerInvoices(x:unknown,page:number):BuyerCompanyInvoice[]|null{
 if(!object(x)||x.page!==page||x.pageSize!==20||!Array.isArray(x.items)||x.items.length>20)return null;
 const result:BuyerCompanyInvoice[]=[];
 for(const a of x.items){if(!object(a)||typeof a.orderId!=="string"||!/^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i.test(a.orderId)||typeof a.companyName!=="string"||!a.companyName.trim()||a.companyName.length>200||!version(a.totalRial,1)||typeof a.requestedAtUtc!=="string"||!Number.isFinite(Date.parse(a.requestedAtUtc))||!(a.state==="ISSUED"||a.state==="AWAITING_FISCAL_PROVIDER"||a.state==="CANCELLED"||a.state==="REFUND_REVIEW_REQUIRED"))return null;
  if(result.some(i=>i.orderId===a.orderId))return null;
  result.push({orderId:a.orderId,companyName:a.companyName,totalRial:a.totalRial,requestedAtUtc:a.requestedAtUtc,state:a.state});
 }return result;
}
