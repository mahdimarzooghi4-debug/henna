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
export type ReviewAddress={id:string;label:string;address:string;recipient:string;phone:string};
export function readReviewAddresses():ReviewAddress[]{
 if(!readReviewBuyer())return [];
 try{const x=JSON.parse(sessionStorage.getItem(related[1])??"[]");if(!Array.isArray(x))return [];return x.filter(a=>a&&typeof a.id==="string"&&typeof a.label==="string"&&typeof a.address==="string"&&typeof a.recipient==="string"&&typeof a.phone==="string");}catch{return [];}
}
export function saveReviewAddresses(addresses:ReviewAddress[]):boolean{
 if(!readReviewBuyer()||addresses.length>20)return false;
 try{sessionStorage.setItem(related[1],JSON.stringify(addresses));return true;}catch{return false;}
}