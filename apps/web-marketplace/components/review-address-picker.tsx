"use client";
import {useEffect,useState} from "react";
import {readReviewBuyer,readReviewAddresses,saveReviewAddresses,type ReviewAddress} from "../lib/review-buyer-session";
import {normalizeDigits,toPersianDigits} from "../lib/normalize-digits";
import styles from "./figma-buyer-account.module.css";
type Draft=Omit<ReviewAddress,"id">;
const empty:Draft={label:"",address:"",recipient:"",phone:""};
export function ReviewAddressPicker({onSelect,manage=false,selectedId}:{onSelect?:(value:ReviewAddress|null)=>void;manage?:boolean;selectedId?:string}){
 const [addresses,setAddresses]=useState<ReviewAddress[]>([]),[selected,setSelected]=useState(""),[editing,setEditing]=useState<string|null>(null),[draft,setDraft]=useState<Draft>(empty),[notice,setNotice]=useState("");
 useEffect(()=>{const values=readReviewAddresses();setAddresses(values);},[]);
 function select(value:ReviewAddress|null){setSelected(value?.id??"");onSelect?.(value);}
 function edit(address?:ReviewAddress){const user=readReviewBuyer();setEditing(address?.id??"new");setDraft(address??{...empty,recipient:user?.name??"",phone:user?.phone??""});setNotice("");}
 function save(){const next={...draft,label:draft.label.trim(),address:draft.address.trim(),recipient:draft.recipient.trim(),phone:normalizeDigits(draft.phone.trim()),id:editing==="new"?crypto.randomUUID():editing??""};
 if(!next.label||!next.address||!next.recipient||!/^09\d{9}$/.test(next.phone)){setNotice("نام آدرس، نشانی، نام گیرنده و شماره همراه نمونه را کامل کنید.");return;}
 const values=editing==="new"?[...addresses,next]:addresses.map(a=>a.id===editing?next:a);
 if(!saveReviewAddresses(values)){setNotice("ذخیره آدرس نمونه انجام نشد.");return;}setAddresses(values);select(next);setEditing(null);setNotice("آدرس نمونه ذخیره شد.");
 }
 return <div data-testid="review-address-picker" className={styles.legalHeading}>
 <p>نشانی‌های این نشست آزمایشی‌اند؛ اطلاعات واقعی وارد نکنید.</p>
 {addresses.map(a=><div className={styles.legalState} key={a.id}><label><input type="radio" name="review-address" checked={(selectedId??selected)===a.id} onChange={()=>select(a)}/> {a.label} | {a.address}</label><p>{a.recipient} · {toPersianDigits(a.phone)}</p><button type="button" className={styles.view} onClick={()=>edit(a)}>ویرایش آدرس</button>{manage&&<button type="button" className={styles.view} onClick={()=>{const next=addresses.filter(x=>x.id!==a.id);if(saveReviewAddresses(next)){setAddresses(next);if(selected===a.id)select(null);}}}>حذف آدرس</button>}</div>)}
 {!addresses.length&&<p>آدرس ذخیره‌شده‌ای ندارید.</p>}
 {editing===null?<button type="button" className={styles.edit} onClick={()=>edit()}>افزودن آدرس جدید</button>:<div className={styles.companyForm}>
 <div className={styles.fields}>{([["label","عنوان آدرس"],["address","نشانی کامل"],["recipient","نام و نام خانوادگی گیرنده"],["phone","شماره تماس گیرنده"]] as const).map(([k,label])=><label key={k}>{label}<input maxLength={k==="address"?500:k==="phone"?11:100} value={k==="phone"?toPersianDigits(draft[k]):draft[k]} onChange={e=>setDraft({...draft,[k]:e.target.value})}/></label>)}</div>
 <div className={styles.legalActions}><button className={styles.edit} type="button" onClick={save}>ذخیره آدرس</button><button className={styles.view} type="button" onClick={()=>setEditing(null)}>انصراف</button></div></div>}
 {notice&&<p role="status">{notice}</p>}
 </div>;
}