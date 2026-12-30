"use client";
import {useEffect,useState} from "react";
import styles from "./figma-buyer-services.module.css";
import { buyerGet,checkoutMoney,type BuyerImpactReport } from "../lib/buyer-commerce";
const format=(n:number)=>new Intl.NumberFormat("fa-IR").format(n);
const months=["فروردین","اردیبهشت","خرداد","تیر","مرداد","شهریور","مهر","آبان","آذر","دی","بهمن","اسفند"];
/** Reports are actual published ledger snapshots only, without individual benefit attribution. */
export function BuyerSocialReport(){
 const [reports,setReports]=useState<BuyerImpactReport[]|null>(null),[error,setError]=useState(false);
 const [retry,setRetry]=useState(0);
 useEffect(()=>{const abort=new AbortController();setError(false);setReports(null);void buyerGet<BuyerImpactReport[]>("impact-reports",abort.signal).then(r=>{if(!abort.signal.aborted)setReports(r);}).catch(()=>{if(!abort.signal.aborted)setError(true);});return()=>abort.abort();},[retry]);
 return <><section className={styles.socialHero}><h2>ما با هم اثر می‌گذاریم</h2><p>هدف حنا حمایت شفاف از خانواده‌های کم‌برخوردار است. مبالغ این گزارش، خریدهای واقعی و مصرف ثبت‌شده اعتبار حمایتی‌اند؛ به معنای کمک مالی شخصی هر خریدار نیستند.</p></section>
 <section className={styles.socialReport} aria-labelledby="social-report-title" data-testid="buyer-social-report">
 <h2 id="social-report-title">گزارش عمومی عملکرد اجتماعی حنا</h2>
 {error?<><p role="alert">گزارش‌ها فعلاً دریافت نشد.</p><button onClick={()=>setRetry(r=>r+1)}>تلاش دوباره</button></>:reports===null?<p role="status">در حال دریافت گزارش‌ها…</p>:reports.length===0?<p>در انتظار گزارش تأییدشده</p>:reports.map(report=><article key={report.id}><h3>{months[report.month-1]} {format(report.year)}</h3><div className={styles.socialReportGrid}>
 {([["خریدهای تکمیل‌شده",format(report.completedOrders)],["مبلغ خالص خریدها",checkoutMoney(report.netPurchasesRial)],["خرید با اعتبار حمایتی",format(report.supportFundedOrders)],["مصرف اعتبار حمایتی",checkoutMoney(report.supportSpentRial)],["خانوارهای دارای شناسه ثبت‌شده در تخصیص",format(report.verifiedHouseholds)]] as const).map(([label,value])=><div key={label} className={styles.socialMetric}><strong>{label}</strong><span>{value}</span></div>)}
 </div><p>تا زمان انتشار {new Date(report.publishedAtUtc).toLocaleDateString("fa-IR")}</p></article>)}
 <p>گزارش عمومی، بدون مشخصات هویتی خانوارها و بدون انتساب اثر مالی به کاربران منتشر می‌شود.</p></section></>;
}
