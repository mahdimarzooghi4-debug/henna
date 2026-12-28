/** Figma landing's seven descriptive categories; not a published catalog taxonomy. */
export const LANDING_CATEGORIES = [
  { slug: "bread-and-pastry", label: "نان و شیرینی", image: "optimized/category-bread-6ae73028d1b0.webp", description: "مرور نان و شیرینی‌هایی که در کاتالوگ تأییدشده حنا منتشر شده‌اند." },
  { slug: "canned-and-ready", label: "کنسرو و آماده", image: "optimized/category-canned-b7b882bf4e11.webp", description: "مرور کالاهای کنسروی و آماده، در صورت وجود دسته متناظر منتشرشده." },
  { slug: "health-and-hygiene", label: "بهداشتی و سلامت", image: "optimized/category-health-6cf83ca5fa40.webp", description: "مرور محصولات بهداشتی و مراقبتی منتشرشده در کاتالوگ حنا." },
  { slug: "fruit-and-vegetables", label: "میوه و صیفی", image: "optimized/category-produce-cc388fc121df.webp", description: "مرور میوه و صیفی از دسته‌های واقعی و منتشرشده فروشگاهی." },
  { slug: "oil-and-grocery", label: "روغن و خواربار", image: "optimized/category-grocery-f5f719740e61.webp", description: "مرور روغن و خواربار منتشرشده در فهرست واقعی کالاها." },
  { slug: "drinks", label: "نوشیدنی‌ها", image: "optimized/category-drinks-0284664a9d02.webp", description: "مرور نوشیدنی‌های موجود در دسته‌بندی‌های منتشرشده حنا." },
  { slug: "local-dairy", label: "لبنیات محلی", image: "optimized/category-dairy-4ec7f8062b01.webp", description: "مرور محصولات لبنی در صورت انتشار دسته متناظر در کاتالوگ." },
] as const;

export function landingCategoryBySlug(slug: string) {
  return LANDING_CATEGORIES.find(category => category.slug === slug) ?? null;
}

export function landingCategoryHref(slug: string) {
  return "/categories/" + slug;
}
