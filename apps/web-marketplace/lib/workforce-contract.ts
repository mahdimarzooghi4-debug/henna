export type Permission="SUPPORT"|"OPERATIONS"|"FINANCE";
export const permissions:Permission[]=["SUPPORT","OPERATIONS","FINANCE"];
export const permissionLabels:Record<Permission,string>={SUPPORT:"پشتیبانی",OPERATIONS:"عملیات",FINANCE:"امور مالی"};
export type LeadStatus="NEW"|"FOLLOW_UP"|"AGREED"|"REJECTED";
export const leadLabels:Record<LeadStatus,string>={NEW:"جدید",FOLLOW_UP:"در حال پیگیری",AGREED:"توافق‌شده",REJECTED:"ردشده"};
export type LeadInput={organizationName:string,cooperationType:"SUPPORTIVE"|"COMMERCIAL"|"BOTH",coveredPeople:number,representativeName:string,representativeMobile:string};
export type Lead=LeadInput&{id:string,status:LeadStatus,version:number,createdAtUtc:string,updatedAtUtc:string,organizationId:string|null,onboardingId:string|null,onboardingState:"DRAFT"|"SUBMITTED"|"CORRECTION"|"APPROVED"|"REJECTED"|null;agreementReference?:string|null;followUpNote?:string|null;history?:{status:LeadStatus;note:string|null;atUtc:string}[]};
export type Capabilities={accountId:string,admin:boolean,support:boolean,operations:boolean,finance:boolean,displayName?:string|null,jobTitle?:string|null,operationsManager?:boolean};
export type WorkforceProfile={firstName:string,lastName:string,jobTitle:string,operationsManager:boolean,version:number};
export type Staff={accountId:string,permissions:Permission[],administrator:boolean,name?:string|null,profile?:WorkforceProfile|null};
export type StaffListItem=Staff&{mobileMasked:string,verified:boolean};
export type OpsOrder={orderId:string,sellerId:string,orderState:string,fulfillmentMode:string};
export const uuid=(v:unknown):v is string=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
export const digits=(s:string)=>s.replace(/[۰-۹٠-٩]/g,d=>String(d.charCodeAt(0)-(d.charCodeAt(0)>=0x6f0?0x6f0:0x660)));
export const mobile=(s:unknown)=>typeof s==="string"&&/^09[0-9]{9}$/.test(digits(s.trim()))?digits(s.trim()):null;
export const row=(x:unknown):Record<string,unknown>|null=>x!==null&&typeof x==="object"&&!Array.isArray(x)?x as Record<string,unknown>:null;
export const exact=(r:Record<string,unknown>,keys:string[])=>Object.keys(r).length===keys.length&&keys.every(k=>Object.hasOwn(r,k));
const clean=(x:unknown,n:number)=>typeof x==="string"&&x.trim()&&x.length<=n&&!/[\x00-\x1f\x7f]/.test(x)?x.trim():null;
export const validPermissionList=(value:unknown):value is Permission[]=>Array.isArray(value)&&value.length<=permissions.length&&value.every(v=>permissions.includes(v))&&new Set(value).size===value.length;
export function parseLeadInput(input:unknown):LeadInput|null{
 const r=row(input); if(!r||!exact(r,["organizationName","cooperationType","coveredPeople","representativeName","representativeMobile"]))return null;
 const organizationName=clean(r.organizationName,200),representativeName=clean(r.representativeName,120),representativeMobile=mobile(r.representativeMobile);
 if(!organizationName||!representativeName||!representativeMobile||!(r.cooperationType==="SUPPORTIVE"||r.cooperationType==="COMMERCIAL"||r.cooperationType==="BOTH")||typeof r.coveredPeople!=="number"||!Number.isSafeInteger(r.coveredPeople)||r.coveredPeople<1||r.coveredPeople>100000000)return null;
 return {organizationName,representativeName,representativeMobile,cooperationType:r.cooperationType,coveredPeople:r.coveredPeople};
}
const date=(v:unknown):v is string=>typeof v==="string"&&v.length<51&&Number.isFinite(Date.parse(v));
export function parseLead(input:unknown):Lead|null{
 const r=row(input);if(!r)return null;
 const lead=parseLeadInput({organizationName:r.organizationName,cooperationType:r.cooperationType,coveredPeople:r.coveredPeople,representativeName:r.representativeName,representativeMobile:r.representativeMobile});
 if(!lead||!uuid(r.id)||!Object.hasOwn(leadLabels,String(r.status))||typeof r.version!=="number"||!Number.isSafeInteger(r.version)||r.version<1||!date(r.createdAtUtc)||!date(r.updatedAtUtc)||!(r.organizationId===null||uuid(r.organizationId)))return null;
 const onboardingId=r.onboardingId??null,onboardingState=r.onboardingState??null;
 if(!(onboardingId===null||uuid(onboardingId))||!(onboardingState===null||["DRAFT","SUBMITTED","CORRECTION","APPROVED","REJECTED"].includes(String(onboardingState)))||(onboardingId===null)!==(onboardingState===null))return null;
 const note=(v:unknown)=>v===undefined||v===null||typeof v==="string"&&v.trim()&&v.length<=1000&&!/[\u0000-\u001f\u007f]/.test(v);
 if(!note(r.agreementReference)||!note(r.followUpNote))return null;
 const history:NonNullable<Lead["history"]>=[];if(r.history!==undefined){if(!Array.isArray(r.history)||r.history.length>3)return null;for(const item of r.history){const h=row(item);if(!h||!Object.hasOwn(leadLabels,String(h.status))||!(h.note===null||note(h.note)&&typeof h.note==="string")||!date(h.atUtc))return null;history.push({status:h.status as LeadStatus,note:h.note as string|null,atUtc:h.atUtc});}}
 return {...lead,id:r.id,status:r.status as LeadStatus,version:r.version,createdAtUtc:r.createdAtUtc,updatedAtUtc:r.updatedAtUtc,organizationId:r.organizationId,onboardingId,onboardingState:onboardingState as Lead["onboardingState"],...(r.agreementReference!==undefined?{agreementReference:r.agreementReference as string|null}:{}),...(r.followUpNote!==undefined?{followUpNote:r.followUpNote as string|null}:{}),...(r.history!==undefined?{history}:{})};
}
export function parseCapabilities(input:unknown):Capabilities|null{
 const r=row(input);if(!r||!uuid(r.accountId)||typeof r.admin!=="boolean"||typeof r.support!=="boolean"||typeof r.operations!=="boolean"||typeof r.finance!=="boolean")return null;
 if(r.displayName!=null&&!clean(r.displayName,121)||r.jobTitle!=null&&!clean(r.jobTitle,120)||r.operationsManager!==undefined&&typeof r.operationsManager!=="boolean"||r.operationsManager===true&&(r.admin||!r.operations))return null;
 return {accountId:r.accountId,admin:r.admin,support:r.support,operations:r.operations,finance:r.finance,...(r.displayName===undefined?{}:{displayName:r.displayName as string|null}),...(r.jobTitle===undefined?{}:{jobTitle:r.jobTitle as string|null}),...(r.operationsManager===undefined?{}:{operationsManager:r.operationsManager===true})};
}
export function parseWorkforceProfile(input:unknown):WorkforceProfile|null{
 const r=row(input);if(!r||!exact(r,["firstName","lastName","jobTitle","operationsManager","version"]))return null;
 const firstName=clean(r.firstName,60),lastName=clean(r.lastName,60),jobTitle=clean(r.jobTitle,120);
 return firstName&&lastName&&jobTitle&&typeof r.operationsManager==="boolean"&&typeof r.version==="number"&&Number.isSafeInteger(r.version)&&r.version>=1?{firstName,lastName,jobTitle,operationsManager:r.operationsManager,version:r.version}:null;
}
export function parseStaff(input:unknown):Staff|null{
 const r=row(input);if(!r||!uuid(r.accountId)||!validPermissionList(r.permissions)||typeof r.administrator!=="boolean"||!(r.name===undefined||r.name===null||clean(r.name,121)))return null;
 const profile=r.profile==null?null:parseWorkforceProfile(r.profile);
 if(r.profile!=null&&!profile||profile?.operationsManager&&!r.permissions.includes("OPERATIONS")||profile&&r.name!==profile.firstName+" "+profile.lastName)return null;
 return {accountId:r.accountId,permissions:r.permissions,administrator:r.administrator,...(r.name===undefined?{}:{name:r.name as string|null}),...(r.profile===undefined?{}:{profile})};
}
export function parseStaffListItem(input:unknown):StaffListItem|null{
 const r=row(input),staff=parseStaff(input);
 return r&&staff&&typeof r.mobileMasked==="string"&&/^09[0-9]••••[0-9]{4}$/.test(r.mobileMasked)&&typeof r.verified==="boolean"?{...staff,mobileMasked:r.mobileMasked,verified:r.verified}:null;
}
export function parseOpsOrder(input:unknown):OpsOrder|null{
 const r=row(input); return r&&uuid(r.orderId)&&uuid(r.sellerId)&&typeof r.orderState==="string"&&r.orderState.length<=48&&typeof r.fulfillmentMode==="string"&&r.fulfillmentMode.length<=48?{orderId:r.orderId,sellerId:r.sellerId,orderState:r.orderState,fulfillmentMode:r.fulfillmentMode}:null;
}

