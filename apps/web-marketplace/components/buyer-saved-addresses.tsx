"use client";
import Link from "next/link";
import {useCallback,useEffect,useRef,useState} from "react";
import {BuyerAccountNav} from "./buyer-account-nav";
import {CoordinateMapPicker} from "./coordinate-map-picker";
import {buyerGet,buyerPost,buyerAddressPoint,BuyerCommerceError,commerceIntent,resolveBuyerAccount,retainBuyerIntent,type CommerceIntent,type BuyerAddress} from "../lib/buyer-commerce";
import {addressDraft,addressResponseMatches,addressSaveInput,addressTitle,readAllBuyerAddresses,type AddressDraft,type SavedAddressPath} from "../../../packages/buyer-commerce/saved-addresses";
import accountStyles from "./figma-buyer-account.module.css";

type Reference={id:string;name:string};
type Pending={intent:CommerceIntent;account:string;path:SavedAddressPath};
export function BuyerSavedAddresses(){
 const [items,setItems]=useState<BuyerAddress[]|null>(null),[draft,setDraft]=useState<AddressDraft|null>(null),[deleting,setDeleting]=useState<BuyerAddress|null>(null);
 const [error,setError]=useState(""),[denied,setDenied]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState("");
 const [pending,setPending]=useState<Pending|null>(null),[provinces,setProvinces]=useState<Reference[]>([]),[province,setProvince]=useState(""),[cities,setCities]=useState<Reference[]>([]);
 const actor=useRef<string|null>(null),lock=useRef(false);
 const load=useCallback(async(signal?:AbortSignal)=>{
  try{
   const account=await resolveBuyerAccount(signal);
   const addresses=await readAllBuyerAddresses(page=>buyerGet<BuyerAddress[]>("addresses?page="+page,signal));
   if(await resolveBuyerAccount(signal)!==account)throw new BuyerCommerceError(503,"CHECKOUT_ACCOUNT_CHANGED");
   if(signal?.aborted)return;
   if(actor.current!==null&&actor.current!==account){setDraft(null);setDeleting(null);setPending(null);}
   actor.current=account;setItems(addresses);setDenied(false);setError("");
  }catch(e){if(signal?.aborted)return;setItems(null);setDenied(e instanceof BuyerCommerceError&&e.status===401);setError("دریافت نشانی‌ها تأیید نشد.");}
 },[]);
 useEffect(()=>{const abort=new AbortController();void load(abort.signal);return()=>abort.abort();},[load]);
 useEffect(()=>{
  if(!draft)return;const abort=new AbortController();
  void fetch("/api/geography/provinces",{cache:"no-store",credentials:"omit",signal:abort.signal}).then(async r=>{if(!r.ok)throw Error();const v=await r.json();if(!Array.isArray(v.items))throw Error();if(!abort.signal.aborted)setProvinces(v.items);}).catch(()=>{if(!abort.signal.aborted)setError("فهرست استان‌ها دریافت نشد.");});
  return()=>abort.abort();
 },[!!draft]);
 useEffect(()=>{
  setCities([]);if(!province)return;const abort=new AbortController();
  void fetch("/api/geography/cities?provinceId="+encodeURIComponent(province),{cache:"no-store",credentials:"omit",signal:abort.signal}).then(async r=>{if(!r.ok)throw Error();const v=await r.json();if(!Array.isArray(v.items))throw Error();if(!abort.signal.aborted)setCities(v.items);}).catch(()=>{if(!abort.signal.aborted)setError("فهرست شهرها دریافت نشد.");});
  return()=>abort.abort();
 },[province]);
 function edit(address:BuyerAddress|null){if(busy||pending)return;setDeleting(null);setError("");setProvince("");setDraft(addressDraft(address,crypto.randomUUID()));}
 function patch(v:Partial<AddressDraft>){setDraft(d=>d?{...d,...v}:d);}
 async function send(command:Pending){
  if(lock.current)return;lock.current=true;setBusy(true);setError("");setPending(command);
  try{
   const result=await buyerPost<BuyerAddress>(command.intent,command.account);
   if(!addressResponseMatches(command.path,JSON.parse(command.intent.body),result))throw new BuyerCommerceError(503);
   setPending(null);setDraft(null);setDeleting(null);setMessage(command.path==="address-remove"?"نشانی حذف شد.":command.path==="address-default"?"نشانی پیش‌فرض تغییر کرد.":"نشانی ذخیره شد.");
   await load();
  }catch(e){
   const failure=e instanceof BuyerCommerceError?e:new BuyerCommerceError(503);
   setError(failure.message);if(failure.status===401)setDenied(true);
   if(!retainBuyerIntent(failure)){setPending(null);setDraft(null);setDeleting(null);await load();setError(failure.message);}
  }finally{lock.current=false;setBusy(false);}
 }
 function begin(path:SavedAddressPath,input:object){if(!actor.current||pending||busy)return;void send({intent:commerceIntent(null,path,input),account:actor.current,path});}
 const locked=busy||!!pending,point=draft?buyerAddressPoint(draft.latitude,draft.longitude):null,input=draft?addressSaveInput(draft):null;
 return <main className={accountStyles.page} dir="rtl"><div className={accountStyles.layout}><BuyerAccountNav active="addresses"/><section className={accountStyles.content} aria-labelledby="saved-addresses-title">
  <h1 id="saved-addresses-title">نشانی‌های من</h1>
  {denied&&<div role="alert"><p>برای مشاهده نشانی‌های ثبت‌شده وارد حساب حنا شوید.</p><Link className="commerce-button" href="/auth?returnTo=%2Faccount%2Faddresses">ورود به حساب</Link></div>}
  {error&&<p role="alert">{error}</p>}
  {message&&<p role="status">{message}</p>}
  {pending&&<div className="commerce-card"><p>نتیجه درخواست قبلی هنوز تأیید نشده است.</p><button className="commerce-button" disabled={busy} onClick={()=>void send(pending)}>بررسی همان درخواست</button></div>}
  {!items&&!denied&&(error?<button className="commerce-button" disabled={locked} onClick={()=>void load()}>تلاش دوباره</button>:<p role="status">در حال دریافت نشانی‌ها…</p>)}
  {items&&<>
   <button className="commerce-button" disabled={locked} onClick={()=>edit(null)}>ثبت نشانی جدید</button>
   {items.length===0&&<p role="status">هنوز نشانی ثبت نکرده‌اید.</p>}
   {items.map(address=><div className="commerce-card" key={address.id}><strong>{addressTitle(address)}</strong><div className={accountStyles.infoActions}>
    <button className={accountStyles.view} disabled={locked} onClick={()=>edit(address)}>ویرایش</button>
    {!address.isDefault&&<button className={accountStyles.view} disabled={locked} onClick={()=>begin("address-default",{addressId:address.id,expectedVersion:address.version??0})}>انتخاب به عنوان پیش‌فرض</button>}
    <button className={accountStyles.view} disabled={locked} onClick={()=>{setDraft(null);setDeleting(address);}}>حذف</button>
   </div></div>)}
   {deleting&&<section className="commerce-card"><h2>حذف نشانی</h2><p>{deleting.text}</p><p>نشانی سفارش‌های قبلی بدون تغییر می‌ماند.</p><button className="commerce-button" disabled={locked} onClick={()=>begin("address-remove",{addressId:deleting.id,expectedVersion:deleting.version??0})}>تأیید حذف</button><button className={accountStyles.view} disabled={locked} onClick={()=>setDeleting(null)}>انصراف</button></section>}
   {draft&&<section className="commerce-card"><h2>ثبت یا ویرایش نشانی</h2>
    <label>عنوان (خانه، محل کار و …)<input maxLength={80} value={draft.label} disabled={locked} onChange={e=>patch({label:e.target.value})}/></label>
    <div className="commerce-form-grid"><label>استان<select value={province} disabled={locked} onChange={e=>{setProvince(e.target.value);patch({cityId:""});}}><option value="">انتخاب استان</option>{provinces.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
    <label>شهر<select value={draft.cityId} disabled={locked||!province} onChange={e=>patch({cityId:e.target.value})}><option value="">انتخاب شهر</option>{draft.cityId&&!cities.some(c=>c.id===draft.cityId)&&<option value={draft.cityId}>شهر ذخیره‌شده</option>}{cities.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label></div>
    <label>نشانی کامل<textarea value={draft.text} maxLength={1000} disabled={locked} onChange={e=>patch({text:e.target.value})}/></label>
    <CoordinateMapPicker key={draft.addressId} value={point} disabled={locked} onChange={p=>patch({latitude:String(p.latitude),longitude:String(p.longitude)})}/>
    <div className="commerce-form-grid"><label>عرض جغرافیایی<input type="number" step="any" min={-90} max={90} dir="ltr" value={draft.latitude} disabled={locked} onChange={e=>patch({latitude:e.target.value})}/></label><label>طول جغرافیایی<input type="number" step="any" min={-180} max={180} dir="ltr" value={draft.longitude} disabled={locked} onChange={e=>patch({longitude:e.target.value})}/></label></div>
    <button className="commerce-button" disabled={locked||!input} onClick={()=>input&&begin("addresses",input)}>ذخیره نشانی</button><button className={accountStyles.view} disabled={locked} onClick={()=>setDraft(null)}>انصراف</button>
   </section>}
   {!locked&&<Link className="commerce-button" href="/checkout">رفتن به مرحلهٔ خرید</Link>}
  </>}
 </section></div></main>;
}
