import { LANDING_CATEGORIES } from "./landing-category-pages.ts";
import {
  LANDING_PREVIEW_PRODUCTS, LANDING_TODAY_PRODUCTS, landingPreviewAmount,
  type LandingPreviewProduct,
} from "./landing-preview-products.ts";
import { CATALOG_COLLECTIONS, type CatalogCollection } from "./buyer-catalog-collections.ts";

/** Closed, fixed illustrative classification for the isolated review catalog.
 * These are NOT evidence of actual seller inventory, subsidy eligibility or
 * the source/amount of a real discount. Real catalog routes do not use it. */
export type ReviewCategory = typeof LANDING_CATEGORIES[number]["slug"];
export type ReviewCatalogSort = "today" | "cheapest" | "expensive" | "discounted";
export type ReviewCatalogQuery = {
  search: string;
  categories: ReviewCategory[];
  features: CatalogCollection[];
  sort: ReviewCatalogSort;
  all: boolean;
  invalid: boolean;
};

const sampleCategory: Readonly<Record<string, ReviewCategory>> = {
  cheese: "local-dairy", yogurt: "local-dairy", eggs: "local-dairy",
  rice: "oil-and-grocery", oil: "oil-and-grocery",
  honey: "oil-and-grocery", walnut: "oil-and-grocery",
  tea: "drinks",
};
const sampleFeature: Readonly<Record<string, CatalogCollection>> = {
  cheese: "kalabarg", yogurt: "henna", rice: "golden", tea: "golden",
};
export const REVIEW_CATALOG_BADGES: Readonly<Record<CatalogCollection, string>> = {
  kalabarg: "کالابرگ", henna: "طرح ویژه حنا", golden: "تخفیف طلایی",
};
export function reviewCatalogProductBadge(productId: string): string | null {
  const feature = sampleFeature[productId];
  return feature ? REVIEW_CATALOG_BADGES[feature] : null;
}
export const REVIEW_CATALOG_CATEGORIES = [...LANDING_CATEGORIES].reverse();
const knownCategory = (x: string): x is ReviewCategory =>
  LANDING_CATEGORIES.some(c => c.slug === x);
const knownFeature = (x: string): x is CatalogCollection =>
  Object.hasOwn(CATALOG_COLLECTIONS, x);
const knownSort = (x: string): x is ReviewCatalogSort =>
  x === "today" || x === "cheapest" || x === "expensive" || x === "discounted";

function searchKey(value: string): string {
  return value.normalize("NFKC")
    .replace(/[يى]/g, "ی").replace(/ك/g, "ک")
    .replace(/[۰-۹٠-٩]/g, digit => String(digit.charCodeAt(0) >= 0x6f0
      ? digit.charCodeAt(0) - 0x6f0 : digit.charCodeAt(0) - 0x660))
    .replace(/[\u064b-\u065f\u0670\u0640]/g, "")
    .replace(/[\u200c\u200d\s]+/g, " ").trim().toLocaleLowerCase("fa-IR");
}
function categoryByName(value: string): ReviewCategory[] {
  const key = searchKey(value);
  // Old home navigation labels intentionally alias to named visual groups,
  // never to any production UUID or guessed live taxonomy.
  if (key === searchKey("لبنیات و خواربار")) return ["local-dairy", "oil-and-grocery"];
  if (key === searchKey("نان و نیازمندی‌ها")) return ["bread-and-pastry"];
  return LANDING_CATEGORIES.filter(c => searchKey(c.label) === key || c.slug === key).map(c => c.slug);
}
export function emptyReviewCatalogQuery(): ReviewCatalogQuery {
  return { search: "", categories: [], features: [], sort: "today", all: false, invalid: false };
}
export function reviewCatalogParamsFromRecord(params: Record<string, string | string[] | undefined>): URLSearchParams {
  const result = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (typeof value === "string") result.append(key, value);
    else if (Array.isArray(value)) for (const item of value) result.append(key, item);
  }
  return result;
}
function parseList<T extends string>(value: string, valid: (x: string) => x is T, max: number): T[] | null {
  const values = value.split(",");
  return value.length <= 300 && values.length <= max && new Set(values).size === values.length &&
    values.every(valid) ? values : null;
}
/** Review-only shareable filters. Reject an ambiguous/malformed selector,
 * including unrelated production IDs; never silently broaden a query. */
