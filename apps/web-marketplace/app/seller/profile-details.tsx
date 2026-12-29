"use client";
import {useEffect,useState} from "react";
import {loadSellerDraft,type SellerPreflight} from "../../lib/seller-draft-preflight";
import {resolveBuyerAccount} from "../../lib/buyer-commerce";
export function SellerProfileDetails({actor}:{actor:string}){
 const [profile,setProfile]=useState<Extract<SellerPreflight,{status:"submitted"}>|null>(null),[failed,setFailed]=useState(false),[revision,retry]=useState(0);
 useEffect(()=>{const abort=new AbortController();setFailed(false);setProfile(null);
 void(async()=>{try{if(await resolveBuyerAccount(abort.signal)!==actor)throw Error();const v=await loadSellerDraft(fetch,abort.signal);if(v.status!=="submitted"||await resolveBuyerAccount(abort.signal)!==actor)throw Error();if(!abort.signal.aborted)setProfile(v);}catch{if(!abort.signal.aborted)setFailed(true);}})();
 return()=>abort.abort();},[actor,revision]);
 function field(label:string,value:string|null|undefined){return <div key={label}><dt>{label}</dt><dd>{value||"ثبت نشده"}</dd></div>;}
 return <section className="seller-commerce__section" id="seller-profile"><div id="seller-activity" tabIndex={-1}/><h3>اطلاعات کسب‌وکار</h3>
 {failed?<><p role="status">دریافت اطلاعات تأیید نشد.</p><button type="button" className="commerce-button" onClick={()=>retry(x=>x+1)}>تلاش دوباره</button></>:!profile?<p role="status">در حال دریافت اطلاعات…</p>:<>
 <dl className="seller-commerce__facts">{field("نام فروشگاه",profile.fields.storeName)}{field("نام کسب‌وکار",profile.businessName)}{field("نوع متقاضی",profile.applicantType==="LEGAL"?"حقوقی":"حقیقی")}{field("تلفن کاری",profile.businessPhone)}{field("نشانی ثبت‌شده",profile.fields.address)}{field("کد پستی",profile.fields.postalCode)}{profile.applicantType==="LEGAL"&&<>{field("نام حقوقی",profile.legalName)}{field("شناسه ملی",profile.legalNationalId)}{field("شماره ثبت",profile.legalRegistrationNumber)}{field("کد اقتصادی",profile.legalEconomicCode)}</>}</dl>
 <section><h3>محدوده فعالیت</h3><dl className="seller-commerce__facts">{field("استان",profile.activityProvinceName)}{field("شهر",profile.activityCityName)}{field("نشانی فعالیت",profile.activityAddress)}{field("ساعات فعالیت",profile.activityHours)}{field("محدوده",profile.serviceArea)}{field("دریافت حضوری",profile.pickup===true?"بله":profile.pickup===false?"خیر":null)}</dl></section>
 </>}</section>;
}
