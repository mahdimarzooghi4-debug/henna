"use client";
import {useEffect,useState} from "react";
import type {EnrollmentGroup,EnrollmentItem,EnrollmentPreview,EnrollmentError} from "../lib/organization-enrollment";
import {parseEnrollmentErrors,parseEnrollmentItems,parseEnrollmentPreview,enrollmentPersianDigits,enrollmentAsciiDigits} from "../lib/organization-enrollment";
import styles from "./organization-enrollment-form.module.css";
import {organizationRosterXlsx} from "../lib/organization-report-xlsx";
const template="\ufeffdisplayName,externalReference,phone\r\n";
type Manual={displayName:string;reference:string;mobile:string};
type Input={group:EnrollmentGroup;manual:Manual;file:File|null};
export function OrganizationEnrollmentForm({organizationId,supportive}:{organizationId:string;supportive:boolean}){
 const [mode,setMode]=useState<"manual"|"bulk">("manual"),[group,setGroup]=useState<EnrollmentGroup>("EMPLOYEE");
 const [manual,setManual]=useState<Manual>({displayName:"",reference:"",mobile:""}),[file,setFile]=useState<File|null>(null);
 const [preview,setPreview]=useState<EnrollmentPreview|null>(null),[errors,setErrors]=useState<EnrollmentError[]>([]),[message,setMessage]=useState(""),[busy,setBusy]=useState(false),[intent,setIntent]=useState<{key:string;input:Input;previewToken:string}|null>(null);
 const [registered,setRegistered]=useState<EnrollmentItem[]>([]),[page,setPage]=useState(1),[retry,reload]=useState(0),[listError,setListError]=useState(false);
 const route="/api/organization/roster/"+encodeURIComponent(organizationId)+"/enrollments";
 useEffect(()=>{const abort=new AbortController();setListError(false);setRegistered([]);void(async()=>{try{const r=await fetch(route+"?page="+page,{cache:"no-store",signal:abort.signal});const d=await r.json();const items=parseEnrollmentItems(d?.items);if(!r.ok||d.organizationId!==organizationId||d.page!==page||!items)throw Error();if(!abort.signal.aborted)setRegistered(items);}catch{if(!abort.signal.aborted)setListError(true);}})();return()=>abort.abort();},[route,organizationId,page,retry]);
 const clear=()=>{setPreview(null);setErrors([]);setMessage("");};
 function payload(input:Input,token?:string){
  if(input.file){const form=new FormData();form.append("memberGroup",input.group);form.append("file",input.file);if(token)form.append("previewToken",token);return {body:form,headers:{} as Record<string,string>};}
  return {body:JSON.stringify({memberGroup:input.group,...input.manual,...(token?{previewToken:token}:{})}),headers:{"Content-Type":"application/json"}};
 }
 async function review(){
  if(busy||intent)return;const input={group,manual:{...manual},file:mode==="bulk"?file:null};
  if(mode==="bulk"&&!file){setMessage("ابتدا فایل اکسل یا CSV را انتخاب کنید.");return;}
  if(mode==="manual"&&(!manual.displayName.trim()||!manual.mobile.trim()||!manual.reference.trim())){setMessage("اطلاعات لازم فرد را کامل کنید.");return;}
  setBusy(true);clear();
  try{const p=payload(input);const r=await fetch(route+"/preview",{method:"POST",body:p.body,headers:p.headers,cache:"no-store"});const data=await r.json();
   if(!r.ok){setErrors(parseEnrollmentErrors(data?.errors)??[]);setMessage(typeof data?.message==="string"?data.message:"بررسی تأیید نشد.");return;}
   const decoded=parseEnrollmentPreview(data,organizationId);if(!decoded||decoded.memberGroup!==group)throw Error();
   setPreview(decoded);setErrors(decoded.errors);if(!decoded.valid)setMessage("خطاها را اصلاح و دوباره بررسی کنید.");
  }catch{setMessage("بررسی تأیید نشد. دوباره تلاش کنید.");}finally{setBusy(false);}
 }
 async function commit(){
  if(busy||(!intent&&!preview?.valid))return;
  const command=intent??{key:crypto.randomUUID(),input:{group,manual:{...manual},file:mode==="bulk"?file:null},previewToken:preview!.previewToken!};
  setIntent(command);setBusy(true);setMessage("");
  try{const p=payload(command.input,command.previewToken);const r=await fetch(route+"/commit",{method:"POST",body:p.body,headers:{...p.headers,"Idempotency-Key":command.key},cache:"no-store"});const data=await r.json();
   if(!r.ok){setMessage(typeof data?.message==="string"?data.message:"ثبت تأیید نشد.");if(r.status===400||r.status===409){setIntent(null);setPreview(null);}return;}
   const items=parseEnrollmentItems(data?.items,500);if(!items||data.organizationId!==organizationId||data.createdCount!==items.length||items.some(x=>x.memberGroup!==command.input.group||x.state!=="PENDING_VERIFICATION"))throw Error();
   setIntent(null);setPreview(null);setManual({displayName:"",reference:"",mobile:""});setFile(null);setPage(1);reload(v=>v+1);setMessage(new Intl.NumberFormat("fa-IR").format(items.length)+" فرد ثبت شد و در انتظار احراز است.");
  }catch{setMessage("نتیجه ثبت تأیید نشد. برای تلاش دوباره همین درخواست را ارسال کنید.");}finally{setBusy(false);}
 }
 const [exporting,setExporting]=useState(false);
 async function exportRoster(){if(exporting||busy||intent)return;setExporting(true);setMessage("");try{const r=await fetch(route+"?all=true",{cache:"no-store",signal:AbortSignal.timeout(30000)});const d=await r.json();const items=parseEnrollmentItems(d?.items,10000);if(!r.ok||d?.organizationId!==organizationId||d?.all!==true||d?.page!==1||!Number.isSafeInteger(d?.total)||d.total!==d.pageSize||!items||items.length!==d.total)throw Error();const url=URL.createObjectURL(new Blob([organizationRosterXlsx(items)],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}));const a=document.createElement("a");a.href=url;a.download="hana-organization-roster.xlsx";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}catch{setMessage("خروجی کامل افراد تأیید نشد؛ فایل ناقص دریافت نمی‌شود.");}finally{setExporting(false);}}
 const locked=busy||intent!==null||exporting;
 return <section className={styles.panel} aria-label="ثبت افراد سازمان"><div className={styles.heading}><h2>تعریف افراد سازمان</h2><p>ثبت فرد در فهرست سازمان، به‌معنی احراز یا تخصیص اعتبار نیست.</p></div>
 <div className={styles.tabs}><button type="button" className={mode==="manual"?styles.active:""} disabled={locked} onClick={()=>{setMode("manual");clear();}}>ثبت دستی</button><button type="button" className={mode==="bulk"?styles.active:""} disabled={locked} onClick={()=>{setMode("bulk");clear();}}>ثبت گروهی اکسل</button></div>
 <div className={styles.fields}><label>گروه فرد<select aria-label="گروه فرد" value={group} disabled={locked} onChange={e=>{setGroup(e.target.value as EnrollmentGroup);clear();}}><option value="EMPLOYEE">کارمند</option>{supportive&&<option value="SUPPORT_RECIPIENT">مددجو</option>}</select></label>
 {mode==="manual"?<><label>نام و نام خانوادگی<input value={manual.displayName} maxLength={120} disabled={locked} onChange={e=>{setManual(m=>({...m,displayName:e.target.value}));clear();}}/></label><label>شماره موبایل<input dir="ltr" inputMode="tel" value={enrollmentPersianDigits(manual.mobile)} maxLength={20} disabled={locked} onChange={e=>{setManual(m=>({...m,mobile:enrollmentAsciiDigits(e.target.value)}));clear();}}/></label><label>{group==="SUPPORT_RECIPIENT"?"کد ملی":"کد پرسنلی"}<input dir="ltr" inputMode={group==="SUPPORT_RECIPIENT"?"numeric":"text"} value={enrollmentPersianDigits(manual.reference)} maxLength={group==="SUPPORT_RECIPIENT"?10:100} disabled={locked} onChange={e=>{setManual(m=>({...m,reference:enrollmentAsciiDigits(e.target.value)}));clear();}}/></label></>:<><label>فایل افراد (XLSX یا CSV)<span className={styles.filePicker}><input aria-label="فایل افراد (XLSX یا CSV)" type="file" accept=".xlsx,.csv" disabled={locked} onChange={e=>{setFile(e.target.files?.[0]??null);clear();}}/><span className={styles.fileButton}>انتخاب فایل</span><span className={styles.fileName} dir="auto">{file?.name??"فایلی انتخاب نشده"}</span></span></label><p className={styles.note}>هر فایل برای یک گروه است. ستون‌ها: نام، {group==="SUPPORT_RECIPIENT"?"کد ملی":"کد پرسنلی"}، شماره موبایل. شناسه و شماره را به‌صورت متن ذخیره کنید.</p><a download="hana-organization-template.csv" href={"data:text/csv;charset=utf-8,"+encodeURIComponent(template)}>دانلود الگوی قابل باز کردن در اکسل</a></>}</div>
 <div className={styles.actions}><button type="button" disabled={locked} onClick={()=>void review()}>بررسی پیش از ثبت</button>{(preview?.valid||intent)&&<button type="button" disabled={busy} onClick={()=>void commit()}>{intent?"تلاش دوباره ثبت":"تأیید نهایی ثبت"}</button>}</div>
 {message&&<p role="status" className={styles.note}>{message}</p>}
 {errors.length>0&&<div role="alert" className={styles.errors}><h3>خطاهای ثبت</h3>{errors.map((e,i)=><p key={i}>ردیف {new Intl.NumberFormat("fa-IR").format(e.row)}: {e.message}</p>)}</div>}
 {preview&&<div><h3>پیش‌نمایش {new Intl.NumberFormat("fa-IR").format(preview.totalRows)} ردیف</h3><div className={styles.rows}>{preview.rows.map(r=><div key={r.row}><span>{r.displayName}</span><bdi dir="ltr">{enrollmentPersianDigits(r.mobileMasked)}</bdi></div>)}</div>{!preview.valid&&<p className={styles.note}>تا رفع همه خطاها، ثبت گروهی انجام نمی‌شود.</p>}</div>}
 <div className={styles.heading}><h3>افراد ثبت‌شده</h3><p>این فهرست صرفاً متعلق به همین سازمان است.</p><div className={styles.actions}><button type="button" disabled={locked||listError} onClick={()=>void exportRoster()}>{exporting?"در حال آماده‌سازی…":"خروجی اکسل فهرست افراد"}</button></div></div>
 {listError?<p role="alert">دریافت فهرست تأیید نشد.</p>:registered.length===0?<p>فردی در این فهرست ثبت نشده است.</p>:<div className={styles.rows}>{registered.map(r=><div key={r.id}><strong>{r.displayName}</strong><span>{r.memberGroup==="EMPLOYEE"?"کارمند":"مددجو"}</span><bdi dir="ltr">{enrollmentPersianDigits(r.mobileMasked)}</bdi><span>{r.state==="LINKED"?"عضویت تأییدشده":r.state==="REVOKED"?"عضویت لغوشده":"در انتظار احراز"}</span></div>)}</div>}
 <div className={styles.actions}><button disabled={page<=1} onClick={()=>setPage(v=>v-1)}>قبلی</button><button disabled={registered.length<20||page>=10000} onClick={()=>setPage(v=>v+1)}>بعدی</button><button onClick={()=>reload(v=>v+1)}>تازه‌سازی</button></div>
 </section>;
}
