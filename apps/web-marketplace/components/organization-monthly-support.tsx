"use client";
import {useEffect,useState} from "react";
import styles from "./organization-enrollment-form.module.css";
type Scores=Record<"health"|"hardship"|"age"|"size"|"care"|"education",number>;
type Indicators=Record<keyof Scores,string>;
type Member={membershipId:string;name:string|null;version:number;ready:boolean;provinceId:string|null;cityId:string|null;scores:Scores|null;indicators:Indicators|null;evidenceReference:string|null};
type BulkRow={membershipId:string;provinceId:string;cityId:string|null;scores:Scores;indicators:Indicators;evidenceReference:string;expectedVersion:number};
type Snapshot={year:number;month:number;digest:string;total:number;ready:number;confirmed:boolean;confirmedAtUtc:string|null;confirmedByName?:string|null;rows:Member[]};
type Location={id:string;name:string};
const fields: [keyof Scores,string][]=[["health","سلامت و درمان"],["hardship","فشار معیشتی"],["age","سن و وابستگی"],["size","اندازه خانوار"],["care","مراقبت و حمایت"],["education","تحصیلات"]];
const number=(n:number)=>n.toLocaleString("fa-IR");
const load=async<T,>(url:string):Promise<T>=>{const r=await fetch(url,{cache:"no-store"});if(!r.ok)throw Error();return r.json()};
export function OrganizationMonthlySupport({organizationId}:{organizationId:string}){
 const [view,setView]=useState<Snapshot|null>(null),[error,setError]=useState(""),[busy,setBusy]=useState(false),[reload,setReload]=useState(0),[member,setMember]=useState(""),[provinces,setProvinces]=useState<Location[]>([]),[cities,setCities]=useState<Location[]>([]),[province,setProvince]=useState(""),[city,setCity]=useState(""),[scores,setScores]=useState<Partial<Scores>>({}),[indicators,setIndicators]=useState<Partial<Indicators>>({}),[evidence,setEvidence]=useState(""),[confirm,setConfirm]=useState(false),[locationReady,setLocationReady]=useState(false);
 const [bulk,setBulk]=useState<BulkRow[]|null>(null),[file,setFile]=useState<File|null>(null),[templatePage,setTemplatePage]=useState(0);
 const route="/api/organization/roster/"+organizationId+"/monthly-support";
 useEffect(()=>{let active=true;setError("");setView(null);setConfirm(false);setBulk(null);void load<Snapshot>(route).then(x=>{if(active)setView(x)}).catch(()=>{if(active)setError("وضعیت ماهانه دریافت نشد.")});return()=>{active=false}},[route,reload]);
 useEffect(()=>{let active=true;void load<{items:Location[]}>("/api/geography/provinces").then(x=>{if(active)setProvinces(x.items)}).catch(()=>{if(active)setError("استان‌ها دریافت نشدند.")});return()=>{active=false}},[]);
 useEffect(()=>{let active=true;setCities([]);setLocationReady(false);if(province)void load<{items:Location[]}>("/api/geography/cities?provinceId="+province).then(x=>{if(active){setCities(x.items);setLocationReady(true)}}).catch(()=>{if(active)setError("شهرها دریافت نشدند.")});return()=>{active=false}},[province]);
 const selected=view?.rows.find(m=>m.membershipId===member);
 function choose(id:string){setMember(id);const m=view?.rows.find(x=>x.membershipId===id);setProvince(m?.provinceId??"");setCity(m?.cityId??"");setScores(m?.scores??{});setIndicators(m?.indicators??{});setEvidence(m?.evidenceReference??"");}
 async function send(method:string,body:object){
  if(busy||!view)return;setBusy(true);setError("");try{
   const r=await fetch(route,{method,headers:{"Content-Type":"application/json","Idempotency-Key":crypto.randomUUID()},body:JSON.stringify({organizationId,year:view.year,month:view.month,...body})});
   if(!r.ok)throw Error();choose("");setReload(x=>x+1);
  }catch{setError("ثبت انجام نشد؛ اطلاعات یا عضویت تغییر کرده است. دوباره بررسی کنید.")}finally{setBusy(false)}
 }

 function downloadTemplate(){
  if(!view)return;
  const cell=(v:unknown)=>{const text=String(v??"");return '"'+(/^[=+\-@]/.test(text)?"'":"")+text.replace(/"/g,'""')+'"';};
  const header="membershipId,provinceId,cityId,health,hardship,age,size,care,education,evidenceReference,expectedVersion,displayName,healthDetail,hardshipDetail,ageDetail,sizeDetail,careDetail,educationDetail";
  const lines=view.rows.slice(templatePage*100,(templatePage+1)*100).map(m=>[m.membershipId,m.provinceId,m.cityId,...fields.map(([k])=>m.scores?.[k]),m.evidenceReference,m.version,m.name,...fields.map(([k])=>m.indicators?.[k])].map(cell).join(","));
  const url=URL.createObjectURL(new Blob(["\ufeff",header,"\r\n",lines.join("\r\n")],{type:"text/csv;charset=utf-8"}));
  const a=document.createElement("a");a.href=url;a.download="monthly-support.csv";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 }
 async function previewFile(){
  if(!file||!view||busy)return;setBusy(true);setError("");setBulk(null);
  try{const data=new FormData();data.set("file",file);const r=await fetch(route+"/import",{method:"POST",body:data});if(!r.ok)throw Error();
    const result=await r.json();if(result.year!==view.year||result.month!==view.month||!Array.isArray(result.rows)||result.rows.length<1||result.rows.length>100||result.rows.length!==result.count||result.rows.some((v:BulkRow)=>!view.rows.some(m=>m.membershipId===v.membershipId&&m.version===v.expectedVersion)))throw Error();setBulk(result.rows);
  }catch{setError("فایل یا نسخه اطلاعات نیاز به اصلاح دارد.")}finally{setBusy(false)}
 }
 return <section className={`${styles.panel} ${styles.monthlyPanel}`} dir="rtl"><h2>بازبینی ماهانه مددجویان</h2><p>برای تخصیص جدید، فهرست و داده‌های همه مددجویان همین ماه را بررسی و تأیید کنید. اطلاعات تأییدشده ماه قبل در صورت اعتبار به‌صورت پیش‌فرض نمایش داده می‌شود؛ موارد تغییرکرده را اصلاح کنید. اعتبارهای قبلی با تغییر فهرست حذف نمی‌شوند. در شرح مستند فقط وضعیت لازم برای امتیاز را بنویسید؛ اطلاعات هویتی، تشخیص پزشکی یا مدارک حساس را وارد نکنید.</p>{error&&<p role="alert">{error}</p>}{!view?<button type="button" onClick={()=>setReload(x=>x+1)}>تلاش دوباره</button>:<>
 <p>ماه {view.year.toLocaleString("fa-IR",{useGrouping:false})}/{number(view.month)} · {number(view.ready)} از {number(view.total)} پرونده آماده · {view.confirmed?"تأیید شده":"نیازمند تأیید"}</p>{view.confirmed&&view.confirmedAtUtc&&<p>تأییدکننده: {view.confirmedByName??"نام ثبت نشده"} · {new Date(view.confirmedAtUtc).toLocaleString("fa-IR")}</p>}
 <div className={styles.fields}><label>مددجو<select aria-label="مددجو" value={member} disabled={busy} onChange={e=>choose(e.target.value)}><option value="">انتخاب مددجو</option>{view.rows.map((m,i)=><option value={m.membershipId} key={m.membershipId}>{m.name??"پرونده "+number(i+1)} · {m.ready?"آماده":"نیاز به تکمیل"}</option>)}</select></label>
 <label>استان<select aria-label="استان" value={province} disabled={busy||!selected} onChange={e=>{setProvince(e.target.value);setCity("")}}><option value="">انتخاب استان</option>{provinces.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
 <label>شهر یا منطقه غیرشهری<select aria-label="شهر یا منطقه غیرشهری" value={city} disabled={busy||!locationReady} onChange={e=>setCity(e.target.value)}><option value="">منطقه غیرشهری</option>{cities.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
 {fields.map(([key,label])=><div key={key}><label>{label} (شرح مستند)<input value={indicators[key]??""} maxLength={240} disabled={busy||!selected} onChange={e=>setIndicators(v=>({...v,[key]:e.target.value}))}/></label><label>امتیاز مصوب {label}<select value={scores[key]??""} onChange={e=>setScores(s=>({...s,[key]:e.target.value===""?undefined:Number(e.target.value)}))} disabled={busy||!selected}><option value="">انتخاب امتیاز مستند</option>{[0,1,2,3].map(n=><option key={n} value={n}>{number(n)}</option>)}</select></label></div>)}
 <label>مرجع سند ارزیابی<input value={evidence} maxLength={240} onChange={e=>setEvidence(e.target.value)}/></label></div>
 <button type="button" disabled={busy||!selected||!province||!locationReady||fields.some(([k])=>scores[k]===undefined||!indicators[k]?.trim())||!evidence.trim()} onClick={()=>void send("POST",{rows:[{membershipId:member,provinceId:province,cityId:city||null,scores,indicators,evidenceReference:evidence.trim(),expectedVersion:selected?.version??0}]})}>ثبت اطلاعات مددجو</button>
 <hr/><h3>ثبت گروهی از اکسل</h3><p>قالب ماهانه شامل حداکثر صد پرونده است. شناسه‌ها و شماره نسخه را تغییر ندهید؛ اطلاعات استان و شهر از فهرست رسمی حنا خوانده می‌شود.</p><button type="button" onClick={downloadTemplate} disabled={busy}>دریافت قالب اکسل (CSV)</button>
 <div><button type="button" disabled={templatePage===0} onClick={()=>setTemplatePage(x=>x-1)}>قبلی</button><span> بخش {number(templatePage+1)} از {number(Math.max(1,Math.ceil(view.total/100)))} </span><button type="button" disabled={(templatePage+1)*100>=view.total} onClick={()=>setTemplatePage(x=>x+1)}>بعدی</button></div>
 <label>فایل XLSX یا CSV<input aria-label="فایل XLSX یا CSV" type="file" accept=".xlsx,.csv" disabled={busy} onChange={e=>{setFile(e.target.files?.[0]??null);setBulk(null)}}/></label><button type="button" disabled={busy||!file} onClick={()=>void previewFile()}>بررسی فایل</button>
 {bulk&&<><p>تعداد پرونده‌های معتبر: {number(bulk.length)}</p><ul>{bulk.map(v=><li key={v.membershipId}>{view.rows.find(m=>m.membershipId===v.membershipId)?.name??"پرونده معتبر"} · {fields.map(([k,l])=>l+" "+number(v.scores[k])).join("، ")}</li>)}</ul><button type="button" disabled={busy} onClick={()=>void send("POST",{rows:bulk})}>ثبت اطلاعات پیش‌نمایش‌شده</button></>}
 <hr/><label><input type="checkbox" checked={confirm} disabled={busy||view.confirmed||view.ready!==view.total||!view.total} onChange={e=>setConfirm(e.target.checked)}/> صحت و به‌روز بودن فهرست همین ماه را تأیید می‌کنم.</label>
 <button type="button" disabled={!confirm||busy||view.confirmed||view.ready!==view.total||!view.total} onClick={()=>void send("PUT",{digest:view.digest})}>تأیید نهایی فهرست ماهانه</button></>}</section>
}