export type OpsStore={sellerId:string,name:string,active:boolean};
export function parseOpsStore(input:unknown):OpsStore|null{
 const r=row(input);return r&&uuid(r.sellerId)&&typeof r.name==="string"&&r.name.length<=500&&typeof r.active==="boolean"?{sellerId:r.sellerId,name:r.name,active:r.active}:null;
}
export type RosterItem={membershipId:string,role:"MANAGER"|"BENEFICIARY",mobileMasked:string,verified:boolean,memberGroup?:"EMPLOYEE"|"SUPPORT_RECIPIENT"|null};
export function parseRoster(input:unknown,organizationId:string,page:number):RosterItem[]|null{
 const r=row(input);if(!r||r.organizationId!==organizationId||r.page!==page||r.pageSize!==20||!Array.isArray(r.items)||r.items.length>20)return null;
 const result:RosterItem[]=[];
 for(const raw of r.items){const m=row(raw);if(!m||!uuid(m.membershipId)||!(m.role==="MANAGER"||m.role==="BENEFICIARY")||typeof m.mobileMasked!=="string"||!/^09[0-9]••••[0-9]{4}$/.test(m.mobileMasked)||typeof m.verified!=="boolean")return null;
 if(m.memberGroup!=null&&(!(m.memberGroup==="EMPLOYEE"||m.memberGroup==="SUPPORT_RECIPIENT")||m.role==="MANAGER"))return null;
 result.push({membershipId:m.membershipId,role:m.role,mobileMasked:m.mobileMasked,verified:m.verified,...(m.memberGroup==="EMPLOYEE"||m.memberGroup==="SUPPORT_RECIPIENT"?{memberGroup:m.memberGroup}:{})});}
 return result;
}

