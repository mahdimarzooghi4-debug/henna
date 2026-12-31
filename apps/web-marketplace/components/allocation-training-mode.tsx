"use client";
import {useEffect,useState} from "react";
import {useAdminAccess} from "./admin-shell";
import styles from "../app/admin/allocation-proposals/page.module.css";
type Mode={mode:"MANUAL"|"AUTOMATIC";version:number;scheduledReady:boolean;engine:"XGBOOST";active:false};
export function TrainingModePanel(){
 const a=useAdminAccess(),actor=a.kind==="ready"&&a.caps.admin?a.caps.accountId:null;
 const [value,setValue]=useState<Mode|null>(null),[mode,setMode]=useState<Mode["mode"]>("MANUAL"),[busy,setBusy]=useState(false),[error,setError]=useState(""),[revision,reload]=useState(0);
 const route="/api/admin/allocation-proposals/research/training-mode";
 useEffect(()=>{if(!actor)return;let active=true;void fetch(route,{cache:"no-store",headers:{"X-Hana-Expected-Actor":actor}}).then(async r=>{if(!r.ok)throw Error();return r.json()}).then((data:Mode)=>{if(active){setValue(data);setMode(data.mode)}}).catch(()=>{if(active)setError("تنظیم آموزش دریافت نشد.")});return()=>{active=false}},[actor,revision]);
 async function save(){if(!actor||!value||busy)return;setBusy(true);setError("");
  try{const r=await fetch(route,{method:"POST",headers:{"Content-Type":"application/json","Idempotency-Key":crypto.randomUUID(),"X-Hana-Expected-Actor":actor},body:JSON.stringify({mode,expectedVersion:value.version})});if(!r.ok)throw Error();reload(v=>v+1)}catch{setError("تنظیم آموزش ثبت نشد.")}finally{setBusy(false)}
 }
 return <section className={styles.card}><h2>مدل یادگیری حنا: XGBoost</h2><p>فرمول مصوب، مبنای تخصیص واقعی است. مدل جدید فقط برای ارزیابی و بررسی انسانی آماده می‌شود.</p>
 <label>روش آموزش<select disabled={!value||busy} value={mode} onChange={e=>setMode(e.target.value as Mode["mode"])}><option value="MANUAL">دستی</option><option value="AUTOMATIC">خودکار دوره‌ای</option></select></label>
 <button type="button" disabled={!value||mode===value.mode||busy} onClick={()=>void save()}>ذخیره روش آموزش</button>
 {value?.mode==="AUTOMATIC"&&!value.scheduledReady&&<p className={styles.note}>آموزش خودکار انتخاب شده؛ تنظیم زمان اجرا و حساب مجاز هنوز تکمیل نشده است.</p>}
 {value?.mode==="AUTOMATIC"&&value.scheduledReady&&<p className={styles.note}>آموزش دوره‌ای با داده معتبر و کافی انجام می‌شود؛ مدل بدون تأیید انسانی فعال نمی‌شود.</p>}
 {error&&<p role="alert">{error}</p>}</section>
}
