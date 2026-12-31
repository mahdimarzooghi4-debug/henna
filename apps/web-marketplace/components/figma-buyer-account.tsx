"use client";
import {useEffect,useState} from "react";
import {useRouter} from "next/navigation";
import {readReviewBuyer,endReviewBuyer} from "../lib/review-buyer-session";
import {toPersianDigits} from "../lib/normalize-digits";
import {readPreviewCompany} from "../lib/preview-company";
import Link from "next/link";
import styles from "./figma-buyer-account.module.css";
import { BuyerAccountNav } from "./buyer-account-nav";

export function FigmaBuyerAccount() {
  const router=useRouter();const [buyer,setBuyer]=useState<ReturnType<typeof readReviewBuyer>>(null);const [company,setCompany]=useState<ReturnType<typeof readPreviewCompany>>(null);
  useEffect(()=>{setBuyer(readReviewBuyer());setCompany(readPreviewCompany());},[]);
  return (
    <main className={styles.page} dir="rtl" data-testid="preview-account">
      <div className={styles.layout}>
        <BuyerAccountNav active="account" preview />
        <section className={styles.content} aria-label="حساب من">
          <section className={styles.summary} data-testid="preview-account-summary">
            <h1>حساب من</h1>
            <p>همه بخش‌های حساب، سفارش‌ها، آدرس‌ها، روش‌های پرداخت و اعتبارهای شما در یک صفحه جمع‌وجور نمایش داده می‌شود.</p>
          </section>
          <article className={styles.infoCard} id="account-info" data-testid="preview-account-info">
            <h2>اطلاعات حساب</h2>
            <div className={styles.divider} />
            <dl className={styles.fields}>
              <div className={styles.fullField}><dt>نام و نام خانوادگی</dt><dd>{buyer?.name??"کاربر نمونه"}</dd></div>
              <div><dt>ایمیل</dt><dd>ایمیل نمونه</dd></div>
              <div><dt>شماره تلفن همراه</dt><dd>{buyer?toPersianDigits(buyer.phone):"شماره تماس نمونه"}</dd></div>
            </dl>
            <div className={styles.infoActions}>
              {buyer&&<button className={styles.view} onClick={()=>{endReviewBuyer();router.push("/");}}>خروج از حساب نمونه</button>}
              <Link href="/buyer/profile?mode=preview" className={styles.edit}>ویرایش اطلاعات حساب</Link>
            </div>
          </article>
          <article className={styles.legalCard}><h2>اطلاعات شخص حقوقی</h2><p>{company?.name??"هنوز مشخصات شرکت ثبت نشده است."}</p><Link className={styles.edit} href="/buyer/profile?mode=preview">ثبت یا ویرایش مشخصات شرکت</Link></article>
          <article className={styles.legalCard}><h2>سفارش‌ها و فاکتورها</h2><Link className={styles.view} href="/buyer/orders?mode=preview">مشاهده سفارش‌های من و فاکتور نمونه</Link></article>
        </section>
      </div>
    </main>
  );
}
