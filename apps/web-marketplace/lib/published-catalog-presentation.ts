import { findLandingBuyerCategory, type BuyerCategory } from "./buyer-catalog.ts";
import { LANDING_CATEGORIES } from "./landing-category-pages.ts";

/** Illustrations are navigation art, not catalog product images. Attach them
 * only after the published taxonomy has uniquely confirmed the category. */
export function publishedCategoryVisuals(categories: BuyerCategory[]) {
  const seen=new Set<string>(), rows: {category:BuyerCategory;image:string|null}[]=[];
  for(const art of [...LANDING_CATEGORIES].reverse()){
    const category=findLandingBuyerCategory(categories, art.label);
    if(category&&!seen.has(category.id)){
      rows.push({category,image:art.image});
      seen.add(category.id);
    }
  }
  for(const category of categories)if(!seen.has(category.id)){
    rows.push({category,image:null});
    seen.add(category.id);
  }
  return rows;
}

/** Prices come from location-qualified catalog only. Preserve exact rials
 * when not a whole toman; never silently round an amount down. */
export function publishedPriceLabel(rial: number): string {
  const format=new Intl.NumberFormat("fa-IR",{maximumFractionDigits:0});
  return rial%10===0?format.format(rial/10)+" تومان":format.format(rial)+" ریال";
}

/** Positive evidence only: the existing anonymous offer route returns the
 * validated first page for this product, not a location-qualified price.
 * A missing flag, malformed row or empty page never proves ineligibility. */
export function hasPublishedHennaOffer(raw:unknown,productId:string):boolean {
  if(!Array.isArray(raw)||raw.length>20)return false;
  return raw.some(item=>{
    if(!item||typeof item!=="object")return false;
    const r=item as Record<string,unknown>;
    return r.productId===productId&&r.hennaSpecialOffer===true&&
      typeof r.stock==="number"&&Number.isSafeInteger(r.stock)&&r.stock>0&&r.stock<=1000000&&
      typeof r.priceRial==="number"&&Number.isSafeInteger(r.priceRial)&&r.priceRial>0&&
      typeof r.regularPriceRial==="number"&&Number.isSafeInteger(r.regularPriceRial)&&r.regularPriceRial>r.priceRial;
  });
}
