import test from "node:test";
import assert from "node:assert/strict";
import {sellerFinancialView,settlementFinancialView,validSettlementAmounts} from "../packages/seller-commerce/finance.ts";
import {parseStaffCommerce} from "../apps/web-marketplace/lib/staff-commerce.ts";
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
