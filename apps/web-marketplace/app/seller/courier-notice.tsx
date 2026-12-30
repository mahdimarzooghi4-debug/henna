"use client";
import {useEffect,useState} from "react";
import {resolveBuyerAccount} from "../../lib/buyer-commerce";
import {parseSellerCourier,sellerCourierLabels,courierAssignmentNotice,courierPollable,type SellerCourierState} from "../../../../packages/seller-commerce/courier";
export function SellerCourierNotice({actor,orderId,version}:{actor:string;orderId:string;version:number}){
 const [state,setState]=useState<SellerCourierState>();
 useEffect(()=>{
  let active=true;let previous:SellerCourierState|undefined;let timer:ReturnType<typeof setTimeout>|undefined;
  const abort=new AbortController();
  setState(undefined);
  async function check(){
   if(!active)return;
   if(document.visibilityState!=="visible"){setState(undefined);timer=setTimeout(check,30000);return;}
   let next:SellerCourierState="UNAVAILABLE";
   try{
    if(await resolveBuyerAccount(abort.signal)!==actor)throw Error();
    const response=await fetch("/api/seller/courier/"+orderId,{method:"POST",headers:{"X-Hana-Expected-Account":actor},cache:"no-store",credentials:"same-origin",redirect:"error",signal:abort.signal});
    if(!response.ok)throw Error();
    const parsed=parseSellerCourier(await response.json(),orderId);
    if(!parsed||await resolveBuyerAccount(abort.signal)!==actor)throw Error();
    next=parsed.state;
   }catch{}
   if(active){setState(next);if(courierAssignmentNotice(next)&&next!==previous)window.dispatchEvent(new Event("hana:seller-courier-notices"));previous=next;if(courierPollable(next))timer=setTimeout(check,30000);}
  }
  void check();
  return()=>{active=false;abort.abort();if(timer)clearTimeout(timer);};
 },[actor,orderId,version]);
 const assigned=state&&courierAssignmentNotice(state);
 return <section aria-label="وضعیت پیک" role="status" aria-live="polite" style={{padding:12,borderRadius:10,background:assigned?"#E8F3E9":"#F5F1EC",color:"#264D42",marginBlock:8}}><strong>وضعیت پیک</strong><p style={{margin:0}}>{state?sellerCourierLabels[state]:"در حال بررسی وضعیت پیک…"}</p>{assigned&&<small>نام و اطلاعات تماس پیک هنوز از مونو دریافت نمی‌شود.</small>}</section>;
}
