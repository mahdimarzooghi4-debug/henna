import { LANDING_CART_PRODUCTS, type LandingPreviewCartItem } from "./landing-preview-products.ts";
import { isOrderTrackingCode } from "../../../packages/buyer-commerce/order-identifiers.ts";
export { displayOrderTrackingCode } from "../../../packages/buyer-commerce/order-identifiers.ts";

/** A local, illustrative order snapshot, not a live financial or logistics record. */
export type OrderSummary = {
  id?: string; createdAt?: string; companyName?: string;
  trackingCode?: string; invoiceNumber?: number;
  gross?: number; discount?: number;
  recipient?: string; recipientPhone?: string;
  paymentBreakdown?: { kalabarg: number; support: number; wallet: number; bnpl: number; online: number };
  total: number; sellerName: string; address: string;
  deliveryMethod?: "pickup" | "courier"; deliveryFee?: number;
  legal: boolean; items: LandingPreviewCartItem[];
};
const orderKey = "henna:figma-preview-order:v1";
const historyKey = "henna:review-order-history:v1";
const productIds = new Set(LANDING_CART_PRODUCTS.map(product => product.id));
const uuid = (x: unknown): x is string => typeof x === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(x);
export const displayReviewInvoiceNumber = (n: unknown): string =>
  typeof n === "number" && Number.isSafeInteger(n) && n >= 1000
    ? new Intl.NumberFormat("fa-IR", { useGrouping: false }).format(n) : "ثبت نشده";

export function parsePreviewOrder(raw: unknown): OrderSummary | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const parsed = raw as Partial<OrderSummary>;
  if (typeof parsed.total !== "number" || !Number.isSafeInteger(parsed.total) || parsed.total < 0 ||
      typeof parsed.sellerName !== "string" || !parsed.sellerName.trim() || parsed.sellerName.length > 500 ||
      typeof parsed.address !== "string" || !parsed.address.trim() || parsed.address.length > 1000 ||
      !Array.isArray(parsed.items) || !parsed.items.length || parsed.items.length > 500) return null;
  // Absent values identify an old local preview record; malformed values do not.
  if (parsed.id !== undefined && !uuid(parsed.id)) return null;
  if (parsed.trackingCode !== undefined && !isOrderTrackingCode(parsed.trackingCode)) return null;
  if (parsed.invoiceNumber !== undefined && !(Number.isSafeInteger(parsed.invoiceNumber) && parsed.invoiceNumber >= 1000)) return null;
  if (parsed.createdAt !== undefined && (typeof parsed.createdAt !== "string" || !Number.isFinite(Date.parse(parsed.createdAt)))) return null;
  if (parsed.deliveryFee !== undefined && (!Number.isSafeInteger(parsed.deliveryFee) || parsed.deliveryFee < 0 || parsed.deliveryFee > parsed.total)) return null;
  const amount = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
  const hasDiscountSummary = parsed.gross !== undefined || parsed.discount !== undefined;
  if (hasDiscountSummary && (!amount(parsed.gross) || !amount(parsed.discount) || parsed.discount > parsed.gross ||
      parsed.gross - parsed.discount + (parsed.deliveryFee ?? 0) !== parsed.total)) return null;
  const parts = parsed.paymentBreakdown;
  let paymentBreakdown: OrderSummary["paymentBreakdown"];
  if (parts !== undefined) {
    if (!parts || typeof parts !== "object" || Object.keys(parts).length !== 5 ||
        ![parts.kalabarg, parts.support, parts.wallet, parts.bnpl, parts.online].every(amount) ||
        parts.kalabarg + parts.support + parts.wallet + parts.bnpl + parts.online !== parsed.total) return null;
    paymentBreakdown = {kalabarg:parts.kalabarg, support:parts.support, wallet:parts.wallet, bnpl:parts.bnpl, online:parts.online};
  }
  const items: LandingPreviewCartItem[] = [];
  const seen = new Set<string>();
  for (const item of parsed.items) {
    if (!item || typeof item.productId !== "string" || !productIds.has(item.productId) || seen.has(item.productId) ||
        !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 99) return null;
    seen.add(item.productId);
    items.push({productId: item.productId, quantity: item.quantity});
  }
  return {
    id: parsed.id, createdAt: parsed.createdAt,
    companyName: typeof parsed.companyName === "string" && parsed.companyName.length <= 500 ? parsed.companyName : undefined,
    trackingCode: parsed.trackingCode, invoiceNumber: parsed.invoiceNumber,
    gross: parsed.gross, discount: parsed.discount, paymentBreakdown,
    recipient: typeof parsed.recipient === "string" && parsed.recipient.trim() && parsed.recipient.length <= 100 ? parsed.recipient : undefined,
    recipientPhone: typeof parsed.recipientPhone === "string" && /^09[0-9]{9}$/.test(parsed.recipientPhone) ? parsed.recipientPhone : undefined,
    total: parsed.total, sellerName: parsed.sellerName, address: parsed.address,
    deliveryMethod: parsed.deliveryMethod === "pickup" || parsed.deliveryMethod === "courier" ? parsed.deliveryMethod : undefined,
    deliveryFee: parsed.deliveryFee, legal: parsed.legal === true, items,
  };
}

export function readPreviewOrders(): OrderSummary[] {
  try {
    const raw: unknown = JSON.parse(sessionStorage.getItem(historyKey) ?? "[]");
    return Array.isArray(raw) ? raw.map(parsePreviewOrder).filter((x): x is OrderSummary => x !== null) : [];
  } catch { return []; }
}

export function readPreviewOrder(): OrderSummary | null {
  try {
    const id = new URLSearchParams(window.location.search).get("order");
    // An explicit ID must resolve that exact order; never fall back to a newer invoice.
    if (id !== null) return uuid(id) ? readPreviewOrders().find(x => x.id === id) ?? null : null;
    return parsePreviewOrder(JSON.parse(sessionStorage.getItem(orderKey) ?? "null"));
  } catch { return null; }
}
