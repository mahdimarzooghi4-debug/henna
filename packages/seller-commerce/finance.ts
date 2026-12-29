import {sellerMoney} from "./money.ts";

export type SettlementAmounts = {
  grossRial:number; refundRial:number; penaltyRial:number; fixedFeeRial:number; netRial:number;
};
export type SellerFinancialReport = {
  orders:number; paid:number; preparing:number; readyForPickup:number;
  collected:number; cancelled:number; grossRial:number; openIncidents:number;
  incidentRefundRial:number; preparedSettlements:number; settlementGrossRial:number;
  settlementRefundRial:number; settlementPenaltyRial:number; settlementFeeRial:number;
  settlementNetRial:number; financeReviewRequired:number;
};
export type SellerSettlementAmounts = SettlementAmounts & {state:"READY_FOR_BANK_TRANSFER"|"FINANCE_REVIEW_REQUIRED"};
export type FinancialField = {label:string;value:string};
export const sellerBankNotice =
  "این وضعیت داخلی حناست؛ «آماده انتقال» به معنی واریز بانکی نیست.";
export const sellerSettlementSchedule =
  "سفارش‌های واجد شرایط پس از مهلت بررسی و در چرخه تسویه پایان روز بررسی می‌شوند. زمان واریز نهایی به تأیید بانک وابسته است.";
const number = (n:number) => new Intl.NumberFormat("fa-IR").format(n);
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
  return {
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
