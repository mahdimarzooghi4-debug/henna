import {row,uuid,mobile} from "./workforce-contract";
export type OrgType="SUPPORTIVE"|"COMMERCIAL"|"BOTH"|null;
export type OrgDirectoryItem={organizationId:string;name:string;cooperationType:OrgType;managerCount:number;managers:{name:string|null;verified:boolean;mobileMasked:string|null}[];employeeCount:number;supportRecipientCount:number;pendingCount:number};
export type OrgMember={recordId:string;membershipId:string|null;enrollmentId:string|null;accountId:string|null;name:string|null;mobileMasked:string|null;group:"MANAGER"|"EMPLOYEE"|"SUPPORT_RECIPIENT"|"UNCLASSIFIED";state:"ACTIVE"|"PENDING"|"REVOKED";verified:boolean};
export type OrgProgram={programId:string;name:string;programKind:"SUPPORTIVE"|"WELFARE";fundingOrigin:"HANA"|"ORGANIZATION"|null;allocationMode:"HANA_MODEL"|"ORGANIZATION_DEFINED"|null;fundedRial:number;unallocatedRial:number;expiresAtUtc:string};
export type OrgPage<T>={items:T[];page:number;pageSize:20;organizationId?:string};
export type OrgDirectoryPage=OrgPage<OrgDirectoryItem>&{summary:{supportive:number;commercial:number;both:number;unmanaged:number}};
export const orgType=(v:OrgType)=>v==="SUPPORTIVE"?"حمایتی":v==="COMMERCIAL"?"خرید سازمانی":v==="BOTH"?"هر دو":"تعیین‌نوع‌نشده";
export const orgGroups={MANAGER:"مدیر سازمان",EMPLOYEE:"کارمند",SUPPORT_RECIPIENT:"مددجو",UNCLASSIFIED:"گروه تعیین نشده"} as const;
export const orgStates={ACTIVE:"فعال",PENDING:"در انتظار بررسی",REVOKED:"لغوشده"} as const;
const string=(v:unknown,max:number):v is string=>typeof v==="string"&&v.trim().length>0&&v.length<=max&&!/[\u0000-\u001f\u007f]/.test(v);
const nullableName=(v:unknown):v is string|null=>v===null||string(v,200);
const masked=(v:unknown):v is string|null=>v===null||typeof v==="string"&&/^\d{3}••••\d{4}$/.test(v);
const int=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0;
const nullableId=(v:unknown):v is string|null=>v===null||uuid(v);
const exact=(v:Record<string,unknown>,keys:string[])=>Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
export function parseDirectoryItem(value:unknown):OrgDirectoryItem|null{
 const x=row(value);if(!x||!uuid(x.organizationId)||!string(x.name,200)||!(x.cooperationType===null||x.cooperationType==="SUPPORTIVE"||x.cooperationType==="COMMERCIAL"||x.cooperationType==="BOTH")||!int(x.managerCount)||!int(x.employeeCount)||!int(x.supportRecipientCount)||!int(x.pendingCount)||!Array.isArray(x.managers)||x.managers.length>5||x.managers.length>x.managerCount)return null;
 const managers:OrgDirectoryItem["managers"]=[];for(const v of x.managers){const m=row(v);if(!m||!nullableName(m.name)||!masked(m.mobileMasked)||typeof m.verified!=="boolean")return null;managers.push({name:m.name,mobileMasked:m.mobileMasked,verified:m.verified});}
 return {organizationId:x.organizationId,name:x.name,cooperationType:x.cooperationType,managerCount:x.managerCount,employeeCount:x.employeeCount,supportRecipientCount:x.supportRecipientCount,pendingCount:x.pendingCount,managers};
}
export function parseOrgMember(value:unknown):OrgMember|null{
 const x=row(value);if(!x||!uuid(x.recordId)||!nullableId(x.membershipId)||!nullableId(x.enrollmentId)||!nullableId(x.accountId)||!nullableName(x.name)||!masked(x.mobileMasked)||!Object.hasOwn(orgGroups,String(x.group))||!Object.hasOwn(orgStates,String(x.state))||typeof x.verified!=="boolean")return null;
 if(x.membershipId===null?(x.enrollmentId!==x.recordId||x.accountId!==null||x.verified||x.state==="ACTIVE"):(x.membershipId!==x.recordId||x.enrollmentId!==null||x.accountId===null||x.state==="PENDING"))return null;
 return {recordId:x.recordId,membershipId:x.membershipId,enrollmentId:x.enrollmentId,accountId:x.accountId,name:x.name,mobileMasked:x.mobileMasked,group:x.group as OrgMember["group"],state:x.state as OrgMember["state"],verified:x.verified};
}
export function parseOrgProgram(value:unknown):OrgProgram|null{
 const x=row(value);if(!x||!uuid(x.programId)||!string(x.name,120)||!(x.programKind==="SUPPORTIVE"||x.programKind==="WELFARE")||!(x.fundingOrigin===null||x.fundingOrigin==="HANA"||x.fundingOrigin==="ORGANIZATION")||!(x.allocationMode===null||x.allocationMode==="HANA_MODEL"||x.allocationMode==="ORGANIZATION_DEFINED")||!int(x.fundedRial)||!int(x.unallocatedRial)||x.unallocatedRial>x.fundedRial||typeof x.expiresAtUtc!=="string"||!Number.isFinite(Date.parse(x.expiresAtUtc)))return null;
 return {programId:x.programId,name:x.name,programKind:x.programKind,fundingOrigin:x.fundingOrigin,allocationMode:x.allocationMode,fundedRial:x.fundedRial,unallocatedRial:x.unallocatedRial,expiresAtUtc:x.expiresAtUtc};
}
export function parseOrgAdminPage<T>(value:unknown,page:number,parser:(v:unknown)=>T|null,organizationId?:string):OrgPage<T>|null{
 const x=row(value);if(!x||x.page!==page||x.pageSize!==20||!Array.isArray(x.items)||x.items.length>20||organizationId!==undefined&&x.organizationId!==organizationId)return null;const items=x.items.map(parser);if(items.some(v=>v===null))return null;return {items:items as T[],page,pageSize:20,...(organizationId?{organizationId}:{})};
}
export function parseOrgDirectoryPage(value:unknown,page:number):OrgDirectoryPage|null{
 const parsed=parseOrgAdminPage(value,page,parseDirectoryItem),raw=row(value),summary=row(raw?.summary);
 if(!parsed||!summary||!int(summary.supportive)||!int(summary.commercial)||!int(summary.both??0)||!int(summary.unmanaged))return null;
 return {...parsed,summary:{supportive:summary.supportive,commercial:summary.commercial,both:typeof summary.both==="number"?summary.both:0,unmanaged:summary.unmanaged}};
}
export type DirectoryAction="manual"|"grant"|"revoke"|"classify"|"lead-status"|"open";
export function orgDirectoryPayload(action:DirectoryAction,value:unknown){
 const x=row(value);if(!x)return null;
 if(action==="manual"&&exact(x,["organizationName","cooperationType","coveredPeople","representativeName","representativeMobile","agreementReference"])&&string(x.organizationName,200)&&["SUPPORTIVE","COMMERCIAL","BOTH"].includes(String(x.cooperationType))&&int(x.coveredPeople)&&x.coveredPeople>0&&x.coveredPeople<=1000000&&string(x.representativeName,120)&&mobile(x.representativeMobile)&&string(x.agreementReference,1000))return {...x,representativeMobile:mobile(x.representativeMobile)};
 if(action==="lead-status"&&exact(x,["leadId","expectedVersion","status","note"])&&uuid(x.leadId)&&int(x.expectedVersion)&&x.expectedVersion>0&&x.expectedVersion<2147483647&&["FOLLOW_UP","AGREED","REJECTED"].includes(String(x.status))&&string(x.note,1000))return x;
 if(action==="open"&&exact(x,["leadId","expectedVersion"])&&uuid(x.leadId)&&int(x.expectedVersion)&&x.expectedVersion>0&&x.expectedVersion<2147483647)return x;
 if(action==="grant"&&uuid(x.organizationId)&&uuid(x.accountId)){
  if(x.role==="MANAGER"&&exact(x,["organizationId","accountId","role"]))return x;
  if(x.role==="BENEFICIARY"&&["EMPLOYEE","SUPPORT_RECIPIENT"].includes(String(x.memberGroup))&&uuid(x.enrollmentId)&&string(x.approvalReference,1000)&&exact(x,["organizationId","accountId","role","memberGroup","enrollmentId","approvalReference"]))return x;
 }
 if(action==="revoke"&&exact(x,["membershipId"])&&uuid(x.membershipId))return x;
 if(action==="classify"&&exact(x,["organizationId","cooperationType"])&&uuid(x.organizationId)&&["SUPPORTIVE","COMMERCIAL","BOTH"].includes(String(x.cooperationType)))return x;
 return null;
}
