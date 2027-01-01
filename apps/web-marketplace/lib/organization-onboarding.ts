import {row,uuid} from "./workforce-contract";
export const onboardingStates=["DRAFT","SUBMITTED","CORRECTION","APPROVED","REJECTED"] as const;
export type OnboardingState=typeof onboardingStates[number];
export const onboardingLabels:Record<OnboardingState,string>={DRAFT:"در حال تکمیل",SUBMITTED:"در انتظار بررسی مدارک",CORRECTION:"نیازمند اصلاح",APPROVED:"تأیید نهایی",REJECTED:"رد پرونده"};
export const documentKinds=["REGISTRATION","REPRESENTATIVE","ADDITIONAL"] as const;
export type DocumentKind=typeof documentKinds[number];
export const documentLabels:Record<DocumentKind,string>={REGISTRATION:"مدرک ثبت یا مجوز فعالیت",REPRESENTATIVE:"معرفی‌نامه نماینده",ADDITIONAL:"مدرک تکمیلی در صورت درخواست"};
export const documentStates=["MISSING","PENDING","APPROVED","CORRECTION"] as const;
export type DocumentState=typeof documentStates[number];
export const documentStateLabels:Record<DocumentState,string>={MISSING:"بارگذاری نشده",PENDING:"در انتظار بررسی",APPROVED:"تأییدشده",CORRECTION:"نیازمند اصلاح"};
export type OnboardingDocument={kind:DocumentKind;fileId:string|null;state:DocumentState;uploadedAtUtc:string|null;note:string|null};
export type OnboardingMessage={id:string;sender:"REPRESENTATIVE"|"HANA";message:string;createdAtUtc:string};
export type OnboardingCase={onboardingId:string;leadId:string;organizationName:string;cooperationType:"SUPPORTIVE"|"COMMERCIAL"|"BOTH";representativeName:string;representativeMobileMasked:string;state:OnboardingState;version:number;createdAtUtc:string;updatedAtUtc:string;nationalIdentifier:string|null;nationalIdentifierRegistered:boolean;contactDetails:string;documents:OnboardingDocument[];additionalRequired:boolean;reviewNote:string|null;organizationId:string|null;messages:OnboardingMessage[]};
export type OnboardingPage={accountId:string;items:OnboardingCase[];page:number;pageSize:20};
export type OnboardingReceipt={onboardingId:string;state:OnboardingState;version:number;organizationId:string|null};
const version=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=1&&v<=2147483647;
const isText=(v:unknown,max:number,empty=false):v is string=>typeof v==="string"&&v.length<=max&&(empty||v.trim().length>0)&&!/[\u0000-\u001f\u007f]/.test(v);
const nullable=(v:unknown,max:number):v is string|null=>v===null||isText(v,max);
const date=(v:unknown):v is string=>typeof v==="string"&&v.length<=40&&Number.isFinite(Date.parse(v))&&/T/.test(v);
const member=<T extends readonly string[]>(list:T,v:unknown):v is T[number]=>typeof v==="string"&&list.includes(v);
const exact=(x:Record<string,unknown>,keys:string[])=>Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
export function parseOnboardingReceipt(value:unknown):OnboardingReceipt|null{
 const x=row(value);if(!x||!uuid(x.onboardingId)||!member(onboardingStates,x.state)||!version(x.version)||!(x.organizationId===null||uuid(x.organizationId))||(x.state==="APPROVED")!==(x.organizationId!==null))return null;
 return {onboardingId:x.onboardingId,state:x.state,version:x.version,organizationId:x.organizationId};
}
function parseDocument(value:unknown):OnboardingDocument|null{
 const x=row(value);if(!x||!member(documentKinds,x.kind)||!member(documentStates,x.state)||!(x.fileId===null||uuid(x.fileId))||!(x.uploadedAtUtc===null||date(x.uploadedAtUtc))||!nullable(x.note,1000)||(x.state==="MISSING")!==(x.fileId===null)||(x.fileId===null)!==(x.uploadedAtUtc===null))return null;
 return {kind:x.kind,fileId:x.fileId,state:x.state,uploadedAtUtc:x.uploadedAtUtc,note:x.note};
}
export function parseOnboardingCase(value:unknown,reviewer:boolean):OnboardingCase|null{
 const x=row(value),receipt=parseOnboardingReceipt(value);if(!x||!receipt||!uuid(x.leadId)||!isText(x.organizationName,200)||!isText(x.representativeName,120)||typeof x.representativeMobileMasked!=="string"||!/^\d{3}••••\d{4}$/.test(x.representativeMobileMasked)||!(x.cooperationType==="SUPPORTIVE"||x.cooperationType==="COMMERCIAL"||x.cooperationType==="BOTH")||!date(x.createdAtUtc)||!date(x.updatedAtUtc)||!nullable(x.nationalIdentifier,11)||x.nationalIdentifier!==null&&!/^\d{11}$/.test(x.nationalIdentifier)||reviewer&&x.nationalIdentifier!==null||typeof x.nationalIdentifierRegistered!=="boolean"||!reviewer&&x.nationalIdentifierRegistered!==(x.nationalIdentifier!==null)||!isText(x.contactDetails,1000,true)||typeof x.additionalRequired!=="boolean"||!nullable(x.reviewNote,1000)||!Array.isArray(x.documents)||x.documents.length!==3||!Array.isArray(x.messages)||x.messages.length>100)return null;
 const docs=x.documents.map(parseDocument);if(docs.some(d=>!d)||new Set(docs.map(d=>d?.kind)).size!==3)return null;
 const messages:OnboardingMessage[]=[];for(const v of x.messages){const m=row(v);if(!m||!uuid(m.id)||!(m.sender==="REPRESENTATIVE"||m.sender==="HANA")||!isText(m.message,2000)||!date(m.createdAtUtc))return null;messages.push({id:m.id,sender:m.sender,message:m.message,createdAtUtc:m.createdAtUtc});}
 if(new Set(messages.map(m=>m.id)).size!==messages.length)return null;
 return {...receipt,leadId:x.leadId,organizationName:x.organizationName,representativeName:x.representativeName,representativeMobileMasked:x.representativeMobileMasked,cooperationType:x.cooperationType,createdAtUtc:x.createdAtUtc,updatedAtUtc:x.updatedAtUtc,nationalIdentifier:x.nationalIdentifier,nationalIdentifierRegistered:x.nationalIdentifierRegistered,contactDetails:x.contactDetails,documents:docs as OnboardingDocument[],additionalRequired:x.additionalRequired,reviewNote:x.reviewNote,messages};
}
export function parseOnboardingPage(value:unknown,reviewer:boolean,page:number):OnboardingPage|null{
 const x=row(value);if(!x||!uuid(x.accountId)||x.page!==page||x.pageSize!==20||!Array.isArray(x.items)||x.items.length>20)return null;
 const items=x.items.map(v=>parseOnboardingCase(v,reviewer));if(items.some(v=>!v)||new Set(items.map(v=>v?.onboardingId)).size!==items.length)return null;
 return {accountId:x.accountId,items:items as OnboardingCase[],page,pageSize:20};
}
export type OnboardingAction="details"|"upload"|"submit"|"decide"|"message";
export function onboardingPayload(action:OnboardingAction,reviewer:boolean,value:unknown):Record<string,unknown>|null{
 const x=row(value);if(!x||!uuid(x.onboardingId)||!version(x.expectedVersion)||x.expectedVersion===2147483647)return null;
 const base=["onboardingId","expectedVersion"];
 if(action==="details"&&!reviewer&&exact(x,[...base,"organizationName","representativeName","nationalIdentifier","contactDetails"])&&isText(x.organizationName,200)&&isText(x.representativeName,120)&&isText(x.contactDetails,1000,true)&&(x.nationalIdentifier===null||typeof x.nationalIdentifier==="string"&&/^\d{11}$/.test(x.nationalIdentifier)))return x;
 if(action==="upload"&&!reviewer&&exact(x,[...base,"kind","contentType","contentBase64"])&&member(documentKinds,x.kind)&&["application/pdf","image/jpeg","image/png"].includes(String(x.contentType))&&typeof x.contentBase64==="string"&&x.contentBase64.length>=16&&x.contentBase64.length<=2800000&&/^[A-Za-z0-9+/]+={0,2}$/.test(x.contentBase64))return x;
 if(action==="submit"&&!reviewer&&exact(x,base))return x;
 if(action==="message"&&exact(x,[...base,"message"])&&isText(x.message,2000))return x;
 if(action==="decide"&&reviewer&&exact(x,[...base,"decision","note","additionalRequired","documentDecisions"])&&["APPROVE","CORRECTION","REJECT"].includes(String(x.decision))&&isText(x.note,1000)&&typeof x.additionalRequired==="boolean"&&Array.isArray(x.documentDecisions)&&x.documentDecisions.length<=3){
  const kinds=new Set();for(const v of x.documentDecisions){const r=row(v);if(!r||!exact(r,["kind","fileId","decision","note"])||!member(documentKinds,r.kind)||kinds.has(r.kind)||!uuid(r.fileId)||!["APPROVE","CORRECTION"].includes(String(r.decision))||!isText(r.note,1000))return null;kinds.add(r.kind);}
  return x;
 }
 return null;
}
export const persianDigits=(v:string)=>v.replace(/\d/g,n=>"۰۱۲۳۴۵۶۷۸۹"[Number(n)]);
export const latinDigits=(v:string)=>v.replace(/[۰-۹٠-٩]/g,n=>String(n.charCodeAt(0)-(n.charCodeAt(0)>=1776?1776:1632)));
export const onboardingDate=(v:string)=>new Intl.DateTimeFormat("fa-IR",{dateStyle:"medium",timeZone:"Asia/Tehran"}).format(new Date(v));
