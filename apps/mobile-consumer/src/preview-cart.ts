/** Offline design-preview state only; shares the web review's isolated fixture
 * prices, ranking, and exact same-seller selection rules. Never commerce DTO/API. */
import {LANDING_CART_PRODUCTS,landingPreviewAmount,type LandingPreviewCartItem} from "../../web-marketplace/lib/landing-preview-products.ts";
import {allocateReviewCheckout} from "../../web-marketplace/lib/review-checkout-local.ts";
import {sortedPreviewSellerOffers,selectedPreviewSellerCart,proposedPreviewSellerReplacement,type PreviewSellerSort} from "../../web-marketplace/lib/landing-preview-seller-offers.ts";
export type PreviewProductKey="tea"|"oil"|"rice"|"yogurt"|"cheese"|"honey"|"eggs"|"walnut"|"alternative-yogurt"|"alternative-rice"|"alternative-honey"|"alternative-eggs"|"alternative-walnut";
export const previewPrices=Object.freeze(Object.fromEntries(LANDING_CART_PRODUCTS.map(p=>[p.id,landingPreviewAmount(p.price)]))) as Readonly<Record<PreviewProductKey,number>>;
export type PreviewCart = Partial<Record<PreviewProductKey, number>>;
export function changePreviewQuantity(cart: PreviewCart, key: PreviewProductKey, delta: number): PreviewCart {
  if (!Object.prototype.hasOwnProperty.call(previewPrices,key) || !Number.isInteger(delta)) return cart;
  const current = cart[key] ?? 0;
  const next = Math.max(0, Math.min(99,current + delta));
  if (next === current) return cart;
  const result = {...cart};
  if (next === 0) delete result[key]; else result[key] = next;
  return result;
}
export function previewCartItems(cart:PreviewCart):LandingPreviewCartItem[]{
 return (Object.keys(previewPrices) as PreviewProductKey[]).flatMap(productId=>{const quantity=cart[productId];return typeof quantity==="number"&&Number.isInteger(quantity)&&quantity>=1&&quantity<=99?[{productId,quantity}]:[];});
}
export function previewCartFromItems(items:LandingPreviewCartItem[]):PreviewCart {
 let cart:PreviewCart={};for(const item of items)if(Number.isInteger(item.quantity)&&item.quantity>=1&&item.quantity<=99)cart=changePreviewQuantity(cart,item.productId as PreviewProductKey,item.quantity);return cart;
}
export function previewCartCount(cart: PreviewCart): number {
  return previewCartItems(cart).reduce((sum,item)=>sum+item.quantity,0);
}
export function previewCartTotal(cart: PreviewCart): number {
  return previewCartItems(cart).reduce((sum,item)=>sum+item.quantity*previewPrices[item.productId as PreviewProductKey],0);
}
export function nativePreviewSellerOffers(cart:PreviewCart,sort:PreviewSellerSort,drafts:Record<string,PreviewCart>={}){
 return sortedPreviewSellerOffers(previewCartItems(cart),sort,Object.fromEntries(Object.entries(drafts).map(([id,draft])=>[id,previewCartItems(draft)])));
}
export function nativePreviewReplacement(sellerId:string,draft:PreviewCart,originalId:string,candidateId:string,quantity:number):PreviewCart|null{
 const next=proposedPreviewSellerReplacement(sellerId,previewCartItems(draft),originalId,candidateId,quantity);return next?previewCartFromItems(next):null;
}
export function nativePreviewSelectSeller(sellerId:string,cart:PreviewCart,draft:PreviewCart=cart):PreviewCart|null{
 const next=selectedPreviewSellerCart(sellerId,previewCartItems(cart),previewCartItems(draft));return next?previewCartFromItems(next):null;
}

export type PreviewDelivery="pickup"|"courier";
export function nativePreviewCheckout(cart:PreviewCart,delivery:PreviewDelivery,hasAddress:boolean){
 const subtotal=previewCartTotal(cart),advertisedDiscount=previewCartItems(cart).reduce((sum,item)=>{const product=LANDING_CART_PRODUCTS.find(p=>p.id===item.productId);return sum+item.quantity*Math.max(0,product?.oldPrice?landingPreviewAmount(product.oldPrice)-landingPreviewAmount(product.price):0);},0);
 const disabled={available:null,selected:false};
 return {...allocateReviewCheckout({gross:subtotal+advertisedDiscount,advertisedDiscount,verifiedCoupon:0,deliveryFee:delivery==="courier"&&hasAddress?25000:0,kalabarg:disabled,support:disabled,wallet:disabled,bnpl:disabled}),canSubmit:previewCartCount(cart)>0&&(delivery==="pickup"||hasAddress)};
}
