import type { Metadata } from "next";
import { parseCatalogCollection, parseCatalogFeatureSet } from "../../lib/buyer-catalog-collections";
import { MarketplaceChrome } from "../../components/marketplace-chrome";
import { BuyerBrowse } from "../../components/buyer-browse";
import { ReviewCatalog } from "../../components/review-catalog";
import { canShowReviewBuyerFlow } from "../../lib/server-buyer-panel-preview";
import { parseReviewCatalogQuery, reviewCatalogHref, reviewCatalogParamsFromRecord } from "../../lib/review-catalog";
import {
  buyerBrowseQuery, parseBuyerCategorySet,
  buyerParamsFromRecord,
  parseBuyerBrowseLocation,
  validBuyerSearch,
} from "../../lib/buyer-catalog";

export const metadata: Metadata = {
  title: "کاتالوگ کالاها | حنا",
  description: "مرور کالاها و دسته‌بندی‌های منتشرشده در کاتالوگ حنا.",
};

export default async function ProductsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  if (await canShowReviewBuyerFlow()) {
    const preview = parseReviewCatalogQuery(reviewCatalogParamsFromRecord(params));
    return <>
      <MarketplaceChrome initialSearch={preview.search} activeCollection={!preview.invalid&&preview.features.length===1?preview.features[0]:null} />
      <ReviewCatalog key={reviewCatalogHref(preview)+(preview.invalid?"#invalid":"")} initialQuery={preview} allProductsLayout />
      <MarketplaceChrome footerOnly />
    </>;
  }
  const browseState = parseBuyerBrowseLocation(buyerParamsFromRecord(params));
  const categoryName = typeof params.categoryName === "string" &&
    validBuyerSearch(params.categoryName)
    ? params.categoryName.trim() : "";
  const query = buyerBrowseQuery(browseState);
  const collection = parseCatalogCollection(params.collection);
  const multiCategoryIds = parseBuyerCategorySet(params.categoryIds);
  const invalidMultiCategoryIds = params.categoryIds !== undefined &&
    (multiCategoryIds === null || browseState.categoryId !== null || Boolean(categoryName));
  const selectedFeatures = parseCatalogFeatureSet(params.features);

  return (
    <>
      <MarketplaceChrome initialSearch={browseState.search} activeCollection={collection} />
      <BuyerBrowse initialQuery={query} initialCategoryName={categoryName} initialCollection={collection}
        initialMultiCategoryIds={multiCategoryIds} invalidMultiCategoryIds={invalidMultiCategoryIds}
        initialFeatures={selectedFeatures ?? []} invalidFeatures={selectedFeatures === null} allProductsLayout />
      <MarketplaceChrome footerOnly />
    </>
  );
}
