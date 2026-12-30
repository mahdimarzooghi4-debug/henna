import {commerceId} from "../buyer-commerce/contracts.ts";

export type SellerAvailability = {
  sellerId:string; acceptingOrders:boolean; version:number; updatedAtUtc:string|null; qualityHoldState?:"STOPPED"|"SUSPENDED"|"CLEAR"|null;
};
export type SellerAvailabilityCommand = {acceptingOrders:boolean;expectedVersion:number};

const row=(value:unknown):Record<string,unknown>|null=>value!==null&&typeof value==="object"&&!Array.isArray(value)?value as Record<string,unknown>:null;
export function parseSellerAvailabilityCommand(value:unknown):SellerAvailabilityCommand|null {
  const x=row(value);
  return x&&Object.keys(x).sort().join(",")==="acceptingOrders,expectedVersion"&&typeof x.acceptingOrders==="boolean"&&typeof x.expectedVersion==="number"&&Number.isSafeInteger(x.expectedVersion)&&x.expectedVersion>=0&&x.expectedVersion<2147483647
    ? {acceptingOrders:x.acceptingOrders,expectedVersion:x.expectedVersion}:null;
}
export function parseSellerAvailability(value:unknown):SellerAvailability|null {
  const x=row(value); if(!x)return null;
  const sellerId=x.sellerId,acceptingOrders=x.acceptingOrders,version=x.version,updatedAtUtc=x.updatedAtUtc;
  if(!commerceId(sellerId)||typeof acceptingOrders!=="boolean"||typeof version!=="number"||!Number.isSafeInteger(version)||version<0||version>2147483647||
    (version===0?(updatedAtUtc!==null||!acceptingOrders):typeof updatedAtUtc!=="string"||!Number.isFinite(Date.parse(updatedAtUtc))))return null;
  if(x.qualityHoldState!=null&&!(x.qualityHoldState==="STOPPED"||x.qualityHoldState==="SUSPENDED"||x.qualityHoldState==="CLEAR"))return null;
  return {sellerId,acceptingOrders,version,updatedAtUtc:updatedAtUtc as string|null,...(x.qualityHoldState===undefined?{}:{qualityHoldState:x.qualityHoldState as SellerAvailability["qualityHoldState"]})};
}
export function availabilityFromUpstream(value:unknown):SellerAvailability|null {
  const x=row(value);return x?parseSellerAvailability({sellerId:x.SellerId,acceptingOrders:x.AcceptingOrders,version:x.Version,updatedAtUtc:x.UpdatedAtUtc,qualityHoldState:x.QualityHoldState}):null;
}
export function ownAvailability(value:unknown,actor:string):SellerAvailability|null {
  const parsed=parseSellerAvailability(value);return parsed&&parsed.sellerId.toLowerCase()===actor.toLowerCase()?parsed:null;
}
export function availabilityAcknowledged(value:unknown,command:unknown,actor:string){
  const c=parseSellerAvailabilityCommand(command),a=ownAvailability(value,actor);
  return !!c&&!!a&&a.acceptingOrders===c.acceptingOrders&&a.version===c.expectedVersion+1;
}
