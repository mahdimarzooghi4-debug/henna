"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { parseBuyerCreditsPage, type BuyerCredit } from "../lib/buyer-credits";
import styles from "./figma-buyer-services.module.css";

type CreditState = "loading" | "ready" | "signin" | "unavailable";
type DisplayCredit = BuyerCredit & { title?: string; source?: string };

// Entirely fictional UI examples, not CreditGrants, funding or entitlements.
// Never use these as BFF responses or submit them to checkout.
const DEMO_CREDITS: DisplayCredit[] = [
  { id:"10000000-0000-4000-8000-000000000101", programId:"20000000-0000-4000-8000-000000000101",
    title:"اعتبار حمایتی عمومی", source:"طرح نمونه حنا",
    grantedRial:25000000, availableRial:17500000, expiresAtUtc:"2028-12-31T23:59:59Z",
    categoryIds:["30000000-0000-4000-8000-000000000101"] },
  { id:"10000000-0000-4000-8000-000000000102", programId:"20000000-0000-4000-8000-000000000102",
    title:"اعتبار سازمانی", source:"سازمان نمونه (غیرواقعی)",
    grantedRial:12000000, availableRial:12000000, expiresAtUtc:"2028-09-30T23:59:59Z",
    categoryIds:["30000000-0000-4000-8000-000000000102"] },
  { id:"10000000-0000-4000-8000-000000000103", programId:"20000000-0000-4000-8000-000000000103",
    title:"اعتبار کالای اساسی", source:"برنامه آزمایشی",
    grantedRial:8000000, availableRial:0, expiresAtUtc:"2028-06-30T23:59:59Z",
    categoryIds:["30000000-0000-4000-8000-000000000103"] },
];
const rial = (value: number) => new Intl.NumberFormat("fa-IR").format(value);
const persianDate = (value: string) =>
  new Intl.DateTimeFormat("fa-IR", { year: "numeric", month: "long", day: "numeric", timeZone: "Asia/Tehran" }).format(new Date(value));

export function BuyerCreditCards({preview=false}:{preview?:boolean}) {
  const [page, setPage] = useState(1);
  const [revision, retry] = useState(0);
  const [items, setItems] = useState<BuyerCredit[]>([]);
  const [state, setState] = useState<CreditState>(preview ? "ready" : "loading");
  const [hasMore, setHasMore] = useState(false);
  useEffect(() => {
    if (preview) return;
    const controller = new AbortController();
    void (async () => {
      setState("loading");
      try {
        const result = await fetch(`/api/buyer/credits?page=${page}`, {
          cache: "no-store", credentials: "same-origin", signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (result.status === 401) { setState("signin"); return; }
        if (!result.ok) { setState("unavailable"); return; }
        const data = parseBuyerCreditsPage(await result.json() as unknown, page);
        if (controller.signal.aborted) return;
        if (!data) { setState("unavailable"); return; }
        setItems(previous => page === 1 ? data.items :
          [...previous, ...data.items.filter(item => !previous.some(p => p.id === item.id))]);
        setHasMore(data.items.length === data.pageSize);
        setState("ready");
      } catch {
        if (!controller.signal.aborted) setState("unavailable");
      }
    })();
    return () => controller.abort();
  }, [page, revision, preview]);

  const now = Date.now();
  const displayed: DisplayCredit[] = preview ? DEMO_CREDITS : items;
  return <div aria-live="polite" data-testid="buyer-credit-area">
    {preview && <section className={styles.creditPreviewBanner} data-testid="buyer-credit-preview-notice" role="status">
      <strong>پیش‌نمایش اعتبارها — داده نمایشی</strong>
      <p>مبالغ، نام طرح‌ها و وضعیت کارت‌ها کاملاً نمونه هستند و هیچ اعتبار واقعی یا قابل خرجی به حساب شما تعلق نمی‌دهند.</p>
    </section>}
    {!preview && state === "signin" ? <section className={styles.creditMessage}>
      نشست این حساب برای دریافت داده‌های واقعی اعتبار معتبر نیست.
      <Link href="/auth?returnTo=%2Fbenefits%3Fsection%3Dcredits"> احراز هویت مجدد</Link>
    </section> : null}
    {!preview && state === "unavailable" ? <section className={styles.creditMessage} role="status">
      اطلاعات اعتبارهای حساب در دسترس نیست. این وضعیت به معنای نداشتن اعتبار نیست.
      <button type="button" className={styles.creditLoadMore}
        onClick={() => { setPage(1); retry(v => v + 1); }}>تلاش مجدد</button>
    </section> : null}
    {!preview && state === "loading" && items.length === 0 ? <p role="status">در حال دریافت اعتبارهای حساب…</p> : null}
    {!preview && state === "ready" && items.length === 0 ? <section className={styles.creditMessage}>اعتبار قابل استفاده‌ای نمایش داده نمی‌شود. برای اعتبار حمایتی، تأیید کد ملی از طریق سازمان لازم است. <Link href="/buyer/profile">مشاهده وضعیت احراز هویت</Link></section> : null}
    {displayed.length > 0 && <div className={styles.creditCards} data-testid="buyer-credit-cards">
      {displayed.map(credit => {
        const expired = Date.parse(credit.expiresAtUtc) <= now;
        const status = expired ? "منقضی" : credit.availableRial === 0 ? "مصرف‌شده" : "قابل استفاده";
        return <article key={credit.id} className={styles.creditCard} data-testid="buyer-credit-card">
          <div className={styles.creditCardHead}>
            <div><h2>{credit.title ?? (credit.fundKind==="WELFARE"?"اعتبار رفاهی":"اعتبار حمایتی")}</h2>
              <span className={styles.creditCardCode}>{preview ? credit.source : `شناسه برنامه: ${credit.programId.slice(0,8).replace(/[0-9]/g,d=>"۰۱۲۳۴۵۶۷۸۹"[Number(d)])}`}</span>
              {preview && <span className={styles.creditPreviewBadge}>نمونه ـ غیرقابل استفاده</span>}
            </div>
            <span className={expired ? styles.creditStatusExpired : styles.creditStatus}>{status}</span>
          </div>
          <div><span className={styles.creditAmount}>{rial(credit.availableRial)} <small>ریال</small></span><p>{preview ? "مانده نمونه" : "مانده ثبت‌شده"}</p></div>
          <dl className={styles.creditDetails}>
            <div><dt>اعتبار اولیه</dt><dd>{rial(credit.grantedRial)} ریال</dd></div>
            <div><dt>مصرف‌شده</dt><dd>{rial(credit.grantedRial-credit.availableRial)} ریال</dd></div>
            <div><dt>تاریخ انقضا</dt><dd>{persianDate(credit.expiresAtUtc)}</dd></div>
            <div><dt>دسته‌های مجاز</dt><dd>{rial(credit.categoryIds.length)} دسته</dd></div>
          </dl>
        </article>;
      })}
    </div>}
    {!preview && state === "loading" && items.length > 0 ? <p role="status">در حال دریافت کارت‌های بیشتر…</p> : null}
    {!preview && state === "ready" && hasMore && <button type="button" className={styles.creditLoadMore}
      onClick={() => setPage(v => v + 1)}>نمایش اعتبارهای بیشتر</button>}
  </div>;
}
