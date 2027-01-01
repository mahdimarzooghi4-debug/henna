"use client";
import {parseBnplContracts,type BnplContracts} from "../../../../packages/seller-commerce/bnpl.ts";
import Link from "next/link";
import {reviewStaffGet} from "./review-seller-data";
import {useEffect,useState} from "react";
import {sellerFinancialView,settlementFinancialView,dailyPayoutView,sellerDisplayDigits,sellerPersianDate,type DailyPayout,type FinancialField} from "../../../../packages/seller-commerce/finance";
import {staffTime,staffGet,type StaffReport,type StaffSettlement} from "../../lib/staff-commerce";
const facts=(fields:FinancialField[])=><dl className="seller-commerce__facts seller-report-breakdown">{fields.map(f=><div key={f.label}><dt>{f.label}</dt><dd>{f.value}</dd></div>)}</dl>;
export function SellerFinancialReport({report}:{report:StaffReport}){
  const view=sellerFinancialView(report);
  if(!view)return <p className="form-status form-status--error" role="alert">جمع مبالغ گزارش تأیید نشد؛ دوباره تلاش کنید.</p>;
  return <div style={{display:"grid",gap:18}}>
    <div><h4 style={{margin:"0 0 10px",color:"#1C3F3A"}}>فروش و سفارش‌ها</h4>
      <div className="seller-report-grid">{view.orderFields.map(f=><article key={f.label}><span>{f.label}</span><strong>{f.value}</strong></article>)}</div></div>
    <div><h4 style={{margin:"0 0 10px",color:"#1C3F3A"}}>گزارش تسویه و کسورات</h4>{facts(view.settlementFields)}</div>
    {view.specialFields&&<div><h4 style={{margin:"0 0 10px",color:"#1C3F3A"}}>مبالغ مسدود طرح ویژه حنا</h4>{facts(view.specialFields)}<p className="form-status">{view.specialNotice}</p></div>}
    <div><h4 style={{margin:"0 0 10px",color:"#1C3F3A"}}>وضعیت سفارش‌های در انتظار تسویه</h4>
      {view.readinessFields?facts(view.readinessFields):<p className="form-status">جزئیات آمادگی تسویه هنوز در دسترس نیست.</p>}
      <p className="form-status">{view.readinessNotice}</p></div>
    <p className="form-status">{view.schedule} {view.notice}</p>
  </div>;
}
export function SellerFinancialSettlementCard({item,preview=false}:{item:StaffSettlement;preview?:boolean}){
  const view=settlementFinancialView(item);
  if(!view)return <article className="seller-settlement-card"><p className="form-status form-status--error" role="alert">جمع مبالغ این تسویه تأیید نشد.</p></article>;
  return <article className="seller-settlement-card">
    <div className="seller-commerce__card-head"><div><strong>فاکتور <bdi dir="ltr">{sellerDisplayDigits(item.orderId.slice(0,8))}</bdi></strong><p>{preview?sellerPersianDate(item.createdAtUtc,true):staffTime(item.createdAtUtc)}</p></div>
      <span className="seller-commerce__state">{view.status}</span></div>
    {facts(view.fields)}
    <p className="form-status">{view.held?view.notice:view.negative?"خالص منفی است؛ تا بررسی مالی، این مبلغ آماده انتقال نیست.":"واریز این فاکتور هنوز تأیید نشده است."}</p>
    <Link className="commerce-button commerce-button--secondary" href={"/seller/orders/"+encodeURIComponent(item.orderId)+"/invoice"+(preview?"?mode=preview":"")}>مشاهده فاکتور سفارش</Link>
  </article>;
}

export function SellerDailyPayoutList({actor,review=false}:{actor:string;review?:boolean}){
 const [page,setPage]=useState(1),[retry,reload]=useState(0),[result,setResult]=useState<{actor:string;items:DailyPayout[]}|null>(null),[error,setError]=useState(false);
 useEffect(()=>{const abort=new AbortController();setResult(null);setError(false);void (review?reviewStaffGet:staffGet)<DailyPayout[]>("seller","payout-batches?page="+page,abort.signal,actor).then(items=>{if(!abort.signal.aborted){if(items.some(i=>i.sellerId.toLowerCase()!==actor.toLowerCase()))throw Error();setResult({actor,items});}}).catch(()=>{if(!abort.signal.aborted)setError(true);});return()=>abort.abort();},[actor,page,retry,review]);
 const items=result?.actor===actor?result.items:null;
 return <div className="seller-commerce__section" aria-label="تسویه تجمیعی روزانه"><div className="seller-commerce__section-title"><h3>تسویه تجمیعی روزانه</h3></div>
 <p className="form-status">برای هر فروشگاه در هر روز، یک پرونده تسویه با ریز فاکتورها ثبت می‌شود. ثبت پرونده به معنی واریز نیست.</p>
 {error?<><p role="alert" className="form-status form-status--error">دریافت تسویه تجمیعی تأیید نشد.</p><button className="commerce-button commerce-button--secondary" onClick={()=>reload(v=>v+1)}>تلاش دوباره</button></>:items===null?<p role="status">در حال دریافت تسویه‌های روزانه…</p>:items.length===0?<p className="seller-commerce__empty">هنوز تسویه روزانه‌ای ثبت نشده است.</p>:items.map(item=>{const v=dailyPayoutView(item);return v?<article className="seller-settlement-card" key={item.id}><div className="seller-commerce__card-head"><strong>{v.date}</strong><span className="seller-commerce__state">{v.status}</span></div>{facts(v.fields)}<p className="form-status">{v.notice}</p><details><summary>ریز فاکتورهای این تسویه</summary>{v.lines.map(l=><div key={l.id} className="seller-settlement-card"><strong>فاکتور <bdi dir="ltr">{sellerDisplayDigits(l.orderId.slice(0,8))}</bdi></strong>{facts(l.fields)}<Link className="commerce-button commerce-button--secondary" href={"/seller/orders/"+encodeURIComponent(l.orderId)+"/invoice"+(review?"?mode=preview":"")}>مشاهده فاکتور سفارش</Link></div>)}</details></article>:<p key={item.id} role="alert">جمع مبالغ تسویه روزانه تأیید نشد.</p>;})}
 <div className="seller-commerce__pager"><button type="button" disabled={page===1} onClick={()=>setPage(v=>Math.max(1,v-1))}>صفحه قبل</button><span>صفحه {new Intl.NumberFormat("fa-IR").format(page)}</span><button type="button" disabled={!items||items.length<20} onClick={()=>setPage(v=>v+1)}>صفحه بعد</button></div></div>;
}

