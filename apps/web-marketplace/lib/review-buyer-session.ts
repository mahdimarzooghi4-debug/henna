export type ReviewBuyer={name:string;phone:string};
export const REVIEW_BUYER_EVENT="henna:review-buyer-changed";
const key="henna:review-buyer:v1", related=["henna:preview-company:v1","henna:review-addresses:v1","henna:figma-preview-order:v1","henna:review-order-history:v1"];
export const reviewAccount="/buyer/account?mode=preview";
export function reviewReturnTo(value:unknown):string{
 return typeof value==="string"&&["compare","review","checkout","account","profile","orders","addresses","tracking","success","invoice"].some(p=>value===`/buyer/${p}?mode=preview`)?value:reviewAccount;
}
export function readReviewBuyer():ReviewBuyer|null{
 try{const x=JSON.parse(sessionStorage.getItem(key)??"null");return x&&typeof x.name==="string"&&x.name.trim()&&x.name.length<=100&&/^09\d{9}$/.test(x.phone)?x:null;}catch{return null;}
}
export function startReviewBuyer(phone:string):boolean{
 if(!/^09\d{9}$/.test(phone))return false;
 try{if(readReviewBuyer()?.phone!==phone){for(const k of related)sessionStorage.removeItem(k);sessionStorage.setItem(key,JSON.stringify({name:"کاربر نمونه",phone}));}window.dispatchEvent(new Event(REVIEW_BUYER_EVENT));return true;}catch{return false;}
}
export function saveReviewBuyerName(name:string):boolean{
 const buyer=readReviewBuyer();name=name.trim();if(!buyer||!name||name.length>100)return false;
 try{sessionStorage.setItem(key,JSON.stringify({...buyer,name}));window.dispatchEvent(new Event(REVIEW_BUYER_EVENT));return true;}catch{return false;}
}
export function endReviewBuyer(){try{sessionStorage.removeItem(key);for(const k of related)sessionStorage.removeItem(k);}catch{}window.dispatchEvent(new Event(REVIEW_BUYER_EVENT));}
export type ReviewAddress={id:string;label:string;address:string;recipient:string;phone:string;isDefault?:boolean;latitude?:number;longitude?:number};
export const REVIEW_ADDRESS_EVENT="henna:review-addresses-changed";
export function validReviewAddressPoint(value:unknown):value is {latitude:number;longitude:number}{
 if(!value||typeof value!=="object")return false;
 const point=value as {latitude?:unknown;longitude?:unknown};
 return typeof point.latitude==="number"&&Number.isFinite(point.latitude)&&Math.abs(point.latitude)<=85.05112878&&
   typeof point.longitude==="number"&&Number.isFinite(point.longitude)&&Math.abs(point.longitude)<=180;
}
function isReviewAddress(a:unknown):a is ReviewAddress {
 if(!a||typeof a!=="object")return false;
 const x=a as Partial<ReviewAddress>;
 return typeof x.id==="string"&&!!x.id&&typeof x.label==="string"&&!!x.label.trim()&&x.label.length<=100&&
 typeof x.address==="string"&&!!x.address.trim()&&x.address.length<=500&&typeof x.recipient==="string"&&
 !!x.recipient.trim()&&x.recipient.length<=100&&typeof x.phone==="string"&&/^09\d{9}$/.test(x.phone)&&
 (x.isDefault===undefined||typeof x.isDefault==="boolean")&&
 ((x.latitude===undefined&&x.longitude===undefined)||validReviewAddressPoint(x));
}
/** Migrate older review-session records: first valid saved address is the default
 * unless a unique explicit default exists. No production account data involved. */
export function normalizeReviewAddresses(addresses:ReviewAddress[]):ReviewAddress[]{
 const seen=new Set<string>(),values=addresses.filter(a=>isReviewAddress(a)&&!seen.has(a.id)&&!!seen.add(a.id)).slice(0,20);
 const defaultId=values.find(a=>a.isDefault)?.id??values[0]?.id;
 return values.map(a=>({...a,isDefault:a.id===defaultId}));
}
export function selectedReviewAddress(addresses:ReviewAddress[],previousId?:string):ReviewAddress|null{
 return addresses.find(a=>a.id===previousId)??addresses.find(a=>a.isDefault)??addresses[0]??null;
}
export function readReviewAddresses():ReviewAddress[]{
 if(!readReviewBuyer())return [];
 try{const x=JSON.parse(sessionStorage.getItem(related[1])??"[]");return Array.isArray(x)?normalizeReviewAddresses(x):[];}catch{return [];}
}
export function saveReviewAddresses(addresses:ReviewAddress[]):boolean{
 if(!readReviewBuyer()||addresses.length>20||!addresses.every(isReviewAddress)||
 new Set(addresses.map(a=>a.id)).size!==addresses.length)return false;
 try{sessionStorage.setItem(related[1],JSON.stringify(normalizeReviewAddresses(addresses)));window.dispatchEvent(new Event(REVIEW_ADDRESS_EVENT));return true;}catch{return false;}
}