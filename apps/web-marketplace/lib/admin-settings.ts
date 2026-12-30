import {row,uuid,exact} from "./workforce-contract";
export type ContentRow={contentId:string;slug:string;title:string;text:string;published:boolean;version:number;liveVersion:number|null};
export type Issuer={version:number;legalName:string|null;nationalId:string|null;registrationNumber:string|null;address:string|null;economicCode:string|null;phone:string|null;taxInformation:string|null;stampConfigured:boolean;updatedAtUtc:string|null;source:"UNCONFIGURED"|"SERVER_CONFIG"|"ADMIN"};
export type AuditRow={eventId:string;atUtc:string;actorName:string|null;role:"ADMIN"|"SUPPORT"|"OPERATIONS"|"FINANCE"|"UNKNOWN";action:string;result:"RECORDED"};
export type Page<T>={page:number;pageSize:20;items:T[]};
export type AuditPage=Page<AuditRow>&{learningAuditAvailable?:boolean};
const integer=(x:unknown,min=0):x is number=>typeof x==="number"&&Number.isSafeInteger(x)&&x>=min;
const text=(x:unknown,max:number):x is string=>typeof x==="string"&&x.trim().length>0&&x.length<=max&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(x);
const optional=(x:unknown,max:number)=>x===null||text(x,max);
const date=(x:unknown)=>text(x,64)&&Number.isFinite(Date.parse(x));
const slug=(x:unknown):x is string=>typeof x==="string"&&x.length<=100&&/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(x);
export const parseContent=(x:unknown):ContentRow|null=>{const r=row(x);return r&&uuid(r.contentId)&&slug(r.slug)&&text(r.title,200)&&text(r.text,10000)&&typeof r.published==="boolean"&&integer(r.version,1)&&(r.liveVersion===null||integer(r.liveVersion,1)&&Number(r.liveVersion)<=Number(r.version))&&(r.published===false||r.liveVersion===r.version)?r as ContentRow:null;};
export const parseIssuer=(x:unknown):Issuer|null=>{const r=row(x);return r&&integer(r.version)&&optional(r.legalName,240)&&(r.nationalId===null||typeof r.nationalId==="string"&&/^\d{11}$/.test(r.nationalId))&&optional(r.registrationNumber,40)&&optional(r.address,500)&&optional(r.economicCode,40)&&optional(r.phone,40)&&optional(r.taxInformation,500)&&typeof r.stampConfigured==="boolean"&&(r.updatedAtUtc===null||date(r.updatedAtUtc))&&["UNCONFIGURED","SERVER_CONFIG","ADMIN"].includes(String(r.source))&&(r.source!=="ADMIN"||r.version>0&&r.legalName!==null&&r.updatedAtUtc!==null)?r as Issuer:null;};
export const parseAudit=(x:unknown):AuditRow|null=>{const r=row(x);return r&&uuid(r.eventId)&&date(r.atUtc)&&optional(r.actorName,500)&&["ADMIN","SUPPORT","OPERATIONS","FINANCE","UNKNOWN"].includes(String(r.role))&&typeof r.action==="string"&&/^[A-Z_]{1,80}$/.test(r.action)&&r.result==="RECORDED"?r as AuditRow:null;};
export function parsePage<T>(x:unknown,page:number,parser:(x:unknown)=>T|null):Page<T>|null{const r=row(x);if(!r||r.page!==page||r.pageSize!==20||!Array.isArray(r.items)||r.items.length>20)return null;const items=r.items.map(parser);return items.every((x):x is T=>x!==null)?{items,page,pageSize:20}:null;}
export const settingsActions=["SAVE_CONTENT","PUBLISH_CONTENT","SAVE_INVOICE_ISSUER"] as const;
export type SettingsAction=typeof settingsActions[number];
export function settingsCommand(action:string,raw:unknown){const r=row(raw);if(!r)return false;
 if(action==="SAVE_CONTENT")return exact(r,["slug","title","text","expectedVersion"])&&slug(r.slug)&&text(r.title,200)&&text(r.text,10000)&&integer(r.expectedVersion);
 if(action==="PUBLISH_CONTENT")return exact(r,["contentId","published","expectedVersion"])&&uuid(r.contentId)&&typeof r.published==="boolean"&&integer(r.expectedVersion,1);
 if(action!=="SAVE_INVOICE_ISSUER")return false;
 return exact(r,["expectedVersion","legalName","nationalId","registrationNumber","address","economicCode","phone","taxInformation","stampAction","stampPngBase64","confirmed"])&&integer(r.expectedVersion)&&text(r.legalName,240)&&r.legalName!=="شرکت حنا (آزمایشی)"&&(r.nationalId===null||typeof r.nationalId==="string"&&/^\d{11}$/.test(r.nationalId))&&optional(r.registrationNumber,40)&&optional(r.address,500)&&optional(r.economicCode,40)&&optional(r.phone,40)&&optional(r.taxInformation,500)&&r.confirmed===true&&["KEEP","REMOVE","REPLACE"].includes(String(r.stampAction))&&(r.stampAction==="REPLACE"?typeof r.stampPngBase64==="string"&&r.stampPngBase64.length<=60000&&/^iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(r.stampPngBase64):r.stampPngBase64===null);
}
export function settingsResult(action:string,input:unknown,result:unknown){const x=row(input),r=row(result);if(!x||!r)return null;if(action==="SAVE_INVOICE_ISSUER"){const s=parseIssuer(r);return s&&s.version===Number(x.expectedVersion)+1&&s.legalName===x.legalName&&s.source==="ADMIN"&&(["nationalId","registrationNumber","address","economicCode","phone","taxInformation"] as const).every(k=>s[k]===x[k])&&(x.stampAction!=="REPLACE"||s.stampConfigured)&&(x.stampAction!=="REMOVE"||!s.stampConfigured)?s:null;}
 const c=parseContent({contentId:r.Id,slug:r.Slug,title:r.Title,text:r.Text,published:r.Published,version:r.Version,liveVersion:r.Published===true?r.Version:r.LiveVersion??null});
 return c&&c.version===Number(x.expectedVersion)+1&&(action==="SAVE_CONTENT"?c.slug===x.slug&&c.title===x.title&&c.text===x.text&&!c.published:c.contentId===x.contentId&&c.published===x.published)?c:null;
}

export function parseAuditPage(x:unknown,page:number):AuditPage|null{const d=parsePage(x,page,parseAudit),r=row(x);return d&&r&&(r.learningAuditAvailable===undefined||typeof r.learningAuditAvailable==="boolean")?{...d,...(typeof r.learningAuditAvailable==="boolean"?{learningAuditAvailable:r.learningAuditAvailable}:{})}:null;}
