import {notFound} from "next/navigation";
import Link from "next/link";
import {LandingHeader,LandingFooter} from "../../components/landing-chrome";
import styles from "./review.module.css";
export const dynamic="force-dynamic";
const releaseBase="https://github.com/mahdimarzooghi4-debug/henna/releases/download/hana-review-1ee7945/";
const groups=[
  {
    "section": "admin",
    "title": "مدیریت حنا",
    "pages": [
      {
        "file": "admin-admin-dashboard-desktop.png",
        "label": "داشبورد مدیریت"
      },
      {
        "file": "admin-admin-users-desktop.png",
        "label": "کاربران"
      },
      {
        "file": "admin-admin-staff-desktop.png",
        "label": "کارکنان"
      },
      {
        "file": "admin-admin-organization-directory-desktop.png",
        "label": "سازمان‌ها"
      },
      {
        "file": "admin-admin-orders-desktop.png",
        "label": "سفارش‌ها"
      },
      {
        "file": "admin-admin-product-library-desktop.png",
        "label": "کالاها"
      },
      {
        "file": "admin-admin-logistics-desktop.png",
        "label": "لجستیک"
      },
      {
        "file": "admin-admin-finance-overview-desktop.png",
        "label": "خلاصه مالی و نیکوکاری"
      },
      {
        "file": "admin-admin-finance-payouts-desktop.png",
        "label": "تسویه فروشندگان"
      },
      {
        "file": "admin-admin-finance-mono-partnership-desktop.png",
        "label": "همکاری مونو"
      },
      {
        "file": "admin-admin-finance-bnpl-desktop.png",
        "label": "کارمزد اقساطی"
      },
      {
        "file": "admin-admin-finance-sponsored-bnpl-desktop.png",
        "label": "مسیر حمایت اقساطی"
      },
      {
        "file": "admin-admin-support-tickets-desktop.png",
        "label": "پشتیبانی"
      },
      {
        "file": "admin-admin-content-list-desktop.png",
        "label": "محتوا"
      },
      {
        "file": "admin-admin-settings-integrations-desktop.png",
        "label": "تنظیمات اتصال‌ها"
      },
      {
        "file": "admin-admin-dashboard-mobile.png",
        "label": "داشبورد در موبایل"
      }
    ]
  },
  {
    "section": "ai",
    "title": "هوش حنا",
    "pages": [
      {
        "file": "ai-admin-ai-overview-desktop.png",
        "label": "نمای کلی"
      },
      {
        "file": "ai-admin-ai-credit-programs-desktop.png",
        "label": "طرح‌های اعتبار"
      },
      {
        "file": "ai-admin-ai-credit-preview-desktop.png",
        "label": "تخصیص مستقیم"
      },
      {
        "file": "ai-admin-ai-sponsored-credit-preview-desktop.png",
        "label": "تخصیص حمایتی اقساطی"
      },
      {
        "file": "ai-admin-ai-training-desktop.png",
        "label": "آموزش و مدل XGBoost"
      },
      {
        "file": "ai-admin-ai-outcomes-desktop.png",
        "label": "نتیجه حمایت"
      },
      {
        "file": "ai-admin-ai-comparison-desktop.png",
        "label": "مقایسه مدل‌ها"
      }
    ]
  },
  {
    "section": "org",
    "title": "پنل سازمان",
    "pages": [
      {
        "file": "org-dashboard-desktop.png",
        "label": "داشبورد"
      },
      {
        "file": "org-enrollment-manual-desktop.png",
        "label": "تعریف فرد"
      },
      {
        "file": "org-enrollment-bulk-desktop.png",
        "label": "ثبت گروهی"
      },
      {
        "file": "org-monthly-support-desktop.png",
        "label": "تأیید ماهانه مددجویان"
      },
      {
        "file": "org-monthly-support-bulk-desktop.png",
        "label": "ثبت گروهی ماهانه"
      },
      {
        "file": "org-monthly-support-mobile.png",
        "label": "بازبینی ماهانه در موبایل"
      },
      {
        "file": "org-programs-desktop.png",
        "label": "طرح‌ها"
      },
      {
        "file": "org-organization-model-preview-desktop.png",
        "label": "مدل تخصیص حنا"
      },
      {
        "file": "org-finance-desktop.png",
        "label": "مالی"
      },
      {
        "file": "org-reports-desktop.png",
        "label": "گزارش‌ها"
      },
      {
        "file": "org-support-desktop.png",
        "label": "پشتیبانی"
      },
      {
        "file": "org-account-desktop.png",
        "label": "حساب سازمان"
      }
    ]
  },
  {
    "section": "seller",
    "title": "پنل فروشنده",
    "pages": [
      {
        "file": "seller-seller-dashboard.png",
        "label": "داشبورد"
      },
      {
        "file": "seller-seller-orders.png",
        "label": "سفارش‌ها"
      },
      {
        "file": "seller-seller-inventory.png",
        "label": "موجودی"
      },
      {
        "file": "seller-seller-pricing.png",
        "label": "قیمت‌گذاری"
      },
      {
        "file": "seller-seller-offers.png",
        "label": "پیشنهادها"
      },
      {
        "file": "seller-seller-reports.png",
        "label": "گزارش‌ها"
      },
      {
        "file": "seller-seller-settlements.png",
        "label": "تسویه‌ها"
      },
      {
        "file": "seller-seller-bnpl-contracts.png",
        "label": "پذیرش قرارداد اقساطی"
      },
      {
        "file": "seller-seller-support.png",
        "label": "پشتیبانی"
      },
      {
        "file": "seller-seller-profile.png",
        "label": "حساب فروشنده"
      }
    ]
  }
];
export default function ReviewPage(){
 if(process.env.HANA_AUTH_UI_PREVIEW!=="1")notFound();
 return <><LandingHeader/><main className={styles.page} dir="rtl"><h1>بازبینی تصویری حنا</h1><p className={styles.notice}>این صفحه فقط برای بررسی ظاهر است. تصاویر از اجرای واقعی نسخه تأییدشده در مرورگر آزمایشی تهیه شده‌اند و داده‌ نمونه دارند؛ دکمه‌های داخل تصاویر عملیات واقعی نیستند.</p><nav className={styles.links}><Link href="/">صفحه اصلی حنا</Link><Link href="/download">دریافت اپلیکیشن‌ها</Link></nav><nav className={styles.links} aria-label="بخش‌های بازبینی">{groups.map(g=><a key={g.section} href={"#"+g.section}>{g.title}</a>)}</nav>{groups.map(g=><section id={g.section} key={g.section} className={styles.group}><h2>{g.title}</h2>{g.pages.map(p=><details key={p.file} className={styles.card}><summary>{p.label}</summary><a href={releaseBase+p.file} target="_blank" rel="noopener noreferrer"><img loading="lazy" src={releaseBase+p.file} alt={p.label}/></a></details>)}</section>)}</main><LandingFooter/></>;
}
