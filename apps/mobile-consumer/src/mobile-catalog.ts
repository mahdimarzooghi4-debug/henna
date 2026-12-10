import { safeApiBaseUrl } from "./api-base.ts";

/**
 * Public catalog identities only. Publication never represents a priced,
 * stocked, deliverable or purchasable offer from an approved seller.
 */
export type CatalogCategory = { id: string; name: string; slug: string };
/** Only a uniquely matching published category can supply a user-facing label.
 * Missing, ambiguous or non-human identifiers never become a fallback name.
 */
export function publishedCategoryName(
  categoryId: string, categories: readonly CatalogCategory[],
): string | null {
  const matches = categories.filter(item => item.id.toLowerCase() === categoryId.toLowerCase());
  if (matches.length !== 1) return null;
  const name = matches[0].name.trim();
  return name && !validMobileCatalogId(name) ? name : null;
}
export type CatalogProduct = {
  id: string; categoryId: string; name: string;
  kind: "GOOD" | "SERVICE"; description: string | null;
  imageUrl?: string | null;
};
export type CatalogServiceListing = {
  id: string; sellerId: string; productId: string; priceRial: number;
  availabilityNote: string; version: number; storeName: string;
};
export type CatalogPage = {
  items: CatalogProduct[]; page: number; pageSize: number; total: number;
};
export type CatalogResult<T> =
  { status: "ok"; data: T } |
  { status: "invalid" | "notFound" | "unavailable" };

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_RESPONSE_CHARS = 512_000;
const record = (raw: unknown): Record<string, unknown> | null =>
  raw !== null && typeof raw === "object" && !Array.isArray(raw)
    ? raw as Record<string, unknown> : null;
const boundedText = (raw: unknown, maxLength: number): raw is string =>
  typeof raw === "string" && raw.trim().length > 0 &&
  raw.length <= maxLength && !/[\u0000-\u001f\u007f]/.test(raw);
const boundedInt = (raw: unknown, min: number, max: number): raw is number =>
  typeof raw === "number" && Number.isSafeInteger(raw) &&
  raw >= min && raw <= max;
export const validMobileCatalogId = (raw: unknown): raw is string =>
  typeof raw === "string" && uuid.test(raw) &&
  raw !== "00000000-0000-0000-0000-000000000000";
const validId = (raw: unknown): raw is string =>
  typeof raw === "string" && uuid.test(raw) &&
  raw !== "00000000-0000-0000-0000-000000000000";

const imagePrefix = "/api/v1/catalog/media/";
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export function validMobileCatalogImagePath(raw: unknown): raw is string {
  return typeof raw === "string" && raw.startsWith(imagePrefix) &&
    raw.length === imagePrefix.length + 36 && validId(raw.slice(imagePrefix.length));
}

function category(raw: unknown): CatalogCategory | null {
  const value = record(raw);
  return value && validId(value.id) &&
    boundedText(value.name, 120) && boundedText(value.slug, 100)
    ? { id: value.id, name: value.name, slug: value.slug } : null;
}

function product(raw: unknown): CatalogProduct | null {
  const value = record(raw);
  if (!value || !validId(value.id) || !validId(value.categoryId) ||
    !boundedText(value.name, 200) ||
    (value.kind !== "GOOD" && value.kind !== "SERVICE") ||
    (Object.hasOwn(value, "imageUrl") && value.imageUrl !== null && !validMobileCatalogImagePath(value.imageUrl)) ||
    (value.description !== null &&
      (typeof value.description !== "string" ||
        value.description.length > 2000)))
    return null;
  return {
    id: value.id, categoryId: value.categoryId, name: value.name,
    kind: value.kind, description: value.description,
    ...(Object.hasOwn(value, "imageUrl") ? { imageUrl: typeof value.imageUrl === "string" ? value.imageUrl : null } : {}),
  };
}

