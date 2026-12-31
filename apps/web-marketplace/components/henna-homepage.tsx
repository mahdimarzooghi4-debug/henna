import Image from "next/image";
import Link from "next/link";
import { Fragment } from "react";
import HeroCarousel from "./hero-carousel";
import { LandingFooter, LandingHeader } from "./landing-chrome";
import { LANDING_TODAY_PRODUCTS } from "../lib/landing-preview-products";
import { LandingAddButton } from "./landing-add-button";
import styles from "./henna-homepage.module.css";
import { LANDING_CATEGORIES, landingCategoryHref } from "../lib/landing-category-pages";
import { catalogCollectionHref } from "../lib/buyer-catalog-collections";

const steps = [
  ["انتخاب آزادانه کالاها", "کالاها، لبنیات، نان روزانه، تخفیف‌ها یا اقلام کالابرگی مورد نیاز خود را مستقیماً جست‌وجو کرده و بدون محدودیت به سبد خریدتان اضافه کنید.", "۱"],
  ["مقایسه فروشگاه‌های نزدیک", "با انتخاب نشانی، فروشگاه‌های فعال تا شعاع ۵ کیلومتری را از نظر قیمت و موجودی مقایسه کنید.", "۲"],
  ["ثبت سفارش از بهترین گزینه", "روش دریافت و شرایط واقعی سفارش را پیش از پرداخت بررسی کنید.", "۳"],
] as const;

const accountFeatures = [
  ["خرید شخصی و روزانه", "کالاهای منتشرشده و موجودی فروشگاه‌ها را مقایسه و روش دریافت را انتخاب کنید.", "bag"],
  ["مشارکت اجتماعی فعال", "سفارش‌های شخصی و حقوقی را با هدف مشارکت در توسعه محلی ثبت کنید.", "heart"],
  ["دریافت اعتبار حمایتی", "اعتبار حمایتی تأییدشده را برای اقلام واجد شرایط استفاده کنید.", "award"],
] as const;

const homepageOfferBadges: Readonly<Record<string, string>> = {
  cheese: "ویژه کالابرگ",
  yogurt: "تخفیف ویژه",
  rice: "طرح حمایتی",
  tea: "تخفیف ویژه",
};

