"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import styles from "./figma-seller-comparison-preview.module.css";
import {
  LANDING_PREVIEW_CART_EVENT, LANDING_CART_PRODUCTS, readLandingPreviewCart,
  saveLandingPreviewCart, type LandingPreviewCartItem,
} from "../lib/landing-preview-products";
import {
  previewSellerKey, previewSellerOffer, sortedPreviewSellerOffers,
  proposedPreviewSellerReplacement, type PreviewSellerSort,
} from "../lib/landing-preview-seller-offers";

const format = (value: number) => new Intl.NumberFormat("fa-IR").format(value);
const productFor=(id:string)=>LANDING_CART_PRODUCTS.find(p=>p.id===id);

export function FigmaSellerComparisonPreview() {
  const [sort,setSort]=useState<PreviewSellerSort>("price");
  const [selected,setSelected]=useState("");
  const [items,setItems]=useState<LandingPreviewCartItem[]>([]);
  const [message,setMessage]=useState("");
  const [drafts,setDrafts]=useState<Record<string,LandingPreviewCartItem[]>>({});
  useEffect(()=>{
    const sync=()=>{
      const current=readLandingPreviewCart();
      setItems(current);setDrafts({});
      setSelected(prior=>prior&&current.length&&previewSellerOffer(prior,current)?.complete?prior:"");
    };
    sync();
    window.addEventListener(LANDING_PREVIEW_CART_EVENT,sync);
    window.addEventListener("storage",sync);
    return ()=>{
      window.removeEventListener(LANDING_PREVIEW_CART_EVENT,sync);
      window.removeEventListener("storage",sync);
    };
  },[]);
  const itemCount=items.reduce((sum,item)=>sum+item.quantity,0);
  const visibleSellers=sortedPreviewSellerOffers(items,sort,drafts);
  const completeSellers=visibleSellers.filter(s=>s.complete);
  const minPrice=Math.min(...completeSellers.filter(s=>(drafts[s.id]??items).reduce((sum,i)=>sum+i.quantity,0)===itemCount).map(s=>s.price));
  const minDistance=Math.min(...visibleSellers.map(s=>s.distance));

  function unchanged(){if(JSON.stringify(readLandingPreviewCart())===JSON.stringify(items))return true;setItems(readLandingPreviewCart());setDrafts({});setSelected("");setMessage("سبد تغییر کرده است؛ دوباره بررسی کنید.");return false;}
  function replace(sellerId:string,originalId:string,candidateId:string,quantity:number){
    if(!unchanged())return;
    const next=proposedPreviewSellerReplacement(sellerId,drafts[sellerId]??items,originalId,candidateId,quantity);
    if(!next){setMessage("جایگزین در این فروشگاه موجود نیست؛ دوباره بررسی کنید.");return;}
    setDrafts(prior=>({...prior,[sellerId]:next}));setSelected("");setMessage("جایگزین فقط برای پیشنهاد همین فروشگاه تأیید شد. پس از انتخاب فروشگاه، سبد به‌روز می‌شود.");
  }
  function remove(sellerId:string,id:string,quantity:number){
    if(!unchanged())return;
    const candidate=drafts[sellerId]??items;
    if(!previewSellerOffer(sellerId,candidate)?.missing.some(i=>i.productId===id&&i.quantity===quantity)){setMessage("سبد تغییر کرده است؛ دوباره بررسی کنید.");return;}
    const next=candidate.filter(i=>i.productId!==id);
    if(!next.length){setMessage("حداقل یک کالا باید در سبد باقی بماند.");return;}
    setDrafts(prior=>({...prior,[sellerId]:next}));setSelected("");setMessage("حذف کالا فقط برای پیشنهاد همین فروشگاه تأیید شد.");
  }
  function choose(sellerId:string){
    if(!unchanged())return;
    const current=drafts[sellerId]??items;
    if(!current.length||!previewSellerOffer(sellerId,current)?.complete){setMessage("ابتدا کالاهای ناموجود این فروشگاه را جایگزین یا حذف کنید.");return;}
    try{if(!saveLandingPreviewCart(current)){setMessage("ذخیره انتخاب فروشگاه ممکن نشد.");return;}window.localStorage.setItem(previewSellerKey,sellerId);}catch{setMessage("ذخیره انتخاب فروشگاه ممکن نشد.");return;}
    setItems(current);setDrafts({});window.dispatchEvent(new Event(LANDING_PREVIEW_CART_EVENT));setSelected(sellerId);setMessage("");
  }

  return (
    <main className={styles.page} dir="rtl" data-testid="preview-comparison-page">
      <div className={styles.container} data-testid="preview-comparison-content">
        <div className={styles.intro}>
          <h1>مقایسه فروشگاه‌های نزدیک</h1>
          <p>برای یک سبد یکسان، فروشگاه‌ها را بر اساس قیمت کل، موجودی و زمان تحویل مقایسه کنید. سبد کامل در اولویت است.</p>
        </div>
        {itemCount === 0 ? <div className={styles.empty}>
          سبد نمونه خالی است. ابتدا یک کالا اضافه کنید.
          <Link href="/#offers">رفتن به پیشنهادها</Link>
        </div> : <>
          <div className={styles.filters} role="group" aria-label="مرتب‌سازی فروشگاه‌ها">
            {([["price","ارزان‌ترین سبد"],["complete","کامل‌ترین سبد"],["distance","نزدیک‌ترین"],["delivery","زمان تحویل"]] as const).map(([value,label])=>
              <button key={value} type="button" dir="rtl" aria-pressed={sort===value}
                className={sort===value?styles.activeFilter:styles.filter} onClick={()=>setSort(value)}>{label}</button>)}
          </div>
          {message&&<p role="status" className={styles.selected}>{message}</p>}
          <div className={styles.list} data-testid="preview-seller-list">
            {visibleSellers.map(seller=>{
              const offeredCount=(drafts[seller.id]??items).reduce((sum,i)=>sum+i.quantity,0);
              const missing=offeredCount-seller.count;
              const tags=[
                seller.complete&&offeredCount===itemCount&&seller.price===minPrice?"کمترین قیمت سبد کامل":"",
                seller.complete?"کامل‌ترین سبد":"",
                seller.distance===minDistance?"نزدیک‌ترین":"",
              ].filter(Boolean);
              return <article className={styles.card} key={seller.id} data-testid="preview-seller-card" data-seller-id={seller.id}>
                <div className={styles.sellerIdentity} data-testid="preview-seller-identity">
                  <h2>{seller.name}</h2><p>فاصله تا شما: {format(seller.distance)} کیلومتر</p>
                </div>
                <div className={styles.available} data-testid="preview-seller-availability">
                  <strong>{format(seller.count)} از {format(offeredCount)}{tags.length?" · "+tags.join(" · "):" کالا موجود"}</strong>
                  <span className={missing?styles.missing:undefined}>{format(missing)} کالا ناموجود</span>
                </div>
                <div className={styles.offer} data-testid="preview-seller-price">
                  <strong>{format(seller.price)} تومان</strong>
                  <span>{seller.complete?(drafts[seller.id]?"قیمت سبد اصلاح‌شده همین فروشگاه":"قیمت کل سبد نمونه"):"قیمت اقلام موجود؛ سبد ناقص"}</span>
                  <span>هزینه ارسال: هنگام نهایی‌سازی محاسبه می‌شود</span>
                </div>
                <div className={styles.action} data-testid="preview-seller-action">
                  <button type="button" disabled={!seller.complete} aria-pressed={selected===seller.id&&seller.complete} onClick={()=>choose(seller.id)}>
                    {selected===seller.id&&seller.complete?"این فروشگاه انتخاب شد":"انتخاب این فروشگاه"}
                  </button>
                  <span data-testid="preview-seller-delivery">زمان تخمینی تحویل نمونه: {format(seller.deliveryMinutes)} دقیقه</span>
                </div>
                {!seller.complete&&<section className={styles.substitutions} aria-label={"کالاهای ناموجود "+seller.name}>
                  {seller.alternatives.map(({item,candidate})=><div className={styles.substitution} key={item.productId} data-testid="preview-missing-item" data-original-id={item.productId}>
                    <div><strong>ناموجود: {productFor(item.productId)?.title}</strong><span>تعداد: {format(item.quantity)}</span></div>
                    {candidate?<div><strong>جایگزین موجود در همین فروشگاه: {candidate.title}</strong><span>{candidate.detail} · {candidate.price.replaceAll(",", "٬")} تومان هر عدد</span></div>
                      :<span>در این فروشگاه جایگزین نمونه موجود نیست.</span>}
                    <div className={styles.substitutionActions}>
                      {candidate&&<button type="button" onClick={()=>replace(seller.id,item.productId,candidate.id,item.quantity)}>تأیید جایگزینی</button>}
                      <button type="button" onClick={()=>remove(seller.id,item.productId,item.quantity)}>تأیید حذف کالا</button>
                    </div>
                  </div>)}
                </section>}
              </article>;
            })}
          </div>
          {selected&&items.length>0&&previewSellerOffer(selected,items)?.complete&&<div className={styles.selection}>
            <p className={styles.selected} role="status">فروشگاه نمونه انتخاب شد.</p>
            <Link className={styles.continue} href="/buyer/review?mode=preview">ادامه به بازبینی سبد</Link>
          </div>}
          <p className={styles.disclaimer}>قیمت، موجودی و زمان‌های تحویل این صفحه نمونهٔ نمایشی‌اند؛ زمان واقعی از مونو پس از اتصال دریافت می‌شود و سفارش واقعی ثبت نمی‌شود.</p>
        </>}
        <Link className={styles.back} href="/buyer/cart?mode=preview">بازگشت به سبد خرید</Link>
      </div>
    </main>
  );
}
