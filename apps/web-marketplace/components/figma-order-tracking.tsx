"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { LANDING_CART_PRODUCTS, landingPreviewAmount } from "../lib/landing-preview-products";
import { REVIEW_BUYER_EVENT } from "../lib/review-buyer-session";
import { readPreviewOrder, displayOrderTrackingCode, displayReviewInvoiceNumber, type OrderSummary } from "../lib/review-order-summary";
import { PreviewCourierMap, PreviewCourierContact } from "./buyer-live-tracking";
import styles from "./figma-order-tracking.module.css";

// Preserve the shared read contract used by the success, invoice and history routes.
export { readPreviewOrders, readPreviewOrder, type OrderSummary } from "../lib/review-order-summary";
const format = (value: number) => new Intl.NumberFormat("fa-IR").format(value);

export function FigmaOrderTracking() {
  const [order, setOrder] = useState<OrderSummary | null>(null);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    const sync = () => { setOrder(readPreviewOrder()); setLoaded(true); };
    sync(); window.addEventListener(REVIEW_BUYER_EVENT, sync);
    return () => window.removeEventListener(REVIEW_BUYER_EVENT, sync);
  }, []);

  if (!order) return (
    <main className={styles.page} dir="rtl" data-testid="preview-tracking-page">
      <div className={styles.container}>
        <section className={styles.card} data-testid={loaded ? "preview-tracking-empty" : "preview-tracking-loading"}>
          <h1>وضعیت سفارش</h1>
          <p className={styles.muted}>{loaded ? "سفارش نمونه‌ای برای پیگیری در این نشست وجود ندارد." : "در حال خواندن سفارش نمونه..."}</p>
          <Link className={styles.back} href="/buyer/orders?mode=preview">بازگشت به سفارش‌ها</Link>
          <Link className={styles.back} href="/products">مشاهده کالاها</Link>
        </section>
      </div>
    </main>
  );

  const pickup = order.deliveryMethod === "pickup";
  const courier = order.deliveryMethod === "courier";
  const stages = ["ثبت سفارش", "تأیید فروشگاه", "آماده‌سازی", pickup ? "آماده دریافت" : "ارسال", "تحویل"];
  // The local preview stores only the checkout snapshot. No seller confirmation,
  // preparation, shipment or delivery event exists in this preview contract.
  return (
    <main className={styles.page} dir="rtl" data-testid="preview-tracking-page">
      <div className={styles.container}>
        <header className={styles.heading}>
          <div className={styles.titleBlock}>
            <h1>وضعیت سفارش</h1>
            <div className={styles.orderMeta}>
              <span>کد رهگیری سفارش: <bdi dir="ltr" data-testid="preview-tracking-code">{displayOrderTrackingCode(order.trackingCode)}</bdi></span>
              <span>شماره فاکتور: <bdi dir="ltr" data-testid="preview-tracking-invoice-number">{displayReviewInvoiceNumber(order.invoiceNumber)}</bdi></span>
              {order.legal && <span data-testid="preview-tracking-legal">خرید حقوقی</span>}
            </div>
          </div>
        </header>
        <div className={styles.layout} data-testid="preview-tracking-layout" data-order-id={order.id}>
          <section className={styles.core} data-testid="preview-tracking-core">
            <section className={styles.timeline} data-testid="preview-tracking-timeline" aria-label="مراحل سفارش">
              {stages.map((stage, index) => (
                <div className={styles.stage} key={stage} data-testid="preview-tracking-stage"
                  aria-current={index === 0 ? "step" : undefined}>
                  <span className={index === 0 ? styles.node + " " + styles.done : styles.node} aria-hidden="true">{index === 0 ? "✓" : ""}</span>
                  <strong className={index === 0 ? styles.active : undefined}>{stage}</strong>
                  {index < stages.length - 1 && <span className={styles.connector} aria-hidden="true" />}
                </div>
              ))}
            </section>
            {courier && <PreviewCourierMap address={order.address}/>}
            <section className={styles.card}>
              <h2>{pickup ? "اطلاعات دریافت حضوری" : "اطلاعات تحویل سفارش"}</h2>
              <div className={styles.divider} />
              <dl className={styles.recipient}>
                <div><dt>روش تحویل:</dt><dd data-testid="preview-tracking-delivery">{pickup ? "تحویل حضوری از فروشگاه" : order.deliveryMethod === "courier" ? "ارسال با پیک" : "مشخص نشده"}</dd></div>
                <div><dt>{pickup ? "محل دریافت:" : "نشانی تحویل:"}</dt><dd data-testid="preview-tracking-address">{order.address}</dd></div>
                {courier && typeof order.deliveryFee==="number"&&<div><dt>هزینه پیک نمونه:</dt><dd>{format(order.deliveryFee)} تومان</dd></div>}
                {courier && <div><dt>نام تحویل‌گیرنده نمونه:</dt><dd>{order.recipient || "ثبت نشده"}</dd></div>}
                {courier && order.recipientPhone && <div><dt>شماره تماس تحویل‌گیرنده نمونه:</dt><dd><bdi dir="ltr">{order.recipientPhone.replace(/[0-9]/g,digit=>"۰۱۲۳۴۵۶۷۸۹"[Number(digit)])}</bdi></dd></div>}
              </dl>
            </section>
            <p className={styles.notice}>این سفارش فقط در مسیر نمایشی ثبت شده است؛ تأیید فروشگاه، پرداخت، آماده‌سازی و تحویل واقعی انجام نشده‌اند.</p>
          </section>
          <aside className={styles.sidebar} data-testid="preview-tracking-sidebar">
            <section className={styles.card} data-testid="preview-tracking-seller">
              <h2>مشخصات فروشگاه</h2>
              <div className={styles.divider} />
              <strong>{order.sellerName}</strong>
              <p className={styles.muted}>فاصله و اطلاعات تماس واقعی تأیید نشده‌اند.</p>
              <button type="button" className={styles.contact} disabled>تماس با فروشگاه</button>
            </section>
            {courier && <PreviewCourierContact/>}
            <section className={styles.card} data-testid="preview-tracking-items">
              <h2>اقلام این سفارش</h2>
              <div className={styles.divider} />
              {order.items.map(item => {
                const product = LANDING_CART_PRODUCTS.find(entry => entry.id === item.productId);
                return product ? <div className={styles.item} key={item.productId} data-testid="preview-tracking-item">
                  <span>{product.title} × {format(item.quantity)}</span>
                  <b data-testid="preview-tracking-line-amount">{format(landingPreviewAmount(product.price) * item.quantity)} تومان</b>
                </div> : null;
              })}
              {order.gross !== undefined && order.discount !== undefined && <div className={styles.item}><span>تخفیف لحاظ‌شده در قیمت اقلام</span><b>{format(order.discount)} تومان</b></div>}
              {courier && typeof order.deliveryFee==="number" && <div className={styles.item}><span>هزینه ارسال نمونه</span><b>{format(order.deliveryFee)} تومان</b></div>}
              <div className={styles.total}><span>مبلغ کل</span><strong data-testid="preview-tracking-total">{format(order.total)} تومان</strong></div>
              <nav className={styles.orderActions} aria-label="فاکتور و سفارش‌ها">
                <Link href={"/buyer/invoice?mode=preview"+(order.id?"&order="+encodeURIComponent(order.id):"")} className={styles.back}>مشاهده فاکتور نمونه</Link>
                <Link href="/buyer/orders?mode=preview" className={styles.back}>بازگشت به سفارش‌ها</Link>
              </nav>
            </section>
          </aside>
        </div>
      </div>
    </main>
  );
}