function categories(raw: unknown): CatalogCategory[] | null {
  const value = record(raw);
  if (!value || !Array.isArray(value.items) || value.items.length > 1000)
    return null;
  const items = value.items.map(category);
  return items.every((item): item is CatalogCategory => item !== null)
    ? items : null;
}

function products(raw: unknown): CatalogPage | null {
  const value = record(raw);
  if (!value || !boundedInt(value.page, 1, 10000) ||
    !boundedInt(value.pageSize, 1, 50) ||
    !boundedInt(value.total, 0, Number.MAX_SAFE_INTEGER) ||
    !Array.isArray(value.items) ||
    value.items.length > value.pageSize ||
    value.items.length > value.total)
    return null;
  const items = value.items.map(product);
  if (!items.every((item): item is CatalogProduct => item !== null))
    return null;
  return {
    items, page: value.page, pageSize: value.pageSize, total: value.total,
  };
}

function serviceListings(
  raw: unknown, requestedProductId: string,
): CatalogServiceListing[] | null {
  const value=record(raw);
  if(!value || value.page!==1 || value.pageSize!==20 ||
    !Array.isArray(value.items) || value.items.length>20) return null;
  const items:CatalogServiceListing[]=[];
  for(const rawItem of value.items){
    const item=record(rawItem);
    if(!item || item.published!==true || !validId(item.id) ||
      !validId(item.sellerId) || item.productId!==requestedProductId ||
      !boundedInt(item.priceRial,1,Number.MAX_SAFE_INTEGER) ||
      !boundedText(item.availabilityNote,500) ||
      !boundedInt(item.version,1,2147483647) ||
      !boundedText(item.storeName,200)) return null;
    items.push({
      id:item.id,sellerId:item.sellerId,productId:requestedProductId,
      priceRial:item.priceRial,availabilityNote:item.availabilityNote,
      version:item.version,storeName:item.storeName,
    });
  }
  return items;
}

export type CatalogQuery = {
  page?: number; pageSize?: number; categoryId?: string; search?: string;
};

/**
 * A small transport for the existing ASP.NET Catalog API, independent of
 * authentication and SecureStore. Real screens can use it when Figma's
 * consumer catalogue frames are approved; no demo data is shipped.
 */
export class MobileCatalogClient {
  private readonly base: string | null;
  private readonly fetchFn: typeof fetch;

  constructor(
    apiBase: string | undefined,
    fetchFn: typeof fetch = fetch,
    allowLocalHttp = false,
  ) {
    this.base = safeApiBaseUrl(apiBase, allowLocalHttp);
    this.fetchFn = fetchFn;
  }

  private async get<T>(
    path: string, parse: (raw: unknown) => T | null,
    canBeMissing = false,
    signal?: AbortSignal,
  ): Promise<CatalogResult<T>> {
    if (!this.base) return { status: "unavailable" };
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (signal?.aborted) controller.abort();
    signal?.addEventListener("abort", abort, { once: true });
    const timeout = setTimeout(abort, 8000);
    try {
      const response = await this.fetchFn(this.base + path, {
        method: "GET",
        cache: "no-store",
        credentials: "omit",
        redirect: "error",
        headers: { Accept: "application/json", "Cache-Control": "no-store" },
        signal: controller.signal,
      });
      if (canBeMissing && response.status === 404)
        return { status: "notFound" };
      if (response.status !== 200 ||
        !response.headers.get("content-type")?.includes("application/json") ||
        Number(response.headers.get("content-length") ?? "0") > MAX_RESPONSE_CHARS)
        return { status: "unavailable" };
      const raw = await response.text();
      if (raw.length > MAX_RESPONSE_CHARS)
        return { status: "unavailable" };
      const value = parse(JSON.parse(raw) as unknown);
      return value === null
        ? { status: "unavailable" }
        : { status: "ok", data: value };
    } catch {
      // Network, timeout and malformed responses do not imply an empty catalog.
      return { status: "unavailable" };
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", abort);
    }
  }

