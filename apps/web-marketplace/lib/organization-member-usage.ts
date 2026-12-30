import {orgId} from "./organization-support";
type Row=Record<string,unknown>;const obj=(x:unknown):Row|null=>x&&typeof x==="object"&&!Array.isArray(x)?x as Row:null;
const n=(x:unknown,min=0,max=Number.MAX_SAFE_INTEGER):x is number=>typeof x==="number"&&Number.isSafeInteger(x)&&x>=min&&x<=max;
const text=(x:unknown,max:number):x is string=>typeof x==="string"&&x.trim().length>0&&x.length<=max&&!/[\u0000-\u001f]/.test(x);
export type MemberUsage={id:string;displayName:string|null;mobileMasked:string|null;fundKind:"SUPPORT"|"WELFARE";grantedRial:number;availableRial:number;consumedRial:number};
export type MemberUsagePage={organizationId:string;programId:string;programName:string;page:number;pageSize:number;total:number;all:boolean;items:MemberUsage[]};
export function parseMemberUsage(raw:unknown,org:string,program:string,page:number,all:boolean):MemberUsagePage|null{
 const d=obj(raw);if(!d||d.organizationId!==org||d.programId!==program||!text(d.programName,120)||d.page!==page||d.all!==all||!n(d.total,0,10000)||d.pageSize!==(all?d.total:20)||!Array.isArray(d.items)||d.items.length!==(all?d.total:Math.min(20,Math.max(0,d.total-(page-1)*20))))return null;
 const items:MemberUsage[]=[],seen=new Set<string>();for(const rawItem of d.items){const x=obj(rawItem);if(!x||!orgId(x.id)||seen.has(x.id)||!(x.displayName===null||text(x.displayName,120))||!(x.mobileMasked===null||typeof x.mobileMasked==="string"&&/^09[0-9]••••[0-9]{4}$/.test(x.mobileMasked))||(x.fundKind!=="SUPPORT"&&x.fundKind!=="WELFARE")||!n(x.grantedRial,1)||!n(x.availableRial)||!n(x.consumedRial)||x.grantedRial-x.availableRial!==x.consumedRial)return null;seen.add(x.id);items.push({id:x.id,displayName:x.displayName,mobileMasked:x.mobileMasked,fundKind:x.fundKind,grantedRial:x.grantedRial,availableRial:x.availableRial,consumedRial:x.consumedRial});}
 return {organizationId:org,programId:program,programName:d.programName,page,pageSize:all?d.total:20,total:d.total,all,items};
}
