"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { parseMonoDeliveryStatusProjection, type MonoDeliveryStatusView } from "../../../lib/mono-delivery-status";
import styles from "./mono-order-status.module.css";

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const unavailable="ثبت نشده";
const number=new Intl.NumberFormat("fa-IR");
const exactPersianMeters=(value:string)=>value.replace(/[0-9]/g, digit=>"۰۱۲۳۴۵۶۷۸۹"[Number(digit)]).replace(".","٫");
const time=(v:string|null)=>v===null?unavailable:new Intl.DateTimeFormat("fa-IR",{dateStyle:"medium",timeStyle:"short"}).format(new Date(v));
type State={kind:"idle"}|{kind:"loading"}|{kind:"ready";value:MonoDeliveryStatusView}|{kind:"error";message:string};
const errors:Record<number,string>={
  400:"شناسه سفارش معتبر نیست.",
  401:"نشست معتبر نیست؛ دوباره وارد شوید.",
  403:"مجوز مشاهده وضعیت ارسال را ندارید.",
  404:"برای این سفارش سابقه ارسال ثبت نشده یا قابل مشاهده نیست.",
  409:"هم‌بستگی سفارش نیاز به بررسی عملیاتی دارد.",
  503:"سرویس وضعیت ارسال در دسترس نیست یا پاسخ آن قابل تأیید نیست.",
};

function StatusRow({label,children}:{label:string;children:ReactNode}){
  return <div className={styles.row}><dt>{label}</dt><dd>{children}</dd></div>;
}
function Identifier({value}:{value:string|null}){
  return value===null?<>{unavailable}</>:<bdi dir="ltr">{value}</bdi>;
}

