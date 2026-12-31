import test from "node:test";
import assert from "node:assert/strict";
import {addressDraft,addressResponseMatches,addressSaveInput,readAllBuyerAddresses,selectedAddressId} from "../packages/buyer-commerce/saved-addresses.ts";
import {parseCommerce} from "../packages/buyer-commerce/contracts.ts";
import {NativeCheckoutController} from "../apps/mobile-consumer/src/buyer-checkout-controller.ts";
const id=n=>"10000000-0000-4000-8000-"+String(n).padStart(12,"0");
const address=n=>({id:id(n),cityId:id(100),text:"آدرس "+n,latitude:35,longitude:51,label:"خانه",version:1,isDefault:n===21});
test("all saved addresses load and a default on page 2 is selected",async()=>{
 const addresses=Array.from({length:21},(_,i)=>address(i+1));
 const pages=[];
 const result=await readAllBuyerAddresses(async page=>{pages.push(page);return addresses.slice((page-1)*20,page*20);});
 assert.deepEqual(pages,[1,2]);assert.equal(result.length,21);assert.equal(selectedAddressId(result),id(21));
 assert.equal(selectedAddressId(result,id(20)),id(20));assert.equal(selectedAddressId(result,id(99)),id(21));
 await assert.rejects(readAllBuyerAddresses(async()=>addresses.slice(0,20)),e=>e.status===503);
});
test("edit and deletion require exact response identity and expected version",()=>{
 const a=address(1),d=addressDraft(a,id(99));
 const input=addressSaveInput({...d,text:"نشانی جدید"});
 assert.equal(input.addressId,a.id);assert.equal(input.expectedVersion,1);
 assert.equal(addressSaveInput({...d,latitude:""}),null);
 assert.ok(addressResponseMatches("addresses",input,{...a,text:"نشانی جدید",version:2}));
 assert.ok(!addressResponseMatches("addresses",input,{...a,text:"نشانی جدید",version:1}));
 assert.ok(!addressResponseMatches("addresses",input,{...a,id:id(2),text:"نشانی جدید",version:2}));
 assert.ok(addressResponseMatches("address-remove",{addressId:a.id,expectedVersion:1},a));
 assert.ok(!addressResponseMatches("address-default",{addressId:a.id,expectedVersion:1},a));
});
test("new address contract parses default, label and version; legacy rows remain readable",()=>{
 const raw={Id:id(1),CityId:id(100),Text:"نشانی",Latitude:35,Longitude:51,Label:"خانه",Version:1,IsDefault:true};
 const parsed=parseCommerce("addresses","GET",{page:2,pageSize:20,items:[raw]},2);
 assert.equal(parsed[0].version,1);assert.equal(parsed[0].isDefault,true);assert.equal(parsed[0].label,"خانه");
 assert.equal(parseCommerce("address-default","POST",raw).id,id(1));
 assert.equal(parseCommerce("address-remove","POST",raw).id,id(1));
 assert.equal(parseCommerce("address-remove","POST",{...raw,Version:-1}),null);
 const {Label,Version,IsDefault,...legacy}=raw;
 assert.equal(parseCommerce("addresses","GET",{page:1,pageSize:20,items:[legacy]})[0].text,"نشانی");
});
test("native checkout chooses address 21 and uses its comparison; no first-page bias",async()=>{
 const addresses=Array.from({length:21},(_,i)=>address(i+1));
 const compared=[];let state;
 const api={cart:async()=>({id:id(70),version:1,items:[]}),read:async path=>path==="addresses"?addresses.slice(0,20):path==="credits"?[]:{balanceRial:0},addresses:async page=>addresses.slice((page-1)*20,page*20),comparison:async addressId=>{compared.push(addressId);return[];}};
 const controller=new NativeCheckoutController(api,{},()=>id(71),value=>state=value);
 controller.start();for(let i=0;i<100&&(!state?.data||state.busy);i++)await new Promise(r=>setTimeout(r,1));
 assert.equal(state.data.addresses.length,21);assert.equal(state.addressId,id(21));assert.deepEqual(compared,[id(21)]);
 controller.choose({addressId:id(2)});for(let i=0;i<100&&state.busy;i++)await new Promise(r=>setTimeout(r,1));
 assert.equal(state.addressId,id(2));assert.deepEqual(compared,[id(21),id(2)]);
 controller.stop();
});
