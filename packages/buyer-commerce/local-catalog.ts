import { commerceId } from "./contracts.ts";

export type LocalCatalogQuery = {
 addressId:string; categoryId?:string|null; search?:string;
 minRial?:number;maxRial?:number;inStock?:boolean;
 sort?:"name"|"cheapest"|"expensive";page?:number;
};
export type LocalCatalogItem={id:string;categoryId:string;name:string;kind:"GOOD";description:string|null;imageUrl:string|null;priceRial:number;inStock:boolean};
export type LocalCatalogPage={addressId:string;page:number;pageSize:20;total:number;discountAvailable:false;items:LocalCatalogItem[]};
const int=(x:unknown,min:number,max=Number.MAX_SAFE_INTEGER):x is number=>typeof x==="number"&&Number.isSafeInteger(x)&&x>=min&&x<=max;
export function localCatalogQuery(q:LocalCatalogQuery):string|null {
 if(!commerceId(q.addressId)||(q.categoryId!=null&&!commerceId(q.categoryId))||
    (q.search!==undefined&&(typeof q.search!=="string"||q.search.trim().length>80||/[\u0000-\u001f\u007f]/.test(q.search)))||
    (q.minRial!==undefined&&!int(q.minRial,0))||(q.maxRial!==undefined&&!int(q.maxRial,0))||
    (q.minRial!==undefined&&q.maxRial!==undefined&&q.minRial>q.maxRial)||
    (q.inStock!==undefined&&typeof q.inStock!=="boolean")||
    (q.sort!==undefined&&!["name","cheapest","expensive"].includes(q.sort))||
    (q.page!==undefined&&!int(q.page,1,10000)))return null;
 const p=new URLSearchParams({addressId:q.addressId,page:String(q.page??1)});
 if(q.categoryId)p.set("categoryId",q.categoryId);
 if(q.search?.trim())p.set("search",q.search.trim());
 if(q.minRial!==undefined)p.set("minRial",String(q.minRial));
 if(q.maxRial!==undefined)p.set("maxRial",String(q.maxRial));
 if(q.inStock)p.set("inStock","true");
 if(q.sort)p.set("sort",q.sort);
 return p.toString();
}
export function localCatalogQueryFromParams(p:URLSearchParams):LocalCatalogQuery|null {
 const allowed=["addressId","categoryId","search","minRial","maxRial","inStock","sort","page"];
 for(const k of p.keys())if(!allowed.includes(k)||p.getAll(k).length!==1)return null;
 const number=(k:string)=>p.has(k)?/^\d+$/.test(p.get(k)!)?Number(p.get(k)):NaN:undefined;
 if(p.has("inStock")&&!["true","false"].includes(p.get("inStock")!))return null;
 const q:LocalCatalogQuery={addressId:p.get("addressId")??"",categoryId:p.get("categoryId"),
  search:p.get("search")??undefined,minRial:number("minRial"),maxRial:number("maxRial"),inStock:p.get("inStock")==="true",
  sort:(p.get("sort")??undefined) as LocalCatalogQuery["sort"],page:number("page")};
 return localCatalogQuery(q)===null?null:q;
}
export function parseLocalCatalog(raw:unknown,q:LocalCatalogQuery):LocalCatalogPage|null{
 if(localCatalogQuery(q)===null||!raw||typeof raw!=="object")return null;
 const r=raw as Record<string,unknown>,page=q.page??1;
 if(r.addressId!==q.addressId||r.page!==page||r.pageSize!==20||!int(r.total,0,20000)||
    r.discountAvailable!==false||!Array.isArray(r.items)||r.items.length!==Math.min(20,Math.max(0,r.total-(page-1)*20)))return null;
 const seen=new Set<string>(),items:LocalCatalogItem[]=[];
 for(const rawItem of r.items){
  if(!rawItem||typeof rawItem!=="object")return null;
  const x=rawItem as Record<string,unknown>;
  if(!commerceId(x.id)||seen.has(x.id)||!commerceId(x.categoryId)||(q.categoryId!=null&&x.categoryId!==q.categoryId)||
     typeof x.name!=="string"||!x.name.trim()||x.name.length>200||x.kind!=="GOOD"||
     (x.description!==null&&(typeof x.description!=="string"||x.description.length>2000))||
     (x.imageUrl!==null&&(typeof x.imageUrl!=="string"||!x.imageUrl.startsWith("/api/v1/catalog/media/")||!commerceId(x.imageUrl.slice("/api/v1/catalog/media/".length))))||
     !int(x.priceRial,1)||typeof x.inStock!=="boolean"||
     (q.inStock===true&&!x.inStock)||(q.minRial!==undefined&&x.priceRial<q.minRial)||(q.maxRial!==undefined&&x.priceRial>q.maxRial))return null;
  if(items.length&&((q.sort==="cheapest"&&items.at(-1)!.priceRial>x.priceRial)||(q.sort==="expensive"&&items.at(-1)!.priceRial<x.priceRial)))return null;
  seen.add(x.id);items.push({id:x.id,categoryId:x.categoryId,name:x.name,kind:"GOOD",description:x.description as string|null,imageUrl:x.imageUrl as string|null,priceRial:x.priceRial,inStock:x.inStock});
 }
 return {addressId:q.addressId,page,pageSize:20,total:r.total,discountAvailable:false,items};
}
/** Persian/Arabic digits, never convert a blank to zero or decimals to whole amounts. */
export function localPriceRial(text:string):number|undefined|null{
 const normalized=text.trim().replace(/[۰-۹٠-٩]/g,d=>String(d.charCodeAt(0)-(d.charCodeAt(0)>=0x6f0?0x6f0:0x660))).replace(/[,٬]/g,"");
 if(!normalized)return undefined;
 if(!/^\d+$/.test(normalized))return null;
 const rial=Number(normalized)*10;return int(rial,0)?rial:null;
}
export function localPriceLabel(rial:number):string{
 return new Intl.NumberFormat("fa-IR",{maximumFractionDigits:0}).format(Math.floor(rial/10))+" تومان";
}
