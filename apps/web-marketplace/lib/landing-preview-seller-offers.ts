// Only local, illustrative seller inventory and delivery estimates.
// This never calls live providers or creates a real order/quote.
import {
  LANDING_PREVIEW_PRODUCTS, LANDING_CART_PRODUCTS, LANDING_PREVIEW_ALTERNATIVES,
  landingPreviewAmount, readLandingPreviewCart, saveLandingPreviewCart,
  type LandingPreviewCartItem,
} from "./landing-preview-products.ts";

export const previewSellerKey="henna:figma-preview-selected-seller:v1";
export const previewSellers = [
  {id:"store-3",name:"فروشگاه نمونه ۳",distance:2.4,deliveryMinutes:35,
    stock:new Set(["cheese","oil","tea",...LANDING_PREVIEW_ALTERNATIVES.map(p=>p.id)])},
  {id:"store-1",name:"فروشگاه نمونه ۱",distance:1.2,deliveryMinutes:25,
    stock:new Set(LANDING_PREVIEW_PRODUCTS.map(p=>p.id))},
  {id:"store-2",name:"فروشگاه نمونه ۲",distance:0.8,deliveryMinutes:20,
    stock:new Set(LANDING_PREVIEW_PRODUCTS.map(p=>p.id))},
] as const;
export type PreviewSellerId=typeof previewSellers[number]["id"];
export type PreviewSellerSort="price"|"complete"|"distance"|"delivery";

export function previewSellerOffer(sellerId:string,items:LandingPreviewCartItem[]) {
  const seller=previewSellers.find(s=>s.id===sellerId);
  if(!seller)return null;
  const available=items.filter(i=>seller.stock.has(i.productId));
  const missing=items.filter(i=>!seller.stock.has(i.productId));
  const alternatives=missing.map(item=>{
    const candidateId=item.productId.startsWith("alternative-")
      ? item.productId.slice("alternative-".length) : "alternative-"+item.productId;
    const candidate=LANDING_CART_PRODUCTS.find(p=>p.id===candidateId&&seller.stock.has(p.id));
    return {item,candidate};
  });
  const count=available.reduce((sum,i)=>sum+i.quantity,0);
  const price=available.reduce((sum,i)=>sum+i.quantity*landingPreviewAmount(LANDING_CART_PRODUCTS.find(p=>p.id===i.productId)?.price??"0"),0);
  return {...seller,count,available,missing,alternatives,price,complete:missing.length===0};
}
export type PreviewSellerOffer=NonNullable<ReturnType<typeof previewSellerOffer>>;

/** Rank every eligible seller before limiting results. A partial basket's total
 * is not the price of the reference basket, so price sorting only compares
 * like-for-like coverage. The original requested items determine eligibility,
 * never a seller-specific draft replacement. */
const coverageKey=(o:PreviewSellerOffer)=>o.available.map(i=>i.productId+":"+i.quantity).sort().join("|");
export function rankPreviewSellerOffers(rows:readonly PreviewSellerOffer[],sort:PreviewSellerSort){
  return [...rows].sort((a,b)=>{
    const complete=Number(b.complete)-Number(a.complete);
    if(complete)return complete;
    if(sort==="distance")return a.distance-b.distance||b.count-a.count||a.id.localeCompare(b.id);
    if(sort==="delivery")return a.deliveryMinutes-b.deliveryMinutes||b.count-a.count||a.distance-b.distance||a.id.localeCompare(b.id);
    const count=b.count-a.count;
    if(count)return count;
    const coverage=coverageKey(a).localeCompare(coverageKey(b));
    return (sort==="price"?coverage||a.price-b.price:0)||a.distance-b.distance||a.id.localeCompare(b.id);
  }).slice(0,3);
}
export function eligiblePreviewSellerOffers(items:LandingPreviewCartItem[],drafts:Record<string,LandingPreviewCartItem[]>={}){
  return previewSellers.filter(s=>items.length>0&&previewSellerOffer(s.id,items)!.available.length>0)
    .map(s=>previewSellerOffer(s.id,drafts[s.id]??items)!);
}
export function sortedPreviewSellerOffers(items:LandingPreviewCartItem[],sort:PreviewSellerSort,drafts:Record<string,LandingPreviewCartItem[]>={}){
  return rankPreviewSellerOffers(eligiblePreviewSellerOffers(items,drafts),sort);
}
/** Selection itself is the buyer's acceptance of that seller's currently
 * available items. Never mutate the reference cart before selection. */
export function selectedPreviewSellerCart(sellerId:string,original:LandingPreviewCartItem[],draft:LandingPreviewCartItem[]=original):LandingPreviewCartItem[]|null{
  const originalOffer=previewSellerOffer(sellerId,original);
  if(!originalOffer?.available.length)return null;
  const current=previewSellerOffer(sellerId,draft);
  return current&&current.available.length?current.available.map(i=>({...i})):null;
}

// The action rechecks the currently stored cart and that the replacement is
// offered by this exact seller for this exact missing product. No silent swap.
export function proposedPreviewSellerReplacement(sellerId:string,current:LandingPreviewCartItem[],originalId:string,candidateId:string,expectedQuantity:number):LandingPreviewCartItem[]|null{
  const proposal=previewSellerOffer(sellerId,current)?.alternatives.find(
    a=>a.item.productId===originalId&&a.item.quantity===expectedQuantity&&a.candidate?.id===candidateId);
  if(!proposal)return null;
  const existing=current.find(i=>i.productId===candidateId);
  if((existing?.quantity??0)+expectedQuantity>99)return null;
  const next=current.filter(i=>i.productId!==originalId).map(i=>({...i}));
  const match=next.find(i=>i.productId===candidateId);
  if(match)match.quantity+=expectedQuantity;
  else next.push({productId:candidateId,quantity:expectedQuantity});
  return next;
}
export function replacePreviewSellerItem(sellerId:string,originalId:string,candidateId:string,expectedQuantity:number){const next=proposedPreviewSellerReplacement(sellerId,readLandingPreviewCart(),originalId,candidateId,expectedQuantity);return next!==null&&saveLandingPreviewCart(next);}

