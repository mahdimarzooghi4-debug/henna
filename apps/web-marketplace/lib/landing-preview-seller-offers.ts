// Only local, illustrative seller inventory and delivery estimates.
// This never calls live providers or creates a real order/quote.
import {
  LANDING_PREVIEW_PRODUCTS, LANDING_CART_PRODUCTS, LANDING_PREVIEW_ALTERNATIVES,
  landingPreviewAmount, readLandingPreviewCart, saveLandingPreviewCart,
  type LandingPreviewCartItem,
} from "./landing-preview-products";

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
export function sortedPreviewSellerOffers(items:LandingPreviewCartItem[],sort:PreviewSellerSort,drafts:Record<string,LandingPreviewCartItem[]>={}){
  const rows=previewSellers.map(s=>previewSellerOffer(s.id,drafts[s.id]??items)!);
  return rows.sort((a,b)=>Number(b.complete)-Number(a.complete)||
    (sort==="price"?a.price-b.price:sort==="distance"?a.distance-b.distance:
      sort==="delivery"?a.deliveryMinutes-b.deliveryMinutes:b.count-a.count)||
    b.count-a.count||a.distance-b.distance||a.id.localeCompare(b.id));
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

