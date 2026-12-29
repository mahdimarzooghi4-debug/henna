import test from "node:test";
import assert from "node:assert/strict";
import {localCatalogQuery,localCatalogQueryFromParams,parseLocalCatalog,localPriceRial} from "../packages/buyer-commerce/local-catalog.ts";
const addressId="b4d7bda0-6a65-47c0-aaaf-8a01c89c121f",categoryId="7b3b0f3f-7c14-4499-9f52-33ca21b44674",id="fea4c8f2-4c06-4bc8-bda6-73bf5e80febc";
test("local query needs address, explicit safe price range, no discount/unknown parameters",()=>{
 const q={addressId,categoryId,minRial:100,maxRial:500,inStock:true,sort:"cheapest",page:1};
 assert.deepEqual(localCatalogQueryFromParams(new URLSearchParams(localCatalogQuery(q))),{...q,search:undefined});
 assert.equal(localCatalogQuery({...q,addressId:""}),null);
 assert.equal(localCatalogQuery({...q,minRial:501}),null);
 assert.equal(localCatalogQueryFromParams(new URLSearchParams("addressId="+addressId+"&discounted=true")),null);
 assert.equal(localCatalogQueryFromParams(new URLSearchParams("addressId="+addressId+"&page=1&page=2")),null);
 assert.equal(localPriceRial("۲۵٬۰۰۰"),250000);
 assert.equal(localPriceRial(""),undefined);
 assert.equal(localPriceRial("12.5"),null);
});
test("local results fail closed on wrong address, page, stock, price, category, false discount or image",()=>{
 const q={addressId,categoryId,minRial:100,maxRial:500,inStock:true,page:1};
 const row={id,categoryId,name:"شیر",kind:"GOOD",description:null,imageUrl:null,priceRial:150,inStock:true};
 const raw={addressId,page:1,pageSize:20,total:1,discountAvailable:false,items:[row]};
 assert.deepEqual(parseLocalCatalog(raw,q),raw);
 for(const wrong of [{...raw,addressId:id},{...raw,page:2},{...raw,discountAvailable:true},{...raw,items:[{...row,priceRial:501}]},{...raw,items:[{...row,inStock:false}]},{...raw,items:[{...row,categoryId:id}]},{...raw,items:[{...row,imageUrl:"https://other.invalid/image"}]}]){
  assert.equal(parseLocalCatalog(wrong,q),null);
 }
});
