/** Buyer browse uses only public, published catalog identities. No offers or prices. */
export type BuyerCategory = { id: string; name: string; slug: string };
export type BuyerProduct = {
  id: string; categoryId: string; name: string;
  kind: "GOOD" | "SERVICE"; description: string | null;
  imageUrl?: string | null;
  unitName?: string | null; quantityScale?: number | null;
};
export type BuyerPage = {
  items: BuyerProduct[]; page: number; pageSize: number; total: number;
};
export const BUYER_PAGE_SIZE = 20;
export const BUYER_OFFERS_PAGE_SIZE = 20;
export type BuyerOffer = {
  id: string;
  sellerPublicId: string;
  sellerName: string;
  priceRials: number;
  sellableQuantity: number;
  unitName: string;
  quantityScale: number;
  updatedAtUtc: string;
};
export type BuyerOfferPage = {
  items: BuyerOffer[]; page: number; pageSize: number; total: number;
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const object = (x: unknown): Record<string, unknown> | null =>
  x !== null && typeof x === "object" && !Array.isArray(x)
    ? x as Record<string, unknown> : null;
const words = (x: unknown, max: number): x is string =>
  typeof x === "string" && x.trim().length > 0 &&
  x.length <= max && !/[\u0000-\u001f\u007f]/.test(x);
const id = (x: unknown): x is string =>
  typeof x === "string" && uuid.test(x) &&
  x !== "00000000-0000-0000-0000-000000000000";
const mediaPrefix = "/api/v1/catalog/media/";
/** Only canonical backend-issued relative paths; no external or query URLs. */
export function validCatalogImageUrl(value: unknown): value is string {
  return typeof value === "string" && value.startsWith(mediaPrefix) &&
    value.length === mediaPrefix.length + 36 && id(value.slice(mediaPrefix.length));
}
export function catalogImageBrowserPath(value: unknown): string | null {
  return validCatalogImageUrl(value)
    ? "/api/catalog/media/" + value.slice(mediaPrefix.length) : null;
}
const integer = (x: unknown, min: number, max: number): x is number =>
  typeof x === "number" && Number.isSafeInteger(x) && x >= min && x <= max;

export function validBuyerSearch(search: string): boolean {
  return search.trim().length <= 80 &&
    !/[\u0000-\u001f\u007f]/.test(search);
}

/**
 * A category can disappear from the published taxonomy after a buyer
 * bookmarked/selected it. Only a CONFIRMED 200 published list can retire
 * the filter; a failed/unknown list must never silently erase a URL.
 *
 * Return a new location only if a published category was actually removed.
 * Keep the buyer's search term; a missing category no longer owns page N.
 */
export function reconcilePublishedBuyerCategory(
  location: BuyerBrowseLocation,
  published: BuyerCategory[],
): BuyerBrowseLocation | null {
  if (location.categoryId === null ||
    published.some((entry) =>
      entry.id.toLowerCase() === location.categoryId?.toLowerCase()))
    return null;
  return { categoryId: null, search: location.search, page: 1 };
}

/**
 * A previously valid bookmarked page can become out of range when published
 * products are withdrawn. Only a parsed, confirmed page-200 response for the
 * SAME request with an empty result and authoritative total can repair it.
 * A network outage, malformed JSON or a nonempty result is not evidence.
 */
export function reconcilePublishedBuyerPage(
  location: BuyerBrowseLocation,
  confirmed: BuyerPage,
): BuyerBrowseLocation | null {
  if (location.page <= 1 || confirmed.page !== location.page ||
    confirmed.pageSize !== BUYER_PAGE_SIZE || confirmed.items.length !== 0 ||
    confirmed.total > (location.page - 1) * BUYER_PAGE_SIZE) return null;
  return { ...location, page: 1 };
}

/** Validated shareable category UUIDs; each category has its own public catalog request. */
export function parseBuyerCategorySet(raw: unknown): string[] | null {
  if (typeof raw !== "string" || raw.length > 800) return null;
  const ids = raw.split(",").map(item => item.toLowerCase());
  if (ids.length < 2 || ids.length > 12 || !ids.every(validBuyerProductId) ||
    new Set(ids).size !== ids.length) return null;
  return ids;
}
export function buyerCategorySetHref(ids: readonly string[], search: string): string {
  const params = new URLSearchParams({ categoryIds: ids.join(",") });
  if (search && validBuyerSearch(search)) params.set("search", search);
  return "/products?" + params.toString();
}

export function buyerCatalogPath(
  page: number, categoryId: string | null, search: string,
): string {
  const params = new URLSearchParams({
    page: String(page), pageSize: String(BUYER_PAGE_SIZE),
  });
  if (categoryId) params.set("categoryId", categoryId);
  if (search) params.set("search", search);
  return "/api/catalog/products?" + params.toString();
}

export function parseBuyerCategories(raw: unknown): BuyerCategory[] | null {
  const x = object(raw);
  if (!Array.isArray(x?.items) || x.items.length > 1000) return null;
  const items: BuyerCategory[] = [];
  for (const candidate of x.items) {
    const c = object(candidate);
    if (!c || !id(c.id) || !words(c.name, 120) || !words(c.slug, 100))
      return null;
    items.push({ id: c.id, name: c.name, slug: c.slug });
  }
  return items;
}

function normalizeCategoryLabel(value: string): string {
  return value.normalize("NFKC").replace(/[يى]/g, "ی").replace(/ك/g, "ک")
    .replace(/[\s\u200cـ]+/g, "").trim();
}

/** Resolve the Figma landing label only against the currently published taxonomy. */
export function findLandingBuyerCategory(
  categories: BuyerCategory[], label: string,
): BuyerCategory | null {
  const normalized = normalizeCategoryLabel(label);
  const exact = categories.filter((category) =>
    normalizeCategoryLabel(category.name) === normalized ||
    normalizeCategoryLabel(category.slug) === normalized);
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) return null;

  const aliases: Record<string, string[]> = {
    [normalizeCategoryLabel("میوه و صیفی")]: ["میوه و سبزیجات"],
    [normalizeCategoryLabel("میوه و سبزیجات")]: ["میوه و صیفی"],
    [normalizeCategoryLabel("لبنیات محلی")]: ["لبنیات و تخم مرغ", "لبنیات و تخم‌مرغ"],
    [normalizeCategoryLabel("لبنیات و تخم مرغ")]: ["لبنیات محلی"],
    [normalizeCategoryLabel("لبنیات و تخم‌مرغ")]: ["لبنیات محلی"],
  };
  const names = aliases[normalized] ?? [];
  const matches = categories.filter((category) =>
    names.some((name) => normalizeCategoryLabel(name) === normalizeCategoryLabel(category.name)));
  return matches.length === 1 ? matches[0] : null;
}

