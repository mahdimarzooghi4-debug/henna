import test from "node:test";
import assert from "node:assert/strict";
import {parseCommerce} from "../packages/buyer-commerce/contracts.ts";
import {normalizeBuyerCompany,validBuyerCompany,validBuyerName,emptyBuyerCompany} from "../packages/buyer-commerce/profile.ts";
test("ordinary customer uses name/mobile; personal IDs and raw provider proof are never projected", ()=>{
 const row={name:"کاربر حنا",mobile:"09123456789",version:1,supportiveCreditIdentity:"VERIFICATION_REQUIRED",company:null,nationalId:"sensitive",householdKey:"private"};
 const actual=parseCommerce("profile","GET",row);
 assert.deepEqual(actual,{name:"کاربر حنا",mobile:"09123456789",version:1,supportiveCreditIdentity:"VERIFICATION_REQUIRED",company:null});
 assert.equal(parseCommerce("profile","GET",{...row,supportiveCreditIdentity:"USER_CLAIMED"}),null);
 assert.equal(validBuyerName("   "),false);assert.equal(validBuyerName("مهدی رضایی"),true);
});
test("company fields normalize Persian digits; only registration data, no issued invoice claim",()=>{
 const input={...emptyBuyerCompany,name:"شرکت نمونه",nationalId:"۱۰۰۰۰۱۲۳۴۵۶",registrationNumber:"۱۲۳"};
 const normalized=normalizeBuyerCompany(input);assert.equal(normalized.nationalId,"10000123456");assert.equal(validBuyerCompany(input),true);
 assert.equal(validBuyerCompany({...input,nationalId:"11111111111"}),false);
 const p=parseCommerce("profile","GET",{name:"کاربر",mobile:"09123456789",version:1,supportiveCreditIdentity:"VERIFIED",company:{...normalized,version:2,providerPayload:"reject private field"}});
 assert.equal(p.company.version,2);assert.equal("providerPayload" in p.company,false);
 assert.deepEqual(parseCommerce("company","POST",{saved:true,version:2,companyNationalId:"not returned"}),{saved:true,version:2});
});
test("invoice status projection accepts internal issue, rejects unverified tax registration and wrong pages",()=>{
 const item={orderId:"550e8400-e29b-41d4-a716-446655440000",companyName:"شرکت نمونه",totalRial:10000,requestedAtUtc:"2026-12-29T10:00:00Z",state:"AWAITING_FISCAL_PROVIDER",nationalId:"private"};
 const page={items:[item],page:2,pageSize:20};
 assert.equal(parseCommerce("company-invoices","GET",page,1),null);
 assert.deepEqual(parseCommerce("company-invoices","GET",page,2),[{orderId:item.orderId,companyName:item.companyName,totalRial:item.totalRial,requestedAtUtc:item.requestedAtUtc,state:item.state}]);
 assert.equal(parseCommerce("company-invoices","GET",{...page,items:[{...item,state:"ISSUED"}]},2)[0].state,"ISSUED");
 assert.equal(parseCommerce("company-invoices","GET",{...page,items:[{...item,state:"REGISTERED"}]},2),null);
});
