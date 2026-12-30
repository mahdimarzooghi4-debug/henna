import {payout} from "./staff-commerce";import type {DailyPayout} from "../../../packages/seller-commerce/finance.ts";
export type AdminDailyPayout=DailyPayout&{sellerName:string|null};
export type AdminPayoutPage={items:AdminDailyPayout[];page:number;pageSize:20};
const obj=(x:unknown):Record<string,unknown>|null=>x!==null&&typeof x==="object"&&!Array.isArray(x)?x as Record<string,unknown>:null;
function backendShape(x:Record<string,unknown>){return {Id:x.id,CycleId:x.cycleId,SellerId:x.sellerId,BusinessDate:x.businessDate,CutoffUtc:x.cutoffUtc,PreparedAtUtc:x.preparedAtUtc,GrossRial:x.grossRial,RefundRial:x.refundRial,PenaltyRial:x.penaltyRial,FixedFeeRial:x.fixedFeeRial,NetRial:x.netRial,State:x.state,BankStatus:x.bankStatus,BankConfirmedAtUtc:x.bankConfirmedAtUtc,SellerName:x.sellerName,Lines:Array.isArray(x.lines)?x.lines.map(l=>{const r=obj(l);if(!r)throw Error();return {SettlementId:r.settlementId,OrderId:r.orderId,GrossRial:r.grossRial,RefundRial:r.refundRial,PenaltyRial:r.penaltyRial,FixedFeeRial:r.fixedFeeRial,NetRial:r.netRial,FeeVersion:r.feeVersion}}):null}}
export function parseAdminPayoutPage(raw:unknown,expectedPage:number,backend:boolean):AdminPayoutPage|null{
 try{const x=obj(raw);if(!x||x.page!==expectedPage||x.pageSize!==20||!Array.isArray(x.items)||x.items.length>20)return null;
 const ids=new Set<string>(),pairs=new Set<string>();const items=x.items.map(value=>{const v=obj(value);if(!v)throw Error();const p=backend?v:backendShape(v);const batch=payout(p);const name=p.SellerName;if(name!==null&&(typeof name!=="string"||!name.trim()||name.length>200||/[\u0000-\u001f\u007f]/.test(name)))throw Error();
 const key=batch.sellerId.toLowerCase()+":"+batch.businessDate;if(ids.has(batch.id.toLowerCase())||pairs.has(key))throw Error();ids.add(batch.id.toLowerCase());pairs.add(key);return {...batch,sellerName:name as string|null};});return {items,page:expectedPage,pageSize:20};
 }catch{return null;}
}