export default function HennaHomepage() {
  // Build-time opt-in on the visual review service only. Never show sample
  // offers or write the sample cart when a real commerce backend is configured.
  const previewCart = process.env.NEXT_PUBLIC_HANA_LANDING_CART_PREVIEW === "true" &&
    !process.env.HANA_API_BASE_URL;
  return (
    <main className={styles.page} dir="rtl">
      <LandingHeader previewCart={previewCart} />

      <div className={styles.shoppingArea}>
        <section className={`${styles.container} ${styles.hero}`} aria-labelledby="home-title">
          <HeroCarousel />
        </section>

        <div className={`${styles.container} ${styles.promoGrid}`}>
          <Link href={catalogCollectionHref("golden")} className={`${styles.promoCard} ${styles.promoTerracotta}`}><span className={styles.promoTitle}><strong>تخفیف‌دارهای روزانه</strong><span className={styles.promoIcon} aria-hidden="true"><Image src="/landing/icons/percent.svg" alt="" width={24} height={24} /></span></span><span className={styles.promoCopy}>تخفیف‌های طلایی که مغازه‌دار روی کالاهای فروشگاه خودش تعریف کرده است</span><span className={styles.promoMore}>مشاهده کالاها و شروع خرید ←</span></Link>
          <Link href={catalogCollectionHref("kalabarg")} className={`${styles.promoCard} ${styles.promoBeige}`}><span className={styles.promoTitle}><strong>کالابرگ الکترونیک</strong><span className={styles.promoIcon} aria-hidden="true"><Image src="/landing/icons/credit-card.svg" alt="" width={24} height={24} /></span></span><span className={styles.promoCopy}>امکان پرداخت کالابرگ پس از تأیید اتصال این خدمت در دسترس خواهد بود.</span><span className={styles.promoMore}>مشاهده کالاها و شروع خرید ←</span></Link>
          <Link href={catalogCollectionHref("henna")} className={`${styles.promoCard} ${styles.promoGreen}`}><span className={styles.promoTitle}><strong>طرح‌های ویژه حنا</strong><span className={styles.promoIcon} aria-hidden="true"><Image src="/landing/icons/gift.svg" alt="" width={24} height={24} /></span></span><span className={styles.promoCopy}>تخفیف‌های ویژه‌ای که خود حنا روی کالاهای منتخب قرار می‌دهد</span><span className={styles.promoMore}>مشاهده کالاها و شروع خرید ←</span></Link>
        </div>

        <section className={`${styles.container} ${styles.categories}`} id="categories">
          <div className={styles.sectionHeading}><h2>دسته‌بندی‌های محبوب</h2><Link href="/products">مشاهده همه دسته‌ها</Link></div>
          <div className={styles.categoryGrid}>{LANDING_CATEGORIES.map((category) => <Link className={styles.category} href={landingCategoryHref(category.slug)} key={category.slug}><span><Image unoptimized src={`/landing/${category.image}`} alt="" width={100} height={100} /></span><strong>{category.label}</strong></Link>)}</div>
        </section>

        <section className={`${styles.container} ${styles.offers}`} id="offers">
          <div className={styles.sectionHeading}><h2>{previewCart ? "پیشنهادهای امروز" : "نمونه کالاها"}</h2><Link href="/products">مشاهده همه محصولات</Link></div>
          {previewCart
            ? <p className={styles.reviewPriceNotice}>قیمت‌ها و پیشنهادها نمونه‌اند؛ سفارش واقعی ثبت نمی‌شود.</p>
            : <p className={styles.previewNotice}>برای دیدن قیمت و موجودی واقعی به فهرست کالاها مراجعه کنید.</p>}
          <div className={styles.productGrid}>
            {LANDING_TODAY_PRODUCTS.map((product) => (
              <article className={styles.productCard} key={product.id}>
                <div className={styles.productImage}>
                  <Image unoptimized src={`/landing/${product.image}`} alt={product.title} width={400} height={300} />
                  {previewCart && homepageOfferBadges[product.id] && <span>{homepageOfferBadges[product.id]}</span>}
                </div>
                <div className={styles.productInfo}>
                  <h3>{product.title}</h3>
                  <p>{product.detail}</p>
                </div>
                <div className={styles.productAction}>
                  {previewCart ? <>
                    <LandingAddButton productId={product.id} className={styles.addButton}
                      messageClassName={styles.addMessage} stayOnPage />
                    <div className={styles.productPrice}>
                      {product.oldPrice && <del>{product.oldPrice.replaceAll(",", "٬")}</del>}
                      <strong><span>{product.price.replaceAll(",", "٬")}</span><small>تومان</small></strong>
                    </div>
                  </> : <>
                    <Link href="/products" className={styles.addButton}>مشاهده کالاها</Link>
                    <div className={styles.productPrice}><strong>قیمت از فروشگاه</strong></div>
                  </>}
                </div>
              </article>
            ))}
          </div>
        </section>
      </div>

      <section className={styles.steps} id="how-it-works"><div className={styles.container}><div className={styles.centerHeading}><h2>چرا خرید از حنا هوشمندانه‌تر است؟</h2><p>فرآیند خرید و مقایسه بدون انتخاب پیش‌فرض فروشگاه</p></div><div className={styles.stepsGrid}>{steps.map(([title, body, number], index) => <Fragment key={number}><div><span>{number}</span><h3>{title}</h3><p>{body}</p></div>{index < steps.length - 1 && <b aria-hidden="true">←</b>}</Fragment>)}</div></div></section>

      <section className={styles.impact} id="impact"><div className={`${styles.container} ${styles.impactInner}`}><Image unoptimized src="/landing/optimized/impact-640bbc6895d2.webp" alt="فروشنده محلی در فروشگاه مواد غذایی" width={800} height={520} /><div><span className={styles.eyebrow}>ارزش اجتماعی و توسعه محلی</span><h2>خریدی که اثرش ادامه پیدا می‌کند</h2><p>ما در حنا معتقدیم خرید روزمره می‌تواند فراتر از تامین نیازهای مصرفی باشد. با اتصال مستقیم شما به سوپرمارکت‌ها و فروشگاه‌های محله خودتان، هدف ما تقویت کسب‌وکارهای کوچک و حمایت شفاف از خانواده‌های محلی است. گزارش‌های اثر اجتماعی پس از ثبت و تأیید واقعی منتشر خواهند شد.</p><div className={styles.stats}><div><span>آمار فروشگاه‌ها و خانواده‌های حمایت‌شده پس از تأیید منتشر می‌شود.</span></div></div></div></div></section>

      <section className={styles.benefits} id="benefits"><div className={styles.container}><div className={styles.centerHeading}><h2>یک حساب، چند امکان</h2><p>تمام نیازهای خرید روزانه و حمایت‌های سازمانی یا حاکمیتی در یک درگاه امن</p></div><div className={styles.benefitGrid}>{accountFeatures.map(([title, body, icon]) => <article className={styles.benefitCard} key={icon}><span aria-hidden="true"><Image src={`/landing/icons/${icon === "bag" ? "shopping-bag" : icon === "heart" ? "heart" : "award"}.svg`} alt="" width={24} height={24} /></span><h3>{title}</h3><p>{body}</p></article>)}</div></div></section>

      <section className={styles.finalCta} aria-labelledby="final-cta-title"><div className={styles.ctaOverlay}><div className={styles.ctaContent}><h2 id="final-cta-title">حنا؛ بازارگاه گرم و عادلانه محله شما</h2><p>همین حالا اولین سبد خرید خود را پر کنید و هوشمندترین مقایسه قیمت را در محله خود تجربه کنید. با هر خرید، لبخندی بر لبان فروشندگان کوچک محله بنشانید.</p><div className={styles.ctaButtons}><Link href="/seller/register" className={styles.ctaSecondary}>ثبت‌نام فروشگاه‌ها</Link><Link href="/products" className={styles.primaryButton}>شروع پر کردن سبد خرید</Link></div></div></div></section>

      <LandingFooter />
    </main>
  );
}
