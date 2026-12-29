export const sellerMoney=(rial:number)=>new Intl.NumberFormat("fa-IR").format(rial%10===0?rial/10:rial)+(rial%10===0?" تومان":" ریال");
export const sellerPriceUnit=(currentRial?:number)=>currentRial!==undefined&&currentRial%10!==0?"ریال":"تومان";
export const sellerPriceText=(currentRial:number)=>String(sellerPriceUnit(currentRial)==="ریال"?currentRial:currentRial/10);
export function sellerPriceRial(value:string,currentRial?:number):number|null{
 const normalized=value.trim().replace(/[۰-۹٠-٩]/g,d=>String(d.charCodeAt(0)-(d>="۰"?0x6f0:0x660)));
 if(!/^\d+$/.test(normalized)&&!/^\d{1,3}(?:[٬,]\d{3})+$/.test(normalized))return null;
 const n=Number(normalized.replace(/[٬,]/g,"")),rial=n*(sellerPriceUnit(currentRial)==="ریال"?1:10);
 return Number.isSafeInteger(rial)&&rial>0?rial:null;
}
