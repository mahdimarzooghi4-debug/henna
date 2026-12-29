import test from "node:test";
import assert from "node:assert/strict";
import {sellerFinancialView,settlementFinancialView,validSettlementAmounts} from "../packages/seller-commerce/finance.ts";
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
