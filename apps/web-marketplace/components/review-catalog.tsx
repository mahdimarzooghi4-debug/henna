"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { LandingAddButton } from "./landing-add-button";
import { CATALOG_COLLECTIONS, type CatalogCollection } from "../lib/buyer-catalog-collections";
import {
  REVIEW_CATALOG_CATEGORIES, emptyReviewCatalogQuery, isReviewTodayOnly,
  parseReviewCatalogQuery, projectReviewCatalog, reviewCatalogHref,
  reviewCatalogProductBadge, type ReviewCatalogQuery, type ReviewCatalogSort,
  type ReviewCategory,
} from "../lib/review-catalog";
import { landingPreviewAmount } from "../lib/landing-preview-products";
import styles from "./review-catalog.module.css";

const format = (n: number) => new Intl.NumberFormat("fa-IR").format(n);
const sorts: readonly [ReviewCatalogSort,string][] = [
  ["today","پیشنهادهای امروز"],["cheapest","ارزان‌ترین"],
  ["expensive","گران‌ترین"],["discounted","تخفیف‌دارها"],
];
const features: readonly CatalogCollection[] = ["kalabarg", "golden", "henna"];

/** Rendered only by exact host/environment-gated review server routes.
 * No catalog, inventory, eligibility or payment API request is made. */
