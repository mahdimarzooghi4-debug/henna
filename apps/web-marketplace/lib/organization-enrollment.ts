export type EnrollmentGroup="EMPLOYEE"|"SUPPORT_RECIPIENT";
export type EnrollmentItem={id:string;displayName:string;memberGroup:EnrollmentGroup;mobileMasked:string;state:"PENDING_VERIFICATION"|"LINKED"|"REVOKED";createdAtUtc:string};
export type EnrollmentError={row:number;field:string;code:string;message:string};
export type EnrollmentPreview={organizationId:string;memberGroup:EnrollmentGroup;totalRows:number;valid:boolean;previewToken:string|null;rows:{row:number;displayName:string;mobileMasked:string}[];errors:EnrollmentError[]};
type RecordValue=Record<string,unknown>;
const obj=(x:unknown):RecordValue|null=>x&&typeof x==="object"&&!Array.isArray(x)?x as RecordValue:null;
const id=(x:unknown):x is string=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(x);
const text=(x:unknown,max:number):x is string=>typeof x==="string"&&x.length>0&&x.length<=max&&!/[\x00-\x1f\x7f]/.test(x);
export const enrollmentGroup=(x:unknown):x is EnrollmentGroup=>x==="EMPLOYEE"||x==="SUPPORT_RECIPIENT";
const phone=(x:unknown):x is string=>typeof x==="string"&&/^09[0-9]••••[0-9]{4}$/.test(x);
export function parseEnrollmentErrors(raw:unknown):EnrollmentError[]|null{
 if(!Array.isArray(raw)||raw.length>1000)return null;
 const result:EnrollmentError[]=[];
 for(const rawItem of raw){const item=obj(rawItem);if(!item||!Number.isSafeInteger(item.row)||Number(item.row)<0||!text(item.field,100)||!text(item.code,100)||!text(item.message,500))return null;result.push({row:Number(item.row),field:item.field,code:item.code,message:item.message});}
 return result;
}
export function parseEnrollmentItems(raw:unknown,limit=20):EnrollmentItem[]|null{
 if(!Array.isArray(raw)||raw.length>limit)return null;
 const result:EnrollmentItem[]=[];const seen=new Set<string>();
 for(const rawItem of raw){const i=obj(rawItem);if(!i||!id(i.id)||seen.has(i.id)||!text(i.displayName,120)||!enrollmentGroup(i.memberGroup)||!phone(i.mobileMasked)||(i.state!=="PENDING_VERIFICATION"&&i.state!=="LINKED"&&i.state!=="REVOKED")||!text(i.createdAtUtc,50)||!Number.isFinite(Date.parse(i.createdAtUtc)))return null;seen.add(i.id);result.push({id:i.id,displayName:i.displayName,memberGroup:i.memberGroup,mobileMasked:i.mobileMasked,state:i.state,createdAtUtc:i.createdAtUtc});}
 return result;
}
export function parseEnrollmentPreview(raw:unknown,organizationId:string):EnrollmentPreview|null{
 const i=obj(raw);if(!i||i.organizationId!==organizationId||!enrollmentGroup(i.memberGroup)||!Number.isInteger(i.totalRows)||Number(i.totalRows)<1||Number(i.totalRows)>500||typeof i.valid!=="boolean"||!Array.isArray(i.rows)||i.rows.length>Number(i.totalRows))return null;
 const errors=parseEnrollmentErrors(i.errors);if(!errors)return null;
 if(i.valid?errors.length>0||typeof i.previewToken!=="string"||!/^([a-f0-9]{64})$/.test(i.previewToken)||i.rows.length!==i.totalRows:errors.length===0||i.previewToken!==null)return null;
 const rows:EnrollmentPreview["rows"]=[];const seen=new Set<number>();
 for(const r of i.rows){const x=obj(r);if(!x||!Number.isSafeInteger(x.row)||Number(x.row)<1||seen.has(Number(x.row))||!text(x.displayName,120)||!phone(x.mobileMasked))return null;seen.add(Number(x.row));rows.push({row:Number(x.row),displayName:x.displayName,mobileMasked:x.mobileMasked});}
 return {organizationId,memberGroup:i.memberGroup,totalRows:Number(i.totalRows),valid:i.valid,previewToken:i.previewToken as string|null,rows,errors};
}

export const enrollmentPersianDigits=(text:string)=>text.replace(/[0-9]/g,d=>"۰۱۲۳۴۵۶۷۸۹"[Number(d)]);
export const enrollmentAsciiDigits=(text:string)=>text.replace(/[۰-۹٠-٩]/g,d=>String(d.charCodeAt(0)-(d>="۰"?0x6f0:0x660)));
