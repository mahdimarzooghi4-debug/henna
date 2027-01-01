import Link from "next/link";
import {SellerFinancialReport,SellerFinancialSettlementCard} from "./seller-financial-view";
import {sellerMoney} from "../../../../packages/seller-commerce/money";
import {sellerPersianDate} from "../../../../packages/seller-commerce/finance";
import {displayOrderTrackingCode,displayOrderInvoiceNumber} from "../../../../packages/buyer-commerce/order-identifiers";
import {reviewInvoice,reviewOrderId,reviewSellerReport,reviewSettlement} from "./review-seller-data";
import type {ReactNode} from "react";
export {reviewSellerReport};
const facts=(rows:readonly (readonly [string,string])[])=> <dl className="seller-commerce__facts">{rows.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
const action=(label:string)=><button className="commerce-button commerce-button--secondary" disabled type="button" title="در پیش‌نمایش فقط‌خواندنی غیرفعال است">{label}</button>;
function Section({id,title,children}:{id:string;title:string;children:ReactNode}){return <section id={id} tabIndex={-1} className="seller-commerce__section" data-testid={id+"-preview"}><div className="seller-commerce__section-title"><h3>{title}</h3><span>نمونه آزمایشی</span></div>{children}</section>;}
const goods=[{name:"ماست همزده نمونه",price:485000,stock:12},{name:"پنیر سفید نمونه",price:650000,stock:8}];
const offerCards=(mode:"catalog"|"inventory"|"pricing")=>goods.map(g=><article className="seller-commerce__card" key={g.name}><div className="seller-commerce__card-head"><strong>{g.name}</strong><span className="seller-commerce__state">منتشرشده (نمونه)</span></div>{facts([
 ["قیمت",sellerMoney(g.price)],["موجودی",new Intl.NumberFormat("fa-IR").format(g.stock)+" عدد"]
 ])}{action(mode==="inventory"?"ذخیره موجودی":mode==="pricing"?"ذخیره قیمت":"ویرایش پیشنهاد")}</article>);
export function ReviewSellerSections(){
 return <div className="seller-business-ops" data-testid="review-seller-sections">
  <Section id="seller-orders" title="سفارش‌ها و مرجوعی‌ها">
   <article className="seller-commerce__card"><div className="seller-commerce__card-head"><div><strong>کد رهگیری سفارش: {displayOrderTrackingCode(reviewInvoice.trackingCode)}</strong><p>شماره فاکتور: {displayOrderInvoiceNumber(reviewInvoice.number)}</p><p>{sellerPersianDate(reviewInvoice.issuedAtUtc,true)}</p></div><span className="seller-commerce__state">تحویل‌شده (نمونه)</span></div>
   {facts([["مبلغ",sellerMoney(reviewInvoice.totalRial)],["روش تحویل","دریافت حضوری"],["بازپرداخت","ندارد"]])}
   <ul className="seller-commerce__items">{reviewInvoice.items.map(item=><li key={item.productName}><span>{item.productName}</span><span>{item.quantity.toLocaleString("fa-IR")} × {sellerMoney(item.unitPriceRial)}</span></li>)}</ul>
   <div className="seller-commerce__actions"><Link className="commerce-button commerce-button--secondary" href={"/seller/orders/"+reviewOrderId+"/invoice?mode=preview"}>مشاهده فاکتور نمونه</Link></div></article>
   <article className="seller-commerce__card"><div className="seller-commerce__card-head"><strong>سفارش جدید (نمونه)</strong><span className="seller-commerce__state">پرداخت‌شده (نمونه)</span></div>{facts([["مبلغ",sellerMoney(reviewInvoice.totalRial)],["روش تحویل","دریافت حضوری"]])}<div className="seller-commerce__actions">{action("شروع آماده‌سازی")}{action("لغو سفارش")}</div></article>
   <h3>درخواست‌های مرجوعی</h3><article className="seller-commerce__card"><strong>کالای آسیب‌دیده (نمونه)</strong>{facts([["وضعیت","در حال بررسی"],["تعداد","۱"]])}{action("ثبت رسیدگی")}</article>
  </Section>
  <Section id="seller-offers" title="کالاها و خدمات">
   <h4>کالاهای فروشگاه</h4>{offerCards("catalog")}{action("ثبت پیشنهاد کالا")}{action("درخواست ثبت کالای جدید")}
   <h4 id="seller-service-listings">خدمات و دسترس‌پذیری</h4><article className="seller-commerce__card"><strong>خدمت نمونه بسته‌بندی</strong>{facts([["قیمت","۱۰٬۰۰۰ تومان"],["دسترس‌پذیری","شنبه تا پنجشنبه"]])}{action("ویرایش خدمت")}</article>
   <h4>مشخصات بسته‌بندی کالا</h4>{facts([["تعداد کیسه","۱"],["رده بار","کوچک"],["رده دما","سرد"]])}{action("ذخیره مشخصات")}
  </Section>
  <Section id="seller-inventory" title="موجودی و دسترس‌پذیری">
   <h4>پذیرش سفارش جدید</h4>{facts([["وضعیت نمونه","در حال پذیرش"]])}{action("توقف موقت سفارش‌های جدید")}{offerCards("inventory")}
   <h4>دسترس‌پذیری خدمات</h4>{facts([["خدمت نمونه","شنبه تا پنجشنبه"]])}{action("ذخیره دسترس‌پذیری")}
  </Section>
  <Section id="seller-pricing" title="قیمت‌گذاری">{offerCards("pricing")}{facts([["قیمت خدمت نمونه","۱۰٬۰۰۰ تومان"]])}{action("ذخیره قیمت خدمت")}</Section>
  <Section id="seller-settlements" title="تسویه‌حساب‌ها">
   <h4>ریز تسویه فاکتورها</h4><SellerFinancialSettlementCard item={reviewSettlement} preview/>
   <h4>تسویه تجمیعی روزانه</h4>{facts([["تاریخ نمونه","۱۰ آذر ۱۴۰۵"],["خالص محاسبه‌شده","۱۵۲٬۰۰۰ تومان"],["وضعیت","نمونه؛ واریزی انجام نشده"]])}
   <h4>کارمزد خرید اقساطی</h4><p>نمونه اطلاعات قرارداد؛ هیچ قرارداد واقعی فعال یا تأیید نشده است.</p>{action("تأیید شرایط و نرخ قرارداد")}
  </Section>
  <Section id="seller-reports" title="گزارش عملیاتی فروشگاه"><SellerFinancialReport report={reviewSellerReport}/></Section>
  <Section id="seller-notifications" title="اعلان‌های داخلی"><article className="seller-commerce__card"><strong>سفارش جدید (نمونه)</strong><p>یک سفارش نمونه برای آماده‌سازی ثبت شده است.</p>{action("علامت به‌عنوان خوانده‌شده")}</article></Section>
  <Section id="seller-profile" title="اطلاعات کسب‌وکار">{facts([["نام فروشگاه","فروشگاه نمونه حنا"],["نام کسب‌وکار","کسب‌وکار نمونه حنا"],["نوع متقاضی","حقیقی"],["تلفن کاری","ثبت نشده — نمونه"],["نشانی ثبت‌شده","نشانی آزمایشی"],["کد پستی","ثبت نشده — نمونه"]])}<a className="seller-commerce__refresh" href="#seller-support">ارسال درخواست به پشتیبانی</a></Section>
  <Section id="seller-activity" title="محدوده فعالیت">{facts([["استان","تهران (نمونه)"],["شهر","تهران (نمونه)"],["نشانی فعالیت","نشانی آزمایشی"],["ساعات فعالیت","۹ تا ۲۰"],["محدوده","محله نمونه"],["دریافت حضوری","بله"]])}<a className="seller-commerce__refresh" href="#seller-support">ارسال درخواست به پشتیبانی</a></Section>
  <Section id="seller-support" title="پشتیبانی"><article className="seller-commerce__card"><strong>پیگیری ثبت کالا (نمونه)</strong>{facts([["وضعیت","پاسخ داده شده"],["پاسخ","این یک پاسخ آزمایشی است."]])}</article><h4>ایجاد تیکت پشتیبانی</h4><fieldset disabled><label className="field"><span className="field__label">موضوع</span><input className="field__input" placeholder="موضوع درخواست"/></label><label className="field"><span className="field__label">پیام</span><textarea className="field__input" placeholder="متن درخواست"/></label>{action("ارسال درخواست")}</fieldset></Section>
 </div>;
}