export type WorkforceCustomer={accountId:string;name:string|null;mobileMasked:string;verified:boolean;createdAtUtc:string;restrictedUntilUtc?:string|null;administrator:boolean;seller:boolean;corporate:boolean;organizationManager:boolean;organizationMember:boolean;permissions:Permission[]};
export function parseWorkforceCustomer(v:unknown):WorkforceCustomer|null{const x=row(v);if(!x||!uuid(x.accountId)||!(x.name===null||clean(x.name,121))||typeof x.mobileMasked!=="string"||!/^09[0-9]••••[0-9]{4}$/.test(x.mobileMasked)||!date(x.createdAtUtc)||!(x.restrictedUntilUtc==null||date(x.restrictedUntilUtc))||!validPermissionList(x.permissions)||typeof x.verified!=="boolean"||typeof x.administrator!=="boolean"||typeof x.seller!=="boolean"||typeof x.corporate!=="boolean"||typeof x.organizationManager!=="boolean"||typeof x.organizationMember!=="boolean")return null;
 return {accountId:x.accountId,name:x.name as string|null,mobileMasked:x.mobileMasked,verified:x.verified,createdAtUtc:x.createdAtUtc,...(x.restrictedUntilUtc===undefined?{}:{restrictedUntilUtc:x.restrictedUntilUtc as string|null}),administrator:x.administrator,seller:x.seller,corporate:x.corporate,organizationManager:x.organizationManager,organizationMember:x.organizationMember,permissions:x.permissions};
}

