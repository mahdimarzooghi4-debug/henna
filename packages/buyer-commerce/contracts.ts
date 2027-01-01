import {parsePurchaseInvoice} from "./purchase-invoice.ts";
import {parseBuyerProfile,parseBuyerProfileSaved,parseBuyerInvoices} from "./profile.ts";
import { parseBuyerTracking } from "./live-tracking.ts";
/** The browser uses normalized buyer DTOs, never raw aggregate/account fields. */
export const commerceId = (x: unknown): x is string => typeof x === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(x);
type Row = Record<string, unknown>;
const row = (x: unknown): Row => { if (!x || typeof x !== "object" || Array.isArray(x)) throw Error(); return x as Row; };
const id = (x: unknown): string => { if (!commerceId(x)) throw Error(); return x; };
const number = (x: unknown, min = 0, max = Number.MAX_SAFE_INTEGER): number => { if (typeof x !== "number" || !Number.isSafeInteger(x) || x < min || x > max) throw Error(); return x; };
const text = (x: unknown, max = 1000): string => { if (typeof x !== "string" || !x.trim() || x.length > max) throw Error(); return x; };
const time = (x: unknown): string => { const t = text(x, 50); if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,7})?(?:Z|[+-]\d{2}:\d{2})$/.test(t) || !Number.isFinite(Date.parse(t))) throw Error(); return t; };
const list = <T>(x: unknown, parse: (v: unknown) => T, max = 500): T[] => { if (!Array.isArray(x) || x.length > max) throw Error(); return x.map(parse); };
const attempt = <T>(f: () => T): T | null => { try { return f(); } catch { return null; } };
export type CartItem = { productId: string; quantity: number };
export type BuyerCart = { id: string | null; version: number; items: CartItem[] };
export type BuyerOffer = { id: string; sellerId: string; productId: string; priceRial: number; stock: number; version: number; storeName: string; hennaSpecialOffer?: boolean; regularPriceRial?: number };
export type BuyerServiceListing = { id: string; sellerId: string; productId: string; priceRial: number; availabilityNote: string; version: number; storeName: string };
export type QuoteItem = { offerId: string; productId: string; quantity: number; unitPriceRial: number; offerVersion: number; catalogRevision?: number };
export type SubstituteProposal={originalProductId:string;candidate:QuoteItem;productName:string;unitName:string;packLabel:string};
export type BuyerComparison = { sellerId: string; storeName: string; distanceMeters: number; pickupAvailable: boolean; deliveryAvailable: boolean; substitutes:SubstituteProposal[]; available: QuoteItem[]; unavailable: CartItem[]; itemsTotalRial: number; selectionFingerprint?:string };
/** Complete baskets always precede partial offers. A partial price is only comparable to a basket with identical coverage. */
export type BuyerComparisonSort = "CHEAPEST"|"COMPLETE"|"NEAREST"|"FASTEST";
const ordinal=(a:string,b:string)=>a<b?-1:a>b?1:0;
const coverageKey=(c:BuyerComparison)=>c.available.map(i=>`${i.productId}:${i.quantity}`).sort().join("|");
const missingQuantity=(c:BuyerComparison)=>c.unavailable.reduce((n,i)=>n+i.quantity,0);
export function buyerComparisonSortAvailable(mode:unknown):mode is Exclude<BuyerComparisonSort,"FASTEST"> {
 return mode==="CHEAPEST"||mode==="COMPLETE"||mode==="NEAREST";
}
export function buyerComparisonQuery(addressId:string,mode:BuyerComparisonSort="CHEAPEST"){
 if(!commerceId(addressId)||!buyerComparisonSortAvailable(mode))throw new BuyerCommerceError(400);
 return "addressId="+encodeURIComponent(addressId)+(mode==="CHEAPEST"?"":"&sort="+mode);
}
export function rankBuyerComparisons(comparisons:readonly BuyerComparison[],mode:BuyerComparisonSort="CHEAPEST") {
 // A legacy client can still order a returned subset; real clients request the selected mode on the backend first.
 return comparisons.filter(c=>c.available.length>0&&c.distanceMeters>=0&&c.distanceMeters<5000).sort((a,b)=>{
  const completeness=Number(a.unavailable.length>0)-Number(b.unavailable.length>0);
  const pickup=Number(b.pickupAvailable)-Number(a.pickupAvailable);
  if(completeness||pickup)return completeness||pickup;
  const missing=a.unavailable.length-b.unavailable.length||missingQuantity(a)-missingQuantity(b);
  const distance=a.distanceMeters-b.distanceMeters;
  // Partial totals are only comparable for identical coverage. Never estimate delivery time from distance.
  const price=ordinal(coverageKey(a),coverageKey(b))||a.itemsTotalRial-b.itemsTotalRial;
  const tie=ordinal(a.sellerId,b.sellerId);
  return mode==="NEAREST"?(distance||missing||price||tie):mode==="COMPLETE"||mode==="FASTEST"?(missing||distance||price||tie):(missing||price||distance||tie);
 }).slice(0,3);
}
export function buyerComparisonLabel(c:BuyerComparison,index:number,mode:BuyerComparisonSort) {
 if(c.unavailable.length)return "جمع اقلام موجود";
 if(!c.pickupAvailable)return "سبد کامل · دریافت غیرفعال";
 if(index===0&&mode==="CHEAPEST")return "ارزان‌ترین سبد کامل";
 if(index===0&&mode==="NEAREST")return "نزدیک‌ترین سبد کامل";
 return "سبد کامل";
}
export type BuyerStoreSelectionInput={sellerId:string;addressId:string;cartId:string;expectedVersion:number;selectionFingerprint:string;expectedMissing:CartItem[];expectedAvailable:CartItem[]};
export type BuyerStoreSelection={cart:BuyerCart;comparison:BuyerComparison;acceptedFingerprint:string};
const selectionFingerprint=(x:unknown):x is string=>typeof x==="string"&&/^[A-F0-9]{64}$/.test(x);
const itemListKey=(items:readonly CartItem[])=>items.map(i=>`${i.productId.toLowerCase()}:${i.quantity}`).sort().join("|");
export function validBuyerStoreSelectionInput(value:unknown):value is BuyerStoreSelectionInput {
 return attempt(()=>{
  const x=row(value), keys=["sellerId","addressId","cartId","expectedVersion","selectionFingerprint","expectedMissing","expectedAvailable"];
  if(Object.keys(x).length!==keys.length||!keys.every(k=>Object.hasOwn(x,k))||!selectionFingerprint(x.selectionFingerprint))throw Error();
  id(x.sellerId);id(x.addressId);id(x.cartId);number(x.expectedVersion,0,2147483646);
  const parse=(v:unknown)=>{const i=row(v);if(Object.keys(i).length!==2||!Object.hasOwn(i,"productId")||!Object.hasOwn(i,"quantity"))throw Error();return {productId:id(i.productId),quantity:number(i.quantity,1,999)};};
  const missing=list(x.expectedMissing,parse,100),available=list(x.expectedAvailable,parse,100),all=[...missing,...available];
  if(!missing.length||!available.length||all.length>100||new Set(all.map(i=>i.productId.toLowerCase())).size!==all.length)throw Error();
  return true;
 })===true;
}
export function buyerStoreSelectionInput(cart:BuyerCart,addressId:string,comparison:BuyerComparison):BuyerStoreSelectionInput|null {
 const value={sellerId:comparison.sellerId,addressId,cartId:cart.id,expectedVersion:cart.version,selectionFingerprint:comparison.selectionFingerprint,
  expectedMissing:comparison.unavailable.map(i=>({productId:i.productId,quantity:i.quantity})),
  expectedAvailable:comparison.available.map(i=>({productId:i.productId,quantity:i.quantity}))};
 return comparison.pickupAvailable&&validBuyerStoreSelectionInput(value)&&itemListKey(cart.items)===itemListKey([...value.expectedAvailable,...value.expectedMissing])?value:null;
}
export function buyerStoreSelectionMatchesIntent(value:unknown,input:unknown):value is BuyerStoreSelection{
 if(!validBuyerStoreSelectionInput(input))return false;
 return attempt(()=>{
  const result=row(value),cart=row(result.cart),comparison=row(result.comparison);
  if(!commerceId(cart.id)||cart.id.toLowerCase()!==input.cartId.toLowerCase()||cart.version!==input.expectedVersion+1||result.acceptedFingerprint!==input.selectionFingerprint||comparison.sellerId!==input.sellerId||comparison.pickupAvailable!==true||comparison.deliveryAvailable!==false||!Array.isArray(comparison.unavailable)||comparison.unavailable.length!==0||!selectionFingerprint(comparison.selectionFingerprint))throw Error();
  const parse=(v:unknown)=>{const i=row(v);return{productId:id(i.productId),quantity:number(i.quantity,1,999)};};
  return itemListKey(list(cart.items,parse,100))===itemListKey(input.expectedAvailable)&&itemListKey(list(comparison.available,parse,100))===itemListKey(input.expectedAvailable);
 })===true;
}
/** A newly received quote may differ from the previously displayed comparison or quote. */
export function buyerQuoteChanged(previous:{items:readonly QuoteItem[];unavailable:readonly CartItem[]},next:BuyerQuote) {
 const items=(values:readonly QuoteItem[])=>values.map(i=>`${i.productId}:${i.quantity}:${i.unitPriceRial}`).sort().join("|");
 const missing=(values:readonly CartItem[])=>values.map(i=>`${i.productId}:${i.quantity}`).sort().join("|");
 const revisionChanged=previous.items.some(i=>{const v=next.items.find(n=>n.productId===i.productId);return !!v&&!!i.catalogRevision&&!!v.catalogRevision&&i.catalogRevision!==v.catalogRevision;});
 return revisionChanged||items(previous.items)!==items(next.items)||missing(previous.unavailable)!==missing(next.unavailable);
}
/** Bind the decoded response to the selected store and purchase type before resolving a pending quote request. */
export function checkoutQuoteMatchesRequest(value:unknown,request:{sellerId?:unknown;purchaseType?:unknown;fulfillmentMode?:unknown}){
 if(!value||typeof value!=="object")return false;
 const q=value as Partial<BuyerQuote>;
 return commerceId(q.id)&&q.sellerId===request.sellerId&&q.purchaseType===request.purchaseType&&q.fulfillmentMode===request.fulfillmentMode;
}
export function checkoutInvalidatesQuote(error:BuyerCommerceError){
 return error.status===409&&["COMPARISON_CHANGED","BUYER_PURCHASE_TEMPORARILY_RESTRICTED","SELLER_NOT_ACCEPTING_ORDERS","QUOTE_CHANGED","QUOTE_EXPIRED_OR_USED","PRODUCT_NOT_PUBLISHED","CATEGORY_NOT_PUBLISHED","PICKUP_COVERAGE_UNAVAILABLE","SUBSTITUTE_CHANGED","CART_VERSION_CHANGED","NO_AVAILABLE_ITEMS","CART_EMPTY"].includes(error.code);
}
export type BuyerAddress = { id: string; cityId: string; text: string; latitude: number; longitude: number; label?: string|null; isDefault?: boolean; version?: number };
export type BuyerCredit = { id: string; availableRial: number; expiresAtUtc: string; categoryIds: string[]; fundKind?:"WELFARE" };
export type BuyerQuote = { id: string; sellerId: string; purchaseType: "PERSONAL" | "LEGAL"; fulfillmentMode: "PICKUP"; items: QuoteItem[]; unavailable: CartItem[]; itemsTotalRial: number; expiresAtUtc: string; used: boolean };
export type BuyerShipping={id:string;orderState:string;shippingState:keyof typeof shippingLabels};
export const shippingLabels={PICKUP:"دریافت حضوری",UNVERIFIED:"وضعیت ارسال هنوز تأیید نشده",NOT_CONFIRMED:"ارسال هنوز تأیید نشده",NOT_RECORDED:"ارسال هنوز ثبت نشده",UNAVAILABLE:"وضعیت ارسال در دسترس نیست",RECEIVED:"درخواست ارسال دریافت شد",PROMISED:"تحویل برنامه‌ریزی شده",SEARCHING_COURIER:"در حال یافتن پیک",COURIER_ASSIGNED:"پیک تعیین شد",ARRIVED_PICKUP:"پیک به فروشگاه رسید",HANDED_TO_COURIER:"تحویل پیک شد",PICKED_UP:"تحویل پیک شد",IN_TRANSIT:"در مسیر شما",ARRIVED_DROPOFF:"پیک به نشانی رسید",DELIVERED:"تحویل توسط مونو تأیید شد",CANCELLED:"ارسال لغو شد",FAILED:"ارسال ناموفق"} as const;
export const sellerCancellationLabels={STORE_CLOSED:"فروشگاه امکان آماده‌سازی ندارد",STOCK_UNAVAILABLE:"کالا در دسترس نیست",TECHNICAL_ISSUE:"مشکل فنی فروشگاه",OTHER:"لغو توسط فروشگاه"} as const;
export type BuyerOrder = { id: string; trackingCode?:string; invoiceNumber?:number; sellerId: string; fulfillmentMode:"PICKUP"|"DELIVERY"|null; state: "PAID" | "PREPARING" | "READY_FOR_PICKUP" | "COLLECTED" | "CANCELLED"; refundState: string; cancelledBy?: "BUYER"|"SELLER"|null; cancellationReason?: string|null; deliveryResolution?: "NONDELIVERY_CONFIRMED"|null; version: number; totalRial: number; cashPaidRial: number; creditPaidRial: number; creditFundKind?:"WELFARE"; createdAtUtc: string; items: { productId: string; productName: string | null; quantity: number; unitPriceRial: number }[] };
/** Cancellation is only supported for an internally funded, pre-collection pickup. */
export const customerCouponCancellationWarning="در صورت استفاده از کد تخفیف، با لغو از طرف شما کد باطل می‌شود و دوباره قابل استفاده نیست.";
export type BuyerCancellationPreview={orderId:string;expectedVersion:number;cashRefundRial:number;creditRefundRial:number};
export function buyerCancellationPreview(order:BuyerOrder|null|undefined):BuyerCancellationPreview|null {
 if(!order||order.fulfillmentMode!=="PICKUP"||!buyerOrderPending(order)||
  ![order.cashPaidRial,order.creditPaidRial,order.totalRial].every(n=>Number.isSafeInteger(n)&&n>=0)||
  order.cashPaidRial+order.creditPaidRial!==order.totalRial)return null;
 return {orderId:order.id,expectedVersion:order.version,cashRefundRial:order.cashPaidRial,creditRefundRial:order.creditPaidRial};
}
export function buyerCancellationMatches(preview:BuyerCancellationPreview|null,order:BuyerOrder|null|undefined):boolean {
 const current=buyerCancellationPreview(order);
 return !!preview&&!!current&&preview.orderId===current.orderId&&preview.expectedVersion===current.expectedVersion&&
  preview.cashRefundRial===current.cashRefundRial&&preview.creditRefundRial===current.creditRefundRial;
}
export function buyerCancellationCommand(preview:BuyerCancellationPreview){return {expectedVersion:preview.expectedVersion,confirmCancellation:true,cashRefundRial:preview.cashRefundRial,creditRefundRial:preview.creditRefundRial};}
/** Terminal orders never start or continue a live delivery lookup. */
export function buyerOrderPending(order:BuyerOrder|null|undefined):boolean {
 return !!order&&!order.deliveryResolution&&order.refundState==="NONE"&&["PAID","PREPARING","READY_FOR_PICKUP"].includes(order.state);
}
export function buyerDeliveryActive(order:BuyerOrder|null|undefined):boolean {
 return order?.fulfillmentMode==="DELIVERY"&&buyerOrderPending(order);
}
export type BuyerIncidentOrder = BuyerOrder & {receivedAtUtc:string|null;incidentItems:{id:string;productId:string;productName:string|null;quantity:number;refundedQuantity:number}[]};
export type BuyerIncident = {id:string;orderId:string;orderItemId:string;type:"DAMAGED_ITEM"|"MISSING_ITEM"|"EXPIRED_ITEM"|"COUNTERFEIT_ITEM";quantity:number;state:"UNDER_REVIEW"|"REJECTED"|"AWAITING_RETURN"|"AWAITING_REPLACEMENT"|"RESOLVED"|"COLLECTED"|"CUSTOMER_UNAVAILABLE_VERIFIED";reportedAtUtc:string;returnDueAtUtc:string|null;collectedAtUtc:string|null;refundRial:number;replacementOfferedAtUtc?:string|null;replacementConfirmedAtUtc?:string|null};
export type BuyerEvidence = {evidenceId:string;sha256:string;contentType:string;size:number};
export type BuyerNotification = {
  id:string; code:string; resourceId:string; createdAtUtc:string; read:boolean;
};
export type BuyerTicket = {
  id:string; subject:string; message:string; state:"OPEN"|"ANSWERED"|"RESOLVED";orderId:string|null;
  createdAtUtc:string; reply:string|null;
};
export type BuyerImpactReport={id:string;year:number;month:number;startUtc:string;endUtc:string;publishedAtUtc:string;completedOrders:number;netPurchasesRial:number;supportFundedOrders:number;supportSpentRial:number;verifiedHouseholds:number};
export function parseBuyerImpactReports(raw:unknown):BuyerImpactReport[]|null {
 return attempt(()=>list(row(raw).items,v=>{const r=row(v);const report={id:id(r.Id),year:number(r.PersianYear,1300,1500),month:number(r.PersianMonth,1,12),
 startUtc:time(r.StartUtc),endUtc:time(r.EndUtc),publishedAtUtc:time(r.PublishedAtUtc),completedOrders:number(r.CompletedOrders),
 netPurchasesRial:number(r.NetPurchasesRial),supportFundedOrders:number(r.SupportFundedOrders),supportSpentRial:number(r.SupportSpentRial),verifiedHouseholds:number(r.VerifiedHouseholds)};
 if(report.supportFundedOrders>report.completedOrders||report.verifiedHouseholds>report.supportFundedOrders||report.supportSpentRial>report.netPurchasesRial||Date.parse(report.startUtc)>=Date.parse(report.endUtc)||Date.parse(report.publishedAtUtc)<Date.parse(report.endUtc))throw Error();
 return report;},12));
}
export type BuyerWallet = { balanceRial:number };
export type BuyerWithdrawalDestination={id:string;ibanLastFour:string};
export type BuyerWithdrawalDestinations={available:boolean;destinations:BuyerWithdrawalDestination[]};
export type BuyerWithdrawal = {
  id:string;
  amountRial:number;
  state:"OWNERSHIP_VERIFICATION_PENDING"|"FINANCE_REVIEW_PENDING"|"CANCELLED";
  requestedAtUtc:string;
  dueAtUtc:string;
  slaEscalated:boolean;
  verifiedDestinationId:string|null;
  ibanLastFour:string|null;
};
export const withdrawalPending=(state:BuyerWithdrawal["state"])=>state==="OWNERSHIP_VERIFICATION_PENDING"||state==="FINANCE_REVIEW_PENDING";
export const withdrawalStateLabel=(state:BuyerWithdrawal["state"])=>state==="FINANCE_REVIEW_PENDING"?"در انتظار بررسی واحد مالی":state==="OWNERSHIP_VERIFICATION_PENDING"?"در انتظار تأیید مالکیت شبا":"لغوشده";
const lastFour=(x:unknown):string=>{if(typeof x!=="string"||!/^\d{4}$/.test(x))throw Error();return x;};
const withdrawalDestinations=(x:unknown):BuyerWithdrawalDestinations=>{
  const r=row(x);
  if(typeof r.available!=="boolean")throw Error();
  const destinations=list(r.destinations,v=>{const d=row(v);return{id:id(d.id),ibanLastFour:lastFour(d.ibanLastFour)};},20);
  if((!r.available&&destinations.length!==0)||new Set(destinations.map(d=>d.id.toLowerCase())).size!==destinations.length)throw Error();
  return{available:r.available,destinations};
};
export function withdrawalInput(body:unknown,allowLegacy=false):boolean{
  const x=attempt(()=>row(body));if(!x||Object.keys(x).length!==2||!Number.isSafeInteger(x.amountRial)||Number(x.amountRial)<1)return false;
  return commerceId(x.verifiedDestinationId)||(allowLegacy&&typeof x.ibanVerificationRequestReference==="string"&&x.ibanVerificationRequestReference.trim().length>0&&x.ibanVerificationRequestReference.length<=240);
}
export function withdrawalResponseMatchesIntent(result:unknown,path:string,body:string):boolean{
  const x=attempt(()=>row(result));if(!x)return false;
  if(path==="withdrawals"){
    const input=attempt(()=>row(JSON.parse(body) as unknown));if(!input||!withdrawalInput(input,true)||input.amountRial!==x.amountRial)return false;
    return commerceId(input.verifiedDestinationId)?x.state==="FINANCE_REVIEW_PENDING"&&commerceId(x.verifiedDestinationId)&&input.verifiedDestinationId.toLowerCase()===x.verifiedDestinationId.toLowerCase():x.state==="OWNERSHIP_VERIFICATION_PENDING";
  }
  const cancel=/^withdrawals\/([^/]+)\/cancel$/.exec(path);
  return !!cancel&&commerceId(cancel[1])&&commerceId(x.id)&&x.id.toLowerCase()===cancel[1].toLowerCase()&&x.state==="CANCELLED";
}
const incident = (x:unknown):BuyerIncident=>{const r=row(x);if(!["DAMAGED_ITEM","MISSING_ITEM","EXPIRED_ITEM","COUNTERFEIT_ITEM"].includes(r.Type as string)||!["UNDER_REVIEW","REJECTED","AWAITING_RETURN","AWAITING_REPLACEMENT","RESOLVED","COLLECTED","CUSTOMER_UNAVAILABLE_VERIFIED"].includes(r.State as string))throw Error();return {id:id(r.Id),orderId:id(r.OrderId),orderItemId:id(r.OrderItemId),type:r.Type as BuyerIncident["type"],quantity:number(r.Quantity,1,999),state:r.State as BuyerIncident["state"],reportedAtUtc:time(r.ReportedAtUtc),returnDueAtUtc:r.ReturnDueAtUtc===null?null:time(r.ReturnDueAtUtc),collectedAtUtc:r.CollectedAtUtc===null?null:time(r.CollectedAtUtc),refundRial:number(r.RefundRial),...(r.ReplacementOfferedAtUtc===undefined?{}:{replacementOfferedAtUtc:r.ReplacementOfferedAtUtc===null?null:time(r.ReplacementOfferedAtUtc)}),...(r.ReplacementConfirmedAtUtc===undefined?{}:{replacementConfirmedAtUtc:r.ReplacementConfirmedAtUtc===null?null:time(r.ReplacementConfirmedAtUtc)})};};
const notification=(x:unknown):BuyerNotification=>{const r=row(x);if(typeof r.Read!=="boolean")throw Error();return{id:id(r.Id),code:text(r.Code,80),resourceId:id(r.ResourceId),createdAtUtc:time(r.CreatedAtUtc),read:r.Read};};
const ticket=(x:unknown):BuyerTicket=>{const r=row(x);if(!["OPEN","ANSWERED","RESOLVED"].includes(String(r.State)))throw Error();return{id:id(r.Id),subject:text(r.Subject,120),message:text(r.Message,2000),orderId:r.OrderId==null?null:id(r.OrderId),state:r.OutcomeSmsQueuedAtUtc!=null?"RESOLVED":r.State as BuyerTicket["state"],createdAtUtc:time(r.CreatedAtUtc),reply:r.Reply===null?null:text(r.Reply,2000)};};
export type BuyerTicketMessage={id:string;sender:"BUYER"|"SUPPORT";message:string;createdAtUtc:string|null};
export type BuyerTicketThread={ticketId:string;state:BuyerTicket["state"];items:BuyerTicketMessage[];nextCursor:string|null};
export function parseTicketThread(value:unknown,expectedId:string):BuyerTicketThread|null{
 return attempt(()=>{
  const r=row(value),ticketId=id(r.ticketId);
  if(!commerceId(expectedId)||ticketId.toLowerCase()!==expectedId.toLowerCase()||!["OPEN","ANSWERED","RESOLVED"].includes(String(r.state)))throw Error();
  const items=list(r.items,v=>{const m=row(v);if(m.sender!=="BUYER"&&m.sender!=="SUPPORT")throw Error();return{id:id(m.id),sender:m.sender,message:text(m.message,2000),createdAtUtc:m.createdAtUtc===null?null:time(m.createdAtUtc)} as BuyerTicketMessage;},20);
  if(new Set(items.map(m=>m.id.toLowerCase())).size!==items.length)throw Error();
  const nextCursor=r.nextCursor===null?null:id(r.nextCursor);
  if(nextCursor!==null&&(items.length!==20||items[items.length-1]?.id.toLowerCase()!==nextCursor.toLowerCase()))throw Error();
  return {ticketId,state:r.state as BuyerTicket["state"],items,nextCursor};
 });
}
export const ticketStateLabels={OPEN:"در انتظار پاسخ",ANSWERED:"پاسخ داده شده",RESOLVED:"رسیدگی پایان یافت"} as const;
const withdrawal=(x:unknown):BuyerWithdrawal=>{
  const r=row(x);if(!["OWNERSHIP_VERIFICATION_PENDING","FINANCE_REVIEW_PENDING","CANCELLED"].includes(String(r.State))||typeof r.SlaEscalated!=="boolean")throw Error();
  const verifiedDestinationId=r.VerifiedDestinationId==null?null:id(r.VerifiedDestinationId),ibanLastFour=r.IbanLastFour==null?null:lastFour(r.IbanLastFour);
  if((verifiedDestinationId===null)!==(ibanLastFour===null)||r.State==="FINANCE_REVIEW_PENDING"&&verifiedDestinationId===null||r.State==="OWNERSHIP_VERIFICATION_PENDING"&&verifiedDestinationId!==null)throw Error();
  const requestedAtUtc=time(r.RequestedAtUtc),dueAtUtc=time(r.DueAtUtc);
  if(verifiedDestinationId!==null&&Date.parse(time(r.OwnershipVerifiedAtUtc))>Date.parse(requestedAtUtc)||Date.parse(dueAtUtc)<Date.parse(requestedAtUtc))throw Error();
  return{id:id(r.Id),amountRial:number(r.AmountRial,1),state:r.State as BuyerWithdrawal["state"],requestedAtUtc,dueAtUtc,slaEscalated:r.SlaEscalated,verifiedDestinationId,ibanLastFour};
};
const item = (x: unknown): CartItem => { const r = row(x); return { productId: id(r.ProductId), quantity: number(r.Quantity, 1, 999) }; };
const quoteItem = (x: unknown): QuoteItem => { const r = row(x); return { offerId: id(r.OfferId), productId: id(r.ProductId), quantity: number(r.Quantity, 1, 999), unitPriceRial: number(r.UnitPriceRial, 1), offerVersion: number(r.OfferVersion, 1), ...(r.CatalogRevision!==undefined?{catalogRevision:number(r.CatalogRevision,0)}:{}) }; };
const cart = (x: unknown): BuyerCart => { const r = row(x); return { id: id(r.Id), version: number(r.Version), items: list(r.Items, item, 100) }; };
const intMaxVersion=2147483647;
const address = (x: unknown): BuyerAddress => {
  const r = row(x); if (typeof r.Latitude !== "number" || r.Latitude < -90 || r.Latitude > 90 || !Number.isFinite(r.Latitude) || typeof r.Longitude !== "number" || r.Longitude < -180 || r.Longitude > 180 || !Number.isFinite(r.Longitude)) throw Error();
  return { id: id(r.Id), cityId: id(r.CityId), text: text(r.Text), latitude: r.Latitude, longitude: r.Longitude,
    ...(r.Label===undefined?{}:{label:r.Label===null?null:text(r.Label,80)}),
    ...(r.IsDefault===undefined?{}:{isDefault:typeof r.IsDefault==="boolean"?r.IsDefault:(()=>{throw Error()})()}),
    ...(r.Version===undefined?{}:{version:number(r.Version,0,intMaxVersion)}) };
};
const credit = (x: unknown): BuyerCredit => { const r = row(x); if(r.FundKind!=null&&r.FundKind!=="SUPPORT"&&r.FundKind!=="WELFARE")throw Error(); return { id: id(r.Id), availableRial: number(r.AvailableRial), expiresAtUtc: time(r.ExpiresAtUtc), categoryIds: list(r.CategoryIds, id, 100),...(r.FundKind==="WELFARE"?{fundKind:"WELFARE" as const}:{}) }; };
const quote = (x: unknown): BuyerQuote => {
  const r = row(x); if ((r.PurchaseType !== "PERSONAL" && r.PurchaseType !== "LEGAL") || r.FulfillmentMode !== "PICKUP" || typeof r.Used !== "boolean") throw Error();
  const items = list(r.Items, quoteItem, 100); if (!items.length) throw Error();
  const total = number(r.ItemsTotalRial, 1); if (items.reduce((n, i) => n + i.unitPriceRial * i.quantity, 0) !== total) throw Error();
  return { id: id(r.Id), sellerId: id(r.SellerId), purchaseType: r.PurchaseType, fulfillmentMode: "PICKUP", items, unavailable: list(r.Unavailable, item, 100), itemsTotalRial: total, expiresAtUtc: time(r.ExpiresAtUtc), used: r.Used };
};
const order = (x: unknown): BuyerOrder => {
  const r = row(x); const states = ["PAID", "PREPARING", "READY_FOR_PICKUP", "COLLECTED", "CANCELLED"];
  if (typeof r.State !== "string" || !states.includes(r.State)) throw Error();
  const items = list(r.Items, v => { const p = row(v); return { productId: id(p.ProductId), productName: p.ProductName === null || p.ProductName === undefined ? null : text(p.ProductName, 200), quantity: number(p.Quantity, 1, 999), unitPriceRial: number(p.UnitPriceRial, 1) }; }, 100);
  if(r.CreditFundKind!=null&&r.CreditFundKind!=="SUPPORT"&&r.CreditFundKind!=="WELFARE")throw Error();
  const totalRial = number(r.TotalRial, 1), cashPaidRial = number(r.CashPaidRial), creditPaidRial = number(r.CreditPaidRial);
  if (!items.length || totalRial !== cashPaidRial + creditPaidRial || totalRial !== items.reduce((n, i) => n + i.unitPriceRial * i.quantity, 0)) throw Error();
  return { id: id(r.Id),...(r.TrackingCode==null?{}:{trackingCode:typeof r.TrackingCode==="string"&&/^[1-9][0-9]{11}$/.test(r.TrackingCode)?r.TrackingCode:(()=>{throw Error()})()}),...(r.InvoiceNumber==null?{}:{invoiceNumber:number(r.InvoiceNumber,1)}), sellerId: id(r.SellerId),fulfillmentMode:r.FulfillmentMode==="PICKUP"||r.FulfillmentMode==="DELIVERY"?r.FulfillmentMode:null, state: r.State as BuyerOrder["state"], refundState: text(r.RefundState, 30), ...(r.CancelledBy===null||r.CancelledBy===undefined?{}:{cancelledBy:r.CancelledBy==="BUYER"||r.CancelledBy==="SELLER"?r.CancelledBy:(()=>{throw Error()})()}), ...(r.CancellationReason===null||r.CancellationReason===undefined?{}:{cancellationReason:typeof r.CancellationReason==="string"&&Object.hasOwn(sellerCancellationLabels,r.CancellationReason)?r.CancellationReason:(()=>{throw Error()})()}), ...(r.DeliveryResolution===null||r.DeliveryResolution===undefined?{}:{deliveryResolution:r.DeliveryResolution==="NONDELIVERY_CONFIRMED"?"NONDELIVERY_CONFIRMED":(()=>{throw Error()})()}), version: number(r.Version, 1), totalRial, cashPaidRial, creditPaidRial,...(r.CreditFundKind==="WELFARE"?{creditFundKind:"WELFARE" as const}:{}), createdAtUtc: time(r.CreatedAtUtc), items };
};
const page = <T>(x: unknown, parse: (x: unknown) => T, expectedPage = 1): T[] => { const r = row(x); if (!Number.isInteger(expectedPage) || expectedPage < 1 || expectedPage > 10000 || r.page !== expectedPage || r.pageSize !== 20) throw Error(); return list(r.items, parse, 20); };
export function parseOffers(x: unknown, productId: string): BuyerOffer[] | null {
  return attempt(() => page(x, v => {
    const r = row(v); if (r.published !== true || r.productId !== productId) throw Error();
    const priceRial=number(r.priceRial,1),stock=number(r.stock,0,1000000);
    const hasSpecial=Object.prototype.hasOwnProperty.call(r,"hennaSpecialOffer");
    const hasRegular=Object.prototype.hasOwnProperty.call(r,"regularPriceRial");
    // Legacy public responses omit both fields. A partial or inconsistent
    // commercial pair is not evidence of an approved discounted offer.
    if(hasSpecial!==hasRegular)throw Error();
    let special:Pick<BuyerOffer,"hennaSpecialOffer"|"regularPriceRial">={};
    if(hasSpecial){
      if(typeof r.hennaSpecialOffer!=="boolean")throw Error();
      const regular=number(r.regularPriceRial,1);
      if(regular<priceRial||(r.hennaSpecialOffer&&(stock<=0||regular<=priceRial))||
        (!r.hennaSpecialOffer&&regular!==priceRial))throw Error();
      special={hennaSpecialOffer:r.hennaSpecialOffer,regularPriceRial:regular};
    }
    return {id:id(r.id),sellerId:id(r.sellerId),productId:id(r.productId),priceRial,stock,
      version:number(r.version,1),storeName:text(r.storeName,200),...special};
  }));
}
export function parseServiceListings(x: unknown, productId: string): BuyerServiceListing[] | null {
  return attempt(() => page(x, v => { const r = row(v); if (r.published !== true || r.productId !== productId) throw Error(); return { id: id(r.id), sellerId: id(r.sellerId), productId: id(r.productId), priceRial: number(r.priceRial, 1), availabilityNote: text(r.availabilityNote, 500), version: number(r.version, 1), storeName: text(r.storeName, 200) }; }));
}
function parseComparison(v:unknown):BuyerComparison{
      const r = row(v), available = list(r.available, quoteItem, 100), total = number(r.itemsTotalRial),unavailable=list(r.unavailable,item,100);
      const substitutes=list(r.substitutes,v=>{const s=row(v),originalProductId=id(s.OriginalProductId),candidate=quoteItem(s.Candidate);
        const original=unavailable.find(i=>i.productId===originalProductId);
        if(!original||candidate.productId===originalProductId||candidate.quantity!==original.quantity)throw Error();
        return{originalProductId,candidate,productName:text(s.ProductName,200),unitName:text(s.UnitName,40),packLabel:text(s.PackLabel,120)};
      },300);
      if ((!available.length)||available.reduce((n, i) => n + i.quantity * i.unitPriceRial, 0) !== total) throw Error();
      if(typeof r.pickupAvailable!=="boolean"||r.deliveryAvailable!==false)throw Error();
      const ids=[...available,...unavailable].map(i=>i.productId.toLowerCase());if(ids.length>100||new Set(ids).size!==ids.length)throw Error();
      if(r.selectionFingerprint!==undefined&&!selectionFingerprint(r.selectionFingerprint))throw Error();
      return { sellerId: id(r.sellerId), storeName: text(r.storeName, 200),distanceMeters:number(r.distanceMeters,0,4999),pickupAvailable:r.pickupAvailable,deliveryAvailable:false, substitutes,available, unavailable, itemsTotalRial: total,...(r.selectionFingerprint!==undefined?{selectionFingerprint:r.selectionFingerprint}:{}) };
}
export function parseCommerce(path: string, method: "GET" | "POST", x: unknown, expectedPage = 1): unknown | null {
  return attempt(() => {
    if(path==="profile")return method==="GET"?parseBuyerProfile(x):parseBuyerProfileSaved(x);
    if(path==="company"&&method==="POST")return parseBuyerProfileSaved(x);
    if(path==="company-invoices"&&method==="GET")return parseBuyerInvoices(x,expectedPage);
    if(method==="GET"&&/^orders\/[^/]+\/invoice$/.test(path))return parsePurchaseInvoice(x,path.split("/")[1]);
    if (/^orders\/[^/]+\/tracking$/.test(path)&&method==="GET")return parseBuyerTracking(x);
    if (/^incident-order\//.test(path)) {const r=row(x),parsed=order(x);return {...parsed,receivedAtUtc:r.ReceivedAtUtc===null?null:time(r.ReceivedAtUtc),incidentItems:list(r.Items,v=>{const p=row(v);return{id:id(p.Id),productId:id(p.ProductId),productName:p.ProductName===null||p.ProductName===undefined?null:text(p.ProductName,200),quantity:number(p.Quantity,1,999),refundedQuantity:number(p.RefundedQuantity,0,number(p.Quantity,1,999))};},100)};}
    if (path === "incidents") return page(x,incident,expectedPage);
    if (path === "notifications")
      return page(x,notification,expectedPage);
    if (path === "tickets")
      return method === "GET" ? page(x,ticket,expectedPage) : ticket(x);
    if (/^tickets\/[^/]+\/messages$/.test(path)) {
      if(method==="GET")return parseTicketThread(x,path.split("/")[1]);
      const t=ticket(x);if(t.id.toLowerCase()!==path.split("/")[1].toLowerCase())throw Error();return t;
    }
    if (/^notifications\/[^/]+\/read$/.test(path)) return notification(x);
    if (/^orders\/[^/]+\/incidents$/.test(path)||/^item-returns\/[^/]+\/confirm-collection$/.test(path)) return incident(x);
    if (path === "evidence") {const r=row(x);if(typeof r.sha256!=="string"||!/^[0-9a-f]{64}$/i.test(r.sha256)||!["image/png","image/jpeg","image/webp"].includes(r.contentType as string))throw Error();return{evidenceId:id(r.evidenceId),sha256:r.sha256,contentType:r.contentType,size:number(r.size,12,40000)};}
    if (/^evidence\/[^/]+\/discard$/.test(path)) {const r=row(x);if(r.deleted!==true)throw Error();return{evidenceId:id(r.evidenceId),deleted:true};}
    if (path === "cart") {
      const carts = page(x, cart); if (carts.length > 1) throw Error(); return carts[0] ?? { id: null, version: 0, items: [] };
    }
    if (path === "cart-items"||path==="substitution") return cart(x);
    if (path === "comparison") {const comparisons=list(x,parseComparison,3);if(new Set(comparisons.map(c=>c.sellerId.toLowerCase())).size!==comparisons.length)throw Error();return comparisons;}
    if (path === "select-store" && method === "POST") {const r=row(x),c=cart(r.cart),comparison=parseComparison(r.comparison);if(!selectionFingerprint(r.acceptedFingerprint)||!comparison.selectionFingerprint||comparison.unavailable.length||!comparison.pickupAvailable||itemListKey(c.items)!==itemListKey(comparison.available))throw Error();return {cart:c,comparison,acceptedFingerprint:r.acceptedFingerprint};}
    if (path === "addresses") return method === "GET" ? page(x, address, expectedPage) : address(x);
    if(method==="POST"&&(path==="address-default"||path==="address-remove"))return address(x);
    if (path === "credits") return page(x, credit);
    if (path === "wallet") { const wallets = page(x, v => number(row(v).BalanceRial)); if (wallets.length > 1) throw Error(); return { balanceRial: wallets[0] ?? 0 }; }
    if (path === "withdrawal-destinations" && method === "GET") return withdrawalDestinations(x);
    if (path === "withdrawals")
      return method === "GET" ? page(x,withdrawal,expectedPage) : withdrawal(x);
    if (/^withdrawals\/[^/]+\/cancel$/.test(path)) return withdrawal(x);
    if (path === "quotes") return quote(x);
    if (path === "orders") return method === "GET" ? page(x, order, expectedPage) : order(x);
    if(/^orders\/[^/]+\/shipping$/.test(path)&&method==="GET"){const r=row(x),state=text(r.shippingState,40),orderState=text(r.orderState,40);if(!Object.hasOwn(shippingLabels,state)||!["PAID","PREPARING","READY_FOR_PICKUP","COLLECTED","CANCELLED","UNKNOWN"].includes(orderState))throw Error();return{id:id(r.orderId),orderState,shippingState:state};}
    if (/^orders\//.test(path)) return order(x);
    throw Error();
  });
}
/** Exact internal-allocation preview. Actual balance, eligible lines and provider confirmations are checked again by the server. */
export function buyerPaymentSplit(total:number,eligibleCredit:number,walletBalance:number,requestedCredit:number|null,requestedWallet:number|null){
 if(![total,eligibleCredit,walletBalance].every(n=>Number.isSafeInteger(n)&&n>=0))return {credit:0,cash:0,gateway:total,valid:false};
 const credit=requestedCredit??Math.min(eligibleCredit,total);
 const validCredit=Number.isSafeInteger(credit)&&credit>=0&&credit<=Math.min(eligibleCredit,total);
 if(!validCredit)return {credit:0,cash:0,gateway:total,valid:false};
 const remaining=total-credit,cash=requestedWallet??Math.min(walletBalance,remaining);
 if(!Number.isSafeInteger(cash)||cash<0||cash>Math.min(walletBalance,remaining))return {credit,cash:0,gateway:remaining,valid:false};
 return {credit,cash,gateway:remaining-cash,valid:true};
}
/** Web and native use one checkout policy; the server remains the final authority. */
export function buyerCheckoutPolicy(input:{
 quote:BuyerQuote|null; purchaseType:"PERSONAL"|"LEGAL";credits:readonly BuyerCredit[];
 products:Readonly<Record<string,{categoryId:string}>>;balanceRial:number;
 creditId:string;requestedCredit:number|null;requestedWallet:number|null;
 disposition:string;confirmed:boolean;now:number;quoteReviewRequired?:boolean;quoteReviewConfirmed?:boolean;
}){
 const {quote:q,purchaseType,credits,products,balanceRial,creditId,requestedCredit,requestedWallet,disposition,confirmed,now}=input;
 const eligible=purchaseType==="PERSONAL"&&q?credits.filter(c=>c.availableRial>0&&Date.parse(c.expiresAtUtc)>now&&q.items.some(i=>products[i.productId]&&c.categoryIds.includes(products[i.productId].categoryId))):[];
 const selected=eligible.find(c=>c.id===creditId);
 const creditLimit=q&&selected?Math.min(selected.availableRial,q.items.reduce((n,i)=>n+(products[i.productId]&&selected.categoryIds.includes(products[i.productId].categoryId)?i.quantity*i.unitPriceRial:0),0)):0;
 const split=buyerPaymentSplit(q?.itemsTotalRial??0,creditLimit,balanceRial,requestedCredit,requestedWallet);
 const canPlace=!!q&&q.purchaseType===purchaseType&&!q.used&&Date.parse(q.expiresAtUtc)>now&&split.valid&&split.gateway===0&&["KEEP","REMOVE"].includes(disposition)&&(!q.unavailable.length||confirmed)&&(!creditId||!!selected)&&(!input.quoteReviewRequired||input.quoteReviewConfirmed===true);
 return {...split,credits:eligible,creditLimit,canPlace,selectedCredit:selected};
}
export function buyerAddressPoint(latitude:string,longitude:string){
 if(!latitude.trim()||!longitude.trim())return null;
 const lat=Number(latitude),lon=Number(longitude);
 return Number.isFinite(lat)&&Math.abs(lat)<=90&&Number.isFinite(lon)&&Math.abs(lon)<=180?{latitude:lat,longitude:lon}:null;
}
export function checkoutMoney(rialAmount:number){
 const isExactToman=rialAmount%10===0;
 return new Intl.NumberFormat("fa-IR").format(isExactToman?rialAmount/10:rialAmount)+(isExactToman?" تومان":" ریال");
}
export const commerceMessages: Record<string, string> = {
  TICKET_ALREADY_OPEN:"برای همین موضوع تیکت بازی دارید؛ گفتگو را در همان تیکت ادامه دهید.",
  TICKET_OUTCOME_ALREADY_RECORDED:"رسیدگی به این تیکت پایان یافته است.",
  TICKET_THREAD_CHANGED:"گفتگو تغییر کرده است؛ دوباره آن را دریافت کنید.",
  INVOICE_ISSUER_UNCONFIGURED:"نام حقوقی صادرکننده فاکتور هنوز ثبت نشده است.",
  INVOICE_STAMP_INVALID:"تصویر مهر شرکت معتبر نیست.",
  INVOICE_DATA_UNAVAILABLE:"اطلاعات لازم برای صدور فاکتور تکمیل نشده است.",
  BUYER_NAME_REQUIRED:"ابتدا نام و نام خانوادگی را در اطلاعات حساب ثبت کنید.",
  BUYER_COMPANY_REQUIRED:"ابتدا مشخصات شرکت را در اطلاعات حساب ثبت کنید.",
  SUPPORT_IDENTITY_REQUIRED:"استفاده از اعتبار حمایتی پس از تأیید کد ملی از طریق سازمان امکان‌پذیر است.",
  WELFARE_MEMBERSHIP_REQUIRED:"اعتبار رفاهی فقط با عضویت تأییدشده سازمان قابل استفاده است.",
  CHECKOUT_ACCOUNT_REQUIRED:"حساب درخواست قبلی تأیید نشد؛ برای ادامه با همان حساب وارد شوید.",
  CHECKOUT_ACCOUNT_CHANGED:"درخواست قبلی متعلق به حساب دیگری است؛ هیچ مبلغی از این حساب کسر نشد.",
  PAYMENT_SPLIT_INVALID:"مبلغ انتخابی با اعتبار، موجودی یا مانده سفارش همخوانی ندارد.",
  DISCOUNT_UNAVAILABLE:"کد تخفیف قابل تأیید نیست.",
  KALABARG_UNAVAILABLE:"پرداخت کالابرگ هنوز فعال نیست.",
  BNPL_UNAVAILABLE:"پرداخت اعتباری هنوز فعال نیست.",
  COMPARISON_CHANGED:"قیمت، موجودی یا وضعیت فروشگاه تغییر کرده است؛ دوباره فروشگاه را انتخاب کنید.",
  DELIVERY_ETA_UNAVAILABLE:"زمان تحویل هنوز از مونو تأیید نشده است.",
  SUBSTITUTE_CHANGED: "قیمت، موجودی یا پیشنهاد جایگزین تغییر کرده؛ دوباره مقایسه کنید.",
  CART_VERSION_CHANGED: "سبد در صفحه دیگری تغییر کرده است؛ سبد را دوباره دریافت کنید.",
  PRODUCT_NOT_PUBLISHED: "این کالا دیگر برای خرید منتشر نشده است.",
  CART_EMPTY: "سبد خرید خالی است؛ دوباره سبد را بررسی کنید.",
  NO_AVAILABLE_ITEMS: "هیچ قلمی از سبد در فروشگاه موجود نیست؛ جایگزین یا فروشگاه دیگری را بررسی کنید.",
  CATEGORY_NOT_PUBLISHED: "این گروه کالا دیگر در دسترس نیست؛ پیش‌فاکتور تازه بگیرید.",
  ADDRESS_VERSION_CHANGED:"نشانی تغییر کرده است. اطلاعات تازه را دریافت کنید.",
  SELLER_NOT_ACCEPTING_ORDERS: "این فروشگاه موقتاً سفارش جدید نمی‌پذیرد. فروشگاه دیگری را انتخاب کنید.",
  BUYER_PURCHASE_TEMPORARILY_RESTRICTED: "امکان ثبت خرید جدید موقتاً محدود است. برای پیگیری سفارش‌های قبلی یا رفع محدودیت از پشتیبانی استفاده کنید.",
  QUOTE_CHANGED: "قیمت، موجودی یا وضعیت فروشگاه تغییر کرده است؛ پیش‌فاکتور تازه بگیرید.",
  QUOTE_EXPIRED_OR_USED: "این پیش‌فاکتور منقضی شده یا قبلاً استفاده شده است.",
  PAYMENT_REQUIRED_PROVIDER_UNCONFIGURED: "موجودی قابل استفاده کافی نیست. پرداخت از درگاه هنوز فعال نشده است.",
  CREDIT_NOT_ELIGIBLE: "این اعتبار برای نوع خرید، دسته کالاها یا تاریخ فعلی قابل استفاده نیست.",
  PICKUP_COVERAGE_UNAVAILABLE: "دریافت حضوری این فروشگاه برای نشانی شما فعال نیست یا فروشگاه خارج از محدوده پنج کیلومتری است.",
  PARTIAL_BASKET_CONFIRMATION_REQUIRED: "خرید اقلام موجود را با بررسی اقلام ناموجود تأیید کنید.",
  DELIVERY_CANCELLATION_UNVERIFIED:"لغو ارسال و بازگشت وجه هنوز تأیید نشده؛ از پشتیبانی پیگیری کنید.",
  CANCELLATION_CONFIRMATION_REQUIRED: "لطفاً مبلغ بازگشت وجه و لغو سفارش را تأیید کنید.",
  CANCELLATION_REFUND_CHANGED: "مبلغ بازپرداخت تغییر کرده است؛ دوباره بررسی و تأیید کنید.",
  CANCELLATION_FUNDING_UNVERIFIED: "بازگشت وجه این سفارش نیاز به بررسی پشتیبانی دارد.",
  CANCEL_CUTOFF_PASSED: "پس از دریافت سفارش، لغو مستقیم امکان‌پذیر نیست.",
  ORDER_VERSION_CHANGED: "وضعیت سفارش تغییر کرده است؛ دوباره دریافت کنید.",
  INCIDENT_WINDOW_EXPIRED: "مهلت یک‌ساعته گزارش مشکل پس از دریافت سفارش تمام شده است.",
  EVIDENCE_IN_USE: "این مدرک به یک گزارش ثبت‌شده متصل است و حذف نمی‌شود.",
  INCIDENT_QUANTITY_EXCEEDED: "تعداد گزارش از مقدار قابل بررسی بیشتر است؛ وضعیت تازه را دریافت کنید.",
  RETURN_STATE_INVALID: "این مرجوعی اکنون قابل تأیید نیست؛ وضعیت تازه را دریافت کنید.",
  ORDER_TRANSITION_INVALID: "این تغییر در وضعیت فعلی سفارش ممکن نیست.",
  WALLET_FUNDS_INSUFFICIENT: "موجودی کیف پول برای این برداشت کافی نیست.",
  IBAN_OWNERSHIP_UNAVAILABLE: "امکان تأیید مالکیت شبا فعلاً در دسترس نیست؛ مبلغی از کیف پول کسر نشد.",
  IBAN_OWNERSHIP_NOT_VERIFIED: "مالکیت شبای انتخاب‌شده تأیید نشده است؛ مبلغی از کیف پول کسر نشد.",
  WITHDRAWAL_STATE_INVALID: "این درخواست برداشت دیگر قابل لغو نیست.",
  COMMAND_RATE_LIMITED: "تعداد درخواست‌ها زیاد است؛ کمی بعد تلاش کنید.",
};
export class BuyerCommerceError extends Error { status: number; code: string; constructor(status: number, code = "") { super((Object.prototype.hasOwnProperty.call(commerceMessages, code) ? commerceMessages[code] : undefined) ?? (status === 401 ? "برای ادامه وارد حساب خود شوید." : status === 403 ? "اجازه این عملیات را ندارید." : status === 404 ? "اطلاعات موردنظر پیدا نشد." : status === 400 ? "اطلاعات واردشده معتبر نیست." : "پاسخ سرور تأیید نشد؛ دوباره تلاش کنید.")); this.status = status; this.code = code; } }
// Rate limiting does not resolve an earlier ambiguous checkout command.
export const checkoutRetryableStatus = (status: number) => status === 503 || status === 429;
export const checkoutThrottleMessage = "درخواست‌ها موقتاً محدود شده‌اند. کمی صبر کنید و نتیجه همان درخواست را بررسی کنید.";
