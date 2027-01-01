import test from "node:test";
import assert from "node:assert/strict";
import {ownAvailability} from "../packages/seller-commerce/availability.ts";
import {sellerFinancialView,dailyPayoutView} from "../packages/seller-commerce/finance.ts";
import {parseBnplContracts} from "../packages/seller-commerce/bnpl.ts";

test("seller review reads all approved components locally, with no real identity or write transport",async()=>{
 let network=0;
 const original=globalThis.fetch;
 globalThis.fetch=async()=>{network++;throw Error("Unexpected network in offline seller review");};
 try{
  const {reviewCommerce:client,reviewSellerActor:actor}=await import("../apps/mobile-seller/src/seller-review-data.ts");
  assert.equal(client.reviewOnly,true);
  assert.equal(await client.pendingCommand(),null);
  assert.ok(ownAvailability(await client.get(actor,"availability"),actor));
  assert.ok(sellerFinancialView(await client.get(actor,"report")));
  for(const path of ["orders","returns","offers","service-listings","settlements","payout-batches","notifications","tickets","mono-packaging-profiles"]){
   assert.ok((await client.get(actor,path)).length>0,path);
   assert.deepEqual(await client.get(actor,path,2),[],path+" page 2");
  }
  assert.ok(dailyPayoutView((await client.get(actor,"payout-batches"))[0]));
  assert.ok(parseBnplContracts(await client.get(actor,"bnpl-contracts"),1,true));
  const offers=await client.get(actor,"offers");offers[0].stock=999;
  assert.equal((await client.get(actor,"offers"))[0].stock,12);
  assert.equal((await client.product(offers[0].productId)).name,"ماست همزده نمونه");
  assert.equal((await client.catalog("ماست")).items.length,1);
  assert.equal((await client.profile(actor)).status,"submitted");
  const ticket=(await client.get(actor,"tickets"))[0];
  assert.equal((await client.ticketThread(actor,ticket.id)).items.length,2);
  await assert.rejects(client.get("bad","orders"));
  await assert.rejects(client.submit({path:"offers",accountId:actor,key:"test",body:"{}"}));
  await assert.rejects(client.verifyAccount(actor));
  await assert.rejects(client.purchaseInvoice(actor,"x"));
  await assert.rejects(client.courierStatus(actor,"x"));
  assert.equal(network,0);
 } finally {globalThis.fetch=original;}
});