export function parseBuyerPage(raw: unknown, requestedPage: number): BuyerPage | null {
  const x = object(raw);
  if (!x || x.page !== requestedPage || x.pageSize !== BUYER_PAGE_SIZE ||
    !integer(x.total, 0, Number.MAX_SAFE_INTEGER) ||
    !Array.isArray(x.items) || x.items.length > BUYER_PAGE_SIZE ||
    x.items.length > x.total) return null;
  const items: BuyerProduct[] = [];
  for (const candidate of x.items) {
    const p = object(candidate);
    if (!p || !id(p.id) || !id(p.categoryId) || !words(p.name, 200) ||
      (p.kind !== "GOOD" && p.kind !== "SERVICE") ||
      (p.description !== null && (typeof p.description !== "string" ||
        p.description.length > 2000)) ||
      (Object.hasOwn(p, "imageUrl") && p.imageUrl !== null && !validCatalogImageUrl(p.imageUrl)) ||
    (Object.hasOwn(p, "unitName") && !(p.unitName === null || words(p.unitName, 40))) ||
      (Object.hasOwn(p, "quantityScale") && !(p.quantityScale === null || integer(p.quantityScale, 0, 6))) ||
      (Object.hasOwn(p, "unitName") !== Object.hasOwn(p, "quantityScale"))) return null;
    items.push({
      id: p.id, categoryId: p.categoryId, name: p.name,
      kind: p.kind, description: p.description,
      ...(Object.hasOwn(p, "imageUrl") ? { imageUrl: typeof p.imageUrl === "string" ? p.imageUrl : null } : {}),
    ...(Object.hasOwn(p, "unitName") ? { unitName: typeof p.unitName === "string" ? p.unitName : null } : {}),
      ...(Object.hasOwn(p, "quantityScale") ? { quantityScale: typeof p.quantityScale === "number" ? p.quantityScale : null } : {}),
    });
  }
  return {
    items, page: requestedPage, pageSize: BUYER_PAGE_SIZE, total: x.total,
  };
}

/** Parse only the reviewed public offer fields; ignore no unknown additions. */
export function parseBuyerOfferPage(
  raw: unknown, requestedPage: number,
  requestedSize = BUYER_OFFERS_PAGE_SIZE,
): BuyerOfferPage | null {
  const x = object(raw);
  if (!x || !integer(requestedPage, 1, 10000) ||
    !integer(requestedSize, 1, 50) || x.page !== requestedPage ||
    x.pageSize !== requestedSize ||
    !integer(x.total, 0, Number.MAX_SAFE_INTEGER) ||
    !Array.isArray(x.items) || x.items.length > requestedSize ||
    x.items.length > x.total) return null;
  const items: BuyerOffer[] = [];
  const allowed = ["id", "sellerPublicId", "sellerName", "priceRials", "sellableQuantity",
    "unitName", "quantityScale", "updatedAtUtc"].sort().join("|");
  for (const candidate of x.items) {
    const offer = object(candidate);
    if (!offer || Object.keys(offer).sort().join("|") !== allowed ||
      !id(offer.id) || !id(offer.sellerPublicId) || !words(offer.sellerName, 160) ||
      !integer(offer.priceRials, 1, Number.MAX_SAFE_INTEGER) ||
      typeof offer.sellableQuantity !== "number" ||
      !Number.isFinite(offer.sellableQuantity) ||
      offer.sellableQuantity <= 0 || offer.sellableQuantity > 1_000_000_000_000 ||
      !words(offer.unitName, 40) || !integer(offer.quantityScale, 0, 6) ||
      typeof offer.updatedAtUtc !== "string" ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,7})?Z$/.test(offer.updatedAtUtc) ||
      !Number.isFinite(Date.parse(offer.updatedAtUtc))) return null;
    const quantityFactor = 10 ** offer.quantityScale;
    if (Math.abs(offer.sellableQuantity * quantityFactor -
      Math.round(offer.sellableQuantity * quantityFactor)) > 1e-7) return null;
    items.push({
      id: offer.id, sellerPublicId: offer.sellerPublicId, sellerName: offer.sellerName,
      priceRials: offer.priceRials,
      sellableQuantity: offer.sellableQuantity,
      unitName: offer.unitName, quantityScale: offer.quantityScale,
      updatedAtUtc: offer.updatedAtUtc,
    });
  }
  return { items, page: requestedPage, pageSize: requestedSize, total: x.total };
}