export function ReviewCatalog({ initialQuery, allProductsLayout = false }: { initialQuery: ReviewCatalogQuery; allProductsLayout?: boolean }) {
  const router = useRouter();
  const [query,setQuery] = useState(initialQuery);

  useEffect(() => {
    const restore = () => {
      const path = window.location.pathname;
      if (path === "/products") setQuery(parseReviewCatalogQuery(new URLSearchParams(window.location.search)));
      else if (path.startsWith("/categories/")) {
        const slug = path.slice("/categories/".length);
        setQuery(parseReviewCatalogQuery(new URLSearchParams(window.location.search), slug));
      }
    };
    window.addEventListener("popstate",restore);
    return () => window.removeEventListener("popstate",restore);
  },[]);

  function apply(next: ReviewCatalogQuery) {
    setQuery(next);
    const href = reviewCatalogHref(next);
    // Server-rendered header owns its search text and active nav collection.
    // Reconcile those via a real Next navigation; lightweight category/sort
    // changes continue in-place without fetching a backend catalog.
    if (window.location.pathname !== "/products" || query.search !== next.search || query.features.join(",") !== next.features.join(",")) {
      router.push(href);
      return;
    }
    if (window.location.pathname + window.location.search !== href)
      window.history.pushState(window.history.state, "", href);
  }

  function changeCategories(slugs: ReviewCategory[]) {
    apply({ ...query, categories:slugs, invalid:false });
  }
  function toggleCategory(slug: ReviewCategory) {
    changeCategories(query.categories.includes(slug)
      ? query.categories.filter(c => c !== slug) : [...query.categories,slug]);
  }
  function toggleFeature(key: CatalogCollection) {
    apply({ ...query, invalid:false, features:query.features.includes(key)
      ? query.features.filter(f=>f!==key) : [...query.features,key] });
  }

  const visible = projectReviewCatalog(query);
  const todayOnly = isReviewTodayOnly(query);
  const activeCategory = query.categories.length === 1
    ? REVIEW_CATALOG_CATEGORIES.find(category=>category.slug===query.categories[0]) : undefined;
  const sectionTitle = query.search ? "نتایج جست‌وجو"
    : query.features.length === 1 ? CATALOG_COLLECTIONS[query.features[0]].title
    : activeCategory ? activeCategory.label : todayOnly ? "پیشنهادهای امروز" : "کالاها";

  const resultsHeading = <div className={styles.headingRow}>
            <h2 id="review-catalog-results">{sectionTitle}</h2>
            {todayOnly&&!query.invalid
              ? <button type="button" className={styles.textAction} onClick={()=>apply({...query,all:true})}>مشاهده همه پیشنهادها</button>
              : <button type="button" className={styles.textAction} onClick={()=>apply(emptyReviewCatalogQuery())}>بازگشت به پیشنهادهای امروز</button>}
          </div>;

  return <main className={styles.page} dir="rtl" data-testid="review-catalog-preview">
    <div className={allProductsLayout ? styles.container + " " + styles.allProductsContainer : styles.container}>
      <div className={styles.intro}>
        <div><h1>همه کالاها</h1><p>از خرید روزمره تا پیشنهادهای ویژه حنا</p></div>
        <span className={styles.previewTag}>پیش‌نمایش کاتالوگ</span>
      </div>

      {!allProductsLayout && <section className={styles.categoryCard} aria-labelledby="review-catalog-categories">
        <div className={styles.headingRow}>
          <h2 id="review-catalog-categories">دسته‌بندی‌ها</h2>
          <button type="button" className={styles.textAction} aria-pressed={query.categories.length===0&&!query.invalid}
            onClick={()=>changeCategories([])}>همه دسته‌ها</button>
        </div>
        <div className={styles.categories} data-testid="review-catalog-categories">
          {REVIEW_CATALOG_CATEGORIES.map(category=>
            <button type="button" key={category.slug} data-category-slug={category.slug}
              aria-pressed={!query.invalid&&query.categories.includes(category.slug)} className={styles.category}
              onClick={()=>changeCategories(query.categories.length===1&&query.categories[0]===category.slug?[]:[category.slug])}>
              <span className={styles.categoryImage}><Image src={"/landing/"+category.image} alt="" width={100} height={100} unoptimized/></span>
              <strong>{category.label}</strong>
            </button>)}
        </div>
      </section>}

      <div className={allProductsLayout?styles.bodyLayout+" "+styles.alignedBody:styles.bodyLayout}>
        <aside className={styles.filters} data-testid="review-catalog-filters" aria-labelledby="review-catalog-filter-heading">
          <div className={styles.headingRow}><h2 id="review-catalog-filter-heading">فیلترها</h2>
            {(query.invalid||query.search||query.categories.length>0||query.features.length>0||query.sort!=="today"||query.all)&&
              <button className={styles.textAction} type="button" onClick={()=>apply(emptyReviewCatalogQuery())}>پاک‌کردن فیلترها</button>}
          </div>
          <fieldset className={styles.filterGroup}>
            <legend>دسته‌بندی</legend>
            <label className={styles.filterCheck}>
              <input type="checkbox" checked={query.categories.length===0&&!query.invalid} onChange={()=>changeCategories([])}/> همه کالاها
            </label>
            {REVIEW_CATALOG_CATEGORIES.map(category=><label key={category.slug} className={styles.filterCheck}>
              <input type="checkbox" checked={!query.invalid&&query.categories.includes(category.slug)} onChange={()=>toggleCategory(category.slug)}/>{category.label}
            </label>)}
          </fieldset>
          <fieldset className={styles.filterGroup}>
            <legend>نوع پیشنهاد</legend>
            {features.map(key=><label key={key} className={styles.filterCheck}>
              <input type="checkbox" checked={!query.invalid&&query.features.includes(key)} onChange={()=>toggleFeature(key)}/>{CATALOG_COLLECTIONS[key].title}
            </label>)}
          </fieldset>
        </aside>

        {allProductsLayout && <div className={styles.resultsHeading}>{resultsHeading}</div>}
        <section className={styles.results} aria-labelledby="review-catalog-results">
          {!allProductsLayout && resultsHeading}
          <div className={styles.sortBar} role="group" aria-label="مرتب‌سازی کالاهای نمونه">
            <strong>مرتب‌سازی</strong>
            {sorts.map(([key,label])=>
              <button type="button" key={key} aria-pressed={!query.invalid&&query.sort===key}
                onClick={()=>apply({...query,invalid:false,sort:key,all:key==="today"?false:query.all})}>{label}</button>)}
          </div>
          <p className={styles.count} aria-live="polite">{format(visible.length)} کالای نمونه{query.search?" · جست‌وجو: «"+query.search+"»":""}</p>

          {query.invalid?<div className={styles.empty} role="alert" data-testid="review-catalog-invalid">
            <h3>فیلتر نمونه معتبر نیست</h3><p>برای جلوگیری از نمایش اشتباه، نتیجه‌ای نمایش داده نشد.</p>
            <Link href="/products">مشاهده همه کالاها</Link>
          </div>:visible.length===0?<div className={styles.empty} role="status" data-testid="review-catalog-empty">
            <h3>کالای نمونه‌ای پیدا نشد</h3><p>جست‌وجو یا فیلترها را تغییر دهید. این نتیجه درباره موجودی واقعی فروشگاه‌ها نیست.</p>
            <button type="button" className={styles.textAction} onClick={()=>apply({...emptyReviewCatalogQuery(),all:true})}>مشاهده همه کالاهای نمونه</button>
          </div>:<div className={styles.products} data-testid="review-catalog-grid">
            {visible.map(product=>{
              const badge=reviewCatalogProductBadge(product.id);
              const price=landingPreviewAmount(product.price);
              const oldPrice=product.oldPrice?landingPreviewAmount(product.oldPrice):0;
              return <article className={styles.productCard} key={product.id} data-testid="review-catalog-product" data-product-id={product.id}>
                <div className={styles.productImage}>
                  <Image src={"/landing/"+product.image} alt={product.title} width={400} height={300} unoptimized/>
                  {badge&&<span className={styles.badge}>{badge}</span>}
                </div>
                <div className={styles.productInfo}><h3>{product.title}</h3><p>{product.detail}</p></div>
                <div className={styles.productAction}>
                  <div className={styles.price}>
                    {oldPrice>price&&<del>{format(oldPrice)}</del>}
                    <strong>{format(price)} <small>تومان</small></strong>
                  </div>
                  <div className={styles.cartControl}><LandingAddButton productId={product.id} stayOnPage
                    className={styles.addButton} messageClassName={styles.addMessage}/></div>
                </div>
              </article>;
            })}
          </div>}
          <p className={styles.disclosure}>اتود بصری: قیمت‌ها و پیشنهادها نمونه‌اند؛ مشمولیت کالابرگ، تخفیف و موجودی واقعی هنوز متصل نیستند.</p>
        </section>
      </div>
    </div>
  </main>;
}
