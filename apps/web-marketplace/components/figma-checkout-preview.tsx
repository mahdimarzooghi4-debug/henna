"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import styles from "./figma-checkout-preview.module.css";
import { ReviewAddressPicker } from "./review-address-picker";
import { AddressEditIcon } from "./address-edit-icon";
import addressStyles from "./checkout-address.module.css";
import { readReviewAddresses, selectedReviewAddress, REVIEW_ADDRESS_EVENT, REVIEW_BUYER_EVENT, type ReviewAddress } from "../lib/review-buyer-session";
import { readPreviewCompany, type PreviewCompany } from "../lib/preview-company";
import { bnplProviderDirectory } from "../lib/bnpl-provider-directory";
import {
 LANDING_PREVIEW_CART_EVENT, LANDING_CART_PRODUCTS, landingPreviewAmount,
 readLandingPreviewCart, saveLandingPreviewCart, type LandingPreviewCartItem,
} from "../lib/landing-preview-products";
import { previewSellerOffer, previewSellerKey as selectedSellerKey } from "../lib/landing-preview-seller-offers";
import { allocateReviewCheckout, persistReviewCheckout } from "../lib/review-checkout-local";

const format = (value: number) => new Intl.NumberFormat("fa-IR").format(value);
const money = (value: number) => format(value) + " تومان";
const productFor = (id: string) => LANDING_CART_PRODUCTS.find(product => product.id === id);
const sameCart = (a:LandingPreviewCartItem[], b:LandingPreviewCartItem[]) =>
 a.length === b.length && a.every(item => b.some(other => item.productId === other.productId && item.quantity === other.quantity));
const sameAddress = (a:ReviewAddress, b:ReviewAddress) =>
 a.id===b.id && a.label===b.label && a.address===b.address && a.recipient===b.recipient && a.phone===b.phone && a.latitude===b.latitude && a.longitude===b.longitude;
const disabledCredit = { available: null, selected: false } as const;

