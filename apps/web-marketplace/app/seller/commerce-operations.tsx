"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {reviewStaffGet} from "./review-seller-data";
import {SellerCourierNotice} from "./courier-notice";
import {resolveBuyerAccount} from "../../lib/buyer-commerce";
import {sellerMoney as staffRial} from "../../../../packages/seller-commerce/money";
import {displayOrderTrackingCode,displayOrderInvoiceNumber} from "../../../../packages/buyer-commerce/order-identifiers.ts";
import {
  StaffCommerceError,
  staffGet,
  staffIntent,
  staffPost,
  staffTime,
  type StaffIncident,
  type StaffIntent,
  type StaffOrder,
} from "../../lib/staff-commerce";
import {
  clearSellerCommerceIntent,
  persistSellerCommerceIntent,
  restoreSellerCommerceIntent,
  sellerCommerceIntentArea,
  subscribeSellerCommerceIntent,
} from "../../lib/web-pending-staff-commerce";

type Load<T> =
  | { kind: "loading" }
  | { kind: "ready"; items: T[] }
  | { kind: "error"; message: string };

const orderStateLabel: Record<StaffOrder["state"], string> = {
  PAID: "پرداخت‌شده",
  PREPARING: "در حال آماده‌سازی",
  READY_FOR_PICKUP: "آماده دریافت حضوری",
  COLLECTED: "تحویل‌شده",
  CANCELLED: "لغوشده",
};

const incidentStateLabel: Record<StaffIncident["state"], string> = {
  UNDER_REVIEW: "در بررسی پشتیبانی",
  REJECTED: "ردشده",
  AWAITING_RETURN: "در انتظار جمع‌آوری مرجوعی",AWAITING_REPLACEMENT:"در انتظار جایگزینی سالم",
  RESOLVED: "حل‌شده",
  COLLECTED: "مرجوعی دریافت‌شده",
  CUSTOMER_UNAVAILABLE_VERIFIED: "عدم حضور خریدار تأیید شده",
};

function errorMessage(error: unknown) {
  return error instanceof Error
    ? error.message
    : "دریافت اطلاعات عملیاتی تأیید نشد.";
}

