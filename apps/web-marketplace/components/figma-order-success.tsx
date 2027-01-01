"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import styles from "./figma-order-success.module.css";
import {readPreviewOrder,displayOrderTrackingCode,displayReviewInvoiceNumber,type OrderSummary} from "../lib/review-order-summary";
import {REVIEW_BUYER_EVENT} from "../lib/review-buyer-session";
const format = (value: number) => new Intl.NumberFormat("fa-IR").format(value);
export function FigmaOrderSuccess() {
 const [order,setOrder]=useState<OrderSummary|null>(null);
 const [loaded,setLoaded]=useState(false);
 useEffect(()=>{const sync=()=>{setOrder(readPreviewOrder());setLoaded(true);};sync();window.addEventListener(REVIEW_BUYER_EVENT,sync);return()=>window.removeEventListener(REVIEW_BUYER_EVENT,sync);},[]);
 if(!order)return <main className={styles.page} dir="rtl"><section className={styles.card}><h1>{loaded?"سفارش نمونه‌ای ثبت نشده است":"در حال دریافت سفارش…"}</h1><Link href="/buyer/cart?mode=preview">بازگشت به سبد خرید</Link></section></main>;
 return <main className={styles.page} dir="rtl"><section className={styles.card} aria-labelledby="success-title">
  <div className={styles.icon} aria-hidden="true"><span>✓</span></div>
  <div className={styles.titleBlock}><h1 id="success-title">سفارش شما ثبت شد</h1><p>کد رهگیری سفارش: <bdi dir="ltr" data-testid="preview-success-tracking-code">{displayOrderTrackingCode(order.trackingCode)}</bdi></p><p>شماره فاکتور: <bdi dir="ltr" data-testid="preview-success-invoice-number">{displayReviewInvoiceNumber(order.invoiceNumber)}</bdi></p></div>
  <div className={styles.divider}/>
  <dl className={styles.details} data-testid="preview-success-order" data-order-id={order.id}>
   <div><dt>نوع خرید:</dt><dd>{order.legal?"حقوقی"+(order.companyName?" — "+order.companyName:""):"حقیقی"}</dd></div>
   <div><dt>فروشگاه منتخب صادرکننده:</dt><dd>{order.sellerName}</dd></div>
   <div><dt>مبلغ نمونه سفارش:</dt><dd>{format(order.total)} تومان</dd></div>
   <div><dt>نشانی تحویل سفارش:</dt><dd>{order.address}</dd></div>
  </dl>
  <div className={styles.note}>سفارش شما ثبت شد و در حال حاضر برای پیگیری و مشاهده جزئیات در دسترس است.</div>
  <div className={styles.actions}><Link href="/" className={styles.secondary}>بازگشت به صفحه اصلی</Link><Link href={"/buyer/tracking?mode=preview"+(order.id?"&order="+encodeURIComponent(order.id):"")} className={styles.primary}>مشاهده جزئیات سفارش</Link></div>
  <p className={styles.disclosure}>این مسیر نمونه‌ی نمایشی است؛ پرداخت واقعی انجام نشده است.</p>
 </section></main>;
}