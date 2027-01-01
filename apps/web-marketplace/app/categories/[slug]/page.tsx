import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BuyerBrowse } from "../../../components/buyer-browse";
import { MarketplaceChrome } from "../../../components/marketplace-chrome";
import { ReviewCatalog } from "../../../components/review-catalog";
import { canShowReviewBuyerFlow } from "../../../lib/server-buyer-panel-preview";
import { parseReviewCatalogQuery, reviewCatalogHref, reviewCatalogParamsFromRecord } from "../../../lib/review-catalog";
import { LANDING_CATEGORIES, landingCategoryBySlug } from "../../../lib/landing-category-pages";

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

  return <>
    <MarketplaceChrome />
    <BuyerBrowse key={category.slug} initialCategoryName={category.label} />
    <MarketplaceChrome footerOnly />
  </>;
}