export function MonoOrderStatusPanel({selectedOrderId}:{selectedOrderId?:string}={}){
  const [orderId,setOrderId]=useState(selectedOrderId??"");
  const [state,setState]=useState<State>({kind:"idle"});
  const active=useRef<AbortController|null>(null);
  useEffect(()=>()=>active.current?.abort(),[]);
  function change(value:string){
    active.current?.abort();
    active.current=null;
    setOrderId(value);
    setState({kind:"idle"});
  }
  async function lookup(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const id=orderId.trim().toLowerCase();
    if(!uuid.test(id)){setState({kind:"error",message:errors[400]});return;}
    active.current?.abort();
    const controller=new AbortController();
    active.current=controller;
    setState({kind:"loading"});
    try {
      const response=await fetch("/api/admin/integrations/mono/order-status?orderId="+encodeURIComponent(id),{
        cache:"no-store",credentials:"same-origin",redirect:"error",signal:controller.signal,
        headers:{Accept:"application/json"},
      });
      if(controller.signal.aborted||active.current!==controller)return;
      if(!response.ok){setState({kind:"error",message:errors[response.status]??errors[503]});return;}
      if(response.status!==200||response.headers.get("content-type")?.split(";")[0].trim().toLowerCase()!=="application/json")throw Error();
      const raw:unknown=await response.json();
      const parsed=parseMonoDeliveryStatusProjection(raw,id);
      if(!parsed)throw Error();
      if(!controller.signal.aborted&&active.current===controller)setState({kind:"ready",value:parsed});
    } catch {
      if(!controller.signal.aborted&&active.current===controller)setState({kind:"error",message:errors[503]});
    } finally {
      if(active.current===controller)active.current=null;
    }
  }
  const value=state.kind==="ready"?state.value:null;
  return <section className={styles.panel} dir="rtl" aria-labelledby="mono-order-status-heading" data-figma-node="886:56">
    <h2 id="mono-order-status-heading">رهگیری وضعیت ارسال سفارش</h2>
    <p className={styles.description}>فقط خواندن وضعیت مأموریت‌های مرتبط با سفارش حنا؛ تخصیص پیک و اجرای حمل در مونو انجام می‌شود.</p>
    <form className={styles.card} onSubmit={lookup} aria-busy={state.kind==="loading"}>
      {selectedOrderId?<p>سفارش انتخاب‌شده: <bdi dir="ltr">{exactPersianMeters(selectedOrderId.slice(0,8))}</bdi></p>:<><label className={styles.heading} htmlFor="mono-order-id">شناسه سفارش حنا</label>
      <input id="mono-order-id" className={styles.input} dir="ltr" value={orderId} maxLength={36}
        onChange={event=>change(event.target.value)} placeholder="شناسه سفارش را وارد کنید" autoComplete="off" required/></>}
      <button className={styles.action} type="submit" disabled={state.kind==="loading"}>
        {state.kind==="loading"?"در حال دریافت…":"مشاهده وضعیت"}
      </button>
    </form>
    {state.kind==="idle"&&<p className={styles.hint} role="status">{selectedOrderId?"برای مشاهده وضعیت، دکمه مشاهده وضعیت را بزنید.":"برای مشاهده وضعیت، شناسه سفارش را وارد کنید."}</p>}
    {state.kind==="loading"&&<p className={styles.hint} role="status">در حال دریافت وضعیت ارسال…</p>}
    {state.kind==="error"&&<p className="form-status form-status--error" role="alert">{state.message}</p>}
    {value&&<>
      <section className={styles.card} aria-label="نتیجه وضعیت ارسال">
        <h3>نتیجه وضعیت ارسال</h3>
        <p className={styles.description}>سفارش: <Identifier value={value.orderId}/></p>
        <dl className={styles.rows}>
          <StatusRow label="هم‌بستگی سفارش و مأموریت"><Identifier value={value.correlationState}/></StatusRow>
          <StatusRow label="وضعیت درخواست مونو"><Identifier value={value.providerStatus}/></StatusRow>
          <StatusRow label="وضعیت مأموریت"><Identifier value={value.missionStatus}/></StatusRow>
          <StatusRow label="شناسه درخواست / مأموریت"><Identifier value={value.deliveryRequestId}/> / <Identifier value={value.missionId}/></StatusRow>
          <StatusRow label="زمان آخرین به‌روزرسانی / نسخه">{time(value.correlationUpdatedAtUtc)} / {number.format(value.correlationRevision)}</StatusRow>
        </dl>
        {value.correlationState==="PREPARED"&&<p className={styles.hint}>فقط آماده‌سازی محلی ثبت شده است؛ هنوز وضعیت حمل از مونو تأیید نشده است.</p>}
      </section>
      <section className={styles.card} aria-label="برآورد هزینه حمل و تعهد تحویل">
        <h3>برآورد هزینه حمل و تعهد تحویل</h3>
        <dl className={styles.rows}>
          <StatusRow label="کل هزینه حمل / سهم خریدار / سهم فروشنده">{value.quote
            ?[value.quote.fareToman,value.quote.buyerShareToman,value.quote.sellerShareToman].map(n=>number.format(n)).join(" / ")+" تومان"
            :unavailable}</StatusRow>
          <StatusRow label="مسافت اعلام‌شدهٔ مونو">{value.quote
            ?value.quote.hanaDisplayWholeKilometers === null
              ?exactPersianMeters(value.quote.hanaDistanceMetersExact)+" متر"
              :value.quote.hanaDisplayWholeKilometers === 0
                ?"کمتر از ۱ کیلومتر"
                :number.format(value.quote.hanaDisplayWholeKilometers)+" کیلومتر"
            :unavailable}</StatusRow>
          <StatusRow label="شرط مسافت حنا">{value.quote
            ?value.quote.hanaDistanceEligible
              ?"شرط مسافت حنا برقرار است؛ این به معنی تأیید ارسال نیست."
              :"شرط مسافت حنا برقرار نیست."
            :unavailable}</StatusRow>
          <StatusRow label="نسخه و اعتبار پیشنهاد">{value.quote
            ?<>نسخه {number.format(value.quote.version)} • {value.quote.isExpired?"منقضی در زمان دریافت":"منقضی نشده در زمان دریافت"} • {time(value.quote.expiresAt)}</>
            :unavailable}</StatusRow>
          <StatusRow label="زمان تعهد تحویل / وضعیت">{value.promise
            ?<>{time(value.promise.committedDeliveryAt)} • <Identifier value={value.promise.outcome}/></>
            :value.committedDeliveryAt===null?unavailable:<>{time(value.committedDeliveryAt)} • وضعیت تعهد: {unavailable}</>}</StatusRow>
        </dl>
        <p className={styles.description}>نبود یا انقضای پیشنهاد به معنی ارسال رایگان یا تأیید مأموریت نیست.</p>
      </section>
    </>}
    <section className={styles.card} aria-label="حدود رهگیری">
      <h3>حدود رهگیری</h3>
      <p className={styles.description}>وضعیت فقط با درخواست دستی تازه می‌شود. موقعیت دقیق پیک، نقشه، تاریخچه، اطلاعات تماس و عملیات ایجاد یا تأیید مأموریت در این بخش وجود ندارد.</p>
    </section>
  </section>;
}