export const accountRoles=["ALL","REGULAR","SELLER","STAFF","ORGANIZATION","CORPORATE","ADMIN"] as const;export const accountVerifications=["ALL","VERIFIED","PENDING"] as const;export type AccountRole=typeof accountRoles[number];export type AccountVerification=typeof accountVerifications[number];
export function accountMatchesFilter(a:WorkforceCustomer,role:AccountRole,verification:AccountVerification){if(verification==="VERIFIED"&&!a.verified||verification==="PENDING"&&a.verified)return false;switch(role){case "ALL":return true;case "SELLER":return a.seller;case "STAFF":return a.permissions.length>0;case "ORGANIZATION":return a.organizationManager||a.organizationMember;case "CORPORATE":return a.corporate;case "ADMIN":return a.administrator;case "REGULAR":return !a.administrator&&!a.seller&&!a.corporate&&!a.organizationManager&&!a.organizationMember&&a.permissions.length===0;}}

export const purchaseStates=["ALL","ACTIVE","RESTRICTED"] as const;
export type PurchaseState=typeof purchaseStates[number];
export function purchaseMatches(x:WorkforceCustomer,state:PurchaseState){return state==="ALL"||state==="RESTRICTED"&&!!x.restrictedUntilUtc||state==="ACTIVE"&&!x.restrictedUntilUtc;}
export type RestrictionTarget={accountId:string;name:string|null;mobileMasked:string;stateVersion:number;restrictedUntilUtc:string|null};
export type RestrictionRequest={requestId:string;accountId:string;name:string|null;mobileMasked:string;kind:"RESTRICT"|"RESTORE";durationHours:number;reason:string;caseReference:string;createdAtUtc:string;status:"PENDING"|"APPROVED"|"REJECTED";requestedByName:string|null;decidedByName:string|null;decisionReason:string|null;decidedAtUtc:string|null;restrictedUntilUtc:string|null;mayDecide:boolean};
const masked=(v:unknown):v is string=>typeof v==="string"&&/^09[0-9]••••[0-9]{4}$/.test(v);
const optionalText=(v:unknown,max:number)=>v===null||!!clean(v,max);
const optionalDate=(v:unknown)=>v===null||date(v);
export function parseRestrictionTarget(v:unknown):RestrictionTarget|null{
 const x=row(v);if(!x||!uuid(x.accountId)||!optionalText(x.name,121)||!masked(x.mobileMasked)||typeof x.stateVersion!=="number"||!Number.isSafeInteger(x.stateVersion)||x.stateVersion<0||!optionalDate(x.restrictedUntilUtc))return null;
 return {accountId:x.accountId,name:x.name as string|null,mobileMasked:x.mobileMasked,stateVersion:x.stateVersion,restrictedUntilUtc:x.restrictedUntilUtc as string|null};
}
export function parseRestrictionRequest(v:unknown):RestrictionRequest|null{
 const x=row(v);if(!x||!uuid(x.requestId)||!uuid(x.accountId)||!optionalText(x.name,121)||!masked(x.mobileMasked)||!(x.kind==="RESTRICT"||x.kind==="RESTORE")||typeof x.durationHours!=="number"||!Number.isSafeInteger(x.durationHours)||x.durationHours<0||x.durationHours>8760||x.kind==="RESTRICT"&&x.durationHours<1||x.kind==="RESTORE"&&x.durationHours!==0||!clean(x.reason,1000)||!clean(x.caseReference,120)||!date(x.createdAtUtc)||!(x.status==="PENDING"||x.status==="APPROVED"||x.status==="REJECTED")||!optionalText(x.requestedByName,121)||!optionalText(x.decidedByName,121)||!optionalText(x.decisionReason,1000)||!optionalDate(x.decidedAtUtc)||!optionalDate(x.restrictedUntilUtc)||typeof x.mayDecide!=="boolean"||x.mayDecide&&x.status!=="PENDING")return null;
 return {requestId:x.requestId,accountId:x.accountId,name:x.name as string|null,mobileMasked:x.mobileMasked,kind:x.kind,durationHours:x.durationHours,reason:x.reason as string,caseReference:x.caseReference as string,createdAtUtc:x.createdAtUtc,status:x.status,requestedByName:x.requestedByName as string|null,decidedByName:x.decidedByName as string|null,decisionReason:x.decisionReason as string|null,decidedAtUtc:x.decidedAtUtc as string|null,restrictedUntilUtc:x.restrictedUntilUtc as string|null,mayDecide:x.mayDecide};
}