  /** Fetch a public image only from the configured catalog origin. Native Image
   * receives local data, never an arbitrary network URL or bearer credential.
   * The backend performs the authoritative checksum and full image decode.
   */
  async image(path: unknown, signal?: AbortSignal): Promise<CatalogResult<string>> {
    if (!validMobileCatalogImagePath(path)) return { status: "invalid" };
    if (!this.base) return { status: "unavailable" };
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (signal?.aborted) abort();
    signal?.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(abort, 8000);
    const target = this.base + path;
    try {
      const response = await this.fetchFn(target, {
        method: "GET", credentials: "omit", cache: "no-store", redirect: "error",
        headers: { Accept: "image/png, image/jpeg, image/webp", "Cache-Control": "no-store" },
        signal: controller.signal,
      });
      if (response.redirected || (response.url && response.url !== target))
        return { status: "unavailable" };
      if (response.status === 404) return { status: "notFound" };
      const mime = response.headers.get("content-type");
      const size = Number(response.headers.get("content-length"));
      if (response.status !== 200 || !boundedInt(size, 1, MAX_IMAGE_BYTES) ||
        (mime !== "image/png" && mime !== "image/jpeg" && mime !== "image/webp"))
        return { status: "unavailable" };
      // React Native fetch may not expose streaming response bodies. Require
      // the backend's length header and independently check the actual bytes.
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (controller.signal.aborted || bytes.length !== size)
        return { status: "unavailable" };
      const starts = (prefix: number[], at = 0) =>
        prefix.every((byte, i) => bytes[at + i] === byte);
      if (!(mime === "image/png" ? starts([137,80,78,71,13,10,26,10])
        : mime === "image/jpeg" ? starts([255,216,255])
        : starts([82,73,70,70]) && starts([87,69,66,80],8)))
        return { status: "unavailable" };
      // Keep binary-to-string conversion bounded per chunk.
      const parts: string[] = [];
      for (let i = 0; i < bytes.length; i += 8192)
        parts.push(String.fromCharCode(...bytes.subarray(i, i + 8192)));
      return { status: "ok", data: "data:" + mime + ";base64," + btoa(parts.join("")) };
    } catch {
      return { status: "unavailable" };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    }
  }

  categories(signal?: AbortSignal): Promise<CatalogResult<CatalogCategory[]>> {
    return this.get("/api/v1/catalog/categories", categories, false, signal);
  }

  list(query: CatalogQuery = {}, signal?: AbortSignal): Promise<CatalogResult<CatalogPage>> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const categoryId = query.categoryId;
    const search = query.search?.trim();
    if (!boundedInt(page, 1, 10000) ||
      !boundedInt(pageSize, 1, 50) ||
      (categoryId !== undefined && !validId(categoryId)) ||
      (search !== undefined && (search.length > 80 ||
        /[\u0000-\u001f\u007f]/.test(search))))
      return Promise.resolve({ status: "invalid" });

    const params = new URLSearchParams({
      page: String(page), pageSize: String(pageSize),
    });
    if (categoryId !== undefined) params.set("categoryId", categoryId);
    if (search) params.set("search", search);
    return this.get("/api/v1/catalog/products?" + params, products, false, signal);
  }

  detail(id: string, signal?: AbortSignal): Promise<CatalogResult<CatalogProduct>> {
    if (!validId(id)) return Promise.resolve({ status: "invalid" });
    return this.get("/api/v1/catalog/products/" + id, product, true, signal);
  }

  serviceListings(
    productId:string, signal?:AbortSignal,
  ):Promise<CatalogResult<CatalogServiceListing[]>> {
    if(!validId(productId))return Promise.resolve({status:"invalid"});
    return this.get(
      "/api/v1/service-listings?productId="+encodeURIComponent(productId)+"&page=1",
      raw=>serviceListings(raw,productId),false,signal);
  }
}
