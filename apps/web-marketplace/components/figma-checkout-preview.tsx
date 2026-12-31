"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import styles from "./figma-checkout-preview.module.css";
import { ReviewAddressPicker } from "./review-address-picker";
import { type ReviewAddress } from "../lib/review-buyer-session";
import { readPreviewCompany, type PreviewCompany } from "../lib/preview-company";
import { bnplCheckoutConnected, bnplProviderDirectory } from "../lib/bnpl-provider-directory";
import { LANDING_PREVIEW_CART_EVENT, LANDING_CART_PRODUCTS, landingPreviewAmount, readLandingPreviewCart, saveLandingPreviewCart, type LandingPreviewCartItem } from "../lib/landing-preview-products";

import { previewSellerOffer, previewSellerKey as selectedSellerKey } from "../lib/landing-preview-seller-offers";
const sellers: Record<string, string> = {
  "store-3": "فروشگاه نمونه ۳ (محله رسالت)",
  "store-1": "فروشگاه نمونه ۱ (محله رسالت)",
  "store-2": "فروشگاه نمونه ۲ (محله رسالت)",
};
const format = (value: number) => new Intl.NumberFormat("fa-IR").format(value);

export function FigmaCheckoutPreview({review=false}:{review?:boolean}={}) {
  const router = useRouter();
  const [items, setItems] = useState<LandingPreviewCartItem[]>([]);
  const [sellerId, setSellerId] = useState("store-1");
  const [payment, setPayment] = useState("online");
  // No BNPL merchant authorization, provider-credit proof, coupon validator or
  // official Kalabarg validation exists in the current checkout contract.
  // These codes stay in component memory; they are never sent or persisted.
  const [discountCode, setDiscountCode] = useState("");
  const [kalabargCode, setKalabargCode] = useState("");
  const [discountFeedback, setDiscountFeedback] = useState("");
  const [kalabargFeedback, setKalabargFeedback] = useState("");
  const verifiedBnplCredit = false;
  const bnplSelectable = bnplCheckoutConnected && verifiedBnplCredit;

  function checkCode(kind: "discount" | "kalabarg") {
    const code = kind === "discount" ? discountCode : kalabargCode;
    const show = kind === "discount" ? setDiscountFeedback : setKalabargFeedback;
    if (!code.trim()) {
      show(kind === "discount" ? "کد تخفیف را وارد کنید." : "کد کالابرگ را وارد کنید.");
      return;
    }
    show(kind === "discount"
      ? "استعلام کد تخفیف هنوز فعال نیست؛ کد تأیید یا اعمال نشده و مبلغ سفارش تغییر نکرده است."
      : "استعلام رسمی کالابرگ هنوز متصل نیست؛ کد تأیید یا اعمال نشده و موجودی یا مشمولیت بررسی نشده است.");
  }
  // Preview only: pickup has no courier fee; courier quotes are not available.
  const [address,setAddress]=useState<ReviewAddress|null>(null);
  const [delivery, setDelivery] = useState<"pickup" | "courier">("pickup");
  const [legal, setLegal] = useState(false);
  const [company,setCompany]=useState<PreviewCompany|null>(null);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    setItems(readLandingPreviewCart());
    setCompany(readPreviewCompany());
    try { setSellerId(window.localStorage.getItem(selectedSellerKey) ?? "store-1"); } catch { /* preview default */ }
    const sync = () => setItems(readLandingPreviewCart());
    window.addEventListener(LANDING_PREVIEW_CART_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(LANDING_PREVIEW_CART_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  const subtotal = items.reduce((sum, item) => {
    const product = LANDING_CART_PRODUCTS.find((entry) => entry.id === item.productId);
    return sum + (product ? landingPreviewAmount(product.price) * item.quantity : 0);
  }, 0);
  const sampleCourierFee=review&&delivery==="courier"&&address?25000:0;
  const displayTotal=subtotal+sampleCourierFee;
  const canSubmitDelivery=delivery==="pickup"||(review&&!!address);
  const selectedSeller = sellers[sellerId] ?? sellers["store-1"];
  const complete=previewSellerOffer(sellerId,items)?.complete===true;

  function placePreviewOrder() {
    if(!previewSellerOffer(sellerId,readLandingPreviewCart())?.complete){setNotice("ابتدا کالاهای ناموجود را در فروشگاه انتخابی جایگزین یا حذف کنید.");return;}
    if (discountCode.trim() || kalabargCode.trim()) {
      setNotice("کدهای واردشده هنوز قابل تأیید نیستند. برای ادامه پیش‌نمایش بدون تخفیف یا کالابرگ، کدها را پاک کنید.");
      return;
    }
    if (payment !== "online") {
      setNotice("این روش پرداخت تأیید و به درگاه متصل نشده است.");
      return;
    }
    if(legal&&!readPreviewCompany()){setNotice("ابتدا مشخصات شرکت نمونه را در حساب کاربری ثبت کنید.");return;}
    if (!canSubmitDelivery) {
      setNotice(review?"ابتدا نشانی تحویل را انتخاب کنید.":"هزینه پیک هنوز مشخص نشده است؛ ثبت سفارش با پیک امکان‌پذیر نیست.");
      return;
    }
    if (!items.length) {
      setNotice("برای ثبت سفارش، ابتدا کالا را به سبد اضافه کنید.");
      return;
    }
    const orderId=review?crypto.randomUUID():undefined;
    try {
      const snapshot={
        total: displayTotal, sellerName: selectedSeller,
        address: delivery==="courier"&&address?address.address:"دریافت حضوری از "+selectedSeller,
        deliveryMethod: delivery, deliveryFee: sampleCourierFee, legal, companyName:legal?readPreviewCompany()?.name:undefined, items,
        id:orderId, createdAt:new Date().toISOString(),
      };
      if(review){let list:unknown=JSON.parse(sessionStorage.getItem("henna:review-order-history:v1")??"[]");if(!Array.isArray(list))list=[];sessionStorage.setItem("henna:review-order-history:v1",JSON.stringify([snapshot,...(list as unknown[])].slice(0,50)));}
      window.sessionStorage.setItem("henna:figma-preview-order:v1", JSON.stringify(snapshot));
    } catch {
      setNotice("ثبت اطلاعات نمونه انجام نشد؛ دوباره تلاش کنید.");
      return;
    }
    if (!saveLandingPreviewCart([])) {
      setNotice("سبد خرید نمونه پاک نشد؛ دوباره تلاش کنید.");
      return;
    }
    window.dispatchEvent(new Event(LANDING_PREVIEW_CART_EVENT));
    router.push("/buyer/success?mode=preview"+(orderId?"&order="+encodeURIComponent(orderId):""));
  }

  if (!items.length) return <main className={styles.page} dir="rtl" data-testid="preview-checkout-page"><div className={styles.container}><section className={styles.empty}>
    <h1>سبد خرید خالی است</h1><p>برای تکمیل سفارش، ابتدا کالاها را به سبد اضافه کنید.</p>
    <Link href="/#offers">رفتن به کالاها</Link>
  </section></div></main>;

  return <main className={styles.page} dir="rtl" data-testid="preview-checkout-page">
    <div className={styles.container}>
    <div className={styles.layout} data-testid="preview-checkout-layout">
      <aside className={styles.side} data-testid="preview-checkout-summary">
        <section className={styles.summary}>
          <h2>خلاصه سفارش</h2>
          <div><span>مجموع اقلام:</span><strong>{format(subtotal)} تومان</strong></div>
          <div><span>کد تخفیف:</span><strong className={styles.terracotta}>-</strong></div>
          <div><span>روش تحویل:</span><strong>{delivery === "pickup" ? "تحویل حضوری" : "ارسال با پیک"}</strong></div>
          <div><span>هزینه ارسال:</span><strong data-testid="preview-delivery-fee">{delivery === "pickup" ? "۰ تومان" : review&&address ? format(sampleCourierFee)+" تومان (نمونه)" : "در انتظار تعیین هزینه پیک"}</strong></div>
          <div><span>اعتبار حمایتی:</span><strong>در صورت موجود بودن</strong></div>
          <div><span>اعتبار شخصی:</span><strong>اعتبار شخصی تأمین‌شده توسط کاربر</strong></div>
          <div className={styles.total}><span>مبلغ قابل پرداخت:</span><strong data-testid="preview-checkout-total">{canSubmitDelivery ? format(displayTotal) + " تومان" : "پس از تعیین هزینه پیک"}</strong></div>
          {delivery === "courier" && <p className={styles.notice} id="courier-quote-notice">{review?(address?"کرایه نمونه ۵۰٬۰۰۰ تومان است؛ سهم خریدار ۲۵٬۰۰۰ تومان. هیچ پیک یا پرداخت واقعی ثبت نمی‌شود.":"ابتدا آدرس نمونه را انتخاب کنید."):"هزینه پیک هنوز مشخص نشده است؛ تا تعیین هزینه، ثبت سفارش با پیک غیرفعال است."}</p>}
          <button type="button" className={styles.primary} onClick={placePreviewOrder} disabled={!complete || !canSubmitDelivery || (legal && !company)} aria-describedby={delivery === "courier" ? "courier-quote-notice" : undefined}>ثبت سفارش</button>
          {!complete&&<p className={styles.notice}>سبد در فروشگاه انتخابی کامل نیست؛ <Link href="/buyer/compare?mode=preview">بازگشت به مقایسه</Link></p>}{notice && <p className={styles.notice} role="status">{notice}</p>}
        </section>
        <section className={styles.hint}><strong>خرید حقوقی و دریافت فاکتور رسمی</strong><p>با فعال‌کردن این گزینه، درخواست صدور فاکتور رسمی به نام شرکت ثبت‌شده در حساب کاربری مشخص می‌شود.</p></section>
      </aside>

      <section className={styles.fields} data-testid="preview-checkout-fields">
        <h1>تکمیل و ثبت سفارش</h1>
        <section className={styles.card}>
          <h2>۱. نوع خرید</h2>
          <label className={styles.toggleRow}><span><strong>خرید حقوقی و دریافت فاکتور رسمی</strong><small>این گزینه اختیاری است. اطلاعات شرکت از حساب کاربری استفاده می‌شود.</small></span>
            <input type="checkbox" checked={legal} onChange={(event) => setLegal(event.target.checked)} aria-label="خرید حقوقی و دریافت فاکتور رسمی" />
          </label>
          {legal && <p className={styles.description} data-testid="preview-legal-company-note">{company ? "شرکت ثبت‌شده در پیش‌نمایش: "+company.name+"؛ نیازی به ورود دوباره نیست. فاکتور رسمی صادر نمی‌شود." : <>ابتدا مشخصات شرکت نمونه را در <Link href="/buyer/profile?mode=preview">حساب کاربری</Link> ثبت کنید.</>}</p>}
        </section>

        {review&&<section className={styles.card}><h2>۲. آدرس و موقعیت</h2><ReviewAddressPicker onSelect={setAddress}/>{address&&<p className={styles.description}>آدرس انتخاب‌شده: {address.address}</p>}</section>}
        <section className={styles.card}>
          <h2>{review?"۳. روش تحویل":"۲. روش تحویل"}</h2>
          <div className={styles.deliveryOptions} role="group" aria-label="روش تحویل">
            <label className={`${styles.deliveryOption} ${delivery === "pickup" ? styles.deliveryActive : ""}`}>
              <input type="radio" name="delivery" value="pickup" aria-label="تحویل حضوری از فروشگاه" checked={delivery === "pickup"} onChange={() => {setDelivery("pickup"); setNotice("");}} />
              <span><strong>تحویل حضوری از فروشگاه</strong><small>بدون هزینه پیک؛ دریافت سفارش از فروشگاه انتخاب‌شده</small></span>
            </label>
            <label className={`${styles.deliveryOption} ${delivery === "courier" ? styles.deliveryActive : ""}`}>
              <input type="radio" name="delivery" value="courier" aria-label="ارسال با پیک" checked={delivery === "courier"} onChange={() => {setDelivery("courier"); setNotice("");}} />
              <span><strong>ارسال با پیک</strong><small>تحویل در نشانی شما؛ هزینه پس از تعیین مبلغ معتبر ارسال</small></span>
            </label>
          </div>
          <div className={styles.selectedDelivery}>فروشگاه انتخاب‌شده <strong>{selectedSeller}</strong></div>
        </section>

        <section className={styles.card}>
          <h2>{review?"اطلاعات دریافت سفارش":"۳."} {delivery === "pickup" ? "اطلاعات دریافت حضوری" : "آدرس و موقعیت تحویل"}</h2>
          {delivery === "pickup" ? <div className={styles.pickupInfo} data-testid="preview-pickup-info">
            <strong>{selectedSeller}</strong>
            <p className={styles.description}>سفارش را از فروشگاه انتخاب‌شده دریافت می‌کنید. نشانی و زمان واقعی دریافت در نسخه نمایشی تأیید نشده‌اند.</p>
          </div> : <div className={styles.courierFields} data-testid="preview-courier-fields">
            <button type="button" className={styles.map} onClick={() => setNotice("موقعیت نمونه روی نقشه انتخاب شد.")} aria-label="تغییر موقعیت روی نقشه">
              <img src="/landing/optimized/checkout-map-07f2583ad5a0.webp" alt="" />
            </button>
            {review?<p className={styles.description}>{address?"نشانی تأییدشده: "+address.address:"آدرس تحویل را از بخش آدرس و موقعیت انتخاب کنید."}</p>:<label className={styles.inputLabel}>آدرس دقیق پستی<input defaultValue="آدرس نمونه" /></label>}
            {!review&&<div className={styles.inputGrid}>
              <label className={styles.inputLabel}>نام و نام خانوادگی گیرنده<input defaultValue="کاربر نمونه" /></label>
              <label className={styles.inputLabel}>شماره تماس گیرنده<input type="tel" defaultValue="شماره تماس نمونه" /></label>
            </div>}
            <p className={styles.description}>نقشه، نشانی و کرایه فقط نمونه‌اند؛ هزینه و زمان پیک واقعی در این نسخه محاسبه نمی‌شوند.</p>
          </div>}
        </section>

        <section className={styles.card}>
          <h2>۴. روش پرداخت</h2>
          <div className={styles.paymentOptions} role="group" aria-label="انتخاب روش پرداخت">
            <label className={`${styles.payment} ${payment === "online" ? styles.paymentActive : ""}`}>
              <input type="radio" name="payment" value="online" checked={payment === "online"} onChange={() => setPayment("online")} />
              پرداخت آنلاین با کارت بانکی (فقط پیش‌نمایش؛ بدون تراکنش واقعی)
            </label>
            <label className={styles.payment}>
              <input type="radio" name="payment" value="support-credit" disabled
                aria-label="پرداخت با اعتبار حمایتی" />
              اعتبار حمایتی — نیازمند اعتبار قابل‌استفاده و تأیید سفارش
            </label>
            <div className={styles.bnplGroup} data-testid="preview-bnpl-choices">
              <h3>پرداخت اعتباری</h3>
              <p className={styles.description} id="bnpl-selection-status">
                برای درخواست فعال‌سازی اعتبار به سایت رسمی شرکت بروید. بازکردن سایت شرکت به معنای تأیید اعتبار نیست؛ پرداخت اعتباری در حنا تا تأیید اعتبار و اتصال درگاه غیرفعال می‌ماند.
              </p>
              {bnplProviderDirectory.map(provider => (
                <div className={styles.providerPaymentRow} key={provider.id}>
                  <label className={styles.payment}>
                    <input type="radio" name="payment" value={"bnpl-"+provider.id}
                      aria-label={"پرداخت با "+provider.name}
                      disabled={!bnplSelectable}
                      checked={payment === "bnpl-"+provider.id}
                      onChange={() => { if (bnplSelectable) setPayment("bnpl-"+provider.id); }}
                      aria-describedby="bnpl-selection-status" />
                    {provider.name} — {bnplSelectable ? "اعتبار تأییدشده" : "در انتظار تأیید اعتبار و اتصال درگاه"}
                  </label>
                  <a className={styles.providerActivation} href={provider.website}
                    target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"
                    aria-label={"فعال‌سازی اعتبار در سایت "+provider.name}>
                    فعال‌سازی
                  </a>
                </div>
              ))}
            </div>
          </div>
          <div className={styles.codeForms} aria-label="کدهای تخفیف و کالابرگ">
            <div className={styles.codePanel} data-testid="preview-discount-code">
              <label htmlFor="checkout-discount-code">کد تخفیف</label>
              <div className={styles.codeRow}>
                <input id="checkout-discount-code" value={discountCode}
                  onChange={event => {setDiscountCode(event.target.value);setDiscountFeedback("");setNotice("");}}
                  placeholder="کد تخفیف را وارد کنید" maxLength={40} autoComplete="off" spellCheck={false} />
                <button type="button" onClick={() => checkCode("discount")}>بررسی کد تخفیف</button>
              </div>
              {discountFeedback && <p role="status" className={styles.codeFeedback}>{discountFeedback}</p>}
            </div>
            <div className={styles.codePanel} data-testid="preview-kalabarg-code">
              <label htmlFor="checkout-kalabarg-code">کد کالابرگ</label>
              <div className={styles.codeRow}>
                <input id="checkout-kalabarg-code" value={kalabargCode}
                  onChange={event => {setKalabargCode(event.target.value);setKalabargFeedback("");setNotice("");}}
                  placeholder="کد کالابرگ را وارد کنید" maxLength={40} autoComplete="off" spellCheck={false} />
                <button type="button" onClick={() => checkCode("kalabarg")}>بررسی کد کالابرگ</button>
              </div>
              {kalabargFeedback && <p role="status" className={styles.codeFeedback}>{kalabargFeedback}</p>}
            </div>
            <p className={styles.codeDisclosure}>ورود کد به معنای تأیید یا استفاده از آن نیست. هیچ کدی به سرور ارسال یا در سفارش ذخیره نمی‌شود.</p>
          </div>
        </section>
        <p className={styles.disclosure}>اطلاعات این صفحه نمونه است و پرداخت یا سفارش واقعی انجام نمی‌شود. پرداخت هنگام تحویل در حنا وجود ندارد.</p>
        <Link className={styles.back} href="/buyer/review?mode=preview">بازگشت به بررسی سبد</Link>
      </section>
    </div>
    </div>
  </main>;
}
