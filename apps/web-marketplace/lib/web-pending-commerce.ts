import { withdrawalInput,commerceId,validBuyerStoreSelectionInput } from "../../../packages/buyer-commerce/contracts.ts";
import type { CommerceIntent } from "./buyer-commerce";

const key = "hana.buyer.pending-commerce.v1";
const maxStored = 66000;

function row(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
}
function exactKeys(x: Record<string, unknown>, names: string[]) {
  const actual = Object.keys(x).sort();
  const expected = [...names].sort();
  return actual.length === expected.length &&
    actual.every((name, index) => name === expected[index]);
}
function int(value: unknown, min: number, max: number) {
  return typeof value === "number" && Number.isSafeInteger(value) &&
    value >= min && value <= max;
}
function number(value: unknown, min: number, max: number) {
  return typeof value === "number" && Number.isFinite(value) &&
    value >= min && value <= max;
}
function text(value: unknown, max: number) {
  return typeof value === "string" && value.trim().length > 0 &&
    value.length <= max && !/[\u0000-\u001f\u007f]/.test(value);
}

export type WebPendingScope = "cart" | "checkout" | "orders" | "support" | "wallet" | "incidents";

function validBody(scope: WebPendingScope, path: string, value: unknown, legacyCancel=false) {
  const x = row(value);
  if (!x) return false;

  if (scope === "cart" && path === "cart-items")
    return exactKeys(x, ["productId","quantity","expectedVersion"]) &&
      commerceId(x.productId) && int(x.quantity,0,999) &&
      int(x.expectedVersion,0,2147483647);

  if(scope==="checkout"&&path==="select-store")return validBuyerStoreSelectionInput(x);
  if(scope==="checkout"&&path==="substitution")return exactKeys(x,["sellerId","addressId","originalProductId","offerId","expectedVersion","expectedPriceRial","expectedOfferVersion","expectedPackLabel"])&&
  commerceId(x.sellerId)&&commerceId(x.addressId)&&commerceId(x.originalProductId)&&commerceId(x.offerId)&&int(x.expectedVersion,0,2147483647)&&int(x.expectedPriceRial,1,Number.MAX_SAFE_INTEGER)&&int(x.expectedOfferVersion,1,2147483647)&&text(x.expectedPackLabel,120);
  if (scope === "checkout" && path === "addresses") {
    // Keep previously persisted legacy address commands replayable; versioned
    // creates/edits must retain both label and expected version as one intent.
    const base=["addressId","cityId","text","latitude","longitude"];
    const versioned=exactKeys(x,[...base,"label","expectedVersion"]) &&
      typeof x.label==="string" && x.label.length<=80 && !/[\u0000-\u001f\u007f]/.test(x.label) &&
      int(x.expectedVersion,0,2147483646);
    return (exactKeys(x,base)||versioned) &&
      commerceId(x.addressId) && commerceId(x.cityId) && text(x.text,1000) &&
      number(x.latitude,-90,90) && number(x.longitude,-180,180);
  }

  if (scope === "checkout" && path === "quotes")
    return exactKeys(x,["sellerId","addressId","purchaseType","fulfillmentMode"]) &&
      commerceId(x.sellerId) && commerceId(x.addressId) &&
      ["PERSONAL","LEGAL"].includes(String(x.purchaseType)) &&
      x.fulfillmentMode === "PICKUP";

  if (scope === "checkout" && path === "orders")
    return exactKeys(x,[
      "quoteId","creditGrantId","unavailableDisposition","confirmUnavailable",...(Object.hasOwn(x,"creditAmountRial")?["creditAmountRial"]:[]),...(Object.hasOwn(x,"walletAmountRial")?["walletAmountRial"]:[]),
    ]) &&
      (!Object.hasOwn(x,"creditAmountRial")||int(x.creditAmountRial,0,Number.MAX_SAFE_INTEGER))&&(!Object.hasOwn(x,"walletAmountRial")||int(x.walletAmountRial,0,Number.MAX_SAFE_INTEGER))&&
      commerceId(x.quoteId) &&
      (x.creditGrantId === null || commerceId(x.creditGrantId)) &&
      ["KEEP","REMOVE"].includes(String(x.unavailableDisposition)) &&
      typeof x.confirmUnavailable === "boolean";

  if (scope === "orders" &&
      /^orders\/[0-9a-f-]+\/(cancel|pickup-confirmation)$/i.test(path)) {
    const id = path.split("/")[1];
    if (!commerceId(id) || !int(x.expectedVersion,1,2147483647)) return false;
    if (path.endsWith("/pickup-confirmation")) return exactKeys(x,["expectedVersion"]);
    // The full confirmed cancellation command must survive an ambiguous
    // response and a reload. Legacy attempts can only reconcile their
    // original persisted key; new attempts require explicit confirmation.
    if (legacyCancel && exactKeys(x,["expectedVersion"])) return true;
    return exactKeys(x,["expectedVersion","confirmCancellation","cashRefundRial","creditRefundRial"]) &&
      x.confirmCancellation===true && int(x.cashRefundRial,0,Number.MAX_SAFE_INTEGER) &&
      int(x.creditRefundRial,0,Number.MAX_SAFE_INTEGER);
  }
  if(scope==="incidents"){
    if(path==="evidence")return exactKeys(x,["contentType","contentBase64"])&&["image/jpeg","image/png","image/webp"].includes(String(x.contentType))&&typeof x.contentBase64==="string"&&x.contentBase64.length>=16&&x.contentBase64.length<=55000&&/^[A-Za-z0-9+/]+={0,2}$/.test(x.contentBase64);
    if(/^orders\/[0-9a-f-]+\/incidents$/i.test(path))return commerceId(path.split("/")[1])&&exactKeys(x,["orderItemId","type","quantity","evidenceId"])&&commerceId(x.orderItemId)&&commerceId(x.evidenceId)&&["DAMAGED_ITEM","MISSING_ITEM","EXPIRED_ITEM","COUNTERFEIT_ITEM"].includes(String(x.type))&&int(x.quantity,1,999);
    if(/^item-returns\/[0-9a-f-]+\/confirm-collection$/i.test(path)||/^evidence\/[0-9a-f-]+\/discard$/i.test(path))return commerceId(path.split("/")[1])&&exactKeys(x,[]);
    return false;
  }
  if (scope === "support" && path === "tickets")
    return exactKeys(x,["subject","message",...(Object.hasOwn(x,"orderId")?["orderId"]:[])]) &&
      (!Object.hasOwn(x,"orderId")||commerceId(x.orderId))&&text(x.subject,120) && text(x.message,2000);
  if (scope === "support" && /^tickets\/[0-9a-f-]+\/messages$/i.test(path))
    return commerceId(path.split("/")[1])&&exactKeys(x,["message"])&&text(x.message,2000);
  if (scope === "support" &&
      /^notifications\/[0-9a-f-]+\/read$/i.test(path)) {
    const id = path.split("/")[1];
    return commerceId(id) && exactKeys(x,[]);
  }
  if (scope === "wallet" && path === "withdrawals")
    return withdrawalInput(x,true); // old records may replay their original receipt only
  if (scope === "wallet" &&
      /^withdrawals\/[0-9a-f-]+\/cancel$/i.test(path)) {
    const id = path.split("/")[1];
    return commerceId(id) && exactKeys(x,[]);
  }
  return false;
}

