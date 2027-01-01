"use client";
import {useEffect,useState} from "react";
import {readReviewBuyer,readReviewAddresses,saveReviewAddresses,selectedReviewAddress,validReviewAddressPoint,REVIEW_ADDRESS_EVENT,REVIEW_BUYER_EVENT,type ReviewAddress} from "../lib/review-buyer-session";
import {normalizeDigits,toPersianDigits} from "../lib/normalize-digits";
import {CoordinateMapPicker} from "./coordinate-map-picker";
import {AddressEditIcon} from "./address-edit-icon";
import styles from "./checkout-address.module.css";
import accountStyles from "./figma-buyer-account.module.css";
type Draft=Omit<ReviewAddress,"id">;
const empty:Draft={label:"",address:"",recipient:"",phone:""};
export function ReviewAddressPicker({onSelect,manage=false,selectedId}:{onSelect?:(value:ReviewAddress|null)=>void;manage?:boolean;selectedId?:string}){
 const [addresses,setAddresses]=useState<ReviewAddress[]>([]),[selected,setSelected]=useState(""),[editing,setEditing]=useState<string|null>(null),[draft,setDraft]=useState<Draft>(empty),[notice,setNotice]=useState("");
 useEffect(()=>{
  const sync=()=>setAddresses(readReviewAddresses());
  const reset=()=>{sync();setEditing(null);setDraft(empty);setSelected("");setNotice("");};
  sync();window.addEventListener(REVIEW_ADDRESS_EVENT,sync);window.addEventListener(REVIEW_BUYER_EVENT,reset);
  return()=>{window.removeEventListener(REVIEW_ADDRESS_EVENT,sync);window.removeEventListener(REVIEW_BUYER_EVENT,reset);};
 },[]);
 function select(value:ReviewAddress|null){setSelected(value?.id??"");onSelect?.(value);}
 function edit(address?:ReviewAddress){const user=readReviewBuyer();setEditing(address?.id??"new");setDraft(address?{...address}:{...empty,recipient:user?.name??"",phone:user?.phone??"",isDefault:addresses.length===0});setNotice("");}
 function save(){
 const next:ReviewAddress={...draft,label:draft.label.trim(),address:draft.address.trim(),recipient:draft.recipient.trim(),phone:normalizeDigits(draft.phone.trim()),id:editing==="new"?crypto.randomUUID():editing??""};
 if(!next.label||!next.address||!next.recipient||!/^09\d{9}$/.test(next.phone)||!validReviewAddressPoint(next)){setNotice("نام آدرس، نشانی کامل، نام گیرنده، شماره همراه نمونه و موقعیت روی نقشه را کامل کنید.");return;}
 const existing=readReviewAddresses();
 if(editing!=="new"&&!existing.some(a=>a.id===editing)){setNotice("آدرس قبلی دیگر در دسترس نیست.");return;}
 const base=next.isDefault?existing.map(a=>({...a,isDefault:false})):existing;
 const values=editing==="new"?[...base,next]:base.map(a=>a.id===editing?next:a);
 if(!saveReviewAddresses(values)){setNotice("ذخیره آدرس نمونه انجام نشد.");return;}
 const saved=readReviewAddresses();setAddresses(saved);select(saved.find(a=>a.id===next.id)??null);setEditing(null);setNotice("آدرس نمونه ذخیره شد.");
 }
 const active=selectedId??(selected||selectedReviewAddress(addresses)?.id||"");
 return <div data-testid="review-address-picker" className={styles.choices}>
 <p className={styles.notice}>نشانی‌های این نشست آزمایشی‌اند؛ اطلاعات واقعی وارد نکنید.</p>
 {!editing&&<>
 {addresses.map(a=><div className={styles.row} key={a.id}>
  <label><input type="radio" name="review-address" checked={active===a.id} onChange={()=>select(a)}/><span>{a.label} | {a.address}<small>{a.recipient} · {toPersianDigits(a.phone)}</small>{a.isDefault&&<small className={styles.defaultMark}>پیش‌فرض</small>}</span></label>
  <div className={styles.rowActions}><AddressEditIcon label={"ویرایش آدرس "+a.label} onClick={()=>edit(a)}/>
  {manage&&!a.isDefault&&<button type="button" className={styles.textAction} onClick={()=>{if(saveReviewAddresses(readReviewAddresses().map(x=>({...x,isDefault:x.id===a.id}))))setAddresses(readReviewAddresses());}}>پیش‌فرض</button>}
  {manage&&<button type="button" className={styles.textAction} onClick={()=>{const next=readReviewAddresses().filter(x=>x.id!==a.id);if(saveReviewAddresses(next)){setAddresses(readReviewAddresses());if(active===a.id)select(selectedReviewAddress(readReviewAddresses()));}}}>حذف آدرس</button>}</div>
 </div>)}
 {!addresses.length&&<p className={styles.notice}>آدرس ذخیره‌شده‌ای ندارید.</p>}
 <button type="button" className={styles.textAction} onClick={()=>edit()}>+ افزودن آدرس جدید</button>
 </>}
 {editing!==null&&<div className={styles.editor}>
  <h3>{editing==="new"?"افزودن آدرس جدید":"ویرایش آدرس"}</h3>
  <div className={styles.fields}>
   <label>عنوان آدرس<input maxLength={100} value={draft.label} onChange={e=>setDraft({...draft,label:e.target.value})}/></label>
   <label className={styles.full}>نشانی کامل<textarea maxLength={500} value={draft.address} onChange={e=>setDraft({...draft,address:e.target.value})}/></label>
   <label>نام و نام خانوادگی گیرنده<input maxLength={100} value={draft.recipient} onChange={e=>setDraft({...draft,recipient:e.target.value})}/></label>
   <label>شماره تماس گیرنده<input inputMode="tel" maxLength={11} dir="ltr" value={toPersianDigits(draft.phone)} onChange={e=>setDraft({...draft,phone:e.target.value})}/></label>
  </div>
  <p className={styles.notice}>موقعیت نمونه را روی نقشه انتخاب کنید؛ از موقعیت واقعی دستگاه استفاده نمی‌شود.</p>
  <CoordinateMapPicker key={editing} label="انتخاب موقعیت نمونه روی نقشه" value={validReviewAddressPoint(draft)?{latitude:draft.latitude,longitude:draft.longitude}:null} onChange={p=>setDraft(current=>({...current,latitude:p.latitude,longitude:p.longitude}))}/>
  <label><input type="checkbox" checked={draft.isDefault===true} onChange={e=>setDraft({...draft,isDefault:e.target.checked})}/> انتخاب به عنوان آدرس پیش‌فرض</label>
  <div className={styles.formActions}><button className={accountStyles.edit} type="button" onClick={save}>ذخیره آدرس</button><button className={styles.textAction} type="button" onClick={()=>{setEditing(null);setNotice("");}}>انصراف</button></div>
 </div>}
 {notice&&<p role="status" className={styles.notice}>{notice}</p>}
 </div>;
}