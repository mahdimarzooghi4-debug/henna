import test from "node:test";
import assert from "node:assert/strict";
import {dailyPayoutView,sellerFinancialView,settlementFinancialView,validSettlementAmounts} from "../packages/seller-commerce/finance.ts";
import {parseStaffCommerce,payout} from "../apps/web-marketplace/lib/staff-commerce.ts";
const row={grossRial:500000,refundRial:100000,penaltyRial:20000,fixedFeeRial:10000,netRial:370000,state:"READY_FOR_BANK_TRANSFER"};
test("settlement preserves deductions and no payment claim",()=>{
 const view=settlementFinancialView(row);assert.ok(view);assert.equal(view.status,"آماده انتقال بانکی");
 assert.match(view.notice,/به معنی واریز بانکی نیست/);
 assert.equal(view.fields.at(-1).value,"۳۷٬۰۰۰ تومان");
 for(const bad of [{...row,netRial:400000},{...row,refundRial:-1},{...row,netRial:NaN},{...row,state:"PAID"},{...row,state:"FINANCE_REVIEW_REQUIRED"}])assert.equal(settlementFinancialView(bad),null);
});
test("negative net is review-required, never a bank transfer",()=>{
 const v={grossRial:100,refundRial:100,penaltyRial:100,fixedFeeRial:50,netRial:-150,state:"FINANCE_REVIEW_REQUIRED"};
 assert.ok(settlementFinancialView(v)?.negative);
 assert.equal(settlementFinancialView({...v,state:"READY_FOR_BANK_TRANSFER"}),null);
 assert.equal(validSettlementAmounts({...v,netRial:-149}),false);
});
test("report separately labels aggregate net and number of review cases",()=>{
 const r={orders:5,paid:1,preparing:1,readyForPickup:1,collected:1,cancelled:1,grossRial:9000,
 openIncidents:1,incidentRefundRial:1000,preparedSettlements:2,settlementGrossRial:7000,
 settlementRefundRial:1000,settlementPenaltyRial:500,settlementFeeRial:200,settlementNetRial:5300,financeReviewRequired:1};
 const view=sellerFinancialView(r);assert.ok(view);
 assert.equal(view.settlementFields.find(f=>f.label==="تعداد آماده انتقال").value,"۱");
 assert.equal(view.settlementFields.find(f=>f.label==="خالص کل محاسبه‌شده").value,"۵۳۰ تومان");
 assert.equal(sellerFinancialView({...r,financeReviewRequired:3}),null);
 assert.equal(sellerFinancialView({...r,settlementNetRial:5400}),null);
});
test("current preparation readiness explicitly distinguishes blocked courier cost and missing receipt",()=>{
 const r={orders:5,paid:0,preparing:0,readyForPickup:0,collected:5,cancelled:0,grossRial:9000,
 openIncidents:0,incidentRefundRial:0,preparedSettlements:0,settlementGrossRial:0,
 settlementRefundRial:0,settlementPenaltyRial:0,settlementFeeRial:0,settlementNetRial:0,financeReviewRequired:0};
 assert.equal(sellerFinancialView(r)?.readinessFields,null);
 const settlementReadiness={awaitingIssueWindow:1,incidentHold:0,awaitingDailyCycle:1,feeUnconfigured:0,awaitingPreparation:1,deliveryEvidenceMissing:1,receiptEvidenceMissing:1};
 const parsed=parseStaffCommerce("seller","report","GET",{...r,settlementReadiness:{...settlementReadiness,privateBuyerId:"SECRET"}});
 assert.deepEqual(parsed.settlementReadiness,settlementReadiness);
 assert.equal(JSON.stringify(parsed).includes("SECRET"),false);
 assert.equal(parseStaffCommerce("seller","report","GET",{...r,settlementReadiness:{...settlementReadiness,deliveryEvidenceMissing:"0"}}),null);
 const view=sellerFinancialView(parsed);
 assert.equal(view.readinessFields.find(f=>f.label==="در انتظار تأیید سهم هزینه ارسال").value,"۱");
 assert.match(view.readinessNotice,/محاسبه نمی‌شود/);
 assert.equal(sellerFinancialView({...r,settlementReadiness:{...settlementReadiness,deliveryEvidenceMissing:2}}),null);
 assert.equal(sellerFinancialView({...r,settlementReadiness:{...settlementReadiness,receiptEvidenceMissing:-1}}),null);
});

