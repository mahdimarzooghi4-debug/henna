import {BuyerCommerceError,commerceId,buyerAddressPoint,type BuyerAddress} from "./contracts.ts";

export async function readAllBuyerAddresses(load:(page:number)=>Promise<BuyerAddress[]>):Promise<BuyerAddress[]> {
 const result:BuyerAddress[]=[],seen=new Set<string>();
 for(let page=1;page<=10_000;page++){
  const addresses=await load(page);
  if(!Array.isArray(addresses)||addresses.length>20)throw new BuyerCommerceError(503);
  for(const a of addresses){
   if(!commerceId(a.id)||seen.has(a.id.toLowerCase()))throw new BuyerCommerceError(503);
   seen.add(a.id.toLowerCase());result.push(a);
  }
  if(addresses.length<20)return result.sort((a,b)=>Number(b.isDefault===true)-Number(a.isDefault===true));
 }
 throw new BuyerCommerceError(503); // Never silently truncate a customer's address list.
}
export function selectedAddressId(addresses:BuyerAddress[],previous=""){
 return addresses.find(a=>a.id===previous)?.id??addresses.find(a=>a.isDefault)?.id??addresses[0]?.id??"";
}
export const addressTitle=(a:BuyerAddress)=>[a.label,a.text,a.isDefault?"پیش‌فرض":null].filter(Boolean).join(" · ");
export type AddressDraft={addressId:string;cityId:string;text:string;label:string;latitude:string;longitude:string;expectedVersion:number};
export function addressDraft(address:BuyerAddress|null,id:string):AddressDraft {
 return {addressId:address?.id??id,cityId:address?.cityId??"",text:address?.text??"",label:address?.label??"",latitude:address?String(address.latitude):"",longitude:address?String(address.longitude):"",expectedVersion:address?.version??0};
}
export function addressSaveInput(draft:AddressDraft){
 const point=buyerAddressPoint(draft.latitude,draft.longitude);
 if(!commerceId(draft.addressId)||!commerceId(draft.cityId)||!draft.text.trim()||draft.text.trim().length>1000||draft.label.trim().length>80||!point||!Number.isInteger(draft.expectedVersion)||draft.expectedVersion<0||draft.expectedVersion>=2147483647)return null;
 return {addressId:draft.addressId,cityId:draft.cityId,text:draft.text.trim(),label:draft.label.trim(),latitude:point.latitude,longitude:point.longitude,expectedVersion:draft.expectedVersion};
}
export type SavedAddressPath="addresses"|"address-default"|"address-remove";
export function addressResponseMatches(path:SavedAddressPath,body:Record<string,unknown>,result:BuyerAddress):boolean{
 if(result.id!==body.addressId)return false;
 if(path==="address-default")return result.isDefault===true&&result.version===body.expectedVersion;
 if(path==="address-remove")return result.version===body.expectedVersion;
 return result.cityId===body.cityId&&result.text===body.text&&result.latitude===body.latitude&&result.longitude===body.longitude&&
   (result.label??"")===(body.label??"")&&result.version===Number(body.expectedVersion)+1;
}
