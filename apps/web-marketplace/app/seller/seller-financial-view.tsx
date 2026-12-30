"use client";
import Link from "next/link";
import {useEffect,useState} from "react";
import {sellerFinancialView,settlementFinancialView,dailyPayoutView,sellerDisplayDigits,type DailyPayout,type FinancialField} from "../../../../packages/seller-commerce/finance";
import {staffTime,staffGet,type StaffReport,type StaffSettlement} from "../../lib/staff-commerce";
const facts=(fields:FinancialField[])=><dl className="seller-commerce__facts seller-report-breakdown">{fields.map(f=><div key={f.label}><dt>{f.label}</dt><dd>{f.value}</dd></div>)}</dl>;
export function SellerFinancialReport({report}:{report:StaffReport}){
  const view=sellerFinancialView(report);
  if(!view)return <p className="form-status form-status--error" role="alert">جمع مبالغ گزارش تأیید نشد؛ دوباره تلاش کنید.</p>;
  return <div style={{display:"grid",gap:18}}>
    <div><h4 style={{margin:"0 0 10px",color:"#1C3F3A"}}>فروش و سفارش‌ها</h4>
      <div className="seller-report-grid">{view.orderFields.map(f=><article key={f.label}><span>{f.label}</span><strong>{f.value}</strong></article>)}</div></div>
    <div><h4 style={{margin:"0 0 10px",color:"#1C3F3A"}}>گزارش تسویه و کسورات</h4>{facts(view.settlementFields)}</div>
    <div><h4 style={{margin:"0 0 10px",color:"#1C3F3A"}}>وضعیت سفارش‌های در انتظار تسویه</h4>
      {view.readinessFields?facts(view.readinessFields):<p className="form-status">جزئیات آمادگی تسویه هنوز در دسترس نیست.</p>}
      <p className="form-status">{view.readinessNotice}</p></div>
    <p className="form-status">{view.schedule} {view.notice}</p>
  </div>;
}
export function SellerFinancialSettlementCard({item}:{item:StaffSettlement}){
  const view=settlementFinancialView(item);
  if(!view)return <article className="seller-settlement-card"><p className="form-status form-status--error" role="alert">جمع مبالغ این تسویه تأیید نشد.</p></article>;
  return <article className="seller-settlement-card">
    <div className="seller-commerce__card-head"><div><strong>فاکتور <bdi dir="ltr">{sellerDisplayDigits(item.orderId.slice(0,8))}</bdi></strong><p>{staffTime(item.createdAtUtc)}</p></div>
      <span className="seller-commerce__state">{view.status}</span></div>
    {facts(view.fields)}
    <p className="form-status">{view.negative?"خالص منفی است؛ تا بررسی مالی، این مبلغ آماده انتقال نیست.":"واریز این فاکتور هنوز تأیید نشده است."}</p>
    <Link className="commerce-button commerce-button--secondary" href={"/seller/orders/"+encodeURIComponent(item.orderId)+"/invoice"}>مشاهده فاکتور سفارش</Link>
  </article>;
}

export function SellerDailyPayoutList({actor}:{actor:string}){
 const [page,setPage]=useState(1),[retry,reload]=useState(0),[result,setResult]=useState<{actor:string;items:DailyPayout[]}|null>(null),[error,setError]=useState(false);
 useEffect(()=>{const abort=new AbortController();setResult(null);setError(false);void staffGet<DailyPayout[]>("seller","payout-batches?page="+page,abort.signal,actor).then(items=>{if(!abort.signal.aborted){if(items.some(i=>i.sellerId.toLowerCase()!==actor.toLowerCase()))throw Error();setResult({actor,items});}}).catch(()=>{if(!abort.signal.aborted)setError(true);});return()=>abort.abort();},[actor,page,retry]);
 const items=result?.actor===actor?result.items:null;
 return <div className="seller-commerce__section" aria-label="تسویه تجمیعی روزانه"><div className="seller-commerce__section-title"><h3>تسویه تجمیعی روزانه</h3></div>
 <p className="form-status">برای هر فروشگاه در هر روز، یک پرونده تسویه با ریز فاکتورها ثبت می‌شود. ثبت پرونده به معنی واریز نیست.</p>
 {error?<><p role="alert" className="form-status form-status--error">دریافت تسویه تجمیعی تأیید نشد.</p><button className="commerce-button commerce-button--secondary" onClick={()=>reload(v=>v+1)}>تلاش دوباره</button></>:items===null?<p role="status">در حال دریافت تسویه‌های روزانه…</p>:items.length===0?<p className="seller-commerce__empty">هنوز تسویه روزانه‌ای ثبت نشده است.</p>:items.map(item=>{const v=dailyPayoutView(item);return v?<article className="seller-settlement-card" key={item.id}><div className="seller-commerce__card-head"><strong>{v.date}</strong><span className="seller-commerce__state">{v.status}</span></div>{facts(v.fields)}<p className="form-status">{v.notice}</p><details><summary>ریز فاکتورهای این تسویه</summary>{v.lines.map(l=><div key={l.id} className="seller-settlement-card"><strong>فاکتور <bdi dir="ltr">{sellerDisplayDigits(l.orderId.slice(0,8))}</bdi></strong>{facts(l.fields)}<Link className="commerce-button commerce-button--secondary" href={"/seller/orders/"+encodeURIComponent(l.orderId)+"/invoice"}>مشاهده فاکتور سفارش</Link></div>)}</details></article>:<p key={item.id} role="alert">جمع مبالغ تسویه روزانه تأیید نشد.</p>;})}
 <div className="seller-commerce__pager"><button type="button" disabled={page===1} onClick={()=>setPage(v=>Math.max(1,v-1))}>صفحه قبل</button><span>صفحه {new Intl.NumberFormat("fa-IR").format(page)}</span><button type="button" disabled={!items||items.length<20} onClick={()=>setPage(v=>v+1)}>صفحه بعد</button></div></div>;
}
