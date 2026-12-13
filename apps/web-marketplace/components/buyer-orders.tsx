"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { BuyerCommerceError, buyerGet, buyerPost, commerceId, commerceIntent, rial, type BuyerOrder, type CommerceIntent } from "../lib/buyer-commerce";
import { BuyerCommerceStatus } from "./buyer-commerce-status";
import {
  clearWebCommerceIntent,
  persistWebCommerceIntent,
  restoreWebCommerceIntent,
} from "../lib/web-pending-commerce";
function exactOrder(order: BuyerOrder, id: string): BuyerOrder {
  if (!order || typeof order.id !== "string" ||
      order.id.toLowerCase() !== id.toLowerCase())
    throw new BuyerCommerceError(503);
  return order;
}

const stateText: Record<BuyerOrder["state"], string> = { PAID: "ثبت شده و پرداخت شده", PREPARING: "در حال آماده‌سازی", READY_FOR_PICKUP: "آماده دریافت حضوری", COLLECTED: "دریافت شده", CANCELLED: "لغو شده" };
export function BuyerOrders({ id }: { id?: string }) {
  const [orders, setOrders] = useState<BuyerOrder[] | null>(null), [error, setError] = useState<Error | null>(null), [busy, setBusy] = useState(false), [message, setMessage] = useState("");
  const [page, setPage] = useState(1);
  const [received, setReceived] = useState(false); const intent = useRef<CommerceIntent | null>(null), lock = useRef(false);
  const reading = useRef<AbortController | null>(null);
  const load = useCallback(async () => {
    reading.current?.abort();
    const controller = new AbortController();
    reading.current = controller;
    setOrders(null);
    setError(null);
    setReceived(false);
    if (id && !commerceId(id)) {
      setError(new BuyerCommerceError(404));
      return;
    }
    try {
      const shown = id
        ? [exactOrder(await buyerGet<BuyerOrder>("orders/" + id, controller.signal), id)]
        : await buyerGet<BuyerOrder[]>("orders?page=" + page, controller.signal);
      if (!controller.signal.aborted) setOrders(shown);
    } catch (e) {
      if (!controller.signal.aborted)
        setError(e instanceof Error ? e : new BuyerCommerceError(503));
    }
  }, [id, page]);
  useEffect(() => {
    if(id){
      try{
        const restored=restoreWebCommerceIntent("orders");
        if(restored&&restored.path.startsWith("orders/"+id+"/")){
          intent.current=restored;
          setMessage("درخواست سفارشِ تأییدنشده از قبل بازیابی شد؛ همان درخواست را بررسی کنید.");
        }
      }catch{
        setError(new BuyerCommerceError(503));
        setMessage("وضعیت درخواست سفارش قبلی قابل اعتماد نیست؛ فرمان تازه‌ای ارسال نمی‌شود.");
      }
    }
    void load();
    return () => reading.current?.abort();
  }, [id,load]);
  async function change(action?: "cancel" | "pickup-confirmation") {
    if (lock.current || !id || !orders?.[0]) return; lock.current = true; setBusy(true); setMessage("");
    if (!intent.current)
      intent.current = commerceIntent(null, `orders/${id}/${action}`, {
        expectedVersion: orders[0].version,
      });
    try {
      persistWebCommerceIntent("orders",intent.current);
      const result = exactOrder(await buyerPost<BuyerOrder>(intent.current), id);
      clearWebCommerceIntent(intent.current.key);
      intent.current = null;
      setOrders([result]);
      setReceived(false);
      setMessage("وضعیت سفارش به‌روز شد.");
    }
    catch (e) {
      if (e instanceof BuyerCommerceError && e.status !== 503) {
        if(intent.current)clearWebCommerceIntent(intent.current.key);
        intent.current = null;
        if (e.status === 401) setError(e);
        if (e.code === "ORDER_VERSION_CHANGED") await load();
      } else if (!(e instanceof BuyerCommerceError)) {
        setError(new BuyerCommerceError(503));
      }
      setMessage(e instanceof Error ? e.message :
        "ثبت نتیجه تأیید نشد؛ همان درخواست را دوباره بررسی کنید.");
    }
    finally { lock.current = false; setBusy(false); }
  }
  return <main className="commerce-main" dir="rtl"><p className="commerce-eyebrow">خرید از حنا</p><h1>{id ? "سفارش شما" : "سفارش‌های من"}</h1>
    {error ? <BuyerCommerceStatus error={error} returnTo={id ? "/orders/" + id : "/orders"} retry={() => void load()}/> : !orders ? <p role="status">در حال دریافت سفارش…</p> : <>
      {orders.length === 0 && <section className="commerce-card"><p>{page === 1 ? "سفارشی ثبت نشده است." : "سفارش دیگری در این صفحه نیست."}</p></section>}
      {orders.map(o => <article className="commerce-card" key={o.id}><h2>{stateText[o.state]}</h2><p>تاریخ ثبت: {new Date(o.createdAtUtc).toLocaleString("fa-IR")}</p>{o.items.map(i => <p key={i.productId}>{i.productName ?? "قلم سفارش"} · تعداد: {new Intl.NumberFormat("fa-IR").format(i.quantity)} · {rial(i.unitPriceRial * i.quantity)}</p>)}<p>جمع: <strong>{rial(o.totalRial)}</strong></p><p>پرداخت نقدی: {rial(o.cashPaidRial)} · اعتبار حمایتی: {rial(o.creditPaidRial)}</p>{o.refundState !== "NONE" && <p>{o.refundState === "REFUNDED" ? "مبلغ سفارش به منشأ پرداخت برگشت داده شده است." : "بخشی از مبلغ سفارش به منشأ پرداخت برگشت داده شده است."}</p>}
        {!id ? <Link href={"/orders/" + o.id} className="commerce-button">جزئیات سفارش</Link> : <div className="commerce-actions">
          {!["COLLECTED", "CANCELLED"].includes(o.state) && <button className="commerce-button commerce-button--secondary" disabled={busy || !!intent.current} onClick={() => void change("cancel")}>لغو سفارش و بازگشت مبلغ</button>}
          {o.state === "READY_FOR_PICKUP" && <div><label><input type="checkbox" disabled={busy || !!intent.current} checked={received} onChange={e => setReceived(e.target.checked)}/>سفارش را از فروشگاه تحویل گرفته‌ام</label><button className="commerce-button" disabled={busy || !!intent.current || !received} onClick={() => void change("pickup-confirmation")}>تأیید دریافت حضوری</button></div>}
        </div>}
      </article>)}
      {!id && <nav className="commerce-actions" aria-label="صفحه‌بندی سفارش‌ها"><button className="commerce-button commerce-button--secondary" disabled={page === 1} onClick={() => setPage(p => p - 1)}>صفحه قبل</button><span>صفحه {new Intl.NumberFormat("fa-IR").format(page)}</span><button className="commerce-button commerce-button--secondary" disabled={orders.length < 20 || page >= 10000} onClick={() => setPage(p => p + 1)}>صفحه بعد</button></nav>}
      {message && <p role="status" className="commerce-notice">{message}</p>}{intent.current && <button className="commerce-button" disabled={busy} onClick={() => void change()}>بررسی نتیجه درخواست قبلی</button>}
      {!intent.current && <button className="commerce-button commerce-button--secondary" disabled={busy} onClick={() => void load()}>دریافت وضعیت تازه</button>}
    </>}
    {!intent.current && <div className="commerce-actions"><Link className="commerce-button commerce-button--secondary" href="/cart">سبد خرید</Link>{id && <Link className="commerce-button commerce-button--secondary" href="/orders">سفارش‌های من</Link>}</div>}
  </main>;
}
