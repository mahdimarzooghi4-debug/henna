import {orgId} from "./organization-support";
type Row=Record<string,unknown>;const obj=(x:unknown):Row|null=>x&&typeof x==="object"&&!Array.isArray(x)?x as Row:null;
const str=(x:unknown,max:number):x is string=>typeof x==="string"&&x.trim().length>0&&x.length<=max&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(x);
const n=(x:unknown,min=0,max=Number.MAX_SAFE_INTEGER):x is number=>typeof x==="number"&&Number.isSafeInteger(x)&&x>=min&&x<=max;
const date=(x:unknown):x is string=>str(x,50)&&Number.isFinite(Date.parse(x));
const idList=(x:unknown):x is string[]=>Array.isArray(x)&&x.length>0&&x.length<=100&&x.every(orgId)&&new Set(x).size===x.length;
const states=["DRAFT","SUBMITTED","WITHDRAWN","APPROVED_PENDING_FUNDING","REJECTED","FUNDED_RECORDED"] as const;
const allocationStates=["SUBMITTED","WITHDRAWN","REJECTED","ALLOCATED"] as const;
export type PlanKind="SUPPORTIVE"|"WELFARE";
export type FundingOrigin="HANA"|"ORGANIZATION";
export type AllocationMode="HANA_MODEL"|"ORGANIZATION_DEFINED";
function policy(kind:unknown,source:unknown,mode:unknown){return (kind==="SUPPORTIVE"||kind==="WELFARE")&&(source==="HANA"||source==="ORGANIZATION")&&(mode==="HANA_MODEL"||mode==="ORGANIZATION_DEFINED")&&(source!=="HANA"||mode==="HANA_MODEL")&&(kind!=="WELFARE"||source==="ORGANIZATION"&&mode==="ORGANIZATION_DEFINED");}
export type PlanRequest={id:string;organizationId:string;name:string;programKind:PlanKind;fundingOrigin:FundingOrigin;allocationMode:AllocationMode;requestedRial:number;durationDays:number;categoryIds:string[];state:typeof states[number];version:number;createdAtUtc:string;updatedAtUtc:string;expiresAtUtc:string|null;reviewNote:string|null;programId:string|null};
export type AllocationLine={membershipId:string;amountRial:number};
export type AllocationRequest={id:string;organizationId:string;programId:string;lines:AllocationLine[];totalRial:number;state:typeof allocationStates[number];version:number;createdAtUtc:string;updatedAtUtc:string;reviewNote:string|null};
export type CreditRequests={organizationId:string|null;page:number;pageSize:20;plans:{organizationName:string;request:PlanRequest}[];allocations:{organizationName:string;request:AllocationRequest;members:{membershipId:string;displayName:string|null;mobileMasked:string;amountRial:number}[]}[]};
export type Candidate={membershipId:string;displayName:string|null;mobileMasked:string;memberGroup:"EMPLOYEE"|"SUPPORT_RECIPIENT";eligible:boolean};
export function parsePlan(raw:unknown,org?:string):PlanRequest|null{
 const p=obj(raw);if(!p||!orgId(p.id)||!orgId(p.organizationId)||org!==undefined&&p.organizationId!==org||!str(p.name,120)||!policy(p.programKind,p.fundingOrigin,p.allocationMode)||!n(p.requestedRial,1)||!n(p.durationDays,1,365)||!idList(p.categoryIds)||!states.includes(p.state as typeof states[number])||!n(p.version,1)||!date(p.createdAtUtc)||!date(p.updatedAtUtc)||!(p.expiresAtUtc===null||date(p.expiresAtUtc))||!(p.reviewNote===null||str(p.reviewNote,1000))||!(p.programId===null||orgId(p.programId))||(p.state==="FUNDED_RECORDED")!==(p.programId!==null))return null;
 return {id:p.id,organizationId:p.organizationId,name:p.name,programKind:p.programKind as PlanKind,fundingOrigin:p.fundingOrigin as FundingOrigin,allocationMode:p.allocationMode as AllocationMode,requestedRial:p.requestedRial,durationDays:p.durationDays,categoryIds:p.categoryIds,state:p.state as PlanRequest["state"],version:p.version,createdAtUtc:p.createdAtUtc,updatedAtUtc:p.updatedAtUtc,expiresAtUtc:p.expiresAtUtc,reviewNote:p.reviewNote,programId:p.programId};
}
function lines(raw:unknown):AllocationLine[]|null{if(!Array.isArray(raw)||raw.length<1||raw.length>500)return null;const result:AllocationLine[]=[],seen=new Set<string>();let total=0;for(const value of raw){const l=obj(value);if(!l||Object.keys(l).length!==2||!orgId(l.membershipId)||!n(l.amountRial,1)||seen.has(l.membershipId))return null;seen.add(l.membershipId);total+=l.amountRial;if(!Number.isSafeInteger(total))return null;result.push({membershipId:l.membershipId,amountRial:l.amountRial});}return result;}
export function parseAllocation(raw:unknown,org?:string):AllocationRequest|null{
 const a=obj(raw),items=lines(a?.lines);if(!a||!orgId(a.id)||!orgId(a.organizationId)||org!==undefined&&a.organizationId!==org||!orgId(a.programId)||!items||!n(a.totalRial,1)||items.reduce((sum,l)=>sum+l.amountRial,0)!==a.totalRial||!allocationStates.includes(a.state as typeof allocationStates[number])||!n(a.version,1)||!date(a.createdAtUtc)||!date(a.updatedAtUtc)||!(a.reviewNote===null||str(a.reviewNote,1000)))return null;return {id:a.id,organizationId:a.organizationId,programId:a.programId,lines:items,totalRial:a.totalRial,state:a.state as AllocationRequest["state"],version:a.version,createdAtUtc:a.createdAtUtc,updatedAtUtc:a.updatedAtUtc,reviewNote:a.reviewNote};
}
export function parseCreditRequests(raw:unknown,org:string|null,page:number):CreditRequests|null{
 const d=obj(raw);if(!d||d.organizationId!==org||d.page!==page||d.pageSize!==20||!Array.isArray(d.plans)||d.plans.length>20||!Array.isArray(d.allocations)||d.allocations.length>20)return null;
 const plans:CreditRequests["plans"]=[],allocations:CreditRequests["allocations"]=[],seen=new Set<string>();
 for(const rawP of d.plans){const x=obj(rawP),p=parsePlan(x?.request,org??undefined);if(!x||!p||seen.has(p.id)||!str(x.organizationName,200))return null;seen.add(p.id);plans.push({organizationName:x.organizationName,request:p});}
 for(const rawA of d.allocations){const x=obj(rawA),a=parseAllocation(x?.request,org??undefined);if(!x||!a||seen.has(a.id)||!str(x.organizationName,200))return null;seen.add(a.id);if(!Array.isArray(x.members)||x.members.length!==a.lines.length)return null;const members:CreditRequests["allocations"][number]["members"]=[],memberIds=new Set<string>();for(const mRaw of x.members){const m=obj(mRaw);if(!m||!orgId(m.membershipId)||memberIds.has(m.membershipId)||!(m.displayName===null||str(m.displayName,120))||typeof m.mobileMasked!=="string"||!/^09[0-9]••••[0-9]{4}$/.test(m.mobileMasked)||!n(m.amountRial,1)||!a.lines.some(l=>l.membershipId===m.membershipId&&l.amountRial===m.amountRial))return null;memberIds.add(m.membershipId);members.push({membershipId:m.membershipId,displayName:m.displayName,mobileMasked:m.mobileMasked,amountRial:m.amountRial});}allocations.push({organizationName:x.organizationName,request:a,members});}
 return {organizationId:org,page,pageSize:20,plans,allocations};
}
export function parseCandidates(raw:unknown,org:string,programId:string,page:number):{organizationId:string;programId:string;page:number;pageSize:20;hasMore:boolean;items:Candidate[]}|null{
 const d=obj(raw);if(!d||d.organizationId!==org||d.programId!==programId||d.page!==page||d.pageSize!==20||typeof d.hasMore!=="boolean"||!Array.isArray(d.items)||d.items.length>20)return null;
 const items:Candidate[]=[],seen=new Set<string>();for(const rawItem of d.items){const x=obj(rawItem);if(!x||!orgId(x.membershipId)||seen.has(x.membershipId)||!(x.displayName===null||str(x.displayName,120))||typeof x.mobileMasked!=="string"||!/^09[0-9]••••[0-9]{4}$/.test(x.mobileMasked)||(x.memberGroup!=="EMPLOYEE"&&x.memberGroup!=="SUPPORT_RECIPIENT")||typeof x.eligible!=="boolean")return null;seen.add(x.membershipId);items.push({membershipId:x.membershipId,displayName:x.displayName,mobileMasked:x.mobileMasked,memberGroup:x.memberGroup,eligible:x.eligible});}
 return {organizationId:org,programId,page,pageSize:20,hasMore:d.hasMore,items};
}
export const creditActions={save:"SAVE_ORGANIZATION_PLAN",submit:"SUBMIT_ORGANIZATION_PLAN",withdraw:"WITHDRAW_ORGANIZATION_PLAN",review:"REVIEW_ORGANIZATION_PLAN",fund:"FUND_ORGANIZATION_PLAN",allocate:"SUBMIT_ORGANIZATION_ALLOCATION",withdrawAllocation:"WITHDRAW_ORGANIZATION_ALLOCATION",reviewAllocation:"REVIEW_ORGANIZATION_ALLOCATION"} as const;
export type CreditAction=keyof typeof creditActions;
export function creditRequestPayload(action:CreditAction,organizationId:string,raw:unknown):Row|null{
 const x=obj(raw);if(!x)return null;const exact=(fields:string[])=>Object.keys(x).sort().join("|")===[...fields].sort().join("|");
 if(action==="save"&&exact(["requestId","expectedVersion","name","programKind","fundingOrigin","allocationMode","requestedRial","durationDays","categoryIds"])&&(x.requestId===null||orgId(x.requestId))&&n(x.expectedVersion)&&str(x.name,120)&&policy(x.programKind,x.fundingOrigin,x.allocationMode)&&n(x.requestedRial,1)&&n(x.durationDays,1,365)&&idList(x.categoryIds))return {organizationId,...x};
 if((action==="submit"||action==="withdraw"||action==="withdrawAllocation")&&exact(["requestId","expectedVersion"])&&orgId(x.requestId)&&n(x.expectedVersion,1))return {organizationId,...x};
 if((action==="review"||action==="reviewAllocation")&&exact(["requestId","expectedVersion","approve","note"])&&orgId(x.requestId)&&n(x.expectedVersion,1)&&typeof x.approve==="boolean"&&str(x.note,1000))return {organizationId,...x};
 if(action==="fund"&&exact(["requestId","expectedVersion","fundingReference"])&&orgId(x.requestId)&&n(x.expectedVersion,1)&&str(x.fundingReference,240))return {organizationId,...x};
 if(action==="allocate"&&exact(["programId","lines"])&&orgId(x.programId)){const items=lines(x.lines);if(items)return {organizationId,programId:x.programId,lines:items};}
 return null;
}
