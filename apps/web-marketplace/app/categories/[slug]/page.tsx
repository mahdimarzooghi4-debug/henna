import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BuyerBrowse } from "../../../components/buyer-browse";
import { MarketplaceChrome } from "../../../components/marketplace-chrome";
import { ReviewCatalog } from "../../../components/review-catalog";
import { canShowReviewBuyerFlow } from "../../../lib/server-buyer-panel-preview";
import { parseReviewCatalogQuery, reviewCatalogHref, reviewCatalogParamsFromRecord } from "../../../lib/review-catalog";
import { LandingFooter, LandingHeader } from "../../../components/landing-chrome";
import { LANDING_CATEGORIES, landingCategoryBySlug } from "../../../lib/landing-category-pages";
import styles from "./page.module.css";

export function generateStaticParams() {
  return LANDING_CATEGORIES.map(({ slug }) => ({ slug }));
}

export async function generateMetadata({ params }: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const category = landingCategoryBySlug((await params).slug);
  return {
    title: category ? category.label + " | دسته‌بندی‌های حنا" : "دسته‌بندی یافت نشد | حنا",
    description: category?.description,
  };
}

export default async function LandingCategoryPage({ params, searchParams }: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug } = await params;
  const category = landingCategoryBySlug(slug);
  if (!category) notFound();
  if (await canShowReviewBuyerFlow()) {
    const preview = parseReviewCatalogQuery(reviewCatalogParamsFromRecord(await searchParams), slug);
    return <>
      <MarketplaceChrome initialSearch={preview.search} activeCollection={!preview.invalid&&preview.features.length===1?preview.features[0]:null} />
      <ReviewCatalog key={reviewCatalogHref(preview)+(preview.invalid?"#invalid":"")} initialQuery={preview} />
      <MarketplaceChrome footerOnly />
    </>;
  }

  return (
    <div className={styles.page} dir="rtl">
      <LandingHeader />
      <div className={styles.intro} data-testid="landing-category-intro">
        <div className={styles.introText}>
          <nav aria-label="مسیر دسته‌بندی" className={styles.breadcrumb}>
            <Link href="/">خانه</Link><span aria-hidden="true">/</span>
            <Link href="/products">دسته‌بندی‌ها</Link><span aria-hidden="true">/</span>
            <span>{category.label}</span>
          </nav>
          <h1>{category.label}</h1>
          <p>{category.description}</p>
          <p className={styles.notice}>کارت‌های تصویری صفحه اصلی، دسته‌بندی‌های پیشنهادی طراحی‌اند. کالاها فقط پس از تطبیق با دسته‌های منتشرشده از کاتالوگ واقعی نمایش داده می‌شوند.</p>
          <Link className={styles.allProducts} href="/products">مشاهده همه کالاها و خدمات</Link>
        </div>
        <Image unoptimized src={"/landing/" + category.image} alt="" width={168} height={168} className={styles.image} />
      </div>
      <BuyerBrowse initialCategoryName={category.label} />
      <LandingFooter />
    </div>
  );
}