function parse(raw: string | null, scope: WebPendingScope, accountId?: string):
  CommerceIntent | null {
  if (raw === null) return null;
  if (raw.length > (scope==="incidents"?maxStored:12000)) throw Error("Pending commerce state is too large.");
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch {
    throw Error("Pending commerce state is invalid.");
  }
  const x = row(parsed);
  if (!x || x.version !== 2 || x.scope !== scope ||
      (!commerceId(accountId) || !commerceId(x.accountId) || x.accountId.toLowerCase() !== accountId.toLowerCase()) ||
      typeof x.path !== "string" || typeof x.body !== "string" ||
      x.body.length > (scope==="incidents"&&x.path==="evidence"?60000:8192) || !commerceId(x.key))
    throw Error("Pending commerce state is invalid.");
  let body: unknown;
  try { body = JSON.parse(x.body); } catch {
    throw Error("Pending commerce body is invalid.");
  }
  if (!validBody(scope,x.path,body,true) ||
      JSON.stringify(body) !== x.body)
    throw Error("Pending commerce body is not canonical.");
  return Object.freeze({
    path:x.path,
    body:x.body,
    key:x.key,
  });
}

function storage(): Storage | null {
  try {
    if (typeof window === "undefined") return null;
    return window.sessionStorage;
  } catch {
    return null;
  }
}

