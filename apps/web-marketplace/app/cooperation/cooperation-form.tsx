"use client";
import {useRef,useState,type FormEvent} from "react";
import Link from "next/link";
import {digits,parseLeadInput,type LeadInput} from "../../lib/workforce-contract";
import styles from "./page.module.css";
const faDigits=(value:string)=>digits(value).replace(/[0-9]/g,d=>"۰۱۲۳۴۵۶۷۸۹"[Number(d)]);
export function CooperationForm(){
 const [name,setName]=useState(""),[type,setType]=useState<LeadInput["cooperationType"]>("COMMERCIAL"),[count,setCount]=useState(""),[representative,setRepresentative]=useState(""),[phone,setPhone]=useState("");
 const [busy,setBusy]=useState(false),[accepted,setAccepted]=useState(false),[error,setError]=useState(""),[pending,setPending]=useState(false);
 const intent=useRef<{key:string,body:string}|null>(null),lock=useRef(false);
 const submit=async(e:FormEvent)=>{
  e.preventDefault();if(lock.current||accepted)return;
  if(!intent.current){
   const lead=parseLeadInput({organizationName:name,cooperationType:type,coveredPeople:Number(digits(count)),representativeName:representative,representativeMobile:phone});
   if(!lead){setError("لطفاً اطلاعات را کامل و شماره موبایل معتبر وارد کنید.");return;}
   intent.current={key:crypto.randomUUID(),body:JSON.stringify(lead)};
  }
  lock.current=true;setBusy(true);setPending(true);setError("");
  try{
   const response=await fetch("/api/cooperation",{method:"POST",cache:"no-store",credentials:"omit",headers:{"Content-Type":"application/json","Idempotency-Key":intent.current.key},body:intent.current.body});
   const body=await response.json().catch(()=>null);
   if(response.status===202&&body?.accepted===true){setAccepted(true);intent.current=null;setPending(false);return;}
   if([400,403,409,429].includes(response.status)){intent.current=null;setPending(false);setError(body?.message||"درخواست ثبت نشد.");}
   else setError("نتیجه قطعی نیست. برای پیگیری، همین درخواست را دوباره ارسال کنید.");
  }catch{setError("ارتباط برقرار نشد؛ همین درخواست را دوباره ارسال کنید.");}
  finally{lock.current=false;setBusy(false);}
 };
 return <main className={styles.main} dir="rtl">
  <div className={styles.intro}><span>همراهی با حنا</span><h1>همکاری سازمانی</h1><p>برای خرید سازمانی یا برنامه‌های حمایتی، اطلاعات مجموعه خود را ثبت کنید. تیم حنا برای هماهنگی با شما تماس می‌گیرد.</p></div>
  {accepted?<section className={styles.card}><div className={styles.success} aria-hidden="true">✓</div><h2>درخواست شما ثبت شد</h2><p role="status">تیم حنا پس از بررسی برای ادامه همکاری با شما تماس خواهد گرفت. از همراهی شما سپاسگزاریم.</p><Link className={styles.button} href="/">بازگشت به حنا</Link></section>:
  <form className={styles.card} onSubmit={submit}><h2>اطلاعات همکاری</h2>
   <fieldset disabled={busy||pending} className={styles.fields}>
    <label>نام سازمان یا شرکت<input required maxLength={200} value={name} onChange={e=>setName(e.target.value)} autoComplete="organization"/></label>
    <label>نوع همکاری<select value={type} onChange={e=>setType(e.target.value as LeadInput["cooperationType"])}><option value="COMMERCIAL">خرید سازمانی</option><option value="SUPPORTIVE">حمایتی</option><option value="BOTH">هر دو</option></select></label>
    <label>تعداد افراد تحت پوشش<input required inputMode="numeric" value={faDigits(count)} maxLength={9} onChange={e=>setCount(e.target.value)}/></label>
    <label>نام و نام خانوادگی نماینده<input required maxLength={120} value={representative} onChange={e=>setRepresentative(e.target.value)} autoComplete="name"/></label>
    <label>شماره موبایل نماینده<input required inputMode="tel" dir="ltr" maxLength={11} value={faDigits(phone)} onChange={e=>setPhone(e.target.value)} autoComplete="tel-national" placeholder="۰۹…"/></label>
   </fieldset>
   <p className={styles.note}>اطلاعات تماس صرفاً برای بررسی و پیگیری همکاری استفاده می‌شود. ثبت درخواست به معنی ایجاد حساب یا تأیید همکاری نیست.</p>
   {error&&<p role="alert" className={styles.error}>{error}</p>}
   <button className={styles.button} disabled={busy} type="submit">{busy?"در حال ثبت…":pending?"تلاش دوباره":"ثبت درخواست همکاری"}</button>
  </form>}
 </main>;
}
