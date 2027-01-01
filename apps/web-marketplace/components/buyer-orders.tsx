"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { BuyerCommerceError, buyerGet, buyerPost, commerceId, commerceIntent,resolveBuyerAccount,retainBuyerIntent, checkoutMoney,shippingLabels,sellerCancellationLabels,buyerDeliveryActive,buyerOrderPending,buyerCancellationPreview,buyerCancellationMatches,buyerCancellationCommand,customerCouponCancellationWarning,type BuyerCancellationPreview,type BuyerShipping, type BuyerOrder, type CommerceIntent } from "../lib/buyer-commerce";
import detailStyles from "./buyer-order-detail.module.css";
import { BuyerLiveTracking } from "./buyer-live-tracking";
import { displayOrderTrackingCode, displayOrderInvoiceNumber } from "../../../packages/buyer-commerce/order-identifiers.ts";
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
function clearOrderIntent(key: string,accountId:string) {
  try { return clearWebCommerceIntent(key,accountId); }
  catch { return false; }
}

function orderActionFor(pending: CommerceIntent, id: string) {
  return ["cancel", "pickup-confirmation"].some(action => pending.path === `orders/${id}/${action}`);
}
export function BuyerOrders({ id }: { id?: string }) {
  return <BuyerOrdersForRoute key={id ?? "list"} id={id}/>;
}
function BuyerOrdersForRoute({ id }: { id?: string }) {
  const [orders, setOrders] = useState<BuyerOrder[] | null>(null), [error, setError] = useState<Error | null>(null), [busy, setBusy] = useState(false), [message, setMessage] = useState("");
  const [page, setPage] = useState(1);
  const [shipping,setShipping]=useState<BuyerShipping|null>(null);
  const [received, setReceived] = useState(false);
  const [cancellation,setCancellation]=useState<BuyerCancellationPreview|null>(null); const intent = useRef<CommerceIntent | null>(null), lock = useRef(false);
  const reading = useRef<AbortController | null>(null);
  const scope = useRef<object | null>(null),actor=useRef<string|null>(null);
  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    scope.current = {};
    return () => { scope.current = null; };
  }, []);
  const load = useCallback(async () => {
    reading.current?.abort();
    const controller = new AbortController();
    reading.current = controller;
    setOrders(null);
    setError(null);
    setReceived(false);
    setCancellation(null);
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
    const abort=new AbortController();
    void (async()=>{if(id){
      try{
        const accountId=await resolveBuyerAccount(abort.signal);if(abort.signal.aborted)return;
        const restored=restoreWebCommerceIntent("orders",accountId);actor.current=accountId;
        if(restored&&orderActionFor(restored,id)){
          intent.current=restored;
          setMessage("درخواست سفارشِ تأییدنشده از قبل بازیابی شد؛ همان درخواست را بررسی کنید.");
        } else if (restored) {
          setBlocked(true);
          setMessage("یک درخواست ناتمام برای سفارش دیگری وجود دارد؛ ابتدا نتیجهٔ همان سفارش را بررسی کنید.");
        }
      }catch{
        if(abort.signal.aborted)return;
        setBlocked(true);
        setMessage("وضعیت درخواست سفارش قبلی قابل اعتماد نیست؛ فرمان تازه‌ای ارسال نمی‌شود.");
      }
    }
    if(!abort.signal.aborted)void load();
    })();
    return () => {abort.abort();reading.current?.abort();actor.current=null;};
  }, [id,load]);
  const deliveryOrder=!!id&&buyerDeliveryActive(orders?.[0]);
  useEffect(()=>{
    setShipping(null);if(!deliveryOrder||!id)return;
    const abort=new AbortController();let pending=false;
    const read=async()=>{if(pending)return;pending=true;try{const x=await buyerGet<BuyerShipping>("orders/"+id+"/shipping",abort.signal);if(!abort.signal.aborted&&commerceId(x.id)&&x.id.toLowerCase()===id.toLowerCase())setShipping(x);}catch{if(!abort.signal.aborted)setShipping(null);}finally{pending=false;}};
    void read();const timer=setInterval(()=>void read(),15000);
    return()=>{abort.abort();clearInterval(timer);};
  },[deliveryOrder,id]);
  const pendingOrder=!!id&&buyerOrderPending(orders?.[0]);
  useEffect(()=>{
    if(!pendingOrder||!id)return;
    const abort=new AbortController();let pending=false;
    const refresh=async()=>{
      if(pending||document.hidden||lock.current||intent.current||!actor.current)return;
      pending=true;const owner=actor.current,visit=scope.current;
      const current=()=>!abort.signal.aborted&&scope.current===visit&&actor.current===owner&&!lock.current&&!intent.current;
      try{
        const before=await resolveBuyerAccount(abort.signal);
        if(!current())return;
        if(before!==owner){setOrders(null);setShipping(null);setError(new BuyerCommerceError(401));return;}
        const fresh=exactOrder(await buyerGet<BuyerOrder>("orders/"+id,abort.signal),id);
        const after=await resolveBuyerAccount(abort.signal);
        if(!current())return;
        if(after!==owner){setOrders(null);setShipping(null);setError(new BuyerCommerceError(401));return;}
        setOrders(prior=>prior?.[0]&&prior[0].version<=fresh.version?[fresh]:prior);
        if(fresh.state!=="READY_FOR_PICKUP")setReceived(false);
        setCancellation(prior=>buyerCancellationMatches(prior,fresh)?prior:null);
        if(!buyerDeliveryActive(fresh))setShipping(null);
      }catch(e){if(current()&&e instanceof BuyerCommerceError&&[401,403,404].includes(e.status)){setOrders(null);setShipping(null);setError(e);}}
      finally{pending=false;}
    };
    const timer=setInterval(()=>void refresh(),15000);
    return()=>{abort.abort();clearInterval(timer);};
  },[pendingOrder,id]);
  async function change(action?: "cancel" | "pickup-confirmation") {
    const visit = scope.current,accountId=actor.current;
    const visible = orders?.[0];
    if (!visit || !accountId||lock.current || blocked || !id || !visible ||
        !commerceId(id) || visible.id.toLowerCase() !== id.toLowerCase()) return;
    if(action&&visible.fulfillmentMode!=="PICKUP")return;
    if(action==="cancel"&&!buyerCancellationMatches(cancellation,visible))return;
    if(action==="pickup-confirmation"&&(!received||cancellation||visible.state!=="READY_FOR_PICKUP"))return;
    const previous = intent.current;
    if (previous ? !orderActionFor(previous, id) || action !== undefined : action === undefined) return;
    const pending = previous ?? commerceIntent(null, `orders/${id}/${action}`, action==="cancel"?buyerCancellationCommand(cancellation!):{expectedVersion:visible.version});
    setCancellation(null);
    lock.current = true; setBusy(true); setMessage("");
    intent.current = pending;
    const stillCurrent = () => scope.current === visit && intent.current === pending;
    try {
      persistWebCommerceIntent("orders",pending,accountId);
      const result = exactOrder(await buyerPost<BuyerOrder>(pending,accountId), id);
      if (!stillCurrent()) return;
      if (!clearOrderIntent(pending.key,accountId)) throw Error();
      intent.current = null;
      setOrders([result]);
      setReceived(false);
      setMessage("وضعیت سفارش به‌روز شد.");
    }
    catch (e) {
      if (!stillCurrent()) return;
      if (e instanceof BuyerCommerceError && !retainBuyerIntent(e)) {
        if (clearOrderIntent(pending.key,accountId)) intent.current = null;
        else setBlocked(true);
        if (e.code === "ORDER_VERSION_CHANGED") await load();
      } else if (e instanceof BuyerCommerceError && e.status === 401) {
        setError(e);
      } else if (!(e instanceof BuyerCommerceError)) {
        setBlocked(true);
      }
      if (scope.current !== visit) return;
      setMessage(e instanceof BuyerCommerceError && e.status === 429 ?
        "سرور موقتاً درخواست را نپذیرفت. کمی بعد نتیجهٔ همان درخواست را بررسی کنید." :
        e instanceof BuyerCommerceError ? e.message :
        "وضعیت درخواست تأیید نشد؛ برای جلوگیری از ثبت دوباره، ارسال متوقف شد.");
    }
    finally { if (scope.current === visit) { lock.current = false; setBusy(false); } }
  }
  const currentOrder=id?orders?.[0]:undefined;
  const activeDelivery=buyerDeliveryActive(currentOrder);
  const knownShipping=activeDelivery&&shipping&&["RECEIVED","PROMISED","SEARCHING_COURIER","COURIER_ASSIGNED","ARRIVED_PICKUP","HANDED_TO_COURIER","PICKED_UP","IN_TRANSIT","ARRIVED_DROPOFF","DELIVERED","CANCELLED","FAILED"].includes(shipping.shippingState)?shipping.shippingState:null;
  const statusHeading=knownShipping==="IN_TRANSIT"?"سفارش شما در راه است":knownShipping==="ARRIVED_DROPOFF"?"پیک به نشانی شما رسید":"سفارش شما";
  const stateHeading=(o:BuyerOrder)=>o.deliveryResolution==="NONDELIVERY_CONFIRMED"?"عدم تحویل سفارش تأیید شد":o.state==="CANCELLED"&&o.cancelledBy==="SELLER"?"لغو شده توسط فروشگاه":stateText[o.state];
  const refundMessage=(o:BuyerOrder)=>o.refundState==="REFUNDED"?"مبلغ سفارش به منشأ پرداخت برگشت داده شده است.":"بخشی از مبلغ سفارش به منشأ پرداخت برگشت داده شده است.";
  if(id) return <main className={`commerce-main ${detailStyles.detail}`} dir="rtl" data-testid="buyer-order-detail">
    <div className={detailStyles.breadcrumb}><Link href="/orders">سفارش‌های من</Link><span aria-hidden="true"> / </span><span>پیگیری سفارش</span></div>
    <div className={detailStyles.titleRow}>
      <div><h1>{statusHeading}</h1>{currentOrder&&<p className={detailStyles.orderMeta}>کد رهگیری سفارش: <bdi dir="ltr" data-testid="buyer-order-tracking-code">{displayOrderTrackingCode((currentOrder as BuyerOrder & {trackingCode?: string}).trackingCode)}</bdi>، شماره فاکتور: <bdi dir="ltr" data-testid="buyer-order-invoice-number">{displayOrderInvoiceNumber((currentOrder as BuyerOrder & {invoiceNumber?:number}).invoiceNumber)}</bdi></p>}</div>
      {knownShipping&&<span className={detailStyles.statusPill} data-shipping-state={knownShipping} role="status">{knownShipping==="IN_TRANSIT"?"در حال ارسال":shippingLabels[knownShipping]}</span>}
    </div>
    {error?<BuyerCommerceStatus error={error} returnTo={"/orders/"+id} retry={()=>void load()}/>:!orders?<p role="status">در حال دریافت سفارش…</p>:currentOrder?<div className={detailStyles.content}>
      {activeDelivery&&(!shipping||!["DELIVERED","CANCELLED","FAILED"].includes(shipping.shippingState))&&<BuyerLiveTracking orderId={currentOrder.id} key={currentOrder.id}/>}
      <article className={detailStyles.summary} aria-label="خلاصه سفارش">
        <div className={detailStyles.summaryHeader}><h2>{stateHeading(currentOrder)}</h2><p>تاریخ ثبت: {new Date(currentOrder.createdAtUtc).toLocaleString("fa-IR")}</p></div>
        {currentOrder.cancelledBy==="SELLER"&&currentOrder.cancellationReason&&<p className={detailStyles.notice}>{sellerCancellationLabels[currentOrder.cancellationReason as keyof typeof sellerCancellationLabels]}</p>}
        <div className={detailStyles.summaryGrid}>
          <div className={detailStyles.items}><h3>اقلام سفارش</h3>{currentOrder.items.map(i=><div className={detailStyles.item} key={i.productId}><div><strong>{i.productName??"قلم سفارش"}</strong><small>تعداد: {new Intl.NumberFormat("fa-IR").format(i.quantity)}</small></div><b>{checkoutMoney(i.unitPriceRial*i.quantity)}</b></div>)}</div>
          <div className={detailStyles.payment}><h3>جزئیات پرداخت</h3><div><span>پرداخت نقدی</span><strong>{checkoutMoney(currentOrder.cashPaidRial)}</strong></div><div><span>{currentOrder.creditFundKind==="WELFARE"?"اعتبار رفاهی":"اعتبار حمایتی"}</span><strong>{checkoutMoney(currentOrder.creditPaidRial)}</strong></div><div className={detailStyles.total}><span>جمع سفارش</span><strong>{checkoutMoney(currentOrder.totalRial)}</strong></div></div>
        </div>
        {currentOrder.refundState!=="NONE"&&<p className={detailStyles.notice}>{refundMessage(currentOrder)}</p>}
        {activeDelivery&&!knownShipping&&<p className={detailStyles.meta} role="status">{shipping&&Object.hasOwn(shippingLabels,shipping.shippingState)?shippingLabels[shipping.shippingState]:"وضعیت ارسال هنوز تأیید نشده"}</p>}
      </article>
      {message&&<p role="status" className={detailStyles.notice}>{message}</p>}
      <Link className="commerce-button commerce-button--secondary" href={"/orders/"+currentOrder.id+"/invoice"}>مشاهده و دریافت فاکتور</Link>
      {currentOrder.fulfillmentMode==="PICKUP"&&currentOrder.state==="READY_FOR_PICKUP"&&!cancellation&&<label className={detailStyles.pickupConfirm}><input type="checkbox" disabled={blocked||busy||!!intent.current} checked={received} onChange={e=>setReceived(e.target.checked)}/>سفارش را از فروشگاه تحویل گرفته‌ام</label>}
      {cancellation&&buyerCancellationMatches(cancellation,currentOrder)&&<section className={detailStyles.summary} aria-label="تأیید نهایی لغو سفارش"><h2>آیا از لغو سفارش مطمئن هستید؟</h2><p>بازگشت وجه به کیف پول: <strong>{checkoutMoney(cancellation.cashRefundRial)}</strong></p><p>بازگشت به {currentOrder.creditFundKind==="WELFARE"?"اعتبار رفاهی":"اعتبار حمایتی"}: <strong>{checkoutMoney(cancellation.creditRefundRial)}</strong></p><p className={detailStyles.notice}>{customerCouponCancellationWarning}</p><div className={detailStyles.actions}><button className={`commerce-button ${detailStyles.cancel}`} disabled={blocked||busy||!!intent.current} onClick={()=>void change("cancel")}>تأیید نهایی لغو سفارش</button><button className="commerce-button commerce-button--secondary" disabled={busy} onClick={()=>setCancellation(null)}>انصراف از لغو</button></div></section>}
      <nav className={detailStyles.actions} aria-label="عملیات این سفارش">
        {intent.current?<button className="commerce-button" disabled={blocked||busy} onClick={()=>void change()}>بررسی نتیجه درخواست قبلی</button>:<>
          <button className="commerce-button commerce-button--secondary" disabled={busy} onClick={()=>void load()}>دریافت وضعیت تازه</button>
          {buyerCancellationPreview(currentOrder)&&!cancellation&&<button className={`commerce-button commerce-button--secondary ${detailStyles.cancel}`} disabled={blocked||busy} onClick={()=>{setReceived(false);setCancellation(buyerCancellationPreview(currentOrder));}}>لغو سفارش و بازگشت مبلغ</button>}
          {currentOrder.fulfillmentMode==="PICKUP"&&currentOrder.state==="READY_FOR_PICKUP"&&!cancellation&&<button className="commerce-button" disabled={blocked||busy||!received} onClick={()=>void change("pickup-confirmation")}>تأیید دریافت حضوری</button>}
        </>}
        {currentOrder.state==="COLLECTED"&&<Link href={"/orders/"+currentOrder.id+"/issue"} className="commerce-button commerce-button--secondary">گزارش مشکل کالا و پیگیری مرجوعی</Link>}
        <Link href={"/account?orderId="+currentOrder.id+"#support"} className="commerce-button commerce-button--secondary">تماس با پشتیبانی این سفارش</Link>
        {!intent.current&&<Link href="/orders" className={detailStyles.back}>بازگشت به سفارش‌های من</Link>}
      </nav>
    </div>:<p role="status">سفارش یافت نشد.</p>}
  </main>;
  return <main className="commerce-main" dir="rtl"><p className="commerce-eyebrow">خرید از حنا</p><h1>سفارش‌های من</h1>
    {error ? <BuyerCommerceStatus error={error} returnTo="/orders" retry={() => void load()}/> : !orders ? <p role="status">در حال دریافت سفارش…</p> : <>
      {orders.length === 0 && <section className="commerce-card"><p>{page === 1 ? "سفارشی ثبت نشده است." : "سفارش دیگری در این صفحه نیست."}</p></section>}
      {orders.map(o => <article className="commerce-card" key={o.id}><h2>{stateHeading(o)}</h2>{o.cancelledBy==="SELLER"&&o.cancellationReason&&<p>{sellerCancellationLabels[o.cancellationReason as keyof typeof sellerCancellationLabels]}</p>}<p>کد رهگیری سفارش: <bdi dir="ltr" data-testid="buyer-history-tracking-code">{displayOrderTrackingCode((o as BuyerOrder & {trackingCode?: string}).trackingCode)}</bdi>، شماره فاکتور: <bdi dir="ltr" data-testid="buyer-history-invoice-number">{displayOrderInvoiceNumber((o as BuyerOrder & {invoiceNumber?:number}).invoiceNumber)}</bdi></p><p>تاریخ ثبت: {new Date(o.createdAtUtc).toLocaleString("fa-IR")}</p>{o.items.map(i => <p key={i.productId}>{i.productName ?? "قلم سفارش"} · تعداد: {new Intl.NumberFormat("fa-IR").format(i.quantity)} · {checkoutMoney(i.unitPriceRial * i.quantity)}</p>)}<p>جمع: <strong>{checkoutMoney(o.totalRial)}</strong></p><p>پرداخت نقدی: {checkoutMoney(o.cashPaidRial)} · {o.creditFundKind==="WELFARE"?"اعتبار رفاهی":"اعتبار حمایتی"}: {checkoutMoney(o.creditPaidRial)}</p>{o.refundState !== "NONE" && <p>{refundMessage(o)}</p>}<Link href={"/orders/" + o.id} className="commerce-button">جزئیات سفارش</Link></article>)}
      <nav className="commerce-actions" aria-label="صفحه‌بندی سفارش‌ها"><button className="commerce-button commerce-button--secondary" disabled={page === 1} onClick={() => setPage(p => p - 1)}>صفحه قبل</button><span>صفحه {new Intl.NumberFormat("fa-IR").format(page)}</span><button className="commerce-button commerce-button--secondary" disabled={orders.length < 20 || page >= 10000} onClick={() => setPage(p => p + 1)}>صفحه بعد</button></nav>
      <button className="commerce-button commerce-button--secondary" disabled={busy} onClick={() => void load()}>دریافت وضعیت تازه</button>
    </>}
    <div className="commerce-actions"><Link className="commerce-button commerce-button--secondary" href="/cart">سبد خرید</Link></div>
  </main>;
}