/** A product identity is not a seller offer, price or stock claim. */
export function validBuyerProductId(value: unknown): value is string {
  return id(value);
}

/** Do not reuse listing data as proof that a detail lookup succeeded. */
export function parseBuyerProduct(
  raw: unknown, requestedId: string,
): BuyerProduct | null {
  const x = object(raw);
  if (!validBuyerProductId(requestedId) || !x ||
    !id(x.id) || x.id.toLowerCase() !== requestedId.toLowerCase() ||
    !id(x.categoryId) || !words(x.name, 200) ||
    (x.kind !== "GOOD" && x.kind !== "SERVICE") ||
    (x.description !== null && x.description !== undefined &&
      (typeof x.description !== "string" || x.description.length > 2000)) ||
    (Object.hasOwn(x, "imageUrl") && x.imageUrl !== null && !validCatalogImageUrl(x.imageUrl)) ||
    (Object.hasOwn(x, "unitName") && !(x.unitName === null || words(x.unitName, 40))) ||
    (Object.hasOwn(x, "quantityScale") && !(x.quantityScale === null || integer(x.quantityScale, 0, 6))) ||
    (Object.hasOwn(x, "unitName") !== Object.hasOwn(x, "quantityScale")))
    return null;
  return {
    id: x.id, categoryId: x.categoryId, name: x.name,
    kind: x.kind, description: typeof x.description === "string"
      ? x.description : null,
    ...(Object.hasOwn(x, "imageUrl") ? { imageUrl: typeof x.imageUrl === "string" ? x.imageUrl : null } : {}),
    ...(Object.hasOwn(x, "unitName") ? { unitName: typeof x.unitName === "string" ? x.unitName : null } : {}),
    ...(Object.hasOwn(x, "quantityScale") ? { quantityScale: typeof x.quantityScale === "number" ? x.quantityScale : null } : {}),
  };
}

/**
 * The entire browse/navigation state is a small, same-origin allowlist.
 * A product URL carries search/category/page query values, never a returnTo
 * string that could become an open redirect.
 */
export type BuyerBrowseLocation = {
  categoryId: string | null;
  search: string;
  page: number;
};

export const emptyBuyerBrowseLocation = (): BuyerBrowseLocation => ({
  categoryId: null, search: "", page: 1,
});

export function parseBuyerBrowseLocation(
  params: URLSearchParams,
): BuyerBrowseLocation {
  const category = params.get("categoryId");
  const term = params.get("search") ?? "";
  const pageText = params.get("page") ?? "";
  const number = /^[1-9][0-9]{0,4}$/.test(pageText)
    ? Number(pageText) : 1;
  return {
    categoryId: validBuyerProductId(category) ? category.toLowerCase() : null,
    search: validBuyerSearch(term) ? term.trim() : "",
    page: number >= 1 && number <= 10000 ? number : 1,
  };
}

export function buyerBrowseQuery(state: BuyerBrowseLocation): string {
  const params = new URLSearchParams();
  if (state.categoryId && validBuyerProductId(state.categoryId))
    params.set("categoryId", state.categoryId.toLowerCase());
  if (validBuyerSearch(state.search) && state.search.trim())
    params.set("search", state.search.trim());
  if (Number.isSafeInteger(state.page) &&
    state.page >= 2 && state.page <= 10000)
    params.set("page", String(state.page));
  return params.toString();
}

export function buyerBrowseHref(state: BuyerBrowseLocation): string {
  const query = buyerBrowseQuery(state);
  return "/products" + (query ? "?" + query : "");
}

export function buyerDetailHref(
  id: string, state: BuyerBrowseLocation,
): string | null {
  if (!validBuyerProductId(id)) return null;
  const query = buyerBrowseQuery(state);
  return "/products/" + id.toLowerCase() + (query ? "?" + query : "");
}

/** Preserve only plain string search params emitted by Next's server props. */
export function buyerParamsFromRecord(
  raw: Record<string, string | string[] | undefined>,
): URLSearchParams {
  const params = new URLSearchParams();
  for (const key of ["categoryId", "search", "page"]) {
    const value = raw[key];
    // Repeated keys are not a valid saved browse state.
    if (typeof value === "string") params.set(key, value);
  }
  return params;
}