export function parseReviewCatalogQuery(params: URLSearchParams, categoryRoute?: string): ReviewCatalogQuery {
  const query = emptyReviewCatalogQuery();
  const accepted = new Set(["search", "categories", "categoryName", "collection", "features", "sort", "all", "mode", "page"]);
  for (const key of params.keys()) {
    if (!accepted.has(key) || params.getAll(key).length > 1) query.invalid = true;
  }
  const search = params.get("search") ?? "";
  if (search.length > 80 || /[\u0000-\u001f\u007f]/.test(search)) query.invalid = true;
  else query.search = search.trim();
  const categories = params.get("categories");
  const categoryName = params.get("categoryName");
  if (categoryRoute !== undefined) {
    if (!knownCategory(categoryRoute) || categories !== null || categoryName !== null) query.invalid = true;
    else query.categories = [categoryRoute];
  } else if (categories !== null && categoryName !== null) query.invalid = true;
  else if (categories !== null) {
    const values = parseList(categories, knownCategory, LANDING_CATEGORIES.length);
    if (!values) query.invalid = true;
    else query.categories = values;
  } else if (categoryName !== null) {
    const values = categoryByName(categoryName);
    if (!values.length) query.invalid = true;
    else query.categories = values;
  }
  const collection = params.get("collection");
  const features = params.get("features");
  if (collection !== null && features !== null) query.invalid = true;
  else if (collection !== null) {
    if (knownFeature(collection)) query.features = [collection];
    else query.invalid = true;
  } else if (features !== null) {
    const values = parseList(features, knownFeature, 3);
    if (!values) query.invalid = true;
    else query.features = values;
  }
  const sort = params.get("sort");
  if (sort !== null) {
    if (knownSort(sort)) query.sort = sort;
    else query.invalid = true;
  }
  const all = params.get("all");
  if (all !== null) {
    if (all === "1") query.all = true;
    else query.invalid = true;
  }
  if (params.has("mode") && params.get("mode") !== "preview") query.invalid = true;
  if (params.has("page") && params.get("page") !== "1") query.invalid = true;
  return query;
}
export function reviewCatalogHref(query: ReviewCatalogQuery): string {
  const params = new URLSearchParams();
  if (query.search) params.set("search", query.search);
  if (query.categories.length) params.set("categories", query.categories.join(","));
  if (query.features.length) params.set("features", query.features.join(","));
  if (query.sort !== "today") params.set("sort", query.sort);
  if (query.all) params.set("all", "1");
  return "/products" + (params.size ? "?" + params.toString() : "");
}
export function isReviewTodayOnly(query: ReviewCatalogQuery): boolean {
  return !query.search && !query.categories.length && !query.features.length && query.sort === "today" && !query.all;
}
export function projectReviewCatalog(query: ReviewCatalogQuery): LandingPreviewProduct[] {
  if (query.invalid) return [];
  const base = isReviewTodayOnly(query) ? LANDING_TODAY_PRODUCTS : LANDING_PREVIEW_PRODUCTS;
  const terms = searchKey(query.search).split(" ").filter(Boolean);
  let products = base.filter(product => {
    if (query.categories.length && !query.categories.includes(sampleCategory[product.id])) return false;
    if (query.features.length && !query.features.includes(sampleFeature[product.id])) return false;
    const haystack = searchKey(product.title + " " + product.detail);
    return terms.every(term => haystack.includes(term));
  });
  if (query.sort === "discounted")
    products = products.filter(p => p.oldPrice != null && landingPreviewAmount(p.oldPrice) > landingPreviewAmount(p.price));
  if (query.sort === "cheapest" || query.sort === "expensive")
    products.sort((a, b) => (query.sort === "cheapest" ? 1 : -1) *
      (landingPreviewAmount(a.price) - landingPreviewAmount(b.price)));
  return products;
}
