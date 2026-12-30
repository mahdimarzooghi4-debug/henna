import Link from "next/link";
import { BuyerAccountNav } from "./buyer-account-nav";
import styles from "./figma-buyer-account.module.css";

export function BuyerAccountUnavailable({kind,preview=false}:{
 kind:"payments"|"settings"|"profile"; preview?:boolean;
}){
 const title=kind==="payments"?"روش‌های پرداخت":kind==="profile"?"پروفایل":"تنظیمات";
 const liveMessage=kind==="payments"?"مدیریت روش‌های پرداخت در این بخش فعال نیست."
   :kind==="profile"?"مشاهده یا ویرایش اطلاعات پروفایل در این بخش هنوز فعال نیست."
   :"تغییر تنظیمات حساب در این بخش هنوز فعال نیست.";
 return <main className={styles.page} dir="rtl" data-testid={preview?"preview-"+kind:"account-capability-unavailable"}>
  <div className={styles.layout}>
   <BuyerAccountNav active={kind==="profile"?"account":kind} preview={preview}/>
   <section className={styles.content}>
    <article className={styles.summary}><h1>{title}</h1>{preview&&<p>پیش‌نمایش طراحی حساب کاربری</p>}</article>
    <article className={styles.infoCard}>
     <h2>مدیریت حساب کاربری</h2><p>{liveMessage}</p>
     <div className={styles.infoActions}>
      <Link href={preview&&kind==="settings"?"/buyer/profile?mode=preview":"/account"} className={styles.edit}>
       {preview&&kind==="settings"?"مشاهدهٔ پیش‌نمایش پروفایل":"رفتن به مرکز حساب"}
      </Link>
     </div>
    </article>
   </section>
  </div>
 </main>;
}
