"use client";
import {readAllBuyerAddresses,addressTitle} from "../../../packages/buyer-commerce/saved-addresses.ts";
import {useEffect,useState} from "react";
import Link from "next/link";
import {buyerGet,resolveBuyerAccount,type BuyerAddress} from "../lib/buyer-commerce";
import {CatalogProductImage} from "./catalog-product-image";

import {localCatalogQuery,localPriceRial,type LocalCatalogPage,type LocalCatalogQuery} from "../../../packages/buyer-commerce/local-catalog.ts";
import styles from "./buyer-marketplace.module.css";
import catalogStyles from "./review-catalog.module.css";
import { publishedPriceLabel } from "../lib/published-catalog-presentation";

export function BuyerLocalCatalog({categoryId,search,onClose,initialSort="name"}:{categoryId:string|null;search:string;onClose:()=>void;initialSort?:"name"|"cheapest"|"expensive"}){
 const [addresses,setAddresses]=useState<BuyerAddress[]|null>(null),[account,setAccount]=useState("");
 const [address,setAddress]=useState(""),[min,setMin]=useState(""),[max,setMax]=useState(""),[stock,setStock]=useState(true);
 const [sort,setSort]=useState<"name"|"cheapest"|"expensive">(initialSort);
 const [applied,setApplied]=useState<LocalCatalogQuery|null>(null),[status,setStatus]=useState("در حال دریافت نشانی‌ها…");
 const [result,setResult]=useState<LocalCatalogPage|null>(null),[error,setError]=useState("");
 useEffect(()=>{let active=true;
  const controller=new AbortController();
  void (async()=>{try{const id=await resolveBuyerAccount(controller.signal);
   const list=await readAllBuyerAddresses(page=>buyerGet<BuyerAddress[]>("addresses?page="+page,controller.signal));
   if(await resolveBuyerAccount(controller.signal)!==id)throw Error();
   if(active){setAccount(id);setAddresses(list);setStatus(list.length?"":"ابتدا نشانی خود را ثبت کنید.");}
  }catch{if(active)setStatus("برای دریافت قیمت و موجودی نزدیک، وارد حساب شوید.");}})();
  return()=>{active=false;controller.abort();};
 },[]);
 useEffect(()=>{setApplied(null);setResult(null);},[categoryId,search,address]);
 useEffect(()=>{if(!applied||!account)return;let active=true;const controller=new AbortController();
  setResult(null);setError("");setStatus("در حال دریافت کالاهای نزدیک…");
  void (async()=>{try{if(await resolveBuyerAccount(controller.signal)!==account)throw Error();
   const query=localCatalogQuery(applied);if(query===null)throw Error();
   const page=await buyerGet<LocalCatalogPage>("local-catalog?"+query,controller.signal);
   if(await resolveBuyerAccount(controller.signal)!==account)throw Error();
   if(active){setResult(page);setStatus("");}
  }catch{if(active)setStatus("دریافت قیمت و موجودی تأیید نشد؛ دوباره تلاش کنید.");}})();
  return()=>{active=false;controller.abort();};
 },[applied,account]);
 function apply(){
  const minRial=localPriceRial(min),maxRial=localPriceRial(max);setResult(null);
  if(minRial===null||maxRial===null||(minRial!==undefined&&maxRial!==undefined&&minRial>maxRial)||!address){
   setError("لطفاً نشانی و بازه قیمت معتبر را انتخاب کنید.");return;
  }
  setError("");setApplied({addressId:address,categoryId,search,minRial,maxRial,inStock:stock,sort,page:1});
 }
 return <div dir="rtl" data-testid="buyer-local-catalog">
  <div className={`buyer-panel ${styles.localForm}`}>
   <h3>کالاهای نزدیک شما</h3>
   <button type="button" onClick={onClose}>بازگشت به فهرست کالاها</button>
   {addresses===null||addresses.length===0?<p role="status">{status} <Link href="/account/addresses">نشانی‌های من</Link></p>:
    <><label>نشانی خرید <select aria-label="نشانی خرید" value={address} onChange={event=>setAddress(event.target.value)}><option value="">انتخاب نشانی</option>{addresses.map(a=><option key={a.id} value={a.id}>{addressTitle(a)}</option>)}</select></label>
    <div className={styles.priceInputs}><input aria-label="حداقل قیمت به تومان" inputMode="numeric" placeholder="از (تومان)" value={min} onChange={e=>{setMin(e.target.value);setApplied(null);setResult(null);}}/><input aria-label="حداکثر قیمت به تومان" inputMode="numeric" placeholder="تا (تومان)" value={max} onChange={e=>{setMax(e.target.value);setApplied(null);setResult(null);}}/></div>
    <label className={styles.checkOption}><input type="checkbox" checked={stock} onChange={e=>{setStock(e.target.checked);setApplied(null);setResult(null);}}/>فقط کالاهای موجود</label>
    <label>مرتب‌سازی <select value={sort} onChange={e=>{setSort(e.target.value as typeof sort);setApplied(null);setResult(null);}}><option value="name">نام کالا</option><option value="cheapest">ارزان‌ترین</option><option value="expensive">گران‌ترین</option></select></label>
    <p>تخفیف تأییدشدهٔ فروشگاه هنوز در دسترس نیست.</p>
    <button type="button" disabled={!address} onClick={apply}>نمایش کالاها</button></>}
   {error&&<p role="alert">{error}</p>}
   {addresses?.length!==0&&addresses!==null&&status&&<p role="status">{status}</p>}
  </div>
  {result&&applied&&<><ul className={`buyer-products ${catalogStyles.products}`} aria-label="کالاهای نزدیک">
   {result.items.map(p=><li className={`buyer-product ${catalogStyles.productCard}`} data-testid="published-local-product" key={p.id}>
    {p.imageUrl&&<div className={styles.publishedProductVisual}><CatalogProductImage imageUrl={p.imageUrl} name={p.name}/></div>}
    <div className={catalogStyles.productInfo}><h3><Link className="buyer-product__link" href={"/products/"+p.id}>{p.name}</Link></h3>{p.description&&<p>{p.description}</p>}</div>
    <div className={catalogStyles.price}><strong>{publishedPriceLabel(p.priceRial)}</strong></div>
    <p className={styles.publishedAvailability}>{p.inStock?"موجود":"ناموجود"}</p>{p.inStock&&<Link className={styles.publishedDetailAction} href={"/products/"+p.id}>انتخاب کالا</Link>}</li>)}</ul>
    {!result.items.length&&<p className="buyer-panel">کالای مطابق این فیلتر در فروشگاه‌های نزدیک یافت نشد.</p>}
    <nav className="buyer-pagination" aria-label="صفحه‌بندی کالاهای نزدیک">
      <button disabled={result.page===1} onClick={()=>setApplied({...applied,page:result.page-1})}>صفحه قبل</button>
      <span>{result.page.toLocaleString("fa-IR")}</span>
      <button disabled={result.page*20>=result.total} onClick={()=>setApplied({...applied,page:result.page+1})}>صفحه بعد</button>
    </nav></>}
 </div>;
}
