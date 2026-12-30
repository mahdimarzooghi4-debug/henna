"use client";
import {useEffect,useRef,useState} from "react";
import Link from "next/link";
import {staffGet,StaffCommerceError} from "../lib/staff-commerce";
import {buyerGet,resolveBuyerAccount,commerceId,BuyerCommerceError} from "../lib/buyer-commerce";
import {purchaseInvoiceHtml,parsePurchaseInvoice,type PurchaseInvoiceRead} from "../../../packages/buyer-commerce/purchase-invoice";
export function BuyerPurchaseInvoice({orderId,seller=false,admin=false}:{orderId:string;seller?:boolean;admin?:boolean}){
 const [invoice,setInvoice]=useState<PurchaseInvoiceRead|null>(null),[message,setMessage]=useState("در حال دریافت فاکتور…"),[ready,setReady]=useState(false);
 const [revision,setRevision]=useState(0),frame=useRef<HTMLIFrameElement|null>(null),actor=useRef<string|null>(null);
 useEffect(()=>{const abort=new AbortController();let live=true;actor.current=null;
  setInvoice(null);setReady(false);setMessage("در حال دریافت فاکتور…");
  void(async()=>{try{
   if(!commerceId(orderId))throw new BuyerCommerceError(404);
   const id=await resolveBuyerAccount(abort.signal);
   const path="orders/"+orderId+"/invoice";
   const raw=admin?await (async()=>{const r=await fetch("/api/admin/order-directory/detail/"+orderId+"/invoice",{cache:"no-store",credentials:"same-origin",redirect:"error",signal:abort.signal});if(!r.ok)throw new BuyerCommerceError(r.status);return await r.json();})():seller?await staffGet<unknown>("seller",path,abort.signal):await buyerGet<unknown>(path,abort.signal);
   const parsed=parsePurchaseInvoice(raw,orderId);
   if(!parsed||await resolveBuyerAccount(abort.signal)!==id)throw Error();
   if(live){actor.current=id;setInvoice(parsed);setMessage("");}
  }catch(e){if(live&&!abort.signal.aborted)setMessage((e instanceof BuyerCommerceError||e instanceof StaffCommerceError)&&e.status===404?"فاکتور این سفارش در دسترس نیست.":(e instanceof BuyerCommerceError||e instanceof StaffCommerceError)&&e.status===401?"برای دریافت فاکتور وارد حساب شوید.":"دریافت فاکتور تأیید نشد؛ دوباره تلاش کنید.");}})();
  return()=>{live=false;abort.abort();actor.current=null;};
 },[orderId,revision,seller,admin]);
 useEffect(()=>{if(!admin)return;let live=true;async function verify(){if(document.visibilityState!=="visible"||!actor.current)return;try{const id=actor.current;const same=await resolveBuyerAccount()===id;const r=same?await fetch("/api/admin/order-directory/detail/"+orderId+"/invoice",{cache:"no-store",credentials:"same-origin",redirect:"error"}):null;if(!same||!r?.ok||!parsePurchaseInvoice(await r.json(),orderId))throw Error();}catch{if(live){setInvoice(null);setReady(false);setMessage("برای حفظ امنیت حساب، فاکتور دوباره دریافت شود.");}}}window.addEventListener("focus",verify);document.addEventListener("visibilitychange",verify);return()=>{live=false;window.removeEventListener("focus",verify);document.removeEventListener("visibilitychange",verify);};},[admin,orderId]);
 async function print(){
  try{if(!actor.current||await resolveBuyerAccount()!==actor.current||!frame.current?.contentWindow)throw Error();if(admin){const r=await fetch("/api/admin/order-directory/detail/"+orderId+"/invoice",{cache:"no-store",credentials:"same-origin",redirect:"error"});const verified=r.ok?parsePurchaseInvoice(await r.json(),orderId):null;if(!verified||JSON.stringify(verified)!==JSON.stringify(invoice)||await resolveBuyerAccount()!==actor.current)throw Error();}frame.current.contentWindow.focus();frame.current.contentWindow.print();}
  catch{setInvoice(null);setReady(false);setMessage("برای حفظ امنیت حساب، فاکتور دوباره دریافت شود.");}
 }
 return <main dir="rtl" style={{maxWidth:940,margin:"24px auto",padding:"16px",fontFamily:"Vazirmatn, sans-serif"}}>
  <div className="commerce-actions" style={{marginBottom:16}}><Link className="commerce-button commerce-button--secondary" href={admin?"/admin/orders/"+encodeURIComponent(orderId):seller?"/seller#seller-orders":"/orders/"+encodeURIComponent(orderId)}>بازگشت به سفارش</Link>
  {invoice&&<button className="commerce-button" disabled={!ready} onClick={()=>void print()}>چاپ یا ذخیره PDF فاکتور</button>}</div>
  {message&&<section className="commerce-card"><p role="status">{message}</p><button className="commerce-button commerce-button--secondary" onClick={()=>setRevision(v=>v+1)}>دریافت دوباره</button></section>}
  {invoice&&<iframe ref={frame} title="فاکتور خرید حنا" sandbox="allow-same-origin allow-modals" onLoad={()=>setReady(true)} srcDoc={purchaseInvoiceHtml(invoice)} style={{width:"100%",minHeight:850,border:"1px solid #e4d9ce",borderRadius:12,background:"#fff"}}/>}
 </main>;
}
