"use client";
import {useEffect,useState} from "react";
import styles from "./organization-enrollment-form.module.css";
import {enrollmentPersianDigits as fa,enrollmentAsciiDigits as ascii} from "../lib/organization-enrollment";
type Scores=Record<"health"|"hardship"|"age"|"size"|"care"|"education",number>;
type Member={membershipId:string;name:string|null;version:number;ready:boolean;provinceId:string|null;cityId:string|null;scores:Scores|null;evidenceReference:string|null};
type Snapshot={year:number;month:number;digest:string;total:number;ready:number;confirmed:boolean;confirmedAtUtc:string|null;rows:Member[]};
type Location={id:string;name:string};
const fields: [keyof Scores,string][]=[["health","سلامت و درمان"],["hardship","فشار معیشتی"],["age","سن و وابستگی"],["size","اندازه خانوار"],["care","مراقبت و حمایت"],["education","تحصیلات"]];
const number=(n:number)=>n.toLocaleString("fa-IR");
const load=async<T,>(url:string):Promise<T>=>{const r=await fetch(url,{cache:"no-store"});if(!r.ok)throw Error();return r.json()};
export function OrganizationMonthlySupport({organizationId}:{organizationId:string}){
 const [view,setView]=useState<Snapshot|null>(null),[error,setError]=useState(""),[busy,setBusy]=useState(false),[reload,setReload]=useState(0),[member,setMember]=useState(""),[provinces,setProvinces]=useState<Location[]>([]),[cities,setCities]=useState<Location[]>([]),[province,setProvince]=useState(""),[city,setCity]=useState(""),[scores,setScores]=useState<Partial<Scores>>({}),[evidence,setEvidence]=useState(""),[confirm,setConfirm]=useState(false),[locationReady,setLocationReady]=useState(false);
 const route="/api/organization/roster/"+organizationId+"/monthly-support";
 useEffect(()=>{let active=true;setError("");setView(null);setConfirm(false);void load<Snapshot>(route).then(x=>{if(active)setView(x)}).catch(()=>{if(active)setError("وضعیت ماهانه دریافت نشد.")});return()=>{active=false}},[route,reload]);
 useEffect(()=>{let active=true;void load<{items:Location[]}>("/api/geography/provinces").then(x=>{if(active)setProvinces(x.items)}).catch(()=>{if(active)setError("استان‌ها دریافت نشدند.")});return()=>{active=false}},[]);
 useEffect(()=>{let active=true;setCities([]);setLocationReady(false);if(province)void load<{items:Location[]}>("/api/geography/cities?provinceId="+province).then(x=>{if(active){setCities(x.items);setLocationReady(true)}}).catch(()=>{if(active)setError("شهرها دریافت نشدند.")});return()=>{active=false}},[province]);
 const selected=view?.rows.find(m=>m.membershipId===member);
 function choose(id:string){setMember(id);const m=view?.rows.find(x=>x.membershipId===id);setProvince(m?.provinceId??"");setCity(m?.cityId??"");setScores(m?.scores??{});setEvidence(m?.evidenceReference??"");}
 async function send(method:string,body:object){
  if(busy||!view)return;setBusy(true);setError("");try{
   const r=await fetch(route,{method,headers:{"Content-Type":"application/json","Idempotency-Key":crypto.randomUUID()},body:JSON.stringify({organizationId,year:view.year,month:view.month,...body})});
   if(!r.ok)throw Error();choose("");setReload(x=>x+1);
  }catch{setError("ثبت انجام نشد؛ اطلاعات یا عضویت تغییر کرده است. دوباره بررسی کنید.")}finally{setBusy(false)}
 }
 return <section className={styles.card} dir="rtl"><h2>بازبینی ماهانه مددجویان</h2><p>برای تخصیص جدید، داده‌های مستند همه مددجویان همین ماه را تکمیل و فهرست را تأیید کنید. اعتبارهای قبلی با تغییر فهرست حذف نمی‌شوند.</p>{error&&<p role="alert">{error}</p>}{!view?<button type="button" onClick={()=>setReload(x=>x+1)}>تلاش دوباره</button>:<>
 <p>ماه {number(view.year)}/{number(view.month)} · {number(view.ready)} از {number(view.total)} پرونده آماده · {view.confirmed?"تأیید شده":"نیازمند تأیید"}</p>
 <div className={styles.fields}><label>مددجو<select value={member} disabled={busy} onChange={e=>choose(e.target.value)}><option value="">انتخاب مددجو</option>{view.rows.map((m,i)=><option value={m.membershipId} key={m.membershipId}>{m.name??"پرونده "+number(i+1)} · {m.ready?"آماده":"نیاز به تکمیل"}</option>)}</select></label>
 <label>استان<select value={province} disabled={busy||!selected} onChange={e=>{setProvince(e.target.value);setCity("")}}><option value="">انتخاب استان</option>{provinces.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
 <label>شهر یا منطقه غیرشهری<select value={city} disabled={busy||!locationReady} onChange={e=>setCity(e.target.value)}><option value="">منطقه غیرشهری</option>{cities.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
 {fields.map(([key,label])=><label key={key}>{label}<select value={scores[key]??""} onChange={e=>setScores(s=>({...s,[key]:e.target.value===""?undefined:Number(e.target.value)}))} disabled={busy||!selected}><option value="">انتخاب امتیاز مستند</option>{[0,1,2,3].map(n=><option key={n} value={n}>{number(n)}</option>)}</select></label>)}
 <label>مرجع سند ارزیابی<input value={evidence} maxLength={240} onChange={e=>setEvidence(e.target.value)}/></label></div>
 <button type="button" disabled={busy||!selected||!province||!locationReady||fields.some(([k])=>scores[k]===undefined)||!evidence.trim()} onClick={()=>void send("POST",{rows:[{membershipId:member,provinceId:province,cityId:city||null,scores,evidenceReference:evidence.trim(),expectedVersion:selected?.version??0}]})}>ثبت اطلاعات مددجو</button>
 <hr/><label><input type="checkbox" checked={confirm} disabled={busy||view.confirmed||view.ready!==view.total||!view.total} onChange={e=>setConfirm(e.target.checked)}/> صحت و به‌روز بودن فهرست همین ماه را تأیید می‌کنم.</label>
 <button type="button" disabled={!confirm||busy||view.confirmed||view.ready!==view.total||!view.total} onClick={()=>void send("PUT",{digest:view.digest})}>تأیید نهایی فهرست ماهانه</button></>}</section>
}