export type SellerHoldState="CLEAR"|"STOPPED"|"SUSPENDED";
export type OversightStore={sellerId:string;name:string;holdState:SellerHoldState;holdVersion:number;acceptingOrders:boolean;sellerPaused:boolean;openCases:number;reason:string|null};
export type OversightCase={caseId:string;sellerId:string;sellerName:string;category:"LOW_RATING"|"REPEATED_COMPLAINT"|"VERIFIED_FRAUD"|"EXPIRED_ITEM"|"COUNTERFEIT_ITEM";incidentId:string|null;reason:string;evidenceReference:string;state:"PENDING"|"WARNING"|"SUSPEND"|"DISMISS";version:number;createdAtUtc:string;createdByName:string|null;decidedByName:string|null;decisionReason:string|null;decidedAtUtc:string|null;holdState:SellerHoldState;holdVersion:number;mayDecide:boolean;incidentState:string|null;orderId:string|null;returnDueAtUtc:string|null;replacementOfferedAtUtc:string|null;refundRial:number|null};
const hold=(x:unknown):x is SellerHoldState=>x==="CLEAR"||x==="STOPPED"||x==="SUSPENDED";
const int=(x:unknown,min=0):x is number=>typeof x==="number"&&Number.isSafeInteger(x)&&x>=min;
export const oversightCategories={LOW_RATING:"امتیاز پایین",REPEATED_COMPLAINT:"شکایت تکراری",VERIFIED_FRAUD:"تخلف مستند",EXPIRED_ITEM:"کالای تاریخ‌گذشته",COUNTERFEIT_ITEM:"کالای تقلبی"} as const;
export function parseOversightStore(v:unknown):OversightStore|null{
 const x=row(v);if(!x||!uuid(x.sellerId)||!clean(x.name,500)||!hold(x.holdState)||!int(x.holdVersion)||typeof x.acceptingOrders!=="boolean"||typeof x.sellerPaused!=="boolean"||!int(x.openCases)||!optionalText(x.reason,1000)||x.acceptingOrders&&(x.sellerPaused||x.holdState!=="CLEAR"))return null;
 return {sellerId:x.sellerId,name:x.name as string,holdState:x.holdState,holdVersion:x.holdVersion,acceptingOrders:x.acceptingOrders,sellerPaused:x.sellerPaused,openCases:x.openCases,reason:x.reason as string|null};
}
export function parseOversightCase(v:unknown):OversightCase|null{
 const x=row(v);if(!x||!uuid(x.caseId)||!uuid(x.sellerId)||!clean(x.sellerName,500)||typeof x.category!=="string"||!Object.hasOwn(oversightCategories,x.category)||!(x.incidentId===null||uuid(x.incidentId))||!clean(x.reason,1000)||!clean(x.evidenceReference,240)||!["PENDING","WARNING","SUSPEND","DISMISS"].includes(String(x.state))||!int(x.version,1)||!date(x.createdAtUtc)||!optionalText(x.createdByName,121)||!optionalText(x.decidedByName,121)||!optionalText(x.decisionReason,1000)||!optionalDate(x.decidedAtUtc)||!hold(x.holdState)||!int(x.holdVersion)||typeof x.mayDecide!=="boolean"||!(x.incidentState===null||clean(x.incidentState,40))||!(x.orderId===null||uuid(x.orderId))||!optionalDate(x.returnDueAtUtc)||!optionalDate(x.replacementOfferedAtUtc)||!(x.refundRial===null||int(x.refundRial)))return null;
 return {caseId:x.caseId,sellerId:x.sellerId,sellerName:x.sellerName as string,category:x.category as OversightCase["category"],incidentId:x.incidentId as string|null,reason:x.reason as string,evidenceReference:x.evidenceReference as string,state:x.state as OversightCase["state"],version:x.version,createdAtUtc:x.createdAtUtc,createdByName:x.createdByName as string|null,decidedByName:x.decidedByName as string|null,decisionReason:x.decisionReason as string|null,decidedAtUtc:x.decidedAtUtc as string|null,holdState:x.holdState,holdVersion:x.holdVersion,mayDecide:x.mayDecide,incidentState:x.incidentState as string|null,orderId:x.orderId as string|null,returnDueAtUtc:x.returnDueAtUtc as string|null,replacementOfferedAtUtc:x.replacementOfferedAtUtc as string|null,refundRial:x.refundRial as number|null};
}
