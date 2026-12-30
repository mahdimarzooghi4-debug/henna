import {row,uuid,exact} from "./workforce-contract";
import {parseAdminOrderRow} from "./admin-order-directory";
import {parseOrgTicket} from "./organization-support";
export const ticketStates={NEW:"جدید",IN_PROGRESS:"در حال رسیدگی",WAITING:"منتظر پاسخ",RESOLVED:"بسته‌شده"} as const;
export const ticketOrigins={BUYER:"خریدار",SELLER:"فروشنده",ORGANIZATION:"سازمان",UNKNOWN:"نوع ثبت نشده"} as const;
export const incidentTypes={MISSING_ITEM:"کسری کالا",DAMAGED_ITEM:"آسیب کالا",EXPIRED_ITEM:"تاریخ‌گذشته",COUNTERFEIT_ITEM:"کالای تقلبی"} as const;
export const incidentStates={UNDER_REVIEW:"در انتظار بررسی",REJECTED:"ردشده",AWAITING_REPLACEMENT:"در انتظار جایگزینی",AWAITING_RETURN:"در انتظار مرجوعی",RESOLVED:"حل‌شده",COLLECTED:"جمع‌آوری‌شده",CUSTOMER_UNAVAILABLE_VERIFIED:"عدم حضور تأیید شده"} as const;
export type TicketRow={ticketId:string;ticketReference:string;origin:keyof typeof ticketOrigins;organizationId:string|null;userName:string|null;subject:string;state:keyof typeof ticketStates;createdAtUtc:string;lastReplyAtUtc:string|null;orderId:string|null;orderReference:string|null;messageCount:number;catalogRequest:boolean};
export type IncidentRow={incidentId:string;orderId:string;orderReference:string;sellerName:string|null;type:keyof typeof incidentTypes;state:keyof typeof incidentStates;productName:string|null;quantity:number;relatedRial:number;refundRial:number;reportedAtUtc:string;returnDueAtUtc:string|null;firstContactAtUtc:string|null;doorVisitAtUtc:string|null;collectedAtUtc:string|null;replacementOfferedAtUtc:string|null;replacementConfirmedAtUtc:string|null;penaltyApplied:boolean;evidenceId:string|null};
export type Page<T>={page:number;pageSize:20;items:T[]};
export type TicketPage=Page<TicketRow>&{summary:{new:number;inProgress:number;waiting:number;resolved:number}};
const str=(x:unknown,max:number):x is string=>typeof x==="string"&&x.trim().length>0&&x.length<=max&&!/[\u0000-\u001f\u007f]/.test(x);
const nstr=(x:unknown,max:number)=>x===null||str(x,max);
const date=(x:unknown)=>str(x,64)&&Number.isFinite(Date.parse(x));
const ndate=(x:unknown)=>x===null||date(x);
const num=(x:unknown,min=0,max=Number.MAX_SAFE_INTEGER):x is number=>typeof x==="number"&&Number.isSafeInteger(x)&&x>=min&&x<=max;
const has=(o:object,k:unknown)=>typeof k==="string"&&Object.prototype.hasOwnProperty.call(o,k);
const ref=(id:unknown,x:unknown)=>uuid(id)&&typeof x==="string"&&x===id.slice(0,8).toUpperCase();
export const parseTicketRow=(v:unknown):TicketRow|null=>{
 const r=row(v);if(!r||!ref(r.ticketId,r.ticketReference)||!has(ticketOrigins,r.origin)||!has(ticketStates,r.state)||!nstr(r.userName,500)||!str(r.subject,120)||!date(r.createdAtUtc)||!ndate(r.lastReplyAtUtc)||!num(r.messageCount,1,2147483647)||typeof r.catalogRequest!=="boolean")return null;
 if(r.origin==="ORGANIZATION"?(!uuid(r.organizationId)||r.orderId!==null||r.catalogRequest):(r.organizationId!==null))return null;
 if(r.orderId===null?r.orderReference!==null:r.origin!=="BUYER"||!ref(r.orderId,r.orderReference))return null;
 if(r.catalogRequest&&r.origin!=="SELLER")return null;
 return r as TicketRow;
};
export const parseIncidentRow=(v:unknown):IncidentRow|null=>{
 const r=row(v);return r&&uuid(r.incidentId)&&ref(r.orderId,r.orderReference)&&nstr(r.sellerName,500)&&nstr(r.productName,500)&&has(incidentTypes,r.type)&&has(incidentStates,r.state)&&num(r.quantity,1)&&num(r.relatedRial,1)&&num(r.refundRial)&&Number(r.refundRial)<=Number(r.relatedRial)&&date(r.reportedAtUtc)&&["returnDueAtUtc","firstContactAtUtc","doorVisitAtUtc","collectedAtUtc","replacementOfferedAtUtc","replacementConfirmedAtUtc"].every(k=>ndate(r[k]))&&typeof r.penaltyApplied==="boolean"&&(r.evidenceId===null||uuid(r.evidenceId))?r as IncidentRow:null;
};
export function parseSupportPage<T>(v:unknown,page:number,fn:(x:unknown)=>T|null):Page<T>|null{const r=row(v);if(!r||r.page!==page||r.pageSize!==20||!Array.isArray(r.items)||r.items.length>20)return null;const items=r.items.map(fn);return items.every((x):x is T=>x!==null)?{page,pageSize:20,items}:null;}
export function parseTicketPage(v:unknown,page:number):TicketPage|null{const p=parseSupportPage(v,page,parseTicketRow),s=row(row(v)?.summary);return p&&s&&["new","inProgress","waiting","resolved"].every(k=>num(s[k]))&&new Set(p.items.map(t=>t.ticketId)).size===p.items.length?{...p,summary:s as TicketPage["summary"]}:null;}
export function parseIncidentPage(v:unknown,page:number){const p=parseSupportPage(v,page,parseIncidentRow);return p&&new Set(p.items.map(t=>t.incidentId)).size===p.items.length?p:null;}
export function parseOrderPage(v:unknown,page:number){const p=parseSupportPage(v,page,parseAdminOrderRow);return p&&new Set(p.items.map(t=>t.orderId)).size===p.items.length?p:null;}
export const supportActions=["REPLY_TICKET","REPLY_ORGANIZATION_TICKET","DECIDE_INCIDENT","VERIFY_UNAVAILABILITY","ASSESS_RETURN_SLA","SUPPORT_CONFIRM_QUALITY_REPLACEMENT","RESOLVE_QUALITY_FAILURE"] as const;
export type SupportAction=typeof supportActions[number];
export function supportCommand(action:string,raw:unknown){const r=row(raw);if(!r)return false;const reason=str(r.reason,1000);
 if(action==="ASSESS_RETURN_SLA")return exact(r,[]);
 if(action==="REPLY_TICKET"){const common=["ticketId","reply","expectedMessageCount","outcomeConfirmed"];return uuid(r.ticketId)&&str(r.reply,2000)&&num(r.expectedMessageCount,1,2147483647)&&typeof r.outcomeConfirmed==="boolean"&&(exact(r,common)||exact(r,[...common,"confirmNondelivery","evidenceReference"])&&r.confirmNondelivery===true&&r.outcomeConfirmed===true&&typeof r.evidenceReference==="string"&&/^[A-Za-z0-9._:-]{1,120}$/.test(r.evidenceReference));}
 if(action==="REPLY_ORGANIZATION_TICKET")return exact(r,["organizationId","ticketId","expectedMessageCount","message","resolve"])&&uuid(r.organizationId)&&uuid(r.ticketId)&&num(r.expectedMessageCount,1,10000)&&str(r.message,2000)&&typeof r.resolve==="boolean";
 if(action==="DECIDE_INCIDENT")return exact(r,["incidentId","reason","decision"])&&uuid(r.incidentId)&&reason&&["APPROVE","REJECT"].includes(String(r.decision));
 return ["VERIFY_UNAVAILABILITY","SUPPORT_CONFIRM_QUALITY_REPLACEMENT","RESOLVE_QUALITY_FAILURE"].includes(action)&&exact(r,["incidentId","reason"])&&uuid(r.incidentId)&&reason;
}
export function supportResult(action:string,input:unknown,result:unknown){const x=row(input),r=row(result);if(!x||!r)return null;
 if(action==="ASSESS_RETURN_SLA")return num(r.assessed)?{assessed:r.assessed}:null;
 if(action==="REPLY_TICKET")return r.Id===x.ticketId&&r.Reply===x.reply&&r.State===(x.outcomeConfirmed?"RESOLVED":"ANSWERED")&&r.ThreadMessageCount===Number(x.expectedMessageCount)+1&&(x.confirmNondelivery!==true||r.Resolution==="NONDELIVERY_CONFIRMED")?{ticketId:r.Id,state:r.State}:null;
 if(action==="REPLY_ORGANIZATION_TICKET"){const t=parseOrgTicket(r,String(x.organizationId),String(x.ticketId));return t&&t.messageCount===Number(x.expectedMessageCount)+1&&t.state===(x.resolve?"RESOLVED":"ANSWERED")?{ticketId:t.id,state:t.state}:null;}
 const i=action==="DECIDE_INCIDENT"||action==="VERIFY_UNAVAILABILITY"?row(r.incident):r;
 const states=action==="DECIDE_INCIDENT"?(x.decision==="REJECT"?["REJECTED"]:["AWAITING_REPLACEMENT","AWAITING_RETURN","RESOLVED"]):action==="VERIFY_UNAVAILABILITY"?["CUSTOMER_UNAVAILABLE_VERIFIED"]:["RESOLVED","COLLECTED"];
 return i&&i.Id===x.incidentId&&states.includes(String(i.State))&&num(i.RefundRial)?{incidentId:i.Id,state:i.State,refundRial:i.RefundRial}:null;
}
export const normalizeRef=(s:string)=>s.replace(/[۰-۹٠-٩]/g,c=>String(c.charCodeAt(0)-(c.charCodeAt(0)>=1776?1776:1632))).replace(/-/g,"").toUpperCase();
