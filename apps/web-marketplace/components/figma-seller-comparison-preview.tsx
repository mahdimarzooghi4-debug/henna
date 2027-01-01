"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import styles from "./figma-seller-comparison-preview.module.css";
import {
  LANDING_PREVIEW_CART_EVENT, LANDING_CART_PRODUCTS, readLandingPreviewCart,
  saveLandingPreviewCart, landingPreviewAmount, type LandingPreviewCartItem,
} from "../lib/landing-preview-products";
import {
  previewSellerKey, previewSellerOffer, sortedPreviewSellerOffers, eligiblePreviewSellerOffers,
  proposedPreviewSellerReplacement, selectedPreviewSellerCart, type PreviewSellerSort,
} from "../lib/landing-preview-seller-offers";

const format = (value:number) => new Intl.NumberFormat("fa-IR").format(value);
const productFor=(id:string)=>LANDING_CART_PRODUCTS.find(p=>p.id===id);

export function FigmaSellerComparisonPreview() {
  const router=useRouter();
  const [sort,setSort]=useState<PreviewSellerSort>("price");
  const [items,setItems]=useState<LandingPreviewCartItem[]>([]);
  const [loaded,setLoaded]=useState(false);
  const [message,setMessage]=useState("");
  const [drafts,setDrafts]=useState<Record<string,LandingPreviewCartItem[]>>({});
  const [expanded,setExpanded]=useState<Record<string,boolean>>({});
  const [choosing,setChoosing]=useState(false);
  useEffect(()=>{
    const sync=()=>{
      setItems(readLandingPreviewCart());setDrafts({});setExpanded({});setLoaded(true);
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
  const all=eligiblePreviewSellerOffers(items,drafts);
  const visibleSellers=sortedPreviewSellerOffers(items,sort,drafts);
  const completeSellers=all.filter(s=>s.complete&&s.count===itemCount);
  const minPrice=Math.min(...completeSellers.map(s=>s.price));
  const minDistance=Math.min(...all.map(s=>s.distance));

  function unchanged(){
    if(JSON.stringify(readLandingPreviewCart())===JSON.stringify(items))return true;
    setItems(readLandingPreviewCart());setDrafts({});setExpanded({});setMessage("سبد تغییر کرده است؛ دوباره بررسی کنید.");return false;
  }
  function replace(sellerId:string,originalId:string,candidateId:string,quantity:number){
    if(!unchanged()||choosing)return;
    const next=proposedPreviewSellerReplacement(sellerId,drafts[sellerId]??items,originalId,candidateId,quantity);
    if(!next){setMessage("جایگزین در این فروشگاه موجود نیست؛ دوباره بررسی کنید.");return;}
    setDrafts(prior=>({...prior,[sellerId]:next}));
    setExpanded(prior=>({...prior,[sellerId+":"+originalId]:false}));
    setMessage("جایگزین فقط برای پیشنهاد همین فروشگاه تأیید شد.");
  }

  function choose(sellerId:string){
    if(choosing||!unchanged())return;
    const next=selectedPreviewSellerCart(sellerId,items,drafts[sellerId]??items);
    if(!next){setMessage("حداقل یک کالا باید در سبد فروشگاه باقی بماند.");return;}
    setChoosing(true);
    let previous:string|null=null;
    try{
      previous=window.localStorage.getItem(previewSellerKey);
      window.localStorage.setItem(previewSellerKey,sellerId);
      if(!saveLandingPreviewCart(next)){
        if(previous===null)window.localStorage.removeItem(previewSellerKey);
        else window.localStorage.setItem(previewSellerKey,previous);
        setChoosing(false);setMessage("ذخیره انتخاب فروشگاه ممکن نشد.");return;
      }
    }catch{setChoosing(false);setMessage("ذخیره انتخاب فروشگاه ممکن نشد.");return;}
    window.dispatchEvent(new Event(LANDING_PREVIEW_CART_EVENT));
    router.push("/buyer/checkout?mode=preview");
  }

  return (
    <main className={styles.page} dir="rtl" data-testid="preview-comparison-page">
      <div className={styles.container} data-testid="preview-comparison-content">
        <div className={styles.intro}>
          <h1>مقایسه فروشگاه‌های نزدیک</h1>
          <p>همان سبد خرید، موجودی هر کالا، قیمت و زمان تحویل را مقایسه کنید</p>
        </div>
        {!loaded?<p role="status">در حال دریافت سبد…</p>:itemCount===0?<div className={styles.empty}>
          سبد نمونه خالی است. ابتدا یک کالا اضافه کنید.
          <Link href="/#offers">رفتن به پیشنهادها</Link>
        </div>:<>
          <div className={styles.filters} role="group" aria-label="مرتب‌سازی فروشگاه‌ها">
            {([["price","ارزان‌ترین سبد"],["complete","کامل‌ترین سبد"],["distance","نزدیک‌ترین"],["delivery","زمان تحویل"]] as const).map(([value,label])=>
              <button key={value} type="button" dir="rtl" aria-pressed={sort===value}
                className={sort===value?styles.activeFilter:styles.filter} onClick={()=>setSort(value)}>{label}</button>)}
            <span className={styles.resultCount}>{format(visibleSellers.length)} فروشگاه نزدیک</span>
          </div>
          {message&&<p role="status" className={styles.selected}>{message}</p>}
          {visibleSellers.length===0?<div className={styles.empty}>در فروشگاه‌های نمونه هیچ قلم از سبد شما موجود نیست.<Link href="/buyer/cart?mode=preview">بازگشت به سبد خرید</Link></div>:
          <div className={styles.list} data-testid="preview-seller-list">
            {visibleSellers.map(seller=>{
              const offered=drafts[seller.id]??items;
              const offeredCount=offered.reduce((sum,i)=>sum+i.quantity,0);
              const missing=offeredCount-seller.count;
              const tags=[seller.distance===minDistance?"نزدیک‌ترین":"",seller.complete?"کامل‌ترین":"",
                seller.complete&&seller.price===minPrice?"ارزان‌ترین":""].filter(Boolean);
              return <article className={styles.card} key={seller.id} data-testid="preview-seller-card" data-seller-id={seller.id}>
                <div className={styles.badges} aria-label="ویژگی‌های فروشگاه">
                  {tags.map(tag=><span className={styles.badge} key={tag}>{tag}</span>)}
                  {missing>0&&!tags.length&&<span className={styles.partialBadge}>سبد ناقص</span>}
                </div>
                <div className={styles.sellerIdentity} data-testid="preview-seller-identity">
                  <h2>{seller.name}</h2>
                  <p>فاصله {format(seller.distance)} کیلومتر، <span data-testid="preview-seller-delivery">تحویل {format(seller.deliveryMinutes)} دقیقه (نمونه)</span></p>
                </div>
                <div className={`${styles.available} ${missing?styles.availablePartial:""}`} data-testid="preview-seller-availability">
                  <strong>{format(seller.count)} از {format(offeredCount)} کالا موجود</strong>
                  <span>{missing?format(missing)+" ناموجود":"سبد کامل"}</span>
                </div>
                <ul className={styles.products}>
                  {offered.map(item=>{
                    const product=productFor(item.productId);if(!product)return null;
                    const candidate=seller.alternatives.find(a=>a.item.productId===item.productId)?.candidate;
                    const isMissing=seller.missing.some(i=>i.productId===item.productId);
                    const expansionKey=seller.id+":"+item.productId;
                    return <li className={styles.productRow} key={item.productId} data-testid={isMissing?"preview-missing-item":"preview-available-item"} data-original-id={item.productId}>
                      <div className={styles.productLine}>
                        <Image unoptimized src={"/landing/"+product.image} width={56} height={56} alt={product.title} className={`${styles.productImage} ${isMissing?styles.grayscale:""}`}/>
                        <div className={styles.productInfo}><strong>{product.title}</strong><span>{product.detail}، تعداد {format(item.quantity)}</span></div>
                        <div className={styles.productState}>
                          {isMissing?<><span className={styles.missing}>ناموجود</span>{candidate&&<button type="button" className={styles.replaceToggle} aria-expanded={!!expanded[expansionKey]} onClick={()=>setExpanded(prior=>({...prior,[expansionKey]:!prior[expansionKey]}))}>جایگزین</button>}</>:
                            <><strong>{format(landingPreviewAmount(product.price)*item.quantity)} تومان</strong><span className={styles.inStock}>موجود ✓</span></>}
                        </div>
                      </div>
                      {isMissing&&candidate&&expanded[expansionKey]&&<div className={styles.replacement}>
                        <div className={styles.replacementLine}><Image unoptimized src={"/landing/"+candidate.image} width={48} height={48} alt="تصویر نمونه جایگزین" className={styles.productImage}/>
                          <div><strong>جایگزین همین فروشگاه</strong><p>{candidate.title}</p><span>{format(landingPreviewAmount(candidate.price)*item.quantity)} تومان، تعداد {format(item.quantity)}</span></div></div>
                        <button type="button" className={styles.confirmReplace} disabled={choosing} onClick={()=>replace(seller.id,item.productId,candidate.id,item.quantity)}>تأیید جایگزینی</button>
                      </div>}
                    </li>;
                  })}
                </ul>
                <div className={styles.offer} data-testid="preview-seller-price">
                  <div><span>{seller.complete?"قیمت کل سبد":"جمع اقلام موجود"}</span><strong>{format(seller.price)} تومان</strong></div>
                  <span>هزینه ارسال در مرحله بعد محاسبه می‌شود</span>
                  {missing>0&&<span className={styles.removalNotice}>با انتخاب این فروشگاه، کالاهای ناموجود حذف می‌شوند.</span>}
                </div>
                <div className={styles.action} data-testid="preview-seller-action">
                  <button type="button" disabled={choosing||!seller.available.length} onClick={()=>choose(seller.id)}>انتخاب این فروشگاه</button>
                </div>
              </article>;
            })}
          </div>}
          <p className={styles.disclaimer}>قیمت، موجودی و زمان‌های تحویل نمونه‌اند؛ زمان واقعی از مونو پس از اتصال دریافت می‌شود و سفارش واقعی ثبت نمی‌شود.</p>
        </>}
        <Link className={styles.back} href="/buyer/cart?mode=preview">بازگشت به سبد خرید</Link>
      </div>
    </main>
  );
}