// Keep each verified account independent. The former global record is
// migrated only if its own v2 account binding proves the current owner;
// unknown legacy records are quarantined without replay or deletion.
function accountKey(store:Storage,accountId:string){
  const scoped=key+"."+accountId.toLowerCase(),legacy=store.getItem(key);
  if(legacy!==null){
    let value:Record<string,unknown>|null=null;
    try{value=row(JSON.parse(legacy));}catch{/* quarantine malformed legacy record */}
    if(value?.version===2&&commerceId(value.accountId)&&value.accountId.toLowerCase()===accountId.toLowerCase()){
      const prior=store.getItem(scoped);
      if(prior!==null&&prior!==legacy)throw Error("Multiple unresolved records for the same verified account.");
      if(prior===null)store.setItem(scoped,legacy);
      if(store.getItem(key)===legacy)store.removeItem(key);
    }
  }
  return scoped;
}
export function legacyBuyerPendingQuarantined():boolean {
  const store=storage();if(!store)return false;
  const raw=store.getItem(key);if(!raw)return false;
  try{const x=row(JSON.parse(raw));return !x||x.version!==2||!commerceId(x.accountId);}
  catch{return true;}
}
export function restoreWebCommerceIntent(scope: WebPendingScope, accountId?: string):
  CommerceIntent | null {
  const store=storage();
  if (!store || !commerceId(accountId)) throw Error("Checkout account unavailable.");
  if (!store) return null;
  return parse(store.getItem(accountKey(store,accountId)),scope,accountId);
}

export function persistWebCommerceIntent(
  scope: WebPendingScope,
  intent: CommerceIntent,
  accountId?: string,
) {
  if (!commerceId(accountId)) throw Error("Checkout account unavailable.");
  if (!commerceId(intent.key) || intent.body.length > (scope==="incidents"&&intent.path==="evidence"?60000:8192))
    throw Error("Pending commerce intent is invalid.");
  let body: unknown;
  try { body=JSON.parse(intent.body); } catch { throw Error(); }
  if (JSON.stringify(body)!==intent.body)
    throw Error("Pending commerce intent is invalid.");
  const store=storage();
  if (!store) throw Error("Pending commerce storage unavailable.");
  const scoped=accountKey(store,accountId),existing=store.getItem(scoped);
  if (existing !== null) {
    const restored=parse(existing,scope,accountId);
    if (!restored || restored.key!==intent.key ||
        restored.path!==intent.path || restored.body!==intent.body)
      throw Error("Another pending commerce intent must be resolved first.");
    return;
  }
  if (!validBody(scope,intent.path,body))
    throw Error("Pending commerce intent is invalid.");
  const record=JSON.stringify({
    version:2,scope,path:intent.path,body:intent.body,key:intent.key,accountId:accountId.toLowerCase(),
  });
  if(record.length>(scope==="incidents"?maxStored:12000))throw Error("Pending commerce state is too large.");
  store.setItem(scoped,record);
}

export function clearWebCommerceIntent(expectedKey: string, accountId?: string) {
  if(!commerceId(expectedKey))return false;
  const store=storage();
  if(!store||!commerceId(accountId))return false;
  const scoped=accountKey(store,accountId),raw=store.getItem(scoped);
  if(raw===null)return true;
  let parsed:unknown;
  try{parsed=JSON.parse(raw);}catch{return false;}
  const x=row(parsed);
  if(!x||x.key!==expectedKey)return false;
  if (x.version !== 2 || !commerceId(accountId) || !commerceId(x.accountId) || x.accountId.toLowerCase() !== accountId.toLowerCase()) return false;
  store.removeItem(scoped);
  return true;
}
