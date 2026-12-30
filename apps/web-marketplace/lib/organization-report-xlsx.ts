import {organizationDate,type OrganizationDashboardData} from "./organization-portal";
import {enrollmentPersianDigits,type EnrollmentItem} from "./organization-enrollment";
import type {MemberUsagePage} from "./organization-member-usage";

const enc=new TextEncoder();
const xml=(value:string)=>value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
function crc32(bytes:Uint8Array){let c=0xffffffff;for(const b of bytes){c^=b;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0);}return (c^0xffffffff)>>>0;}
function zip(entries:Record<string,string>):ArrayBuffer{
 const chunks:Uint8Array[]=[],central:Uint8Array[]=[];let offset=0,centralSize=0;
 for(const [name,value] of Object.entries(entries)){
  const key=enc.encode(name),data=enc.encode(value),crc=crc32(data);
  const local=new Uint8Array(30+key.length);const l=new DataView(local.buffer);
  l.setUint32(0,0x04034b50,true);l.setUint16(4,20,true);l.setUint32(14,crc,true);l.setUint32(18,data.length,true);l.setUint32(22,data.length,true);l.setUint16(26,key.length,true);local.set(key,30);
  const dir=new Uint8Array(46+key.length);const d=new DataView(dir.buffer);
  d.setUint32(0,0x02014b50,true);d.setUint16(4,20,true);d.setUint16(6,20,true);d.setUint32(16,crc,true);d.setUint32(20,data.length,true);d.setUint32(24,data.length,true);d.setUint16(28,key.length,true);d.setUint32(42,offset,true);dir.set(key,46);
  chunks.push(local,data);central.push(dir);offset+=local.length+data.length;centralSize+=dir.length;
 }
 const end=new Uint8Array(22);const e=new DataView(end.buffer);e.setUint32(0,0x06054b50,true);e.setUint16(8,central.length,true);e.setUint16(10,central.length,true);e.setUint32(12,centralSize,true);e.setUint32(16,offset,true);
 const result=new Uint8Array(offset+centralSize+22);let cursor=0;
 for(const part of [...chunks,...central,end]){result.set(part,cursor);cursor+=part.length;}
 return result.buffer;
}
/** Export only the selected organization and a complete scoped usage snapshot.
 * Strings are inline text cells, never formulas, and numbers remain numeric. */
export function organizationReportXlsx(data:OrganizationDashboardData,organizationId:string):ArrayBuffer|null{
 const org=data.organizations.find(o=>o.id===organizationId);
 const plans=data.programs.filter(p=>p.organizationId===organizationId);
 if(!org||plans.some(p=>!p.usage))return null;
 const allAmounts=plans.flatMap(p=>[p.fundedRial,p.unallocatedRial,p.usage!.allocatedRial,p.usage!.availableRial,p.usage!.consumedRial,p.usage!.chargedRial,p.usage!.refundedRial,...(p.usage!.months??[]).flatMap(m=>[m.fundedRial,m.allocatedRial,m.chargedRial,m.refundedRial])]);
 const toman=allAmounts.every(n=>n%10===0),unit=toman?"تومان":"ریال",div=toman?10:1;
 const money=(n:number)=>n/div;
 const rows:(string|number)[][]=[["سازمان",org.name],["طرح","منبع اعتبار","اعتبار ثبت‌شده ("+unit+")","مانده تخصیص ("+unit+")","تخصیص‌یافته ("+unit+")","مانده افراد ("+unit+")","مصرف خالص ("+unit+")","مصرف پیش از برگشت ("+unit+")","برگشت اعتبار ("+unit+")","تعداد تخصیص","تعداد سفارش اعتباری"]];
 for(const p of plans){const u=p.usage!;rows.push([p.name,p.fundingOrigin==="HANA"?"حنا":p.fundingOrigin==="ORGANIZATION"?"سازمان":"نامشخص",money(p.fundedRial),money(p.unallocatedRial),money(u.allocatedRial),money(u.availableRial),money(u.consumedRial),money(u.chargedRial),money(u.refundedRial),u.grantCount,u.orderCount]);}
 if(plans.length&&plans.every(p=>p.usage?.months)){rows.push(["روند ماهانه"],["طرح","سال شمسی","ماه","منابع ثبت‌شده ("+unit+")","اعتبار تخصیص‌یافته ("+unit+")","مصرف ثبت‌شده ("+unit+")","بازگشت اعتبار ("+unit+")"]);for(const p of plans)for(const m of p.usage!.months!)rows.push([p.name,m.year,m.month,money(m.fundedRial),money(m.allocatedRial),money(m.chargedRial),money(m.refundedRial)]);}
 return xlsxRows(rows,"گزارش اعتبار");
}
function xlsxRows(rows:(string|number)[][],sheetName:string):ArrayBuffer{
 const sheet=rows.map((row,i)=>'<row r="'+(i+1)+'">'+row.map((v,j)=>{const ref=String.fromCharCode(65+j)+(i+1);return typeof v==="number"?'<c r="'+ref+'" t="n"><v>'+v+'</v></c>':'<c r="'+ref+'" t="inlineStr"><is><t xml:space="preserve">'+xml(v)+'</t></is></c>';}).join("")+'</row>').join("");
 const head='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
 return zip({
  "[Content_Types].xml":head+'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
  "_rels/.rels":head+'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
  "xl/workbook.xml":head+'<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="'+xml(sheetName)+'" sheetId="1" r:id="rId1"/></sheets></workbook>',
  "xl/_rels/workbook.xml.rels":head+'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
  "xl/worksheets/sheet1.xml":head+'<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0" rightToLeft="1"/></sheetViews><sheetData>'+sheet+'</sheetData></worksheet>'
 });
}

export function organizationMemberUsageXlsx(data:MemberUsagePage):ArrayBuffer|null{
 if(!data.all||data.items.length!==data.total)return null;
 const useToman=data.items.every(m=>[m.grantedRial,m.availableRial,m.consumedRial].every(v=>v%10===0)),unit=useToman?"تومان":"ریال",div=useToman?10:1;
 const rows:(string|number)[][]=[["طرح",data.programName],["نام ثبت‌شده","موبایل پوشیده","نوع اعتبار","اعتبار اولیه ("+unit+")","مصرف خالص ("+unit+")","مانده ("+unit+")"]];
 for(const m of data.items)rows.push([m.displayName??"عضو سازمان",m.mobileMasked?enrollmentPersianDigits(m.mobileMasked):"نامشخص",m.fundKind==="WELFARE"?"رفاهی":"حمایتی",m.grantedRial/div,m.consumedRial/div,m.availableRial/div]);
 return xlsxRows(rows,"مصرف افراد");
}

export function organizationRosterXlsx(items:readonly EnrollmentItem[]):ArrayBuffer{
 const rows:(string|number)[][]=[["نام ثبت‌شده","گروه","شماره موبایل پوشیده","وضعیت","تاریخ ثبت"]];
 for(const item of items)rows.push([item.displayName,item.memberGroup==="EMPLOYEE"?"کارمند":"مددجو",enrollmentPersianDigits(item.mobileMasked),item.state==="LINKED"?"عضویت تأییدشده":item.state==="REVOKED"?"عضویت لغوشده":"در انتظار احراز",organizationDate(item.createdAtUtc)]);
 return xlsxRows(rows,"افراد سازمان");
}
