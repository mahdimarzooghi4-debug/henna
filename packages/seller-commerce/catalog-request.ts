import {commerceId} from "../buyer-commerce/contracts.ts";
export const catalogRequestBodyLimit=60000;
export const catalogRequestStoredLimit=65000;
export type SellerCatalogRequest={productId:string|null;name:string;details:string;photoBase64:string};
const clean=(v:unknown,max:number)=>typeof v==="string"&&v.length>0&&v.length<=max&&v.trim()===v&&!/[\u0000-\u001f\u007f]/.test(v);
export function catalogPhotoValid(v:unknown):v is string{
 return typeof v==="string"&&v.length<=53336&&v.length%4===0&&/^\/9j\/[A-Za-z0-9+/]*={0,2}$/.test(v)&&v.length*3/4-(v.endsWith("==")?2:v.endsWith("=")?1:0)<=40000;
}
export function validCatalogRequest(value:unknown):value is SellerCatalogRequest{
 if(!value||typeof value!=="object"||Array.isArray(value))return false;
 const v=value as Record<string,unknown>;
 return Object.keys(v).sort().join(",")==="details,name,photoBase64,productId"&&(v.productId===null||commerceId(v.productId))&&clean(v.name,120)&&clean(v.details,500)&&catalogPhotoValid(v.photoBase64);
}
export function catalogRequestAcknowledged(body:SellerCatalogRequest,result:unknown){
 if(!result||typeof result!=="object")return false;
 const v=result as Record<string,unknown>;
 return commerceId(v.id)&&commerceId(v.catalogEvidenceId)&&v.state==="OPEN"&&v.subject===(body.productId===null?"درخواست افزودن کالا":"درخواست بررسی تصویر کالا")&&
 (body.productId===null?v.catalogProductId==null:typeof v.catalogProductId==="string"&&v.catalogProductId.toLowerCase()===body.productId.toLowerCase());
}