const specialRaw={
  Id:"10000000-0000-4000-8000-000000000001",
  OrderId:"10000000-0000-4000-8000-000000000002",
  SellerId:"not-exposed",GrossRial:1000000,RefundRial:0,PenaltyRial:0,FixedFeeRial:5000,
  NetRial:995000,FeeVersion:"v1",State:"FINANCE_REVIEW_REQUIRED",CreatedAtUtc:"2027-01-01T00:00:00Z",
  HennaSpecialDifferenceRial:300000
};
const settlementPage=(item)=>({page:1,pageSize:20,items:[item]});
test("positive special offer obligation is a held settlement, not bank money",()=>{
 const [normalized]=parseStaffCommerce("seller","settlements","GET",settlementPage(specialRaw));
 assert.equal(normalized.hennaSpecialDifferenceRial,300000);
 assert.equal(JSON.stringify(normalized).includes("not-exposed"),false);
 const view=settlementFinancialView(normalized);
 assert.equal(view.held,true);assert.equal(view.negative,false);
 assert.equal(view.status,"طرح ویژه؛ در انتظار بررسی مالی");
 assert.equal(view.fields.find(f=>f.label==="مابه‌التفاوت طرح ویژه حنا (در ناخالص)").value,"۳۰٬۰۰۰ تومان");
 assert.equal(view.fields.find(f=>f.label==="خالص محاسبه‌شده (مسدود)").value,"۹۹٬۵۰۰ تومان");
 assert.match(view.notice,/قابل برداشت یا آماده انتقال بانکی نیست/);
 for(const bad of [
   {...specialRaw,State:"READY_FOR_BANK_TRANSFER"},
   {...specialRaw,HennaSpecialDifferenceRial:0},
   {...specialRaw,HennaSpecialDifferenceRial:1000001},
   {...specialRaw,HennaSpecialDifferenceRial:-1},
   {...specialRaw,HennaSpecialDifferenceRial:null},
   {...specialRaw,HennaSpecialDifferenceRial:"300000"},
   {...specialRaw,NetRial:1},
   Object.fromEntries(Object.entries(specialRaw).filter(([k])=>k!=="HennaSpecialDifferenceRial")),
 ]) assert.equal(parseStaffCommerce("seller","settlements","GET",settlementPage(bad)),null);
 assert.equal(settlementFinancialView({...normalized,state:"READY_FOR_BANK_TRANSFER"}),null);
 const zero={...normalized,refundRial:995000,netRial:0};
 const negative={...normalized,refundRial:1000000,netRial:-5000};
 assert.ok(settlementFinancialView(zero)?.held);
 assert.ok(settlementFinancialView(negative)?.held);
 assert.equal(settlementFinancialView({...negative,state:"READY_FOR_BANK_TRANSFER"}),null);
});
test("special subtotal is explicit and isolated from total and count ready for transfer",()=>{
 const r={orders:3,paid:0,preparing:0,readyForPickup:0,collected:3,cancelled:0,grossRial:2000000,
 openIncidents:0,incidentRefundRial:0,preparedSettlements:2,settlementGrossRial:1500000,
 settlementRefundRial:0,settlementPenaltyRial:0,settlementFeeRial:10000,settlementNetRial:1490000,financeReviewRequired:1,
 hennaSpecialReviewRequired:1,settlementHennaSpecialDifferenceRial:300000,hennaSpecialHeldPositiveNetRial:995000};
 const parsed=parseStaffCommerce("seller","report","GET",r);
 const v=sellerFinancialView(parsed);
 assert.equal(v.settlementFields.find(f=>f.label==="تعداد آماده انتقال").value,"۱");
 assert.equal(v.settlementFields.find(f=>f.label==="خالص کل محاسبه‌شده").value,"۱۴۹٬۰۰۰ تومان");
 assert.equal(v.specialFields.find(f=>f.label==="خالص مثبت مسدود طرح ویژه").value,"۹۹٬۵۰۰ تومان");
 assert.equal(v.specialFields.find(f=>f.label==="مابه‌التفاوت طرح ویژه (در ناخالص)").value,"۳۰٬۰۰۰ تومان");
 assert.match(v.specialNotice,/قابل برداشت یا آماده انتقال بانکی نیست/);
 for(const bad of [
   {...r,hennaSpecialReviewRequired:2},{...r,hennaSpecialReviewRequired:0},
   {...r,settlementHennaSpecialDifferenceRial:0},{...r,hennaSpecialHeldPositiveNetRial:1500001},
   {...r,hennaSpecialHeldPositiveNetRial:undefined},{...r,settlementHennaSpecialDifferenceRial:"300000"}
 ]){assert.equal(parseStaffCommerce("seller","report","GET",bad),null);assert.equal(sellerFinancialView(bad),null);}
 const legacy=Object.fromEntries(Object.entries(r).filter(([k])=>!["hennaSpecialReviewRequired","settlementHennaSpecialDifferenceRial","hennaSpecialHeldPositiveNetRial"].includes(k)));
 assert.equal(sellerFinancialView(parseStaffCommerce("seller","report","GET",legacy)).specialFields,null);
});
test("daily payout refuses contaminated special obligation rows",()=>{
 const id=(n)=>"10000000-0000-4000-8000-"+String(n).padStart(12,"0");
 const amounts={GrossRial:500000,RefundRial:100000,PenaltyRial:20000,FixedFeeRial:10000,NetRial:370000};
 const line={...amounts,SettlementId:id(1),OrderId:id(2),FeeVersion:"v1"};
 const raw={...amounts,Id:id(3),CycleId:id(4),SellerId:id(5),BusinessDate:"2027-01-01",
  CutoffUtc:"2027-01-01T00:00:00Z",PreparedAtUtc:"2027-01-01T00:01:00Z",
  State:"AWAITING_VERIFIED_BANK_DESTINATION",Lines:[line]};
 const parsed=payout(raw);
 assert.ok(dailyPayoutView(parsed));
 assert.throws(()=>payout({...raw,Lines:[{...line,HennaSpecialDifferenceRial:100}]}));
 assert.throws(()=>payout({...raw,Lines:[{...line,State:"FINANCE_REVIEW_REQUIRED"}]}));
 assert.throws(()=>payout({...raw,HennaSpecialDifferenceRial:100}));
 assert.equal(dailyPayoutView({...parsed,lines:[{...parsed.lines[0],hennaSpecialDifferenceRial:100}]}),null);
 assert.equal(dailyPayoutView({...parsed,hennaSpecialDifferenceRial:100}),null);
});