export function SellerBnplContracts({actor,revision,locked,accept,review=false}:{actor:string,revision:number,locked:boolean,review?:boolean,accept:(p:{policyId:string,expectedVersion:number,accepted:true})=>void}){
 const [data,setData]=useState<BnplContracts|null>(null),[error,setError]=useState(false),[page,setPage]=useState(1),[retry,setRetry]=useState(0);
 useEffect(()=>{const abort=new AbortController();setData(null);setError(false);void (review?reviewStaffGet:staffGet)<BnplContracts>("seller","bnpl-contracts?page="+page,abort.signal,actor).then(raw=>{const r=parseBnplContracts(raw,page,true);if(!r||r.sellerId!==actor)throw Error();if(!abort.signal.aborted)setData(r);}).catch(()=>{if(!abort.signal.aborted)setError(true);});return()=>abort.abort();},[actor,page,retry,revision,review]);
 const percent=(bp:number)=>new Intl.NumberFormat("fa-IR",{maximumFractionDigits:2}).format(bp/100)+"٪",money=(r:number)=>new Intl.NumberFormat("fa-IR").format(Math.floor(r/10))+" تومان"+(r%10?" و "+sellerDisplayDigits(String(r%10))+" ریال":"");
 return <section className="seller-commerce__section" aria-label="کارمزد خرید اقساطی"><div className="seller-commerce__section-title"><h3>کارمزد خرید اقساطی</h3></div><p className="form-status">فقط سهم پرداخت‌شده با اعتبار اقساطی خارجی مشمول کارمزد فروشنده است؛ کیف پول، اعتبار رفاهی و حمایتی، کارمزد فاکتور حنا و سهم ارسال جدا هستند. فعال‌سازی واقعی تأمین مالی هنوز انجام نشده است.</p>
 {error?<><p role="alert">دریافت قرارداد اقساطی تأیید نشد.</p><button className="commerce-button commerce-button--secondary" onClick={()=>setRetry(v=>v+1)}>تلاش دوباره</button></>:!data?<p role="status">در حال دریافت قراردادها…</p>:<>
 {data.policies.length===0?<p className="seller-commerce__empty">قرارداد اقساطی فعالی تعریف نشده است.</p>:data.policies.map(p=><article className="seller-settlement-card" key={p.policyId}><strong>{p.providerName}</strong>{facts([{label:"نرخ کارمزد",value:percent(p.rateBasisPoints)},{label:"نسخه قرارداد",value:sellerDisplayDigits(String(p.version))},{label:"مرجع قرارداد",value:p.approvalReference}])}{p.accepted?<p>این نسخه قرارداد تأیید شده است.</p>:<button className="commerce-button commerce-button--secondary" disabled={review||locked} onClick={()=>accept({policyId:p.policyId,expectedVersion:p.version,accepted:true})}>تأیید شرایط و نرخ قرارداد</button>}</article>)}
 <h4>کارمزدهای ثبت‌شده (در انتظار تسویه بیرونی)</h4>{data.items.length===0?<p>کارمزد اقساطی تأییدشده‌ای ثبت نشده است.</p>:data.items.map(x=><article className="seller-settlement-card" key={x.orderId}><strong>سفارش {sellerDisplayDigits(x.orderReference)}</strong>{facts([{label:"اصل پرداخت اقساطی",value:money(x.principalRial)},{label:"کارمزد تأییدشده",value:money(x.commissionRial)},{label:"کارمزد برگشتی",value:money(x.returnedCommissionRial)},{label:"خالص کسورات اقساطی",value:money(x.netCommissionRial)}])}</article>)}
 <div className="seller-commerce__pager"><button disabled={page===1} onClick={()=>setPage(v=>v-1)}>قبلی</button><button disabled={data.items.length!==20} onClick={()=>setPage(v=>v+1)}>بعدی</button></div></>}</section>;
}
