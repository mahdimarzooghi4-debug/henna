"use client";
import Link from "next/link";
import {sellerFinancialView,settlementFinancialView,type FinancialField} from "../../../../packages/seller-commerce/finance";
import {staffTime,type StaffReport,type StaffSettlement} from "../../lib/staff-commerce";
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
    <div className="seller-commerce__card-head"><div><strong>فاکتور <bdi dir="ltr">{item.orderId.slice(0,8)}</bdi></strong><p>{staffTime(item.createdAtUtc)}</p></div>
      <span className="seller-commerce__state">{view.status}</span></div>
    {facts(view.fields)}
    <p className="form-status">{view.negative?"خالص منفی است؛ تا بررسی مالی، این مبلغ آماده انتقال نیست.":"واریز این فاکتور هنوز تأیید نشده است."}</p>
    <Link className="commerce-button commerce-button--secondary" href={"/seller/orders/"+encodeURIComponent(item.orderId)+"/invoice"}>مشاهده فاکتور سفارش</Link>
  </article>;
}
