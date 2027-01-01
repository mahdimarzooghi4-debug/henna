/** Local, non-production checkout arithmetic and receipt identity.
 * All balances are explicit verified limits. Unknown balances must be null.
 * No provider calls, claims of payment, or customer credentials are made here. */
export type ReviewPaymentSource = { available: number | null; selected: boolean };
export type ReviewPaymentInputs = {
 gross: number;
 advertisedDiscount: number;
 verifiedCoupon: number;
 deliveryFee: number;
 kalabarg: ReviewPaymentSource;
 support: ReviewPaymentSource;
 wallet: ReviewPaymentSource;
 bnpl: ReviewPaymentSource;
};
function validAmount(value: number): boolean {
 return Number.isSafeInteger(value) && value >= 0;
}
export function allocateReviewCheckout(inputs: ReviewPaymentInputs) {
 const { gross, advertisedDiscount, verifiedCoupon, deliveryFee } = inputs;
 if (![gross, advertisedDiscount, verifiedCoupon, deliveryFee].every(validAmount) ||
     advertisedDiscount > gross || verifiedCoupon > gross - advertisedDiscount ||
     !Number.isSafeInteger(gross + deliveryFee)) throw new RangeError("Invalid checkout amount");
 const discount = advertisedDiscount + verifiedCoupon;
 let merchandise = gross - discount;
 let remaining = merchandise + deliveryFee;
 function apply(source: ReviewPaymentSource, eligible: number): number {
  if (!source.selected || source.available === null) return 0;
  if (!validAmount(source.available)) throw new RangeError("Invalid verified balance");
  const consumed = Math.min(source.available, eligible, remaining);
  remaining -= consumed;
  return consumed;
 }
 // Commodity / restricted support credits cannot consume delivery costs.
 const kalabarg = apply(inputs.kalabarg, merchandise);
 merchandise -= kalabarg;
 const support = apply(inputs.support, merchandise);
 const wallet = apply(inputs.wallet, remaining);
 const bnpl = apply(inputs.bnpl, remaining);
 return { gross, discount, deliveryFee, kalabarg, support, wallet, bnpl,
  total: gross - discount + deliveryFee, onlineRemaining: remaining };
}

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type RandomValues = Pick<Crypto, "getRandomValues">;
export const REVIEW_ORDER_HISTORY_KEY = "henna:review-order-history:v1";
export const REVIEW_LATEST_ORDER_KEY = "henna:figma-preview-order:v1";
// A non-personal, tab/session-only sequence retains already issued codes even
// after old receipt rows leave the 50-row history or a review user signs out.
const identityKey = "henna:review-order-identities:v1";
const trackingPattern = /^[1-9]\d{11}$/;
const maxIdentities = 10_000;
type IdentityLedger = { lastInvoice: number; codes: string[] };
type OrderIdentity = { trackingCode: string; invoiceNumber: number };
type HistoricalOrder = { trackingCode?: unknown; invoiceNumber?: unknown };

function nextTracking(used: ReadonlySet<string>, random: RandomValues): string {
 for (let attempt = 0; attempt < 64; attempt++) {
  // Rejection-sample a uniform nonzero first digit, followed by eleven digits.
  let code = "";
  for (let round = 0; round < 64 && code.length < 12; round++) {
   const bytes = random.getRandomValues(new Uint8Array(24));
   for (const byte of bytes) {
    const radix = code.length === 0 ? 9 : 10;
    const upper = Math.floor(256 / radix) * radix;
    if (byte < upper) code += String(byte % radix + (code.length === 0 ? 1 : 0));
    if (code.length === 12) break;
   }
  }
  if (trackingPattern.test(code) && !used.has(code)) return code;
 }
 throw new Error("No unused local tracking code available");
}
export function nextReviewOrderIdentity(
 history: readonly HistoricalOrder[],
 ledger: IdentityLedger,
 random: RandomValues,
): OrderIdentity {
 if (!Number.isSafeInteger(ledger.lastInvoice) || ledger.lastInvoice < 999 ||
     ledger.codes.length >= maxIdentities || ledger.codes.some(code => !trackingPattern.test(code))) {
  throw new Error("Review identity ledger unavailable");
 }
 const used = new Set(ledger.codes);
 let max = ledger.lastInvoice;
 for (const row of history) {
  if (!row || typeof row !== "object") continue;
  if (typeof row.trackingCode === "string" && trackingPattern.test(row.trackingCode)) used.add(row.trackingCode);
  if (typeof row.invoiceNumber === "number" && Number.isSafeInteger(row.invoiceNumber) && row.invoiceNumber >= 1000) max = Math.max(max, row.invoiceNumber);
 }
 if (max >= Number.MAX_SAFE_INTEGER || used.size >= maxIdentities) throw new Error("Review identity capacity exceeded");
 return { trackingCode: nextTracking(used, random), invoiceNumber: max + 1 };
}

/** Writes receipt before clearing the sample cart; rolls back its writes
 * if cart storage fails. A rollback failure forbids retrying blindly. */
export function persistReviewCheckout<T extends object>(
 storage: StorageLike,
 snapshot: T,
 clearCart: () => boolean,
 random: RandomValues,
 includeHistory = true,
): { ok: true; order: T & OrderIdentity } | { ok: false; uncertain: boolean } {
 const keys = [identityKey, REVIEW_ORDER_HISTORY_KEY, REVIEW_LATEST_ORDER_KEY];
 const previous = new Map<string, string | null>();
 let wrote = false;
 try {
  for (const key of keys) previous.set(key, storage.getItem(key));
  const rawLedger = previous.get(identityKey);
  const ledger: IdentityLedger = rawLedger ? JSON.parse(rawLedger) : { lastInvoice: 999, codes: [] };
  if (!ledger || !Array.isArray(ledger.codes)) throw new Error("Invalid ledger");
  const rawHistory = previous.get(REVIEW_ORDER_HISTORY_KEY);
  const history: HistoricalOrder[] = rawHistory ? JSON.parse(rawHistory) : [];
  if (!Array.isArray(history)) throw new Error("Invalid history");
  const last = previous.get(REVIEW_LATEST_ORDER_KEY);
  const identity = nextReviewOrderIdentity(last ? [...history, JSON.parse(last)] : history, ledger, random);
  const order = { ...snapshot, ...identity };
  // The identity ledger and bounded order history are kept in sessionStorage,
  // not sent to any API. Order identities cannot authorize provider operations.
  const oldCodes = (last ? [...history, JSON.parse(last)] : history).flatMap(row => row && typeof row.trackingCode === "string" && trackingPattern.test(row.trackingCode) ? [row.trackingCode] : []);
  const codes = [...new Set([...ledger.codes, ...oldCodes, identity.trackingCode])];
  wrote = true;
  storage.setItem(identityKey, JSON.stringify({ lastInvoice: identity.invoiceNumber, codes }));
  if (includeHistory) storage.setItem(REVIEW_ORDER_HISTORY_KEY, JSON.stringify([order, ...history].slice(0, 50)));
  storage.setItem(REVIEW_LATEST_ORDER_KEY, JSON.stringify(order));
  if (!clearCart()) throw new Error("Could not clear preview cart");
  return { ok: true, order };
 } catch {
  if (!wrote) return { ok: false, uncertain: false };
  let uncertain = false;
  for (const key of keys) {
   try {
    const old = previous.get(key);
    if (old === null || old === undefined) storage.removeItem(key);
    else storage.setItem(key, old);
   } catch { uncertain = true; }
  }
  return { ok: false, uncertain };
 }
}
