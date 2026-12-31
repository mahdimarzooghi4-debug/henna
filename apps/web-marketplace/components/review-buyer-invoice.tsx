"use client";
import {useEffect,useState} from "react";
import Link from "next/link";
import {readPreviewOrder,type OrderSummary} from "./figma-order-tracking";
import {LANDING_CART_PRODUCTS,landingPreviewAmount} from "../lib/landing-preview-products";
import styles from "./figma-buyer-account.module.css";
const fmt=(n:number)=>new Intl.NumberFormat("fa-IR").format(n);
export function ReviewBuyerInvoice(){const [order,setOrder]=useState<OrderSummary|null>(null);useEffect(()=>setOrder(readPreviewOrder()),[]);
return <main className={styles.page} dir="rtl"><article className={styles.legalCard}><h1>فاکتور نمونه حنا</h1><p>این فاکتور نمایشی است؛ سند مالی یا فاکتور رسمی نیست.</p>{order?<><h2>{order.sellerName}</h2><p>{order.legal?"خرید حقوقی"+(order.companyName?" — "+order.companyName:""):"خرید حقیقی"}</p>{order.items.map(i=>{const p=LANDING_CART_PRODUCTS.find(x=>x.id===i.productId);return p?<div key={i.productId}>{p.title} × {fmt(i.quantity)} — {fmt(landingPreviewAmount(p.price)*i.quantity)} تومان</div>:null;})}{typeof order.deliveryFee==="number"&&<p>سهم ارسال نمونه: {fmt(order.deliveryFee)} تومان</p>}<strong>مجموع: {fmt(order.total)} تومان</strong><button className={styles.edit} onClick={()=>window.print()}>چاپ فاکتور نمونه</button></>:<p>سفارش نمونه‌ای ثبت نشده است.</p>}<Link href="/buyer/orders?mode=preview">بازگشت به سفارش‌ها</Link></article></main>;}