export function FigmaCheckoutPreview({ review = false }: { review?: boolean } = {}) {
 const router=useRouter();
 const [items,setItems]=useState<LandingPreviewCartItem[]>([]);
 const [loaded,setLoaded]=useState(false);
 const [sellerId,setSellerId]=useState("");
 const [invoiceOpen,setInvoiceOpen]=useState(false);
 const [delivery,setDelivery]=useState<"pickup"|"courier">("pickup");
 const [address,setAddress]=useState<ReviewAddress|null>(null);
 const [addressOpen,setAddressOpen]=useState(false);
 const [legal,setLegal]=useState(false);
 const [company,setCompany]=useState<PreviewCompany|null>(null);
 const [notice,setNotice]=useState("");
 const [submitting,setSubmitting]=useState(false);
 const submitLock=useRef(false);
 // No provider credentials, verified customer balances, coupon validator,
 // Kalabarg validator or payment callback exists in this isolated review.
 // These codes are held only in component memory, never sent or persisted.
 const [discountCode,setDiscountCode]=useState("");
 const [kalabargCode,setKalabargCode]=useState("");
 const [discountFeedback,setDiscountFeedback]=useState("");
 const [kalabargFeedback,setKalabargFeedback]=useState("");

 function checkCode(kind:"discount"|"kalabarg"){
  const code=kind==="discount"?discountCode:kalabargCode;
  const show=kind==="discount"?setDiscountFeedback:setKalabargFeedback;
  if(!code.trim()){show(kind==="discount"?"کد تخفیف را وارد کنید.":"کد کالابرگ را وارد کنید.");return;}
  show(kind==="discount"
   ?"استعلام کد تخفیف هنوز فعال نیست؛ کد اعمال نشده و مبلغ سفارش تغییر نکرده است."
   :"استعلام رسمی کالابرگ هنوز متصل نیست؛ کد تأیید یا اعمال نشده و موجودی یا مشمولیت بررسی نشده است.");
 }
 useEffect(()=>{
  const sync=()=>{
   if(submitLock.current)return;
   setItems(readLandingPreviewCart());
   try { setSellerId(window.localStorage.getItem(selectedSellerKey)??(review?"":"store-1")); } catch { setSellerId(review?"":"store-1"); }
   setCompany(readPreviewCompany());
   setLoaded(true);
  };
  sync();
  const addressSync=()=>{if(review&&!submitLock.current)setAddress(current=>selectedReviewAddress(readReviewAddresses(),current?.id));};
  const resetAddress=()=>{if(review&&!submitLock.current){setAddress(selectedReviewAddress(readReviewAddresses()));setAddressOpen(false);}};
  addressSync();
  window.addEventListener(REVIEW_ADDRESS_EVENT,addressSync);
  window.addEventListener(REVIEW_BUYER_EVENT,resetAddress);
  window.addEventListener("pageshow",addressSync);
  window.addEventListener(LANDING_PREVIEW_CART_EVENT,sync);
  window.addEventListener("storage",sync);
  window.addEventListener("pageshow",sync);
  return ()=>{
   window.removeEventListener(REVIEW_ADDRESS_EVENT,addressSync);
   window.removeEventListener(REVIEW_BUYER_EVENT,resetAddress);
   window.removeEventListener("pageshow",addressSync);
   window.removeEventListener(LANDING_PREVIEW_CART_EVENT,sync);
   window.removeEventListener("storage",sync);
   window.removeEventListener("pageshow",sync);
  };
 },[review]);

 const seller=previewSellerOffer(sellerId,items);
 const selectedSeller=seller?seller.name+" (محله رسالت)":"فروشگاه نمونه";
 const complete=items.length>0 && seller?.complete===true;
 // Catalog markdowns are visibly published sample prices, not invented coupon
 // or credit balances. Gross and discount are measured separately to prevent
 // deducting a markdown a second time from the actual line price.
 const subtotal=items.reduce((sum,item)=>sum+landingPreviewAmount(productFor(item.productId)?.price??"0")*item.quantity,0);
 const catalogDiscount=items.reduce((sum,item)=>{
  const p=productFor(item.productId);
  return sum+Math.max(0,p?.oldPrice?landingPreviewAmount(p.oldPrice)-landingPreviewAmount(p.price):0)*item.quantity;
 },0);
 const sampleCourierFee=review&&delivery==="courier"&&address?25000:0;
 const payment=allocateReviewCheckout({
  gross:subtotal+catalogDiscount,advertisedDiscount:catalogDiscount,verifiedCoupon:0,deliveryFee:sampleCourierFee,
  kalabarg:disabledCredit,support:disabledCredit,wallet:disabledCredit,bnpl:disabledCredit,
 });
 const canSubmitDelivery=delivery==="pickup"||(review&&!!address);

 function handleAddress(value:ReviewAddress|null){
  setAddress(value);
  if(value)setAddressOpen(false);
  setNotice("");
 }
 function editQuantity(productId:string,delta:number|null){
  if(submitLock.current)return;
  const current=readLandingPreviewCart();
  if(!sameCart(current,items)){setItems(current);setNotice("سبد تغییر کرده است؛ دوباره اقلام را بررسی کنید.");return;}
  let currentSeller:string|null;
  try{currentSeller=window.localStorage.getItem(selectedSellerKey)??(review?null:"store-1");}catch{setNotice("فروشگاه قابل تأیید نیست.");return;}
  if(currentSeller!==sellerId){setNotice("فروشگاه سبد تغییر کرده است؛ دوباره مقایسه کنید.");return;}
  const item=current.find(entry=>entry.productId===productId);
  if(!item)return;
  const nextCount=delta===null?0:item.quantity+delta;
  if(nextCount<0||nextCount>99)return;
  const next=current.map(entry=>entry.productId===productId?{...entry,quantity:nextCount}:entry).filter(entry=>entry.quantity>0);
  // Verify this exact store again before saving a change; do not substitute
  // or import any other seller's items. No real stock is claimed here.
  if(next.length&&!previewSellerOffer(sellerId,next)?.complete){
   setNotice("این تغییر در همین فروشگاه نمونه قابل تأمین نیست؛ دوباره مقایسه کنید.");return;
  }
  if(!saveLandingPreviewCart(next)){setNotice("ذخیره تغییر سبد انجام نشد.");return;}
  setItems(next);
  setNotice("");
  window.dispatchEvent(new Event(LANDING_PREVIEW_CART_EVENT));
 }

 function placePreviewOrder(){
  if(submitLock.current)return;
  const current=readLandingPreviewCart();
  if(!sameCart(current,items)){setItems(current);setNotice("سبد تغییر کرده است؛ دوباره آن را بررسی کنید.");return;}
  let currentSeller:string|null;
  try{currentSeller=window.localStorage.getItem(selectedSellerKey)??(review?null:"store-1");}catch{setNotice("فروشگاه قابل تأیید نیست.");return;}
  if(currentSeller!==sellerId||!current.length||!previewSellerOffer(sellerId,current)?.complete){
   setNotice("فروشگاه یا موجودی سبد تغییر کرده است؛ دوباره مقایسه کنید.");return;
  }
  if(discountCode.trim()||kalabargCode.trim()){
   setNotice("کدهای واردشده هنوز قابل تأیید نیستند. برای ادامه پیش‌نمایش، کدهای نامعتبر را پاک کنید.");return;
  }
  const registered=legal?readPreviewCompany():null;
  if(legal&&!registered){setNotice("ابتدا مشخصات شرکت نمونه را در حساب کاربری ثبت کنید.");return;}
  if(!canSubmitDelivery){setNotice(review?"ابتدا نشانی تحویل را انتخاب کنید.":"هزینه پیک هنوز مشخص نشده است.");return;}
  const confirmedAddress=delivery==="courier"&&address?readReviewAddresses().find(a=>sameAddress(a,address)):null;
  if(delivery==="courier"&&!confirmedAddress){setAddress(null);setAddressOpen(true);setNotice("نشانی قبلی قابل تأیید نیست؛ نشانی را دوباره انتخاب کنید.");return;}

  // The lock is synchronous so two clicks or the cart-cleared event cannot
  // create a second receipt or render the empty state before navigation.
  submitLock.current=true;
  setSubmitting(true);
  try{
   const orderId=review?crypto.randomUUID():undefined;
   const snapshot={
    total:payment.total,sellerName:selectedSeller,
    address:confirmedAddress?confirmedAddress.address:selectedSeller,
    deliveryMethod:delivery,deliveryFee:sampleCourierFee,
    recipient:confirmedAddress?.recipient,recipientPhone:confirmedAddress?.phone,
    legal,companyName:registered?.name,items:current,
    id:orderId,createdAt:new Date().toISOString(),
    gross:payment.gross,discount:payment.discount,
    paymentBreakdown:{kalabarg:0,support:0,wallet:0,bnpl:0,online:payment.onlineRemaining},
   };
   const saved=persistReviewCheckout(sessionStorage,snapshot,()=>saveLandingPreviewCart([]),crypto,review);
   if(!saved.ok){
    if(saved.uncertain){
     setNotice("نتیجه ثبت نمونه نامشخص است؛ پیش از تکرار، تاریخچه سفارش‌ها را بررسی کنید.");
     return;
    }
    submitLock.current=false;setSubmitting(false);
    setNotice("ثبت اطلاعات نمونه انجام نشد؛ دوباره تلاش کنید.");return;
   }
   window.dispatchEvent(new Event(LANDING_PREVIEW_CART_EVENT));
   router.replace("/buyer/success?mode=preview"+(orderId?"&order="+encodeURIComponent(orderId):""));
  }catch{
   // Do not release the lock after an unknown result; the saved receipt can
   // be recovered from this tab's order history rather than charging again.
   setNotice("نتیجه ثبت نمونه نامشخص است؛ تاریخچه سفارش‌ها را بررسی کنید.");
  }
 }

 if(!loaded)return <main className={styles.page} dir="rtl" data-testid="preview-checkout-page"><div className={styles.container}><p role="status">در حال دریافت سبد…</p></div></main>;
 if(!items.length&&!submitting)return <main className={styles.page} dir="rtl" data-testid="preview-checkout-page"><div className={styles.container}><section className={styles.empty}>
  <h1>سبد خرید خالی است</h1><p>برای تکمیل سفارش، ابتدا کالاها را به سبد اضافه کنید.</p><Link href="/#offers">رفتن به کالاها</Link>
 </section></div></main>;
 if(!seller&&!submitting)return <main className={styles.page} dir="rtl" data-testid="preview-checkout-page"><div className={styles.container}><section className={styles.empty}>
  <h1>تکمیل و ثبت سفارش</h1><p>ابتدا یک فروشگاه انتخاب کنید.</p><Link href="/buyer/compare?mode=preview">بازگشت به مقایسه فروشگاه‌ها</Link>
 </section></div></main>;

 return <main className={styles.page} dir="rtl" data-testid="preview-checkout-page">
 <div className={styles.container}>
  <div className={styles.titleRow}>
   <h1>تکمیل و ثبت سفارش</h1>
   <button type="button" className={styles.invoiceAction} aria-expanded={invoiceOpen} aria-controls="checkout-preview-invoice" onClick={()=>setInvoiceOpen(v=>!v)}>مشاهده فاکتور</button>
  </div>
  {invoiceOpen&&<section id="checkout-preview-invoice" data-testid="preview-checkout-invoice" className={styles.invoice} aria-label="فاکتور و کالاها">
   <h2>اقلام خرید</h2>
   <ul className={styles.invoiceList}>
    {items.map(item=>{
     const product=productFor(item.productId);
     if(!product)return null;
     return <li key={item.productId} data-product-id={item.productId} data-testid="preview-checkout-item" className={styles.invoiceItem}>
      <Image src={"/landing/"+product.image} alt={product.title} width={52} height={52} unoptimized/>
      <div className={styles.invoiceProduct}><strong>{product.title}</strong><small>{product.detail}</small></div>
      <div className={styles.quantity} aria-label={"تعداد "+product.title}>
       <button type="button" aria-label={"کاهش تعداد "+product.title} disabled={submitting} onClick={()=>editQuantity(item.productId,-1)}>−</button>
       <span>{format(item.quantity)}</span>
       <button type="button" aria-label={"افزایش تعداد "+product.title} disabled={submitting||item.quantity>=99} onClick={()=>editQuantity(item.productId,1)}>+</button>
      </div>
      <strong className={styles.lineAmount}>{money(landingPreviewAmount(product.price)*item.quantity)}</strong>
      <button className={styles.trash} type="button" aria-label={"حذف کالا "+product.title} title="حذف کالا" onClick={()=>editQuantity(item.productId,null)} disabled={submitting}>
       <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" width="19" height="19" aria-hidden="true"><path d="M4 7h16M10 4h4l1 3M6 7l1 13h10l1-13M10 11v5m4-5v5"/></svg>
      </button>
     </li>;
    })}
   </ul>
   <div className={styles.invoiceTotal}><span>جمع اقلام پس از تخفیف</span><strong>{money(subtotal)}</strong><button type="button" onClick={()=>setInvoiceOpen(false)}>بستن</button></div>
  </section>}
  <div className={styles.layout} data-testid="preview-checkout-layout">
   <section className={styles.fields} data-testid="preview-checkout-fields">
    <section className={styles.card} data-testid="preview-checkout-delivery-card">
     <h2>۱. روش تحویل</h2>
     <p className={styles.storeInfo}><strong>{selectedSeller}</strong> <span>· فاصله نمونه: {seller?format(seller.distance):"—"} کیلومتر</span></p>
     <div className={styles.deliveryOptions} role="group" aria-label="روش تحویل">
      <label className={styles.deliveryOption+" "+(delivery==="courier"?styles.active:"")}>
       <input type="radio" name="delivery" value="courier" aria-label="ارسال با پیک" checked={delivery==="courier"} disabled={submitting} onChange={()=>{setDelivery("courier");const saved=review?selectedReviewAddress(readReviewAddresses(),address?.id):null;setAddress(saved);setAddressOpen(!saved);setNotice("");}}/>
       <span><strong>ارسال با پیک</strong><small>{review?"۲۵٬۰۰۰ تومان (نمونه)":"در انتظار هزینه ارسال"}</small></span>
      </label>
      <label className={styles.deliveryOption+" "+(delivery==="pickup"?styles.active:"")}>
       <input type="radio" name="delivery" value="pickup" aria-label="تحویل حضوری از فروشگاه" checked={delivery==="pickup"} disabled={submitting} onChange={()=>{setDelivery("pickup");setNotice("");}}/>
       <span><strong>تحویل حضوری</strong><small>بدون هزینه ارسال</small></span>
      </label>
     </div>
     {delivery==="pickup"?<div className={styles.addressBox} data-testid="preview-pickup-info"><div><strong>آدرس دریافت حضوری</strong><p>{selectedSeller}؛ نشانی دقیق در نمونه تأیید نشده است.</p></div></div>
     :<section className={styles.addressBox} data-testid="preview-courier-fields" aria-label="آدرس تحویل">
       <div className={addressStyles.summaryRow}><div className={addressStyles.summaryText}><strong>آدرس تحویل{address?.isDefault?" · پیش‌فرض":""}</strong><p>{address?"آدرس انتخاب‌شده: "+address.address:"نشانی ذخیره‌شده را انتخاب کنید یا آدرس جدید بیفزایید."}</p></div>
        {review&&<AddressEditIcon label="ویرایش یا تغییر آدرس" expanded={addressOpen||!address} controls="checkout-address-options" disabled={submitting} onClick={()=>setAddressOpen(v=>!v)}/>}
       </div>
       {review&&<div id="checkout-address-options" hidden={!addressOpen&&!!address}><ReviewAddressPicker onSelect={handleAddress} selectedId={address?.id}/></div>}
       {!review&&<p className={styles.description}>هزینه و نشانی پیک در این نسخه قابل تأیید نیست.</p>}
      </section>}
    </section>
    <section className={styles.card}>
     <h2>۲. روش پرداخت</h2>
     {/* Online is always the computed residual, not an exclusive selection.
         Sample mode has no verified balance or provider integration. */}
     <div className={styles.paymentOptions} role="group" aria-label="انتخاب روش پرداخت">
      <label className={styles.payment+" "+styles.active}><input type="checkbox" aria-label="پرداخت آنلاین با کارت بانکی" checked readOnly disabled/>
       <span>پرداخت آنلاین<strong>{canSubmitDelivery?money(payment.onlineRemaining):"پس از انتخاب نشانی"}</strong><small>مانده قابل پرداخت، نمونه</small></span>
      </label>
      <label className={styles.payment}><input type="checkbox" aria-label="پرداخت با اعتبار حمایتی" disabled/>
       <span>اعتبار حمایتی<strong data-testid="preview-support-balance">۰ تومان</strong><small>اعتبار قابل استفاده در نمونه</small></span>
      </label>
      <label className={styles.payment}><input type="checkbox" aria-label="پرداخت با کیف پول" disabled/>
       <span>کیف پول<strong data-testid="preview-wallet-balance">۰ تومان</strong><small>موجودی قابل استفاده در نمونه</small></span>
      </label>
     </div>
     <section className={styles.bnplGroup} data-testid="preview-bnpl-choices" aria-labelledby="checkout-bnpl-title">
      <div className={styles.subheading}><h3 id="checkout-bnpl-title">پرداخت اعتباری</h3><small id="bnpl-selection-status">در انتظار تأیید اعتبار و اتصال درگاه</small></div>
      <div className={styles.providerGrid}>
       {bnplProviderDirectory.map(provider=><div className={styles.provider} key={provider.id}>
        <label className={styles.providerLabel}><input type="checkbox" aria-label={"پرداخت با "+provider.name} aria-describedby="bnpl-selection-status" disabled/>
         {provider.id==="snapppay"?<Image src="/landing/providers/snapppay.webp" alt={provider.name} width={70} height={32} unoptimized/>:<strong>{provider.name}</strong>}
        </label>
        <a className={styles.providerActivation} href={provider.website} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" aria-label={"فعال‌سازی اعتبار در سایت "+provider.name}>فعال‌سازی</a>
       </div>)}
      </div>
      <p className={styles.description}>فعال‌سازی در سایت سرویس انجام می‌شود. صرف بازگشت، تأیید پرداخت نیست.</p>
     </section>
     <section className={styles.codeForms} aria-label="کدهای تخفیف و کالابرگ">
      <div className={styles.codePanel} data-testid="preview-discount-code">
       <label htmlFor="checkout-discount-code">کد تخفیف</label>
       <div className={styles.codeRow}>
        <input id="checkout-discount-code" value={discountCode} disabled={submitting} onChange={event=>{setDiscountCode(event.target.value);setDiscountFeedback("");setNotice("");}} placeholder="کد تخفیف را وارد کنید" maxLength={40} autoComplete="off" spellCheck={false}/>
        <button type="button" onClick={()=>checkCode("discount")} aria-label="بررسی کد تخفیف" disabled={submitting}>بررسی</button>
       </div>
       {discountFeedback&&<p role="status" className={styles.codeFeedback}>{discountFeedback}</p>}
      </div>
      <div className={styles.codePanel} data-testid="preview-kalabarg-code">
       <label htmlFor="checkout-kalabarg-code">کد کالابرگ</label>
       <div className={styles.codeRow}>
        <input id="checkout-kalabarg-code" value={kalabargCode} disabled={submitting} onChange={event=>{setKalabargCode(event.target.value);setKalabargFeedback("");setNotice("");}} placeholder="کد کالابرگ را وارد کنید" maxLength={40} autoComplete="off" spellCheck={false}/>
        <button type="button" onClick={()=>checkCode("kalabarg")} aria-label="بررسی کد کالابرگ" disabled={submitting}>بررسی</button>
       </div>
       <a href="https://dolat.ir/detail/476458" target="_blank" rel="noopener noreferrer" className={styles.helpLink}>راهنمای دریافت کد کالابرگ</a>
       {kalabargFeedback&&<p role="status" className={styles.codeFeedback}>{kalabargFeedback}</p>}
      </div>
      <p className={styles.codeDisclosure}>کدها در این پیش‌نمایش بررسی یا ذخیره نمی‌شوند. اطلاعات واقعی وارد نکنید.</p>
     </section>
     <div className={styles.legalRow}>
      <label><input type="checkbox" checked={legal} disabled={!company||submitting} onChange={e=>setLegal(e.target.checked)}/> مشتری حقوقی</label>
      {company?(legal&&<small data-testid="preview-legal-company-note">شرکت ثبت‌شده در پیش‌نمایش: {company.name}؛ فاکتور رسمی صادر نمی‌شود.</small>):<small>برای خرید حقوقی ابتدا اطلاعات شرکت را در <Link href="/buyer/profile?mode=preview">حساب کاربری</Link> ثبت کنید.</small>}
     </div>
    </section>
    <Link className={styles.back} href="/buyer/compare?mode=preview">بازگشت به مقایسه فروشگاه‌ها</Link>
   </section>
   <aside className={styles.side} data-testid="preview-checkout-summary">
    <section className={styles.summary}>
     <h2>خلاصه سفارش</h2>
     <div><span>مجموع اقلام</span><strong>{money(payment.gross)}</strong></div>
     <div><span>تخفیف</span><strong className={styles.terracotta}>{money(payment.discount)}</strong></div>
     <div><span>روش تحویل</span><strong>{delivery==="pickup"?"تحویل حضوری":"ارسال با پیک"}</strong></div>
     <div><span>هزینه ارسال</span><strong data-testid="preview-delivery-fee">{delivery==="pickup"?"۰ تومان":review&&address?money(sampleCourierFee)+" (نمونه)":"در انتظار تعیین هزینه پیک"}</strong></div>
     <div><span>اعتبار حمایتی مصرفی</span><strong>{money(payment.support)}</strong></div>
     <div><span>کیف پول مصرفی</span><strong>{money(payment.wallet)}</strong></div>
     <div className={styles.savings}><span>صرفه‌جویی شما از این خرید</span><strong>{money(payment.discount)}</strong></div>
     <div className={styles.total}><span>مبلغ قابل پرداخت</span><strong data-testid="preview-checkout-total">{canSubmitDelivery?money(payment.onlineRemaining):"پس از تعیین هزینه پیک"}</strong></div>
     {delivery==="courier"&&<p className={styles.description} id="courier-quote-notice">{review?(address?"کرایه نمونه ۵۰٬۰۰۰ تومان است؛ سهم خریدار ۲۵٬۰۰۰ تومان.":"ابتدا آدرس نمونه را انتخاب کنید."):"هزینه پیک هنوز مشخص نشده است."}</p>}
     <button type="button" aria-label="ثبت سفارش" className={styles.primary} onClick={placePreviewOrder} disabled={submitting||!complete||!canSubmitDelivery||(legal&&!company)} aria-describedby={delivery==="courier"?"courier-quote-notice":undefined}>{submitting?"در حال ثبت سفارش نمونه…":"پرداخت و ثبت سفارش"}</button>
     {!complete&&!submitting&&<p className={styles.notice}>سبد در همین فروشگاه کامل نیست؛ <Link href="/buyer/compare?mode=preview">بازگشت به مقایسه</Link></p>}
     {notice&&<p className={styles.notice} role="status">{notice}{submitting&&<> <Link href="/buyer/orders?mode=preview">تاریخچه سفارش‌ها</Link></>}</p>}
    </section>
    <section className={styles.disclosure}><strong>اقلام و مبلغ‌های این سفارش نمونه‌اند</strong><p>هیچ پرداخت یا سفارش واقعی انجام نمی‌شود؛ پرداخت هنگام تحویل وجود ندارد.</p></section>
   </aside>
  </div>
 </div>
 </main>;
}
