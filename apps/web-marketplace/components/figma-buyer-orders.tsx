"use client";
import Link from "next/link";
import {readPreviewOrders,displayOrderTrackingCode,displayReviewInvoiceNumber,type OrderSummary} from "../lib/review-order-summary";
import {REVIEW_BUYER_EVENT} from "../lib/review-buyer-session";
import { LANDING_CART_PRODUCTS } from "../lib/landing-preview-products";
import { useEffect,useState } from "react";
import { BuyerAccountNav } from "./buyer-account-nav";
import styles from "./figma-buyer-orders.module.css";
import accountStyles from "./figma-buyer-account.module.css";
const orders=[
 {id:"order-1",total:"۶۹۳,۵۰۰",status:"در حال آماده‌سازی",date:"۱۴۰۴/۰۲/۱۲",store:"فروشگاه نمونه ۱",items:["پنیر سفید هراز","ماست پرچرب کاله","برنج هاشمی"],legal:true},
 {id:"order-2",total:"۱۴۲,۰۰۰",status:"تحویل‌شده",date:"۱۴۰۴/۰۱/۰۵",store:"فروشگاه نمونه ۲",items:["شیر تازه گاومیش","تخم‌مرغ محلی"]},
 {id:"order-3",total:"۳۲۰,۰۰۰",status:"لغوشده",date:"۱۴۰۳/۱۱/۱۸",store:"فروشگاه نمونه ۳",items:["روغن خالص لادن","چای لاهیجان"]},
];
const tabs=["همه سفارش‌ها","جاری","تحویل‌شده","لغوشده"];
export function FigmaBuyerOrders({review=false}:{review?:boolean}={}){
 const [actual,setActual]=useState<OrderSummary[]>([]);useEffect(()=>{const sync=()=>setActual(readPreviewOrders());sync();window.addEventListener(REVIEW_BUYER_EVENT,sync);return()=>window.removeEventListener(REVIEW_BUYER_EVENT,sync);},[]);
 const [tab,setTab]=useState(tabs[0]);
 const realOrders=review?actual.map(a=>({id:a.id??"نمونه",total:new Intl.NumberFormat("fa-IR").format(a.total),status:"ثبت سفارش",date:a.createdAt?new Date(a.createdAt).toLocaleDateString("fa-IR"):"نمونه",store:a.sellerName,items:a.items.map(i=>LANDING_CART_PRODUCTS.find(p=>p.id===i.productId)?.title??"قلم نمونه"),legal:a.legal,trackingCode:a.trackingCode,invoiceNumber:a.invoiceNumber})):orders.map(a=>({...a,trackingCode:undefined,invoiceNumber:undefined}));
 const visible=realOrders.filter(order=>tab===tabs[0]||(tab==="جاری"&&["در حال آماده‌سازی","ثبت سفارش"].includes(order.status))||order.status===tab);
 return <main className={accountStyles.page} dir="rtl" data-testid="preview-orders"><div className={accountStyles.layout}><BuyerAccountNav active="orders" preview/><section className={styles.accountContent}><h1>سفارش‌های من</h1><nav className={styles.tabs} aria-label="فیلتر سفارش‌ها">
  {tabs.map(item=><button key={item} type="button" aria-pressed={tab===item} onClick={()=>setTab(item)}>{item}</button>)}
 </nav>
 <section className={styles.list} aria-label="تاریخچه سفارش‌ها">
  {visible.map(order=><article className={styles.row} key={order.id}>
   <header className={styles.header}><div className={styles.actions}><Link href={"/buyer/tracking?mode=preview"+(review?"&order="+encodeURIComponent(order.id):"")} className={styles.view}>مشاهده جزئیات سفارش</Link>{review&&<Link href={"/buyer/invoice?mode=preview&order="+encodeURIComponent(order.id)} className={styles.view}>فاکتور نمونه</Link>}<strong>{order.total} تومان</strong></div>
    <div className={styles.status}><span className={order.status==="لغوشده"?styles.cancelled:order.status==="تحویل‌شده"?styles.delivered:styles.pending}>{order.status}</span>{order.legal&&<span className={styles.legal}>خرید حقوقی</span>}</div>
   </header>
   <div className={styles.divider}/>
   <div className={styles.meta}><span>فروشگاه: {order.store}</span><span>کد رهگیری سفارش: <bdi dir="ltr" data-testid="preview-history-tracking-code">{displayOrderTrackingCode(order.trackingCode)}</bdi></span><span>شماره فاکتور: <bdi dir="ltr" data-testid="preview-history-invoice-number">{displayReviewInvoiceNumber(order.invoiceNumber)}</bdi></span><span>تاریخ: {order.date}</span></div>
   <div className={styles.items}>{order.items.map(item=><span key={item}>{item}</span>)}</div>
  </article>)}
  {!visible.length&&<p className={styles.empty}>سفارشی در این بخش وجود ندارد.</p>}
 </section></section></div></main>;
}