type Row=Record<string,unknown>;
const obj=(x:unknown):Row|null=>x&&typeof x==="object"&&!Array.isArray(x)?x as Row:null;
export const orgId=(x:unknown):x is string=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(x);
const text=(x:unknown,max:number):x is string=>typeof x==="string"&&x.trim().length>0&&x.length<=max&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(x);
const num=(x:unknown,min=0,max=Number.MAX_SAFE_INTEGER):x is number=>typeof x==="number"&&Number.isSafeInteger(x)&&x>=min&&x<=max;
const date=(x:unknown):x is string=>text(x,50)&&Number.isFinite(Date.parse(x));
export type OrgTicket={id:string;organizationId:string;subject:string;state:"OPEN"|"ANSWERED"|"RESOLVED";messageCount:number;openedAtUtc:string;updatedAtUtc:string};
export type OrgNoticeCode="TICKET_REPLY"|"TICKET_RESOLVED"|"PLAN_APPROVED"|"PLAN_REJECTED"|"PLAN_FUNDED"|"ALLOCATION_APPROVED"|"ALLOCATION_REJECTED"|"ENROLLMENT_LINKED"|"ENROLLMENT_REVOKED";
export type OrgNotice={id:string;organizationId:string;ticketId:string|null;resourceId?:string|null;code:OrgNoticeCode;createdAtUtc:string;read:boolean};
export type OrgThread={organizationId:string;ticket:OrgTicket;page:number;pageSize:20;items:{id:string;sequence:number;sender:"ORGANIZATION"|"SUPPORT";message:string;createdAtUtc:string}[]};
export type OrgWorkspace={organizationId:string;page:number;pageSize:20;tickets:OrgTicket[];notices:OrgNotice[];openTickets:number;unreadNotifications:number};
export function parseOrgTicket(raw:unknown,expectedOrg?:string,expectedTicket?:string):OrgTicket|null{
 const t=obj(raw);if(!t||!orgId(t.id)||!orgId(t.organizationId)||(expectedOrg!==undefined&&t.organizationId!==expectedOrg)||(expectedTicket!==undefined&&t.id!==expectedTicket)||!text(t.subject,120)||(t.state!=="OPEN"&&t.state!=="ANSWERED"&&t.state!=="RESOLVED")||!num(t.messageCount,1,10000)||!date(t.openedAtUtc)||!date(t.updatedAtUtc))return null;
 return {id:t.id,organizationId:t.organizationId,subject:t.subject,state:t.state,messageCount:t.messageCount,openedAtUtc:t.openedAtUtc,updatedAtUtc:t.updatedAtUtc};
}
export function parseOrgWorkspace(raw:unknown,organizationId:string,page:number):OrgWorkspace|null{
 const d=obj(raw);if(!d||d.organizationId!==organizationId||d.page!==page||d.pageSize!==20||!num(d.openTickets)||!num(d.unreadNotifications)||!Array.isArray(d.tickets)||d.tickets.length>20||!Array.isArray(d.notices)||d.notices.length>20)return null;
 const tickets:OrgTicket[]=[],notices:OrgNotice[]=[];const ids=new Set<string>();
 for(const t of d.tickets){const item=parseOrgTicket(t,organizationId);if(!item||ids.has(item.id))return null;ids.add(item.id);tickets.push(item);}
 for(const rawN of d.notices){const n=obj(rawN);if(!n||!orgId(n.id)||ids.has(n.id)||n.organizationId!==organizationId||!date(n.createdAtUtc)||typeof n.read!=="boolean")return null;const isTicket=n.code==="TICKET_REPLY"||n.code==="TICKET_RESOLVED";if(isTicket?(!orgId(n.ticketId)||n.resourceId!=null):(!["PLAN_APPROVED","PLAN_REJECTED","PLAN_FUNDED","ALLOCATION_APPROVED","ALLOCATION_REJECTED","ENROLLMENT_LINKED","ENROLLMENT_REVOKED"].includes(String(n.code))||n.ticketId!==null||!orgId(n.resourceId)))return null;ids.add(n.id);notices.push({id:n.id,organizationId,ticketId:isTicket?n.ticketId as string:null,...(!isTicket?{resourceId:n.resourceId as string}:{}),code:n.code as OrgNoticeCode,createdAtUtc:n.createdAtUtc,read:n.read});}
 return {organizationId,page,pageSize:20,tickets,notices,openTickets:d.openTickets,unreadNotifications:d.unreadNotifications};
}
export function parseOrgThread(raw:unknown,organizationId:string,ticketId:string,page:number):OrgThread|null{
 const d=obj(raw),ticket=parseOrgTicket(d?.ticket,organizationId,ticketId);if(!d||d.organizationId!==organizationId||d.page!==page||d.pageSize!==20||!ticket||!Array.isArray(d.items))return null;
 const start=(page-1)*20+1,expected=Math.min(20,Math.max(0,ticket.messageCount-start+1));if(d.items.length!==expected)return null;
 const items:OrgThread["items"]=[],ids=new Set<string>();
 for(const [i,rawM] of d.items.entries()){const m=obj(rawM);if(!m||!orgId(m.id)||ids.has(m.id)||m.sequence!==start+i||(m.sender!=="ORGANIZATION"&&m.sender!=="SUPPORT")||!text(m.message,2000)||!date(m.createdAtUtc))return null;ids.add(m.id);items.push({id:m.id,sequence:start+i,sender:m.sender,message:m.message,createdAtUtc:m.createdAtUtc});}
 return {organizationId,ticket,page,pageSize:20,items};
}
export function parseOrgQueue(raw:unknown,page:number):{page:number;pageSize:20;items:{ticket:OrgTicket;organizationName:string}[]}|null{
 const d=obj(raw);if(!d||d.page!==page||d.pageSize!==20||!Array.isArray(d.items)||d.items.length>20)return null;
 const items:{ticket:OrgTicket;organizationName:string}[]=[],ids=new Set<string>();
 for(const rawItem of d.items){const x=obj(rawItem),ticket=parseOrgTicket(x?.ticket);if(!x||!ticket||ids.has(ticket.id)||!text(x.organizationName,200))return null;ids.add(ticket.id);items.push({ticket,organizationName:x.organizationName});}
 return {page,pageSize:20,items};
}
export type OrgSupportAction="open"|"followup"|"reply"|"read";
export function orgSupportPayload(action:OrgSupportAction,organizationId:string,raw:unknown):Row|null{
 const x=obj(raw);if(!x)return null;
 const exact=(fields:string[])=>Object.keys(x).sort().join("|")===[...fields].sort().join("|");
 if(action==="open"&&exact(["subject","message"])&&text(x.subject,120)&&text(x.message,2000))return {organizationId,subject:x.subject.trim(),message:x.message.trim()};
 if(action==="read"&&exact(["noticeId"])&&orgId(x.noticeId))return {organizationId,noticeId:x.noticeId};
 if((action==="followup"||action==="reply")&&exact(["ticketId","expectedMessageCount","message",...(action==="reply"?["resolve"]:[])])&&orgId(x.ticketId)&&num(x.expectedMessageCount,1,10000)&&text(x.message,2000)&&(action!=="reply"||typeof x.resolve==="boolean"))return {organizationId,ticketId:x.ticketId,expectedMessageCount:x.expectedMessageCount,message:x.message.trim(),...(action==="reply"?{resolve:x.resolve}:{})};
 return null;
}
