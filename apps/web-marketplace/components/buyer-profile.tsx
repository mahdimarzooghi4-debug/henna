"use client";
import Link from "next/link";
import {useEffect,useRef,useState} from "react";
import {BuyerCommerceError,buyerGet,buyerPost,commerceIntent,resolveBuyerAccount,checkoutMoney,retainBuyerIntent,type CommerceIntent} from "../lib/buyer-commerce";
import {buyerInvoiceLabels,companyFields,emptyBuyerCompany,normalizeBuyerCompany,validBuyerCompany,validBuyerName,type BuyerCompanyFields,type BuyerProfile,type BuyerCompanyInvoice} from "../../../packages/buyer-commerce/profile";
import {BuyerAccountNav} from "./buyer-account-nav";
import styles from "./figma-buyer-profile.module.css";
import accountStyles from "./figma-buyer-account.module.css";
import {toPersianDigits} from "../lib/normalize-digits";
export function BuyerProfileScreen(){
 const [profile,setProfile]=useState<BuyerProfile|null>(null),[name,setName]=useState(""),[company,setCompany]=useState<BuyerCompanyFields>(emptyBuyerCompany);
 const [invoices,setInvoices]=useState<BuyerCompanyInvoice[]>([]),[page,setPage]=useState(1),[busy,setBusy]=useState(true),[notice,setNotice]=useState(""),[denied,setDenied]=useState(false);
 const [editing,setEditing]=useState(false),[pending,setPending]=useState<CommerceIntent|null>(null);
 const actor=useRef<string|null>(null),alive=useRef(true),lock=useRef(false);
 async function reload(expected:string){
  const next=await buyerGet<BuyerProfile>("profile");
  if(await resolveBuyerAccount()!==expected)throw new BuyerCommerceError(409,"CHECKOUT_ACCOUNT_CHANGED");
  if(!alive.current)return;setProfile(next);setName(next.name);setCompany(next.company??emptyBuyerCompany);
 }
 useEffect(()=>{alive.current=true;const abort=new AbortController();void(async()=>{try{const id=await resolveBuyerAccount(abort.signal);if(abort.signal.aborted)return;actor.current=id;await reload(id);if(!abort.signal.aborted)setBusy(false);}catch(e){if(!abort.signal.aborted){setDenied(e instanceof BuyerCommerceError&&e.status===401);setNotice(e instanceof Error?e.message:"اطلاعات حساب قابل دریافت نیست.");}}})();return()=>{abort.abort();alive.current=false;actor.current=null;};},[]);
 useEffect(()=>{if(!profile)return;const abort=new AbortController();const expected=actor.current;void buyerGet<BuyerCompanyInvoice[]>("company-invoices?page="+page,abort.signal).then(async v=>{if(!abort.signal.aborted&&expected&&await resolveBuyerAccount(abort.signal)===expected)setInvoices(v);}).catch(()=>{if(!abort.signal.aborted)setNotice("درخواست‌های فاکتور قابل دریافت نیست.");});return()=>abort.abort();},[page,profile]);
 async function save(path:"profile"|"company",draft:object){
  const expected=actor.current;if(!expected||lock.current||!profile)return;
  lock.current=true;setBusy(true);setNotice("");
  const request=pending??commerceIntent(null,path,draft);setPending(request);
  try{await buyerPost(request,expected);if(!alive.current)return;setPending(null);await reload(expected);setNotice("اطلاعات ذخیره شد.");if(request.path==="company")setEditing(false);}
  catch(e){if(!alive.current)return;const error=e instanceof BuyerCommerceError?e:new BuyerCommerceError(503);if(!retainBuyerIntent(error)){setPending(null);if(error.status===409)try{await reload(expected);}catch{}}if(error.code==="CHECKOUT_ACCOUNT_CHANGED"||error.status===401){actor.current=null;setProfile(null);setCompany(emptyBuyerCompany);setName("");setInvoices([]);setPending(null);setDenied(true);}setNotice(retainBuyerIntent(error)?"نتیجه ذخیره قطعی نیست؛ همان درخواست را دوباره بررسی کنید.":error.message);}
  finally{lock.current=false;if(alive.current)setBusy(false);}
 }
 return <main className={accountStyles.page} dir="rtl"><div className={accountStyles.layout}><BuyerAccountNav active="account"/><section className={accountStyles.content}>
 <header className={accountStyles.summary}><h1>اطلاعات حساب</h1><p>برای خرید عادی، نام و شماره همراه کافی است.</p></header>
 {!!notice&&<p role="status" className={styles.notice}>{notice}</p>}
 {denied&&<Link href="/auth?returnTo=/buyer/profile">ورود به حنا</Link>}
 {!profile?<p>اطلاعات حساب قابل نمایش نیست. {!notice?"در حال دریافت…":<button onClick={()=>location.reload()}>تلاش دوباره</button>}</p>:<>
 <form className={styles.form} onSubmit={e=>{e.preventDefault();if(validBuyerName(name)&&!pending)void save("profile",{name:name.trim(),expectedVersion:profile.version});}}>
 <h2>مشخصات شخصی</h2><label>نام و نام خانوادگی<input value={name} onChange={e=>setName(e.target.value)} maxLength={120} disabled={busy||!!pending} required autoComplete="name"/></label>
 <label>شماره همراه تأییدشده<input value={toPersianDigits(profile.mobile)} readOnly/></label>
 <div className={styles.actions}><button disabled={busy||!!pending||!validBuyerName(name)}>ذخیره اطلاعات</button><Link href="/checkout">ادامه خرید</Link></div></form>
 <article className={accountStyles.legalCard}><h2>اعتبار حمایتی</h2><p>{profile.supportiveCreditIdentity==="VERIFIED"?"احراز هویت سازمانی تأیید شده است؛ اعتبارهای مجاز در بخش اعتبار من نمایش داده می‌شوند.":"برای استفاده از اعتبار حمایتی، کد ملی باید از مسیر سازمان مربوط تأیید شود. برای خرید عادی نیازی به ارائه کد ملی نیست."}</p><Link href="/benefits?section=credits">اعتبارهای من</Link></article>
 <article className={accountStyles.legalCard}><div className={accountStyles.legalHeading}><h2>اطلاعات شرکت</h2><p>مشخصات شرکت برای ثبت درخواست فاکتور رسمی خرید حقوقی استفاده می‌شود.</p></div>
 {!editing?<><p>{profile.company?profile.company.name:"هنوز مشخصات شرکت ثبت نشده است."}</p><button className={accountStyles.edit} type="button" disabled={busy||!!pending} onClick={()=>setEditing(true)}>{profile.company?"ویرایش اطلاعات":"تکمیل مشخصات شرکت"}</button></>:<form className={accountStyles.companyForm} onSubmit={e=>{e.preventDefault();if(validBuyerCompany(company)&&!pending)void save("company",{...normalizeBuyerCompany(company),expectedVersion:profile.company?.version??0});}}>
 <div className={accountStyles.fields}>{companyFields.map(([key,label,max])=><label key={key}>{label}<input value={company[key]} disabled={busy||!!pending} maxLength={max} inputMode={["name","address"].includes(key)?"text":"numeric"} onChange={e=>setCompany(c=>({...c,[key]:e.target.value}))}/></label>)}</div>
 <div className={accountStyles.legalActions}><button type="submit" className={accountStyles.edit} disabled={busy||!!pending||!validBuyerCompany(company)}>ذخیره مشخصات شرکت</button><button type="button" className={accountStyles.view} disabled={busy||!!pending} onClick={()=>{setCompany(profile.company??emptyBuyerCompany);setEditing(false);}}>انصراف</button></div></form>}
 <p>صدور رسمی نیازمند اتصال سامانه مالی است؛ ثبت اطلاعات به معنی صدور فاکتور نیست.</p></article>
 <article className={accountStyles.legalCard}><h2>درخواست‌های فاکتور رسمی</h2>{invoices.length===0?<p>در این صفحه درخواستی ثبت نشده است.</p>:invoices.map(i=><div key={i.orderId}><Link href={"/orders/"+i.orderId}>{i.companyName}</Link><p>{checkoutMoney(i.totalRial)} · {buyerInvoiceLabels[i.state]}</p></div>)}<div className={accountStyles.legalActions}><button disabled={page<=1} onClick={()=>setPage(p=>p-1)}>قبلی</button><button disabled={invoices.length<20||page>=10000} onClick={()=>setPage(p=>p+1)}>بعدی</button></div></article>
 {pending&&<button type="button" disabled={busy} onClick={()=>void save(pending.path as "profile"|"company",{})}>تکرار امن همان ذخیره</button>}
 </>}
 </section></div></main>;
}
