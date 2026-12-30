import {sellerMoney} from "./money.ts";

export type SettlementAmounts = {
  grossRial:number; refundRial:number; penaltyRial:number; fixedFeeRial:number; netRial:number;
};
export const readinessLabels = {
  awaitingIssueWindow:"در مهلت ثبت مشکل مشتری",
  incidentHold:"متوقف به علت پرونده باز",
  awaitingDailyCycle:"در انتظار چرخه پایان روز",
  feeUnconfigured:"در انتظار تعیین کارمزد مصوب",
  awaitingPreparation:"در انتظار محاسبه داخلی",
  deliveryEvidenceMissing:"در انتظار تأیید سهم هزینه ارسال",
  receiptEvidenceMissing:"در انتظار تأیید دریافت سفارش",
} as const;
export type SellerSettlementReadiness = Record<keyof typeof readinessLabels,number>;
export type SellerFinancialReport = {
  orders:number; paid:number; preparing:number; readyForPickup:number;
  collected:number; cancelled:number; grossRial:number; openIncidents:number;
  incidentRefundRial:number; preparedSettlements:number; settlementGrossRial:number;
  settlementRefundRial:number; settlementPenaltyRial:number; settlementFeeRial:number;
  settlementNetRial:number; financeReviewRequired:number; settlementReadiness?:SellerSettlementReadiness;
};
export type SellerSettlementAmounts = SettlementAmounts & {state:"READY_FOR_BANK_TRANSFER"|"FINANCE_REVIEW_REQUIRED"};
export type FinancialField = {label:string;value:string};
export const sellerBankNotice =
  "این وضعیت داخلی حناست؛ «آماده انتقال» به معنی واریز بانکی نیست.";
export const sellerSettlementSchedule =
  "چرخه مصوب حنا هر شب ساعت ۰۰:۰۰ به وقت ایران است؛ زمان واریز نهایی از سوی بانک تأیید می‌شود. در صورت توقف سامانه، اجرای چرخه باید بررسی شود.";
export const sellerDisplayDigits=(value:string)=>value.replace(/[0-9]/g,d=>"۰۱۲۳۴۵۶۷۸۹"[Number(d)]);
const number = (n:number) => new Intl.NumberFormat("fa-IR").format(n);
export function sellerPersianDate(value:string,withTime=false){return new Intl.DateTimeFormat("fa-IR-u-ca-persian-nu-arabext",{calendar:"persian",numberingSystem:"arabext",dateStyle:withTime?"medium":"long",...(withTime?{timeStyle:"short" as const}:{}),timeZone:"Asia/Tehran"}).format(new Date(value));}
const integer = (n:number)=>Number.isSafeInteger(n)&&n>=0;
const money = (label:string,value:number):FinancialField=>({label,value:sellerMoney(value)});
const count = (label:string,value:number):FinancialField=>({label,value:number(value)});

/** Do not display a contradictory financial amount as a verified statement. */
export function validSettlementAmounts(a:SettlementAmounts):boolean {
  if(![a.grossRial,a.refundRial,a.penaltyRial,a.fixedFeeRial].every(integer)
    ||!Number.isSafeInteger(a.netRial)||a.refundRial>a.grossRial)return false;
  return BigInt(a.grossRial)-BigInt(a.refundRial)-BigInt(a.penaltyRial)-BigInt(a.fixedFeeRial)===BigInt(a.netRial);
}
export function settlementFinancialView(a:SellerSettlementAmounts){
  if(!validSettlementAmounts(a)
    ||(a.state==="READY_FOR_BANK_TRANSFER"?a.netRial<0:a.state==="FINANCE_REVIEW_REQUIRED"?a.netRial>=0:true))return null;
  return {status:a.state==="READY_FOR_BANK_TRANSFER"?"آماده انتقال بانکی":"نیازمند بررسی مالی",
    fields:[money("فروش ناخالص",a.grossRial),money("بازپرداخت مشتری",a.refundRial),
      money("جریمه ثبت‌شده",a.penaltyRial),money("کارمزد ثابت حنا",a.fixedFeeRial),money("خالص محاسبه‌شده",a.netRial)],
    notice:sellerBankNotice,negative:a.netRial<0};
}
/** Aggregate net contains rows requiring finance review too. It is not a payable/bank balance. */
export function sellerFinancialView(r:SellerFinancialReport){
  if(![r.orders,r.paid,r.preparing,r.readyForPickup,r.collected,r.cancelled,r.grossRial,
      r.openIncidents,r.incidentRefundRial,r.preparedSettlements,r.financeReviewRequired].every(integer)
    ||r.paid+r.preparing+r.readyForPickup+r.collected+r.cancelled!==r.orders
    ||r.financeReviewRequired>r.preparedSettlements
    ||!validSettlementAmounts({grossRial:r.settlementGrossRial,refundRial:r.settlementRefundRial,
       penaltyRial:r.settlementPenaltyRial,fixedFeeRial:r.settlementFeeRial,netRial:r.settlementNetRial}))return null;
  const readiness=r.settlementReadiness;
  if(readiness!==undefined&&(!readiness||!Object.keys(readinessLabels).every(k=>integer(readiness[k as keyof SellerSettlementReadiness]))
    ||Object.keys(readinessLabels).reduce((sum,k)=>sum+readiness[k as keyof SellerSettlementReadiness],0)>r.collected))return null;
  const readinessFields=readiness?Object.entries(readinessLabels).map(([k,label])=>count(label,readiness[k as keyof SellerSettlementReadiness])):null;
  return {
    readinessFields,
    readinessNotice:"این گزارش وضعیت فعلی سفارش‌های هنوز محاسبه‌نشده است، نه تأیید چرخه نیمه‌شب یا پرداخت. سهم هزینه ارسال تا تأیید شواهد مالی مونو محاسبه نمی‌شود.",
    orderFields:[count("کل سفارش",r.orders),count("پرداخت‌شده",r.paid),count("آماده‌سازی",r.preparing),
      count("آماده دریافت",r.readyForPickup),count("تحویل‌شده",r.collected),count("لغوشده",r.cancelled),
      count("پرونده باز",r.openIncidents),money("بازپرداخت پرونده‌ها",r.incidentRefundRial),money("فروش ناخالص سفارش‌های لغونشده",r.grossRial)],
    settlementFields:[count("تسویه‌های محاسبه‌شده",r.preparedSettlements),
      count("تعداد آماده انتقال",r.preparedSettlements-r.financeReviewRequired),
      count("نیازمند بررسی مالی",r.financeReviewRequired),money("ناخالص تسویه‌ها",r.settlementGrossRial),
      money("بازپرداخت مشتری",r.settlementRefundRial),money("جریمه‌ها",r.settlementPenaltyRial),
      money("کارمزد ثابت حنا",r.settlementFeeRial),money("خالص کل محاسبه‌شده",r.settlementNetRial)],
    notice:sellerBankNotice,schedule:sellerSettlementSchedule,
  };
}