export function SellerCommerceOperations({actor,autoActivate=false,review=false}:{actor:string;autoActivate?:boolean;review?:boolean}) {
  const read=review?reviewStaffGet:staffGet;
  const [activated, setActivated] = useState(autoActivate);
  useEffect(()=>{if(autoActivate)setActivated(true);},[autoActivate]);
  const [ordersPage, setOrdersPage] = useState(1);
  const [returnsPage, setReturnsPage] = useState(1);
  const [orders, setOrders] = useState<Load<StaffOrder>>({ kind: "loading" });
  const [returns, setReturns] =
    useState<Load<StaffIncident>>({ kind: "loading" });
  const [references, setReferences] =
    useState<Record<string, string>>({});
  const [cancelReasons,setCancelReasons]=useState<Record<string,string>>({});
  const [busyPath, setBusyPath] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [storageFailure, setStorageFailure] = useState<string | null>(null);
  const [pendingIntent, setPendingIntent] = useState<StaffIntent | null>(null);

  const loadOrders = useCallback(async (page: number, signal?: AbortSignal) => {
    setOrders({ kind: "loading" });
    try {
      const items = await read<StaffOrder[]>(
        "seller", "orders?page=" + page, signal, actor);
      setOrders({ kind: "ready", items });
    } catch (error) {
      if (!signal?.aborted)
        setOrders({ kind: "error", message: errorMessage(error) });
    }
  }, [actor,read]);

  const loadReturns = useCallback(async (page: number, signal?: AbortSignal) => {
    setReturns({ kind: "loading" });
    try {
      const items = await read<StaffIncident[]>(
        "seller", "returns?page=" + page, signal, actor);
      setReturns({ kind: "ready", items });
    } catch (error) {
      if (!signal?.aborted)
        setReturns({ kind: "error", message: errorMessage(error) });
    }
  }, [actor,read]);

  useEffect(() => {
    if(review)return;
    try {
      const restored = restoreSellerCommerceIntent();
      if (!restored) return;
      setPendingIntent(restored);
      const area = sellerCommerceIntentArea(restored);
      const returned = area === "operations"
        ? /^returns\/([0-9a-f-]+)\/(contact|visit)$/i.exec(restored.path)
        : null;
      if (returned) {
        const body = JSON.parse(restored.body) as { evidenceReference: string };
        setReferences({ [returned[1]]: body.evidenceReference });
      }
      setNotice(area === "operations"
        ? "یک درخواست قبلی نتیجه قطعی ندارد. همان کلید و بدنه برای تکرار امن بازیابی شد."
        : "یک درخواست دیگر فروشنده نتیجه قطعی ندارد؛ تا تعیین تکلیف آن، عملیات سفارش و مرجوعی قفل است.");
      setActivated(true);
    } catch {
      setStorageFailure(
        "درخواست قبلی هنوز مشخص نیست. برای جلوگیری از ثبت تکراری، تغییر جدید متوقف شد.");
    }
  }, [review]);


  useEffect(() => review?undefined:subscribeSellerCommerceIntent(() => {
    try {
      setPendingIntent(restoreSellerCommerceIntent());
    } catch {
      setStorageFailure(
        "درخواست قبلی هنوز مشخص نیست. برای جلوگیری از ثبت تکراری، تغییر جدید متوقف شد.");
    }
  }), [review]);

  useEffect(() => {
    if (!activated) return;
    const controller = new AbortController();
    void loadOrders(ordersPage, controller.signal);
    return () => controller.abort();
  }, [activated, loadOrders, ordersPage]);

  useEffect(() => {
    if (!activated) return;
    const controller = new AbortController();
    void loadReturns(returnsPage, controller.signal);
    return () => controller.abort();
  }, [activated, loadReturns, returnsPage]);

  const sendIntent = useCallback(async (
    intent: StaffIntent,
    successMessage: string,
  ) => {
    if(review)return;
    setBusyPath(intent.path);
    setNotice(null);
    try {
      if(intent.accountId!==actor||await resolveBuyerAccount().catch(()=>null)!==actor)throw new StaffCommerceError(503,"PACKAGING_ACCOUNT_CHANGED");
      const response = await staffPost<unknown>("seller", intent);
      if(await resolveBuyerAccount().catch(()=>null)!==actor)throw new StaffCommerceError(503,"PACKAGING_ACCOUNT_CHANGED");
      const orderMutation = /^orders\/([0-9a-f-]+)\/state$/i.exec(intent.path);
      if (orderMutation && (!response || typeof response !== "object" ||
          !("id" in response) || typeof response.id !== "string" ||
          response.id.toLowerCase() !== orderMutation[1].toLowerCase()))
        throw new StaffCommerceError(503);
      if (!clearSellerCommerceIntent(intent.key)) {
        setStorageFailure(
          "نتیجه دریافت شد؛ قبل از تغییر دیگر، وضعیت درخواست را بررسی کنید.");
        return;
      }
      setPendingIntent(null);
      setNotice(successMessage);
      await Promise.all([
        loadOrders(ordersPage),
        loadReturns(returnsPage),
      ]);
    } catch (error) {
      if (error instanceof StaffCommerceError && ([401, 429, 503].includes(error.status)||error.code==="PACKAGING_ACCOUNT_CHANGED")) {
        setPendingIntent(intent);
        setNotice(error.code==="PACKAGING_ACCOUNT_CHANGED"?"حساب فروشنده تغییر کرده؛ برای بررسی درخواست قبلی به حساب اولیه برگردید.":error.status === 429
          ? "سرور موقتاً درخواست را نپذیرفت. کمی بعد همان درخواست را تکرار کنید."
          : error.status === 401
          ? "نشست پایان یافته و نتیجهٔ درخواست هنوز قطعی نیست. با همان حساب وارد شوید و همان درخواست را بررسی کنید."
          : "نتیجه این درخواست هنوز قطعی نیست. همان کلید و بدنه در همین تب حفظ شده‌اند و پس از reload نیز فقط همان درخواست قابل تکرار است.");
      } else {
        if (!clearSellerCommerceIntent(intent.key)) {
          setStorageFailure(
            "نتیجه درخواست مشخص شد؛ قبل از تغییر دیگر صفحه را تازه‌سازی کنید.");
          return;
        }
        setPendingIntent(null);
        setNotice(errorMessage(error));
        if (error instanceof StaffCommerceError && error.status === 409)
          await Promise.all([
            loadOrders(ordersPage),
            loadReturns(returnsPage),
          ]);
      }
    } finally {
      setBusyPath(null);
    }
  }, [review,actor,loadOrders, loadReturns, ordersPage, returnsPage]);

  const mutate = useCallback(async (
    path: string,
    body: unknown,
    successMessage: string,
  ) => {
    if (review||pendingIntent) return;
    const intent = {...staffIntent(null, path, body),accountId:actor};
    try {
      if(await resolveBuyerAccount().catch(()=>null)!==actor)throw Error();
      persistSellerCommerceIntent(intent);
    } catch {
      setStorageFailure(
        "درخواست ثبت نشد؛ هیچ تغییری انجام نشده است.");
      return;
    }
    setPendingIntent(intent);
    await sendIntent(intent, successMessage);
  }, [review,actor,pendingIntent, sendIntent]);

  const pendingArea = pendingIntent
    ? sellerCommerceIntentArea(pendingIntent)
    : null;

  if (storageFailure) {
    return (
      <section id="seller-commerce" tabIndex={-1} className="seller-commerce" aria-label="عملیات سفارش و مرجوعی">
        <div id="seller-orders" tabIndex={-1}/>
        <p className="form-status form-status--error" role="alert">
          {storageFailure}
        </p>
      </section>
    );
  }

  if (!activated) {
    return (
      <section id="seller-commerce" tabIndex={-1} className="seller-commerce" aria-label="عملیات سفارش و مرجوعی">
        <div id="seller-orders" tabIndex={-1}/>
        <div className="seller-commerce__heading">
          <div>
            <p className="seller-panel__eyebrow">مدیریت سفارش</p>
            <h2>سفارش‌ها و مرجوعی‌ها</h2>
            <p>
              سفارش‌های فروشگاه و درخواست‌های مرجوعی را مشاهده کنید.
            </p>
          </div>
          <button type="button" className="seller-commerce__refresh"
            onClick={() => setActivated(true)}>
            بارگیری عملیات
          </button>
        </div>
      </section>
    );
  }

  return (
    <section id="seller-commerce" tabIndex={-1} className="seller-commerce" aria-label="عملیات سفارش و مرجوعی">
      <div className="seller-commerce__heading">
        <div>
          <p className="seller-panel__eyebrow">مدیریت سفارش</p>
          <h2>سفارش‌ها و مرجوعی‌ها</h2>
          <p>
            سفارش‌ها را آماده کنید و وضعیت مرجوعی‌ها را پیگیری کنید.
          </p>
        </div>
        <button type="button" className="seller-commerce__refresh"
          onClick={() => void Promise.all([
            loadOrders(ordersPage),
            loadReturns(returnsPage),
          ])}
          disabled={review||busyPath !== null || pendingIntent !== null}>
          تازه‌سازی
        </button>
      </div>

      {notice && <p className="form-status" role="status">{notice}</p>}
      {pendingIntent && pendingArea === "operations" && (
        <button type="button" className="primary-button seller-commerce__action"
          disabled={busyPath !== null}
          onClick={() => void sendIntent(
            pendingIntent,
            "درخواست قبلی با همان کلید و بدنه با موفقیت تأیید شد.",
          )}>
          {busyPath === pendingIntent.path
            ? "در حال تکرار امن…"
            : "تکرار امن درخواست قبلی"}
        </button>
      )}

      <section id="seller-orders" tabIndex={-1} className="seller-commerce__section">
        <div className="seller-commerce__section-title">
          <h3>سفارش‌های فروشگاه</h3>
          <span>صفحه {new Intl.NumberFormat("fa-IR").format(ordersPage)}</span>
        </div>
        {orders.kind === "loading" &&
          <p className="form-status" role="status">در حال دریافت سفارش‌ها…</p>}
        {orders.kind === "error" &&
          <p className="form-status form-status--error" role="alert">
            {orders.message}
          </p>}
        {orders.kind === "ready" && orders.items.length === 0 &&
          <p className="seller-commerce__empty">سفارشی در این صفحه نیست.</p>}
        {orders.kind === "ready" && orders.items.map(order => {
          const next = order.deliveryResolution?null:order.state === "PAID" ? "PREPARING" :
            order.state === "PREPARING" ? "READY_FOR_PICKUP" : null;
          const path = `orders/${order.id}/state`;
          return (
            <article className="seller-commerce__card" key={order.id}>
              <div className="seller-commerce__card-head">
                <div>
                  <strong>کد رهگیری سفارش: <bdi dir="ltr">{displayOrderTrackingCode((order as StaffOrder & {trackingCode?:string}).trackingCode)}</bdi></strong>
                  <p>شماره فاکتور: <bdi dir="ltr">{displayOrderInvoiceNumber((order as StaffOrder & {invoiceNumber?:number}).invoiceNumber)}</bdi></p>
                  <p>{staffTime(order.createdAtUtc)}</p>
                </div>
                <span className="seller-commerce__state">
                  {order.deliveryResolution?"عدم تحویل تأیید شد":orderStateLabel[order.state]}
                </span>
              </div>
              <dl className="seller-commerce__facts">
                <div><dt>مبلغ</dt><dd>{staffRial(order.totalRial)}</dd></div>
                <div><dt>بازپرداخت</dt><dd>{order.refundState==="NONE"?"ندارد":order.refundState==="REFUNDED"?"بازپرداخت کامل":order.refundState==="PARTIAL"?"بازپرداخت بخشی":"نیازمند بررسی"}</dd></div>
              </dl>
              <ul className="seller-commerce__items">
                {order.items.map((item, index) => (
                  <li key={item.productId + index}>
                    <span>{item.productName ?? "کالای ثبت‌شده"}</span>
                    <span>
                      {new Intl.NumberFormat("fa-IR").format(item.quantity)} ×{" "}
                      {staffRial(item.unitPriceRial)}
                    </span>
                  </li>
                ))}
              </ul>
              {!review&&order.fulfillmentMode==="DELIVERY"&&!order.deliveryResolution&&order.refundState==="NONE"&&["PAID","PREPARING","READY_FOR_PICKUP"].includes(order.state)&&<SellerCourierNotice actor={actor} orderId={order.id} version={order.version}/>}
              <Link className="commerce-button commerce-button--secondary" href={"/seller/orders/"+order.id+"/invoice"+(review?"?mode=preview":"")}>مشاهده فاکتور</Link>
              {order.fulfillmentMode==="PICKUP"&&["PAID","PREPARING","READY_FOR_PICKUP"].includes(order.state)&&<div className="seller-commerce__actions"><label>علت لغو سفارش<select aria-label="علت لغو سفارش" value={cancelReasons[order.id]??""} disabled={review||busyPath!==null||pendingIntent!==null} onChange={event=>setCancelReasons(before=>({...before,[order.id]:event.target.value}))}><option value="">انتخاب علت</option><option value="STORE_CLOSED">فروشگاه امکان آماده‌سازی ندارد</option><option value="STOCK_UNAVAILABLE">کالا در دسترس نیست</option><option value="TECHNICAL_ISSUE">مشکل فنی</option><option value="OTHER">سایر</option></select></label><button type="button" className="commerce-button commerce-button--secondary" disabled={review||!cancelReasons[order.id]||busyPath!==null||pendingIntent!==null} onClick={()=>{if(window.confirm("سفارش لغو می‌شود و مبلغ پرداخت‌شده به مشتری برمی‌گردد. مطمئن هستید؟"))void mutate(path,{expectedVersion:order.version,state:"CANCELLED",reason:cancelReasons[order.id]},"سفارش لغو و بازپرداخت ثبت شد.");}}>لغو سفارش</button></div>}
              {next && (
                <button type="button" className="primary-button seller-commerce__action"
                  disabled={review||busyPath !== null || pendingIntent !== null}
                  onClick={() => void mutate(path, {
                    expectedVersion: order.version,
                    state: next,
                  }, next === "PREPARING"
                    ? "وضعیت سفارش به «در حال آماده‌سازی» تغییر کرد."
                    : "سفارش برای دریافت حضوری آماده شد.")}>
                  {busyPath === path
                    ? "در حال ثبت…"
                    : next === "PREPARING"
                      ? "شروع آماده‌سازی"
                      : "اعلام آماده دریافت"}
                </button>
              )}

            </article>
          );
        })}
        <div className="seller-commerce__pager">
          <button type="button" disabled={ordersPage === 1 || busyPath !== null}
            onClick={() => setOrdersPage(page => Math.max(1, page - 1))}>
            صفحه قبل
          </button>
          <button type="button"
            disabled={orders.kind !== "ready" ||
              orders.items.length < 20 || busyPath !== null}
            onClick={() => setOrdersPage(page => page + 1)}>
            صفحه بعد
          </button>
        </div>
      </section>

      <section id="seller-returns" className="seller-commerce__section">
        <div className="seller-commerce__section-title">
          <h3>گزارش‌ها و مرجوعی‌های فروشگاه</h3>
          <span>صفحه {new Intl.NumberFormat("fa-IR").format(returnsPage)}</span>
        </div>
        {returns.kind === "loading" &&
          <p className="form-status" role="status">در حال دریافت مرجوعی‌ها…</p>}
        {returns.kind === "error" &&
          <p className="form-status form-status--error" role="alert">
            {returns.message}
          </p>}
        {returns.kind === "ready" && returns.items.length === 0 &&
          <p className="seller-commerce__empty">گزارشی در این صفحه نیست.</p>}
        {returns.kind === "ready" && returns.items.map(incident => {
          const contactPath = `returns/${incident.id}/contact`;
          const visitPath = `returns/${incident.id}/visit`;
          const reference = references[incident.id] ?? "";
          const frozen = review||pendingIntent !== null;
          return (
            <article className="seller-commerce__card" key={incident.id}>
              <div className="seller-commerce__card-head">
                <div>
                  <strong>
                    {incident.type === "EXPIRED_ITEM"?"کالای تاریخ‌گذشته":incident.type==="COUNTERFEIT_ITEM"?"گزارش کالای تقلبی":incident.type === "DAMAGED_ITEM"?"آسیب‌دیدگی کالا":"کسری کالا"}
                  </strong>
                  <p>سفارش <bdi dir="ltr">{incident.orderId.slice(0, 8).replace(/\d/g,d=>"۰۱۲۳۴۵۶۷۸۹"[Number(d)])}</bdi></p>
                </div>
                <span className="seller-commerce__state">
                  {incidentStateLabel[incident.state]}
                </span>
              </div>
              <dl className="seller-commerce__facts">
                <div><dt>تعداد</dt><dd>{incident.quantity.toLocaleString("fa-IR")}</dd></div>
                <div><dt>ثبت گزارش</dt><dd>{staffTime(incident.reportedAtUtc)}</dd></div>
                <div><dt>مهلت جمع‌آوری</dt><dd>{staffTime(incident.returnDueAtUtc)}</dd></div>
                <div><dt>تماس اول</dt><dd>{staffTime(incident.firstContactAtUtc)}</dd></div>
                <div><dt>مراجعه</dt><dd>{staffTime(incident.doorVisitAtUtc)}</dd></div>
              </dl>
              {(incident.state === "AWAITING_RETURN"||incident.state==="AWAITING_REPLACEMENT") &&
                incident.doorVisitAtUtc === null && (
                <div className="seller-commerce__return-actions">
                  <label className="field">
                    <span className="field__label">
                      مرجع ثبت تماس/مراجعه
                    </span>
                    <input className="field__input"
                      value={reference}
                      maxLength={240}
                      disabled={frozen || busyPath !== null}
                      onChange={event => setReferences(current => ({
                        ...current,
                        [incident.id]: event.target.value,
                      }))}
                      placeholder="مثلاً شماره ثبت داخلی یا یادداشت قابل پیگیری" />
                  </label>
                  {incident.firstContactAtUtc === null ? (
                    <button type="button" className="primary-button"
                      disabled={review||!reference.trim() || busyPath !== null}
                      onClick={() => void mutate(contactPath, {
                        evidenceReference: reference.trim(),
                      }, "تماس اول مرجوعی ثبت شد.")}>
                      {busyPath === contactPath
                        ? "در حال ثبت…"
                        : "ثبت تماس اول"}
                    </button>
                  ) : (
                    <button type="button" className="primary-button"
                      disabled={review||!reference.trim() || busyPath !== null}
                      onClick={() => void mutate(visitPath, {
                        evidenceReference: reference.trim(),
                      }, "مراجعه حضوری مرجوعی ثبت شد.")}>
                      {busyPath === visitPath
                        ? "در حال ثبت…"
                        : "ثبت مراجعه حضوری"}
                    </button>
                  )}
                </div>
              )}
              {incident.state==="AWAITING_REPLACEMENT"&&incident.doorVisitAtUtc!==null&&!incident.replacementOfferedAtUtc&&<div className="seller-commerce__return-actions"><label className="field"><span className="field__label">مرجع تحویل کالای سالم و جمع‌آوری</span><input className="field__input" value={reference} maxLength={240} disabled={frozen||busyPath!==null} onChange={event=>setReferences(current=>({...current,[incident.id]:event.target.value}))}/></label><button className="primary-button" type="button" disabled={review||!reference.trim()||busyPath!==null} onClick={()=>void mutate("returns/"+incident.id+"/replacement",{evidenceReference:reference.trim()},"گزارش جایگزینی ثبت شد؛ تأیید مشتری لازم است.")}>ثبت گزارش جایگزینی</button></div>}
              {incident.state==="AWAITING_REPLACEMENT"&&incident.replacementOfferedAtUtc&&<p>در انتظار تأیید دریافت جایگزین سالم توسط مشتری یا بررسی مستند پشتیبانی.</p>}
            </article>
          );
        })}
        <div className="seller-commerce__pager">
          <button type="button" disabled={returnsPage === 1 || busyPath !== null}
            onClick={() => setReturnsPage(page => Math.max(1, page - 1))}>
            صفحه قبل
          </button>
          <button type="button"
            disabled={returns.kind !== "ready" ||
              returns.items.length < 20 || busyPath !== null}
            onClick={() => setReturnsPage(page => page + 1)}>
            صفحه بعد
          </button>
        </div>
      </section>
    </section>
  );
}
