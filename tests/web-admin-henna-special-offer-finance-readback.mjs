import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {stripTypeScriptTypes} from "node:module";
const ROOT=fileURLToPath(new URL("../",import.meta.url)),cache=new Map();
function moduleUrl(rel){
 if(cache.has(rel))return cache.get(rel);
 let s=readFileSync(path.join(ROOT,rel),"utf8");s=s.replace(/(?:from\s+|import\s*)["'](\.[^"']+)["']/g,(match,local)=>{
  let dest=path.posix.normalize(path.posix.join(path.posix.dirname(rel),local));if(!dest.match(/\.tsx?$/))dest+=".ts";return match.replace(local,moduleUrl(dest));
 });
 const uri="data:text/javascript;base64,"+Buffer.from(stripTypeScriptTypes(s,{mode:"transform"})).toString("base64");cache.set(rel,uri);return uri;
}
const {parseUnbatched,parseOverview}=await import(moduleUrl("apps/web-marketplace/lib/admin-finance.ts"));
test("verified positive special amount enters finance review, not bank settlement",()=>{
 const r={orderId:"a1234567-0101-4123-8123-000000000050",orderReference:"A1234567",sellerName:"آفتاب",invoiceNumber:1001,grossRial:1000000,refundRial:0,penaltyRial:0,fixedFeeRial:20000,netRial:980000,hennaSpecialDifferenceRial:300000,reviewReason:"HENNA_SPECIAL_COMMERCIAL_RECONCILIATION",state:"FINANCE_REVIEW_REQUIRED"};
 assert.deepEqual(parseUnbatched(r),r);
 assert.equal(parseUnbatched({...r,hennaSpecialDifferenceRial:0}),null);
 assert.equal(parseUnbatched({...r,reviewReason:"NEGATIVE_NET"}),null);
 assert.equal(parseUnbatched({...r,netRial:980001}),null);
 assert.equal(parseUnbatched({...r,hennaSpecialDifferenceRial:1000001}),null);
 const old={...r,fixedFeeRial:1000001,netRial:-1};delete old.hennaSpecialDifferenceRial;delete old.reviewReason;
 assert.deepEqual(parseUnbatched(old),old);assert.equal(parseUnbatched({...old,netRial:980000,fixedFeeRial:20000}),null);
});
test("finance overview validates both exact obligation fields or neither",()=>{
 const d={days:1,startUtc:"2027-01-01T00:00:00Z",endUtc:"2027-01-01T01:00:00Z",grossRial:1000000,recordedFeeRial:20000,preparedSellerNetRial:980000,refundRial:0,preparedAwaitingBankRial:0,confirmedBankRial:0,bankTransferAvailable:false,hennaSpecialPayableRial:300000,hennaSpecialReviewNetRial:980000};
 assert.deepEqual(parseOverview(d,1),d);
 assert.equal(parseOverview({...d,hennaSpecialPayableRial:-1},1),null);
 assert.equal(parseOverview({...d,hennaSpecialReviewNetRial:undefined},1),null);
 const old={...d};delete old.hennaSpecialPayableRial;delete old.hennaSpecialReviewNetRial;assert.deepEqual(parseOverview(old,1),old);
});