export type DailyPayoutLine=SettlementAmounts&{settlementId:string;orderId:string;feeVersion:string};
export type DailyPayoutBankStatus="AWAITING_VERIFIED_BANK_DESTINATION"|"AWAITING_BANK_RECONCILIATION"|"FINANCE_REVIEW_REQUIRED"|"CONFIRMED_RECONCILED"|"NO_BANK_TRANSFER_REQUIRED";
export type DailyPayout=SettlementAmounts&{id:string;cycleId:string;sellerId:string;businessDate:string;cutoffUtc:string;preparedAtUtc:string;state:"AWAITING_VERIFIED_BANK_DESTINATION"|"NO_BANK_TRANSFER_REQUIRED";lines:DailyPayoutLine[];bankStatus?:DailyPayoutBankStatus;bankConfirmedAtUtc?:string|null};
export function dailyPayoutView(p:DailyPayout){
 if(!validSettlementAmounts(p)||!p.lines.length||p.lines.some(l=>!validSettlementAmounts(l)||l.netRial<0)||!["AWAITING_VERIFIED_BANK_DESTINATION","NO_BANK_TRANSFER_REQUIRED"].includes(p.state)||(p.state==="NO_BANK_TRANSFER_REQUIRED"?p.netRial!==0:p.netRial<=0))return null;
 if(new Set(p.lines.map(l=>l.settlementId)).size!==p.lines.length||new Set(p.lines.map(l=>l.orderId)).size!==p.lines.length)return null;
 for(const k of ["grossRial","refundRial","penaltyRial","fixedFeeRial","netRial"] as const)if(p.lines.reduce((a,l)=>a+BigInt(l[k]),BigInt(0))!==BigInt(p[k]))return null;
 const bankStatus=p.bankStatus??p.state;
 if(!["AWAITING_VERIFIED_BANK_DESTINATION","AWAITING_BANK_RECONCILIATION","FINANCE_REVIEW_REQUIRED","CONFIRMED_RECONCILED","NO_BANK_TRANSFER_REQUIRED"].includes(bankStatus)||(p.netRial===0)!==(bankStatus==="NO_BANK_TRANSFER_REQUIRED")||(bankStatus==="CONFIRMED_RECONCILED"?typeof p.bankConfirmedAtUtc!=="string"||!Number.isFinite(Date.parse(p.bankConfirmedAtUtc))||Date.parse(p.bankConfirmedAtUtc)<Date.parse(p.preparedAtUtc):p.bankConfirmedAtUtc!=null))return null;
 const facts=(a:SettlementAmounts)=>[money("فروش ناخالص",a.grossRial),money("بازپرداخت مشتری",a.refundRial),money("جریمه",a.penaltyRial),money("کارمزد حنا",a.fixedFeeRial),money("خالص محاسبه‌شده",a.netRial)];
 return {date:sellerPersianDate(p.businessDate),status:({NO_BANK_TRANSFER_REQUIRED:"بدون مبلغ قابل انتقال",AWAITING_VERIFIED_BANK_DESTINATION:"در انتظار اتصال و تأیید بانکی",AWAITING_BANK_RECONCILIATION:"در انتظار تطبیق بانکی",FINANCE_REVIEW_REQUIRED:"نیازمند بررسی مالی",CONFIRMED_RECONCILED:"واریز بانکی تأیید شد"} as const)[bankStatus],fields:[count("تعداد فاکتور",p.lines.length),...facts(p),...(p.bankConfirmedAtUtc?[{label:"زمان تأیید بانکی",value:sellerPersianDate(p.bankConfirmedAtUtc,true)}]:[])],lines:p.lines.map(l=>({id:l.settlementId,orderId:l.orderId,fields:facts(l)})),notice:bankStatus==="CONFIRMED_RECONCILED"?"تأیید بر اساس شواهد تطبیق‌یافته بانک ثبت شده است.":bankStatus==="NO_BANK_TRANSFER_REQUIRED"?"مبلغ قابل انتقال صفر است؛ واریزی انجام نمی‌شود.":"هنوز انتقال بانکی تأیید نشده است."};
}
