import assert from "node:assert/strict";
import { parseOffers } from "../packages/buyer-commerce/contracts.ts";
import { publishedCategoryVisuals, publishedPriceLabel, hasPublishedHennaOffer } from "../apps/web-marketplace/lib/published-catalog-presentation.ts";

const category=(n,name,slug)=>({id:`11111111-1111-4111-8111-${String(n).padStart(12,"0")}`,name,slug});
const dairy=category(1,"لبنیات و تخم‌مرغ","dairy"),drinks=category(2,"نوشیدنی‌ها","drinks"),other=category(3,"ابزار خانگی","tools");
const actual=publishedCategoryVisuals([other,drinks,dairy]);
assert.deepEqual(actual.map(v=>v.category.id),[dairy.id,drinks.id,other.id]);
assert.match(actual[0].image,/category-dairy/);
assert.match(actual[1].image,/category-drinks/);
assert.equal(actual[2].image,null);
assert.deepEqual(publishedCategoryVisuals([]),[]);
assert.equal(publishedCategoryVisuals([dairy,category(4,"لبنیات و تخم مرغ","another")]).every(row=>row.image===null),true);
assert.equal(publishedPriceLabel(485000),"۴۸٬۵۰۰ تومان");
assert.equal(publishedPriceLabel(485001),"۴۸۵٬۰۰۱ ریال");
const p="11111111-1111-4111-8111-111111111111";
const offer={productId:p,stock:1,priceRial:850000,regularPriceRial:900000,hennaSpecialOffer:true};
assert.equal(hasPublishedHennaOffer([offer],p),true);
for(const changed of [
 {...offer,stock:0},{...offer,stock:null},{...offer,stock:1.1},{...offer,productId:"other"},
 {...offer,hennaSpecialOffer:false},{...offer,hennaSpecialOffer:"true"},{...offer,regularPriceRial:850000},
 {...offer,regularPriceRial:1},{...offer,priceRial:0},{...offer,priceRial:NaN},
 {productId:p,stock:1,priceRial:850000},{...offer,regularPriceRial:undefined}
]){
 assert.equal(hasPublishedHennaOffer([changed],p),false,JSON.stringify(changed));
}
assert.equal(hasPublishedHennaOffer(Array(21).fill(offer),p),false);
assert.equal(hasPublishedHennaOffer([],p),false);
assert.equal(hasPublishedHennaOffer({items:[offer]},p),false);
const row={id:"11111111-1111-4111-8111-111111111112",sellerId:"11111111-1111-4111-8111-111111111113",
 productId:p,published:true,priceRial:850000,stock:1,version:2,storeName:"فروشگاه"};
const page=(item)=>({page:1,pageSize:20,items:[item]});
const legacy=parseOffers(page(row),p);
assert.ok(legacy);assert.equal("hennaSpecialOffer" in legacy[0],false);assert.equal("regularPriceRial" in legacy[0],false);
const approved=parseOffers(page({...row,hennaSpecialOffer:true,regularPriceRial:900000}),p);
assert.equal(approved[0].hennaSpecialOffer,true);assert.equal(approved[0].priceRial,850000);
assert.equal(approved[0].regularPriceRial,900000);assert.equal(hasPublishedHennaOffer(approved,p),true);
assert.equal(parseOffers(page({...row,hennaSpecialOffer:false,regularPriceRial:850000}),p)[0].hennaSpecialOffer,false);
for(const malformed of [
 {...row,hennaSpecialOffer:true}, {...row,regularPriceRial:900000},
 {...row,hennaSpecialOffer:"true",regularPriceRial:900000},
 {...row,hennaSpecialOffer:true,regularPriceRial:850000},
 {...row,hennaSpecialOffer:true,regularPriceRial:850001,stock:0},
 {...row,hennaSpecialOffer:false,regularPriceRial:900000},
 {...row,hennaSpecialOffer:true,regularPriceRial:849999},
 {...row,hennaSpecialOffer:true,regularPriceRial:850000.1},
 {...row,hennaSpecialOffer:true,regularPriceRial:null},
 {...row,hennaSpecialOffer:true,regularPriceRial:900000,productId:"other"},
 {...row,hennaSpecialOffer:true,regularPriceRial:900000,published:false}
]) assert.equal(parseOffers(page(malformed),p),null,JSON.stringify(malformed));
console.log("Published catalog category art, exact price, legacy/approved/malformed offer projection and strictly positive evidence passed.");
