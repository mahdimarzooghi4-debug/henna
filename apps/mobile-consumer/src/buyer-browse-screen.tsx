import { useEffect, useRef, useState } from "react";
import {
  Image, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView,
  StatusBar, StyleSheet, Text as NativeText, type TextProps, TextInput, View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { MobileCatalogClient } from "./mobile-catalog.ts";
import { MobileCatalogImage } from "./mobile-catalog-image";
import { type BuyerLinkEvent } from "./buyer-link.ts";
import {BuyerLocalCatalog} from "./buyer-local-catalog";
import type {MobileCommerceClient} from "./mobile-commerce.ts";
import { BuyerProductDetailScreen } from "./buyer-product-detail-screen";
import {
  BROWSE_PAGE_SIZE, BuyerBrowseController, initialBuyerBrowseState,
  type BuyerBrowseState,
} from "./buyer-browse-controller.ts";
import { colors } from "./theme";
import { offlineAndroidFigmaPreview } from "./buyer-figma-preview-mode.ts";
import { FigmaIcon } from "./figma-icon";
import { BuyerCatalogFilterSheet } from "./buyer-catalog-filter-sheet";
import { BuyerCatalogState } from "./buyer-catalog-state";
import { EMPTY_PREVIEW_CATALOG_FILTERS, passesPreviewCatalogFilters, previewCatalogFilterCount, type PreviewCatalogFilters } from "./buyer-catalog-preview-filters.ts";
import { BuyerPreviewAccount, initialPreviewAccount, type PreviewAccountState, type PreviewAccountPage } from "./buyer-preview-account";
import { BuyerPreviewPurchase, type PreviewPurchasePage, type PreviewOrder } from "./buyer-preview-purchase";
import { changePreviewQuantity, previewCartCount, previewCartTotal, previewPrices,nativePreviewSellerOffers,nativePreviewReplacement,nativePreviewSelectSeller,nativePreviewCheckout,type PreviewDelivery,type PreviewCart, type PreviewProductKey } from "./preview-cart.ts";
import {LANDING_CART_PRODUCTS,LANDING_PREVIEW_PRODUCTS} from "../../web-marketplace/lib/landing-preview-products.ts";
import {projectReviewCatalog,reviewCatalogProductBadge,REVIEW_CATALOG_CATEGORIES,type ReviewCatalogSort,type ReviewCategory} from "../../web-marketplace/lib/review-catalog.ts";
import type {CatalogCollection} from "../../web-marketplace/lib/buyer-catalog-collections.ts";
import {buyerAddressPoint} from "../../../packages/buyer-commerce/contracts.ts";
import {previewSellers,type PreviewSellerSort} from "../../web-marketplace/lib/landing-preview-seller-offers.ts";

function Text(props: TextProps) {
  const weight = StyleSheet.flatten(props.style)?.fontWeight;
  const family = weight === "800" || weight === "900" ? "Estedad_800ExtraBold"
    : weight === "600" ? "Estedad_600SemiBold"
      : weight === "700" || weight === "bold" ? "Estedad_700Bold"
      : "Estedad_400Regular";
  return <NativeText {...props} style={[{ fontFamily: family }, props.style]} />;
}

const logo = require("../assets/figma/logo-badge.png");
const hero = require("../assets/figma/hero-card.jpg");
const categoryArt = [
  require("../assets/figma/category-1.jpg"),
  require("../assets/figma/category-2.jpg"),
  require("../assets/figma/category-3.jpg"),
  require("../assets/figma/category-4.jpg"),
];
function categoryImage(name: string) {
  const key = name.replace(/\s/g, "");
  if (/لبنی|شیر|ماست/.test(key)) return categoryArt[0];
  if (/خواربار|روغن|غلات|حبوب/.test(key)) return categoryArt[1];
  if (/نوشیدنی|آبمیوه|چای/.test(key)) return categoryArt[2];
  if (/پروتئین|گوشت|مرغ|ماهی/.test(key)) return categoryArt[3];
  return null;
}

/**
 * Visual-only examples from approved review frame 194:4.
 * No catalog IDs, seller offers, inventory, authenticated session or server cart mutations.
 * Only used by the explicitly enabled offline browser preview.
 */
// Preserve the approved mobile card/illustration layout. Only the underlying
// sample identities, amounts, filters and seller selection use the shared web data.
const designImages:Record<string,any>={
 tea:require("../assets/figma/home-product-5.jpg"),oil:require("../assets/figma/home-product-4.jpg"),rice:require("../assets/figma/home-product-3.jpg"),yogurt:require("../assets/figma/home-product-2.jpg"),cheese:require("../assets/figma/home-product-1.jpg"),
 honey:require("../../web-marketplace/public/landing/optimized/catalog-product-6-ff6329717c86.webp"),eggs:require("../../web-marketplace/public/landing/optimized/catalog-product-7-d2bfb3576f57.webp"),walnut:require("../../web-marketplace/public/landing/optimized/catalog-product-8-668a833267ca.webp")
};
const designCategoryFor=(id:string)=>["cheese","yogurt","eggs"].includes(id)?"لبنیات":id==="tea"?"نوشیدنی":"خواربار";
const designProductsByKey=LANDING_CART_PRODUCTS.map(p=>{const base=p.id.replace(/^alternative-/,"");const badge=reviewCatalogProductBadge(p.id);return{key:p.id as PreviewProductKey,name:p.title,detail:p.detail,category:designCategoryFor(base),badge:badge==="طرح ویژه حنا"?"طرح ویژه":badge==="تخفیف طلایی"?"٪ تخفیف":badge??"",price:p.price+" تومان",oldPrice:p.oldPrice??"",image:designImages[base]};});
const homeDesignProducts=LANDING_PREVIEW_PRODUCTS.slice(0,5).map(p=>designProductsByKey.find(d=>d.key===p.id)!);
const homeDesignCategories = ["لبنیات", "خواربار", "نوشیدنی", "پروتئینی"] as const;

const catalog = new MobileCatalogClient(
  process.env.EXPO_PUBLIC_HANA_API_BASE_URL, fetch, __DEV__,
);

/** Buyer home follows Figma frame 194:4 while catalog identities remain API-backed. */
export function BuyerBrowseScreen({ api, onLogin, onLogout, onIssues, onOrders, onSupport, onSocial,onWallet,onAddresses,onCredits,onProfile, onCart, active=true, isSignedIn=false, previewSession=false, accountRequest=0, link }: {
  api:MobileCommerceClient; onIssues:()=>void; onOrders:()=>void; onSupport:()=>void; onSocial:()=>void; onWallet:()=>void; onAddresses:()=>void; onCredits:()=>void; onProfile:()=>void; active?:boolean; isSignedIn?:boolean; previewSession?:boolean; accountRequest?:number; onLogin: () => void; onLogout: () => void; onCart: (productId?:string,quantity?:number)=>void; link: BuyerLinkEvent;
}) {
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [localMode,setLocalMode]=useState(false);
  useEffect(()=>{if(!active||!isSignedIn)setLocalMode(false);},[active,isSignedIn]);
  const [catalogPanel, setCatalogPanel] = useState(false);
  const [catalogFeatures, setCatalogFeatures] = useState<CatalogCollection[]>([]);
  const [catalogCategories,setCatalogCategories]=useState<ReviewCategory[]>([]);
  const catalogOffers=catalogFeatures.includes("golden")&&catalogFeatures.includes("henna");
  const setCatalogOffers=(value:boolean|((old:boolean)=>boolean))=>setCatalogFeatures(current=>(typeof value==="function"?value(current.includes("golden")&&current.includes("henna")):value)?["golden","henna"]:[]);
  const [catalogSort, setCatalogSort] = useState<ReviewCatalogSort>("today");
  const [catalogAll,setCatalogAll]=useState(false);
  const [detailQuantity, setDetailQuantity] = useState(1);
  const [detailId, setDetailId] = useState<string | null>(link.route.kind === "detail" ? link.route.id : null);
  const [browse, setBrowse] = useState<BuyerBrowseState>(() => initialBuyerBrowseState(link.route.browse));
  const [controller] = useState(() => new BuyerBrowseController(catalog, setBrowse, link.route.browse));
  const lastLink = useRef(link.token);
  const [draftSearch, setDraftSearch] = useState(link.route.browse.search);
  const [searchError, setSearchError] = useState("");
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const handledAccountRequest=useRef(accountRequest);
  useEffect(()=>{if(active&&handledAccountRequest.current!==accountRequest){handledAccountRequest.current=accountRequest;setAccountMenuOpen(true);}},[active,accountRequest]);
  const designPreview = previewSession && !process.env.EXPO_PUBLIC_HANA_API_BASE_URL &&
    ((Platform.OS === "web" && process.env.EXPO_PUBLIC_HANA_DEMO_LOGIN === "true") ||
     offlineAndroidFigmaPreview(Platform.OS,
       process.env.EXPO_PUBLIC_HANA_FIGMA_ANDROID_PREVIEW,
       process.env.EXPO_PUBLIC_HANA_API_BASE_URL));
  const [designQuery, setDesignQuery] = useState("");
  const [designCategory, setDesignCategory] = useState<string | null>(null);
  const [designBadge, setDesignBadge] = useState<string | null>(null);
  const [previewCart, setPreviewCart] = useState<PreviewCart>({});
  const [sellerSort,setSellerSort]=useState<PreviewSellerSort>("price");
  const [sellerDrafts,setSellerDrafts]=useState<Record<string,PreviewCart>>({});
  const [selectedSeller,setSelectedSeller]=useState<string|null>(null);
  const [previewDelivery,setPreviewDelivery]=useState<PreviewDelivery>("pickup");
  const [checkoutAddressId,setCheckoutAddressId]=useState<number|null>(null);
  const [previewPage, setPreviewPage] = useState<"cart" | "detail" | "comparison" | PreviewPurchasePage | PreviewAccountPage | null>(null);
  const [previewAccount,setPreviewAccount] = useState<PreviewAccountState>(initialPreviewAccount);
  const [previewOrders,setPreviewOrders] = useState<PreviewOrder[]>([]);
  const [selectedPreviewOrder,setSelectedPreviewOrder] = useState<number|null>(null);
  const [legalPreview,setLegalPreview] = useState(false);
  const [accountReturn,setAccountReturn] = useState<"checkout"|null>(null);
  const [previewDetail, setPreviewDetail] = useState<PreviewProductKey | null>(null);
  const [filterOpen, setFilterOpen] = useState(false);
  const [catalogFilterOpen,setCatalogFilterOpen] = useState(false);
  const [appliedPreviewFilters,setAppliedPreviewFilters] = useState<PreviewCatalogFilters>(EMPTY_PREVIEW_CATALOG_FILTERS);
  const suggestionsY = useRef(0);
  const count = previewCartCount(previewCart);
  const changeQuantity = (key: PreviewProductKey, delta: number) => {
    if (designPreview) {setPreviewCart(current => changePreviewQuantity(current, key, delta));setSellerDrafts({});setSelectedSeller(null);}
  };
  const showPreview = (page: "cart" | "orders" | "support" | "wallet" | "incidents" | "social", actual: () => void) => {
    if (designPreview) setPreviewPage(page); else actual();
  };
  useEffect(() => {
    if (!designPreview) { setPreviewCart({});setSelectedSeller(null);setSellerDrafts({});setPreviewDelivery("pickup");setCheckoutAddressId(null); setPreviewAccount(initialPreviewAccount); setPreviewOrders([]); setSelectedPreviewOrder(null); setLegalPreview(false); setAccountReturn(null); setPreviewPage(null); setPreviewDetail(null); setFilterOpen(false); setCatalogFilterOpen(false); setAppliedPreviewFilters(EMPTY_PREVIEW_CATALOG_FILTERS); setCatalogOpen(false); }
  }, [designPreview]);
  const designProducts = homeDesignProducts.filter(product =>
    (!designQuery || product.name.includes(designQuery) || product.category.includes(designQuery)) &&
    (!designCategory || product.category === designCategory) &&
    (!designBadge || product.badge === designBadge));
  const displayedCatalogProducts=projectReviewCatalog({search:designQuery,categories:catalogCategories,features:catalogFeatures,sort:catalogSort,all:catalogAll,invalid:false})
    .map(p=>designProductsByKey.find(d=>d.key===p.id)!).filter(item=>passesPreviewCatalogFilters({priceToman:previewPrices[item.key],badge:item.badge,discounted:!!item.oldPrice},{...appliedPreviewFilters,credit:false}));
  const sellerOffers=nativePreviewSellerOffers(previewCart,sellerSort,sellerDrafts);
  const choosePreviewSeller=(id:string)=>{const selected=nativePreviewSelectSeller(id,previewCart,sellerDrafts[id]);if(!selected)return;setPreviewCart(selected);setSellerDrafts({});setSelectedSeller(id);setPreviewDelivery("pickup");setCheckoutAddressId(null);setLegalPreview(false);setPreviewPage("review");};
  const scroll = useRef<ScrollView>(null);
  // Reset the offline walkthrough scroll on each new Figma screen so a short
  // order-success page never opens at the scrolled position of checkout.
  useEffect(() => { if(designPreview && previewPage) scroll.current?.scrollTo({y:0,animated:false}); },[designPreview,previewPage]);
  const scrollToSuggestions = () => scroll.current?.scrollTo({ y: suggestionsY.current, animated: true });
  const resetFilters = () => { setDesignBadge(null); setDesignCategory(null);setCatalogCategories([]);setCatalogFeatures([]); setDesignQuery(""); setDraftSearch(""); setSearchError(""); setAppliedPreviewFilters(EMPTY_PREVIEW_CATALOG_FILTERS); };

  const openCatalog = () => {
    resetFilters(); setLocalMode(false); setCatalogPanel(false); setCatalogOffers(false); setCatalogSort("today");setCatalogAll(false);
    if (!designPreview) controller.restoreLocation({categoryId:null,search:"",page:1});
    setCatalogOpen(true); setPreviewPage(null); scroll.current?.scrollTo({y:0,animated:false});
  };
  const returnHome = () => { setLocalMode(false); setCatalogOpen(false); setPreviewPage(null); setAccountReturn(null); setCatalogPanel(false); setFilterOpen(false); setCatalogFilterOpen(false); scroll.current?.scrollTo({y:0,animated:false}); };
  const openPreviewDetail = (key:PreviewProductKey) => { setPreviewDetail(key); setDetailQuantity(1); setPreviewPage("detail"); };
  const openAccountAction = (action: () => void) => { setAccountMenuOpen(false); action(); };
  const onAccount = isSignedIn ? onLogout : onLogin;

  useEffect(() => {
    // An offline Figma walkthrough must never call the public catalog API;
    // mock cards are explicitly visual-only and cannot authorize commerce.
    if (!active || designPreview) { controller.stop(); return; }
    controller.start();
    return () => controller.stop();
  }, [active, controller, designPreview]);

  useEffect(() => {
    if (lastLink.current === link.token) return;
    lastLink.current = link.token;
    setCatalogOpen(false); setPreviewPage(null); setCatalogPanel(false);
    controller.restoreLocation(link.route.browse);
    setDraftSearch(link.route.browse.search);
    setSearchError("");
    setDetailId(link.route.kind === "detail" ? link.route.id : null);
  }, [controller, link]);

  function search() {
    if (designPreview) {
      const query = draftSearch.trim();
      if (query.length > 80 || /[\u0000-\u001f\u007f]/.test(query)) {
        setSearchError("جست‌وجو باید حداکثر ۸۰ نویسه و بدون نویسهٔ کنترلی باشد.");
        return;
      }
      setDesignQuery(query);
      setSearchError("");
      return;
    }
    if (!controller.submitSearch(draftSearch)) {
      setSearchError("جست‌وجو باید حداکثر ۸۰ نویسه و بدون نویسهٔ کنترلی باشد.");
      return;
    }
    setSearchError("");
    if (!catalogOpen) { setCatalogOpen(true); scroll.current?.scrollTo({y:0,animated:false}); }
  }

  const bottomNavigation = <>
        <View style={styles.bottomNav}>
          <Pressable onPress={() => designPreview ? setPreviewPage("account") : setAccountMenuOpen(true)} accessibilityRole="button" accessibilityLabel="حساب" style={[styles.navItem, styles.navInactive]}><FigmaIcon name="user" size={22} color="#8E8E93" /><Text style={styles.navLabel}>حساب</Text></Pressable>
          <Pressable onPress={() => showPreview("orders", onOrders)} accessibilityRole="button" accessibilityLabel="سفارش‌های من" style={[styles.navItem, styles.navInactive]}><FigmaIcon name="receipt" size={22} color="#8E8E93" /><Text style={styles.navLabel}>سفارش‌ها</Text></Pressable>
          <Pressable onPress={() => showPreview("cart", () => onCart())} accessibilityRole="button" accessibilityLabel="سبد خرید" style={[styles.navItem, previewPage !== "cart" && previewPage !== "comparison" && styles.navInactive]}><FigmaIcon name="cart" size={22} color={previewPage === "cart" || previewPage === "comparison" ? colors.teal : "#8E8E93"} /><Text style={styles.navLabel}>سبد{designPreview && count > 0 ? " (" + persianNumber(count) + ")" : ""}</Text></Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="خانه" onPress={returnHome} style={[styles.navItem, (previewPage === "cart" || previewPage === "comparison") && styles.navInactive]}><FigmaIcon name="home" size={22} color={previewPage === "cart" || previewPage === "comparison" ? "#8E8E93" : colors.teal} /><Text style={styles.navLabel}>خانه</Text></Pressable>
        </View>
        <Modal visible={accountMenuOpen} transparent animationType="slide" onRequestClose={() => setAccountMenuOpen(false)}>
          <Pressable style={styles.modalBackdrop} onPress={() => setAccountMenuOpen(false)}>
            <View style={styles.accountSheet}>
              <View style={styles.sheetHandle} />
              <Text accessibilityRole="header" style={styles.accountHeading}>حساب کاربری</Text><Pressable accessibilityRole="button" accessibilityLabel="اطلاعات حساب" onPress={()=>openAccountAction(onProfile)} style={styles.accountAction}><Text style={styles.accountActionText}>اطلاعات حساب</Text></Pressable><Pressable accessibilityRole="button" accessibilityLabel="آدرس‌های من" onPress={()=>openAccountAction(onAddresses)} style={styles.accountAction}><Text style={styles.accountActionText}>آدرس‌های من</Text></Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel="اعتبارهای من" onPress={()=>openAccountAction(onCredits)} style={styles.accountAction}><Text style={styles.accountActionText}>اعتبارهای من</Text></Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel="گزارش‌ها و مرجوعی‌های من" onPress={() => openAccountAction(() => showPreview("incidents", onIssues))} style={styles.accountAction}><Text style={styles.accountActionText}>گزارش‌ها و مرجوعی‌های من</Text></Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel="کیف پول" onPress={() => openAccountAction(() => showPreview("wallet", onWallet))} style={styles.accountAction}><Text style={styles.accountActionText}>کیف پول</Text></Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel="گزارش ماهانه حنا" onPress={()=>openAccountAction(()=>showPreview("social",onSocial))} style={styles.accountAction}><Text style={styles.accountActionText}>گزارش ماهانه حنا</Text></Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel="اعلان‌ها و پشتیبانی" onPress={() => openAccountAction(() => showPreview("support", onSupport))} style={styles.accountAction}><Text style={styles.accountActionText}>اعلان‌ها و پشتیبانی</Text></Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel={isSignedIn ? "خروج از حساب" : "ورود به حنا"} onPress={() => openAccountAction(onAccount)} style={[styles.accountAction, styles.accountLogout]}><Text style={[styles.accountActionText, styles.accountLogoutText]}>{isSignedIn ? "خروج از حساب" : "ورود به حنا"}</Text></Pressable>
            </View>
          </Pressable>
        </Modal>
  </>;

  if (designPreview && previewPage) {
    const product = designProductsByKey.find(item => item.key === previewDetail);
    const accountTitles:Record<PreviewAccountPage | PreviewPurchasePage,string> = {account:"حساب کاربری",profile:"تکمیل اطلاعات حساب",company:"اطلاعات شرکت",addresses:"آدرس‌های من",wallet:"اعتبارها و طرح‌ها",plans:"اعتبارها و طرح‌ها",social:"مشارکت اجتماعی",support:"پشتیبانی حنا",notifications:"اعلان‌ها",orders:"سفارش‌های من",payments:"روش‌های پرداخت",settings:"تنظیمات",incidents:"گزارش‌ها و مرجوعی‌های من",review:"بررسی سبد",checkout:"ثبت سفارش",success:"ثبت سفارش",tracking:"پیگیری سفارش"};
    const title = previewPage === "cart" ? "سبد خرید" : previewPage === "comparison" ? "مقایسه فروشگاه‌ها" : previewPage === "detail" ? "جزئیات محصول" : accountTitles[previewPage];
    const back = () => {if(accountReturn && (previewPage==="company"||previewPage==="addresses")){setAccountReturn(null);setPreviewPage("checkout");return;}setPreviewPage(previewPage==="comparison"?"cart":previewPage==="review"?"comparison":previewPage==="checkout"?"review":previewPage==="tracking"?"orders":previewPage==="success"?"orders":previewPage==="profile"||previewPage==="company"||previewPage==="addresses"||previewPage==="wallet"||previewPage==="plans"||previewPage==="social"||previewPage==="support"||previewPage==="payments"||previewPage==="settings"||previewPage==="incidents"?"account":null);};
    return <SafeAreaView style={styles.safeArea} edges={["top","bottom"]}>
      <View style={styles.journeyHeader}><Pressable accessibilityRole="button" accessibilityLabel="بازگشت" onPress={back} style={styles.bellButton}><FigmaIcon name="arrow-left" size={20}/></Pressable><Text style={styles.journeyTitle}>{title}</Text><Image source={logo} resizeMode="contain" style={styles.journeyLogo}/></View>
      <ScrollView ref={scroll} style={styles.fill} contentContainerStyle={styles.previewBody}>
        <Text style={styles.designNotice}>نسخه آزمایشی · هیچ سفارش یا پرداخت واقعی ثبت نمی‌شود.</Text>
        {previewPage === "cart" ? <>
          {count === 0 ? <View style={styles.previewPanel}><Text style={styles.emptyTitle}>سبد خرید شما خالی است</Text><Text style={styles.emptyText}>از صفحه اصلی محصولات نمونه را انتخاب کنید.</Text></View> :
            designProductsByKey.filter(item => (previewCart[item.key] ?? 0) > 0).map(item =>
              <View key={item.key} style={styles.previewCartRow}>
                <Image source={item.image} resizeMode="cover" style={styles.previewCartImage}/>
                <View style={styles.previewCartInfo}><Text style={styles.emptyTitle}>{item.name}</Text><Text style={styles.designPrice}>{item.price}</Text>
                  <View style={styles.quantityRow}>
                    <Pressable accessibilityRole="button" accessibilityLabel={"افزایش تعداد " + item.name} onPress={() => changeQuantity(item.key,1)} style={styles.quantityButton}><Text style={styles.quantityText}>+</Text></Pressable>
                    <Text accessibilityLabel={"تعداد " + item.name} style={styles.quantityText}>{persianNumber(previewCart[item.key] ?? 0)}</Text>
                    <Pressable accessibilityRole="button" accessibilityLabel={"کاهش تعداد " + item.name} onPress={() => changeQuantity(item.key,-1)} style={styles.quantityButton}><Text style={styles.quantityText}>−</Text></Pressable>
                    <Pressable accessibilityRole="button" accessibilityLabel={"حذف " + item.name} onPress={() => changeQuantity(item.key,-99)}><Text style={styles.sectionLink}>حذف</Text></Pressable>
                  </View>
                </View>
              </View>)}
          {count > 0 && <>
            <View style={styles.previewPanel}><View style={styles.summaryRow}><Text style={styles.summaryValue}>{persianNumber(previewCartTotal(previewCart))} تومان</Text><Text style={styles.emptyText}>مجموع اقلام مبنا:</Text></View><View style={styles.summaryRow}><Text style={styles.summaryValue}>—</Text><Text style={styles.emptyText}>تخفیف‌های قابل اعمال:</Text></View><View style={[styles.summaryRow,styles.summaryBorder]}><Text style={styles.detailPrice}>{persianNumber(previewCartTotal(previewCart))} تومان</Text><Text style={styles.emptyTitle}>قیمت حدودی سبد:</Text></View></View>
            <View style={styles.comparisonNotice}><Text style={styles.emptyTitle}>مقایسه فروشگاه‌های نزدیک</Text><Text style={styles.emptyText}>مقایسه واقعی نیازمند پیشنهاد فروشگاه، موجودی و اطلاعات ارسال از سرور است.</Text></View>
            <Pressable accessibilityRole="button" accessibilityLabel="مقایسه فروشگاه‌ها" onPress={()=>setPreviewPage("comparison")} style={styles.terracottaButton}><Text style={styles.previewPrimaryText}>مقایسه فروشگاه‌ها</Text></Pressable>
          </>}
          <Pressable accessibilityRole="button" accessibilityLabel="ادامه خرید" onPress={() => setPreviewPage(null)} style={styles.previewPrimary}><Text style={styles.previewPrimaryText}>ادامه خرید</Text></Pressable>
        </> : previewPage === "comparison" ? <>
          <View style={styles.previewPanel}><Text style={styles.emptyText}>فروشگاه‌های نزدیک</Text><Text style={styles.emptyTitle}>برای همین سبد، فروشگاه را انتخاب کنید.</Text></View>
          <View style={styles.previewPanel}><Text style={styles.emptyTitle}>پیشنهاد واقعی فروشگاه در دسترس نیست</Text><Text style={styles.emptyText}>این سبد نمونه است. قیمت، فاصله، موجودی و زمان تحویل فروشگاه از داده واقعی دریافت می‌شود؛ در پیش‌نمایش فروشنده یا سفارش ساختگی ثبت نمی‌شود.</Text></View>
          <View style={styles.catalogChips}>{([["price","ارزان‌ترین"],["complete","کامل‌ترین"],["distance","نزدیک‌ترین"],["delivery","سریع‌ترین"]] as const).map(([sort,label])=><Pressable key={sort} accessibilityRole="button" accessibilityState={{selected:sellerSort===sort}} onPress={()=>setSellerSort(sort)} style={[styles.filterChip,sellerSort===sort&&styles.filterChipActive]}><Text style={styles.filterText}>{label}</Text></Pressable>)}</View>
          {sellerOffers.map(offer=><View key={offer.id} style={styles.previewPanel}><Text style={styles.emptyTitle}>{offer.name}</Text><Text style={styles.emptyText}>{persianNumber(offer.distance)} کیلومتر · {persianNumber(offer.deliveryMinutes)} دقیقه (نمونه)</Text><Text style={styles.emptyText}>{offer.complete?"سبد کامل":persianNumber(offer.missing.length)+" قلم ناموجود"}</Text><Text style={styles.detailPrice}>{persianNumber(offer.price)} تومان</Text>{offer.missing.map(item=><Text key={item.productId} style={styles.emptyText}>ناموجود: {designProductsByKey.find(p=>p.key===item.productId)?.name}</Text>)}{offer.alternatives.map(({item,candidate})=>candidate?<Pressable key={item.productId} accessibilityRole="button" accessibilityLabel={"تأیید جایگزینی "+candidate.title+" در "+offer.name} style={styles.previewPanel} onPress={()=>{const changed=nativePreviewReplacement(offer.id,sellerDrafts[offer.id]??previewCart,item.productId,candidate.id,item.quantity);if(changed)setSellerDrafts(v=>({...v,[offer.id]:changed}));}}><Text style={styles.sectionLink}>جایگزین: {candidate.title} · {candidate.price} تومان</Text></Pressable>:null)}{!offer.complete&&<Text style={styles.emptyText}>با انتخاب فروشگاه اقلام ناموجودی که جایگزین نشده‌اند حذف می‌شوند.</Text>}<Pressable accessibilityRole="button" accessibilityLabel={"انتخاب "+offer.name} onPress={()=>choosePreviewSeller(offer.id)} style={styles.previewPrimary}><Text style={styles.previewPrimaryText}>انتخاب فروشگاه</Text></Pressable></View>)}
          <Pressable accessibilityRole="button" onPress={()=>setPreviewPage("cart")} style={styles.previewPanel}><Text style={styles.sectionLink}>بازگشت به سبد خرید</Text></Pressable>
        </> : previewPage === "detail" && product ? <>
          <Image source={product.image} resizeMode="cover" style={styles.previewDetailImage}/>
          <View style={styles.comparisonNotice}><Text style={styles.infoText}>این کالا نمونه طراحی است. بعد از افزودن به سبد می‌توانید مسیر مقایسه را بررسی کنید.</Text></View>
          <Text style={styles.emptyText}>نمونه کالا</Text>
          <Text style={styles.detailTitle}>{product.name}</Text>
          <Text style={styles.detailPrice}>{product.price}</Text>
          <View style={styles.detailPurchase}><Pressable accessibilityRole="button" accessibilityLabel={"افزودن " + product.name} onPress={() => changeQuantity(product.key,detailQuantity)} style={[styles.terracottaButton,{flex:1}]}><Text style={styles.previewPrimaryText}>افزودن به سبد خرید</Text></Pressable><View style={styles.quantityRow}><Pressable accessibilityRole="button" accessibilityLabel="افزایش تعداد محصول" onPress={()=>setDetailQuantity(n=>Math.min(99,n+1))} style={styles.quantityButton}><Text style={styles.quantityText}>+</Text></Pressable><Text style={styles.quantityText}>{persianNumber(detailQuantity)}</Text><Pressable accessibilityRole="button" accessibilityLabel="کاهش تعداد محصول" onPress={()=>setDetailQuantity(n=>Math.max(1,n-1))} style={styles.quantityButton}><Text style={styles.quantityText}>−</Text></Pressable></View></View>
          <View style={styles.previewPanel}><Text style={styles.emptyTitle}>مشخصات و ویژگی‌ها</Text><Text style={styles.emptyText}>دسته: {product.category}</Text><Text style={styles.emptyText}>{product.detail}</Text></View>
          <View style={styles.previewPanel}><Text style={styles.emptyTitle}>توضیحات محصول</Text><Text style={styles.emptyText}>این کالا برای بررسی مسیر خرید در پیش‌نمایش طراحی نمایش داده شده است.</Text></View>
          <Pressable accessibilityRole="button" accessibilityLabel="مشاهده سبد خرید" onPress={() => setPreviewPage("cart")} style={styles.previewPanel}><Text style={styles.sectionLink}>مشاهده سبد خرید ({persianNumber(count)})</Text></Pressable>
        </> : previewPage === "review" || previewPage === "checkout" || previewPage === "success" || previewPage === "tracking" || previewPage === "orders" ? <BuyerPreviewPurchase key={previewPage} page={previewPage} cart={previewCart} items={designProductsByKey} sellerName={previewSellers.find(s=>s.id===selectedSeller)?.name??null} delivery={previewDelivery} setDelivery={setPreviewDelivery} addressId={checkoutAddressId} setAddressId={setCheckoutAddressId} account={previewAccount} orders={previewOrders} selectedOrder={selectedPreviewOrder} legal={legalPreview} setLegal={setLegalPreview} onNavigate={setPreviewPage} onHome={returnHome} onCatalog={openCatalog} onAccountEdit={target=>{setAccountReturn("checkout");setPreviewPage(target);}} onSelectOrder={id=>{setSelectedPreviewOrder(id);setPreviewPage("tracking");}} onSubmit={(paymentMethod)=>{if(count===0||paymentMethod!=="ONLINE"||!selectedSeller)return;const seller=previewSellers.find(s=>s.id===selectedSeller);const checked=nativePreviewSelectSeller(selectedSeller,previewCart);if(!seller||!checked||previewCartCount(checked)!==count)return;const address=previewAccount.addresses.find(a=>a.id===checkoutAddressId)??previewAccount.addresses.find(a=>a.id===previewAccount.defaultAddress)??previewAccount.addresses[0];const payment=nativePreviewCheckout(previewCart,previewDelivery,!!address&&!!buyerAddressPoint(address.latitude,address.longitude));if(!payment.canSubmit||(legalPreview&&!previewAccount.company))return;const next:PreviewOrder={id:(previewOrders.at(-1)?.id??0)+1,cart:{...previewCart},total:payment.total,sellerName:seller.name,delivery:previewDelivery,recipient:address?.recipient??"کاربر نمونه (بدون آدرس)",company:legalPreview?previewAccount.company?.name??null:null,paymentMethod};setPreviewOrders(v=>[...v,next]);setSelectedPreviewOrder(next.id);setPreviewCart({});setSelectedSeller(null);setSellerDrafts({});setPreviewPage("success");}}/> : previewPage !== "detail" && <BuyerPreviewAccount key={previewPage} page={previewPage} state={previewAccount} setState={setPreviewAccount} onNavigate={page=>{if(accountReturn&&page==="account"){setAccountReturn(null);setPreviewPage("checkout");}else setPreviewPage(page);}} onLogout={onLogout} onCatalog={openCatalog}/>}
      </ScrollView>
      {bottomNavigation}
    </SafeAreaView>;
  }

  if (detailId !== null) return (
    <BuyerProductDetailScreen key={detailId} id={detailId} active={active} catalog={catalog} onCart={onCart}
      publishedCategories={browse.categories.status === "ok" ? browse.categories.data : []}
      onBack={() => { setDetailId(null); void controller.refreshCategories(); }} />
  );

  const categories = browse.categories;
  const products = browse.products;
  return (
    <SafeAreaView style={styles.safeArea} edges={["top", "bottom"]}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.cream} />
      <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView ref={scroll} style={styles.fill} contentContainerStyle={styles.scrollBody}
          keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          {catalogOpen ? <View style={styles.journeyHeader} testID="buyer-products-227-8"><Pressable accessibilityRole="button" accessibilityLabel="بازگشت به خانه" onPress={returnHome} style={styles.bellButton}><FigmaIcon name="arrow-left" size={20}/></Pressable><Text accessibilityRole="header" style={styles.journeyTitle}>کالاها و خدمات</Text><Image source={logo} resizeMode="contain" style={styles.journeyLogo}/></View> : <View style={styles.header}>
            <Pressable onPress={() => designPreview ? setPreviewPage("notifications") : onSupport()} accessibilityRole="button" accessibilityLabel="اعلان‌ها و پشتیبانی" style={styles.bellButton}>
              <FigmaIcon name="bell" size={20} />
            </Pressable>
            <View style={styles.greeting}>
              <Text style={styles.greetingEyebrow}>سلام، روزت بخیر</Text>
              <Text style={styles.greetingTitle}>به حنا خوش آمدید</Text>
            </View>
            <Image source={logo} resizeMode="contain" style={styles.logo} accessibilityLabel="حنا" />
          </View>}

          {previewSession && !designPreview ? <Text style={styles.previewNotice}>ورود آزمایشی · کاتالوگ عمومی</Text> : null}

          <View style={styles.searchRow}>
            <Pressable accessibilityRole="button" accessibilityLabel="فیلترهای جست‌وجو" onPress={() => { if (catalogOpen) setCatalogFilterOpen(true); else if (designPreview) setFilterOpen(value=>!value); else {setCatalogOpen(true);setCatalogFilterOpen(true);} }} style={styles.searchTool}>
              <FigmaIcon name="sliders" size={18} color="#8E8E93" />
            </Pressable>
            <TextInput accessibilityLabel="جست‌وجو در نام کالاها" style={styles.searchInput}
              placeholder={catalogOpen?"جست‌وجوی کالاها و خدمات...":"جست‌وجوی کالا یا دسته..."} placeholderTextColor="#8E8E93"
              textAlign="right" returnKeyType="search" maxLength={80} value={draftSearch}
              onChangeText={(value) => { setDraftSearch(value); setSearchError(""); }} onSubmitEditing={search} />
            <Pressable accessibilityRole="button" accessibilityLabel="جست‌وجو" onPress={search} style={styles.searchButton}>
              <FigmaIcon name="search" size={20} />
            </Pressable>
          </View>
          {searchError ? <Text accessibilityRole="alert" style={styles.searchError}>{searchError}</Text> : null}
          {catalogOpen ? <>
            <View style={styles.filters}>
              {designPreview && <Pressable accessibilityRole="button" onPress={()=>{resetFilters();setCatalogOffers(false);setCatalogSort("today");setCatalogAll(true);}} style={styles.filterChip}><Text style={styles.filterText}>نمونه کالا</Text></Pressable>}
              <Pressable accessibilityRole="button" accessibilityState={{expanded:catalogPanel}} onPress={()=>designPreview?setCatalogFilterOpen(true):setCatalogPanel(v=>!v)} style={styles.filterChip}><Text style={styles.filterText}>دسته‌بندی‌ها</Text></Pressable>
              {designPreview && <Pressable accessibilityRole="button" accessibilityState={{selected:catalogOffers}} onPress={()=>setCatalogOffers(v=>!v)} style={[styles.filterChip,catalogOffers&&styles.filterChipActive]}><Text style={[styles.filterText,catalogOffers&&styles.filterTextActive]}>پیشنهادها</Text></Pressable>}
            </View>
            <View style={styles.catalogControls}>{designPreview?<View style={styles.catalogChips}>{([["today","پیشنهادهای امروز"],["cheapest","ارزان‌ترین"],["expensive","گران‌ترین"],["discounted","تخفیف‌دارها"]] as const).map(([sort,label])=><Pressable key={sort} accessibilityRole="button" accessibilityState={{selected:sort===catalogSort}} onPress={()=>{setCatalogSort(sort);if(sort==="today")setCatalogAll(false);}} style={[styles.filterChip,sort===catalogSort&&styles.filterChipActive]}><Text style={styles.filterText}>{label}</Text></Pressable>)}</View>:<Text style={styles.emptyText}>ترتیب کاتالوگ</Text>}<Pressable accessibilityRole="button" accessibilityLabel="فیلتر پیشرفته" onPress={()=>setCatalogFilterOpen(true)}><Text style={styles.designPrice}>فیلتر پیشرفته{designPreview&&(catalogCategories.length+catalogFeatures.length+previewCatalogFilterCount(null,{...appliedPreviewFilters,credit:false}))>0?" ("+persianNumber((catalogCategories.length+catalogFeatures.length+previewCatalogFilterCount(null,{...appliedPreviewFilters,credit:false})))+")":""}</Text></Pressable></View>
            {catalogPanel && <View style={[styles.previewPanel,{marginHorizontal:20}]}><Text style={styles.emptyTitle}>دسته‌بندی‌ها</Text><View style={styles.catalogChips}>{designPreview ? REVIEW_CATALOG_CATEGORIES.map(({slug,label})=><Pressable key={slug} accessibilityRole="button" accessibilityState={{selected:catalogCategories.includes(slug)}} onPress={()=>setCatalogCategories(v=>v.includes(slug)?v.filter(x=>x!==slug):[...v,slug])} style={[styles.filterChip,catalogCategories.includes(slug)&&styles.filterChipActive]}><Text style={[styles.filterText,catalogCategories.includes(slug)&&styles.filterTextActive]}>{label}</Text></Pressable>) : categories.status==="ok" ? categories.data.map(category=><Pressable key={category.id} accessibilityRole="button" accessibilityState={{selected:browse.categoryId===category.id}} onPress={()=>controller.chooseCategory(category.id)} style={[styles.filterChip,browse.categoryId===category.id&&styles.filterChipActive]}><Text style={[styles.filterText,browse.categoryId===category.id&&styles.filterTextActive]}>{category.name}</Text></Pressable>) : <Text style={styles.emptyText}>دسته‌بندی‌ها در دسترس نیستند.</Text>}</View><Pressable accessibilityRole="button" onPress={()=>{resetFilters();setCatalogOffers(false);if(!designPreview)controller.restoreLocation({categoryId:null,search:"",page:1});setCatalogPanel(false);}}><Text style={styles.sectionLink}>پاک کردن فیلترها</Text></Pressable></View>}
            {!designPreview && <Pressable accessibilityRole="button" style={[styles.previewPanel,{marginHorizontal:20}]} onPress={()=>{if(!isSignedIn){onLogin();return;}setLocalMode(v=>!v);}}><Text style={styles.sectionLink}>قیمت و موجودی فروشگاه‌های نزدیک</Text></Pressable>}
            {!designPreview&&localMode&&active&&isSignedIn?<BuyerLocalCatalog api={api} catalog={catalog} categoryId={browse.categoryId} search={browse.search} onClose={()=>setLocalMode(false)} onAddresses={onAddresses} onDetail={setDetailId} onCart={id=>onCart(id)}/>:designPreview ? <>
              <Text style={styles.designNotice}>محصولات و قیمت‌ها نمونه‌اند؛ خرید واقعی فعال نیست</Text>
              {displayedCatalogProducts.length===0 ? <BuyerCatalogState kind="no-results" onAction={()=>{resetFilters();setCatalogOffers(false);}} /> : <View style={styles.catalogGrid}>{displayedCatalogProducts.map(product=><View key={product.key} style={styles.catalogCard}>
                <Pressable accessibilityRole="button" accessibilityLabel={"جزئیات "+product.name} onPress={()=>openPreviewDetail(product.key)} style={styles.catalogImageWrap}><Image source={product.image} resizeMode="cover" style={styles.catalogImage}/><View style={styles.designBadge}><Text style={styles.designBadgeText}>نمونه کالا</Text></View></Pressable>
                <Text style={styles.designProductName} numberOfLines={2}>{product.name}</Text><Text style={styles.emptyText}>{product.category}</Text><Text style={styles.catalogPrice}>{product.price}</Text>
                <Pressable accessibilityRole="button" accessibilityLabel={"افزودن "+product.name} onPress={()=>changeQuantity(product.key,1)} style={styles.designAddButton}><FigmaIcon name="plus" size={12}/><Text style={styles.addButtonText}>افزودن{previewCart[product.key]?" ("+persianNumber(previewCart[product.key]??0)+")":""}</Text></Pressable>
              </View>)}</View>}
            </> : products.status==="loading" ? <BuyerCatalogState kind="loading" /> : products.status==="unavailable" ? <BuyerCatalogState kind="error" onAction={()=>void controller.refreshProducts()} /> : products.data.items.length===0 ? <BuyerCatalogState kind={browse.search||browse.categoryId?"no-results":"empty"} onAction={()=>{controller.restoreLocation({categoryId:null,search:"",page:1});setDraftSearch("");}} /> : <><View style={styles.catalogGrid}>{products.data.items.map(product=><View key={product.id} style={styles.catalogCard}><Pressable accessibilityRole="button" accessibilityLabel={"جزئیات "+product.name} onPress={()=>setDetailId(product.id)} style={styles.productImagePlaceholder}><MobileCatalogImage catalog={catalog} imageUrl={product.imageUrl} name={product.name}/></Pressable><Text style={styles.designProductName}>{product.name}</Text><Text style={styles.emptyText}>{product.kind==="SERVICE"?"خدمت":"کالا"}</Text><Pressable accessibilityRole="button" accessibilityLabel={(product.kind==="GOOD"?"افزودن ":"جزئیات خدمت ")+product.name} onPress={()=>product.kind==="GOOD"?onCart(product.id):setDetailId(product.id)} style={styles.designAddButton}><Text style={styles.addButtonText}>{product.kind==="GOOD"?"افزودن":"جزئیات"}</Text></Pressable></View>)}</View><View style={styles.catalogControls}><Pressable accessibilityRole="button" disabled={browse.page<=1} onPress={()=>controller.previousPage()}><Text style={styles.sectionLink}>صفحه قبل</Text></Pressable><Text style={styles.emptyText}>{persianNumber(browse.page)}</Text><Pressable accessibilityRole="button" disabled={browse.page*BROWSE_PAGE_SIZE>=products.data.total} onPress={()=>controller.nextPage()}><Text style={styles.sectionLink}>صفحه بعد</Text></Pressable></View></>}
          </> : <>
          {designPreview && filterOpen && <View style={styles.previewPanel}><Text style={styles.emptyTitle}>فیلترهای جست‌وجو</Text><Text style={styles.emptyText}>دسته و نوع پیشنهاد را انتخاب کنید.</Text><Pressable accessibilityRole="button" onPress={() => { resetFilters(); setFilterOpen(false); }}><Text style={styles.sectionLink}>پاک کردن فیلترها</Text></Pressable></View>}

          <View style={styles.filters}>
            {([["طرح ویژه", "طرح ویژه  🔥"], ["کالابرگ", "✓  کالابرگ"], ["٪ تخفیف", "٪  تخفیف‌دار"]] as const).map(([badge, label]) => {
              const selected = designPreview && (designBadge ?? "کالابرگ") === badge;
              return designPreview ? <Pressable key={badge} accessibilityRole="button" accessibilityState={{ selected: designBadge === badge }} onPress={() => setDesignBadge(current => current === badge ? null : badge)} style={[styles.filterChip, selected && styles.filterChipActive]}><Text style={[styles.filterText, selected && styles.filterTextActive]}>{label}</Text></Pressable> : <View key={badge} accessibilityState={{disabled:true}} accessibilityLabel={label+"، هنوز فعال نیست"} style={[styles.filterChip,{opacity:.55}]}><Text style={styles.filterText}>{label}</Text></View>;
            })}
          </View>

          <Pressable accessibilityRole="button" accessibilityLabel={designPreview?"مشاهده تخفیف‌ها و طرح‌ها":"مشاهده همه کالاها"}
            onPress={() => { if (designPreview) { setDesignBadge(null); setDesignCategory(null); scrollToSuggestions(); } else { setCatalogOpen(true); scroll.current?.scrollTo({y:0,animated:false}); } }} style={styles.heroCard}>
            <Image source={hero} resizeMode="cover" style={styles.heroImage} />
            <View style={styles.heroShade} />
            <Text style={styles.heroTitle}>خرید روزمره، با اثری فراتر از خرید</Text>
            <Text style={styles.heroCopy}>کالاها و نیازهای خود را انتخاب کن؛ حنا مناسب‌ترین گزینه‌های نزدیک را برایت پیدا می‌کند و مقایسه می‌کند.</Text>
            <View style={styles.heroBottom}>
              <View style={styles.heroArrow}><FigmaIcon name="arrow-left" size={18} /></View>
              <View style={styles.heroCta}><Text style={styles.heroCtaText}>{designPreview?"تخفیف‌ها و طرح‌ها":"مشاهده کالاها"}</Text></View>
            </View>
          </Pressable>

          <View style={styles.infoBanner}>
            <Text style={styles.infoText}>انتخابت را کامل کن؛ حنا گزینه‌های نزدیک را برایت مقایسه می‌کند.</Text>
            <View style={styles.infoIcon}><FigmaIcon name="info" size={20} /></View>
          </View>

          <View style={styles.sectionHeadingRow} onLayout={event => { suggestionsY.current = event.nativeEvent.layout.y; }}>
            <Pressable accessibilityRole="button" accessibilityLabel="همه پیشنهادها" onPress={openCatalog}><Text style={styles.sectionLink}>همه پیشنهادها</Text></Pressable>
            <Text accessibilityLabel="کالاها را در حنا مرور کنید" style={styles.sectionHeading}>پیشنهادهای امروز</Text>
          </View>
          {designPreview ? (
            <>
              <Text accessibilityLabel="پیش‌نمایش طراحی؛ محصولات و قیمت‌ها نمونه هستند و خرید واقعی فعال نیست" style={styles.designNotice}>پیش‌نمایش طراحی · قیمت‌ها نمونه‌اند؛ خرید واقعی فعال نیست</Text>
              {designProducts.length === 0 ? <View style={styles.emptyProducts}><Text style={styles.emptyTitle}>نمونه‌ای برای این انتخاب وجود ندارد</Text><Pressable onPress={() => { setDesignBadge(null); setDesignCategory(null); setDesignQuery(""); setDraftSearch(""); }}><Text style={styles.sectionLink}>نمایش همه نمونه‌ها</Text></Pressable></View> :
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.designRailViewport} contentContainerStyle={styles.designProductRail}>
                {designProducts.map(product => <View key={product.key} style={styles.designProductCard}>
                  <Pressable accessibilityRole="button" accessibilityLabel={"جزئیات " + product.name} onPress={() => openPreviewDetail(product.key)} style={styles.designProductImageWrap}><Image source={product.image} resizeMode="cover" style={styles.designProductImage}/><View style={styles.designBadge}><Text style={styles.designBadgeText}>{product.badge}</Text></View></Pressable>
                  <View style={styles.designProductText}><Text style={styles.designProductName} numberOfLines={2}>{product.name}</Text><Text style={styles.designPrice}>{product.price}</Text><Text style={styles.designOldPrice}>{product.oldPrice || " "}</Text></View>
                  <Pressable accessibilityRole="button" accessibilityLabel={"افزودن " + product.name} onPress={() => changeQuantity(product.key,1)} style={styles.designAddButton}><FigmaIcon name="plus" size={12}/><Text style={styles.addButtonText}> افزودن{previewCart[product.key] ? " (" + persianNumber(previewCart[product.key] ?? 0) + ")" : ""}</Text></Pressable>
                </View>)}
              </ScrollView>}
            </>
          ) : products.status === "loading" ? (
            <View style={styles.emptyProducts}><Text style={styles.emptyText}>در حال دریافت پیشنهادها…</Text></View>
          ) : products.status === "unavailable" ? (
            <View style={styles.emptyProducts}>
              <Text style={styles.emptyText}>پیشنهادها در دسترس نیستند.</Text>
              <Pressable onPress={() => void controller.refreshProducts()} style={styles.retryButton}><Text style={styles.retryText}>تلاش دوباره</Text></Pressable>
            </View>
          ) : products.data.items.length === 0 ? (
            <View style={styles.emptyProducts}>
              <Text style={styles.emptyTitle}>هنوز کالایی برای نمایش نداریم</Text>
              <Text style={styles.emptyText}>{browse.search || browse.categoryId ? "در این جست‌وجو کالای منتشرشده‌ای پیدا نشد." : "کالاهای منتشرشدهٔ حنا بعد از اتصال کاتالوگ اینجا نمایش داده می‌شوند."}</Text>
            </View>
          ) : (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.productRail}>
              {products.data.items.map((product) => (
                <Pressable key={product.id} style={styles.productCard} accessibilityRole="button"
                  accessibilityLabel={`جزئیات ${product.name}`} onPress={() => setDetailId(product.id)}>
                  <View style={styles.productImagePlaceholder}><MobileCatalogImage catalog={catalog} imageUrl={product.imageUrl} name={product.name}/></View>
                  <Text style={styles.productName} numberOfLines={2}>{product.name}</Text>
                  <Text style={styles.productKind}>{product.kind === "SERVICE" ? "خدمت" : "کالا"}</Text>
                  <Pressable accessibilityRole="button" accessibilityLabel={(product.kind==="GOOD"?"افزودن ":"جزئیات خدمت ")+product.name} onPress={(event) => { event.stopPropagation(); product.kind==="GOOD"?onCart(product.id):setDetailId(product.id); }} style={styles.addButton}><FigmaIcon name={product.kind==="GOOD"?"plus":"arrow-left"} size={12} /><Text style={styles.addButtonText}>{product.kind==="GOOD"?" افزودن":" جزئیات"}</Text></Pressable>
                </Pressable>
              ))}
            </ScrollView>
          )}

          <View style={styles.sectionHeadingRow}>
            <Pressable accessibilityRole="button" accessibilityLabel="مشاهده همه" onPress={openCatalog}><Text style={styles.sectionLink}>مشاهده همه</Text></Pressable>
            <Text style={styles.sectionHeading}>دسته‌بندی‌های محبوب</Text>
          </View>
          {designPreview ? (
            <View style={styles.designCategoryRail}>{homeDesignCategories.map((name,index) => <Pressable key={name} accessibilityRole="button" accessibilityLabel={name + "، دسته نمونه"} accessibilityState={{selected:designCategory===name}} onPress={() => { setDesignCategory(current=>current===name?null:name); setDesignBadge(null); }} style={styles.designCategoryItem}><Image source={categoryArt[index]} resizeMode="cover" style={[styles.categoryImage, designCategory===name && styles.designCategorySelected]}/><Text style={styles.categoryName}>{name}</Text></Pressable>)}</View>
          ) : categories.status === "loading" ? <Text style={styles.categoryNotice}>در حال دریافت دسته‌بندی‌ها…</Text>
            : categories.status === "unavailable" ? (
              <View style={styles.categoryUnavailable}>
                <Text style={styles.categoryNotice}>دسته‌بندی‌ها در دسترس نیستند.</Text>
                <Pressable onPress={() => void controller.refreshCategories()}><Text style={styles.sectionLink}>تلاش دوباره</Text></Pressable>
              </View>
            ) : categories.data.length === 0 ? (
              <View style={styles.categoryUnavailable}><Text style={styles.categoryNotice}>هنوز دسته‌بندی قابل نمایشی نداریم.</Text></View>
            ) : (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.categoryRail}>
                {categories.data.map((category) => (
                  <Pressable key={category.id} accessibilityRole="button" accessibilityLabel={category.name}
                    accessibilityState={{ selected: browse.categoryId === category.id }}
                    onPress={() => { controller.chooseCategory(category.id); setCatalogOpen(true); scroll.current?.scrollTo({y:0,animated:false}); }} style={styles.categoryItem}>
                    {categoryImage(category.name)?<Image source={categoryImage(category.name)!} style={styles.categoryImage} />:<View style={[styles.categoryImage,{alignItems:"center",justifyContent:"center",backgroundColor:colors.beige}]}><FigmaIcon name="cart" size={28}/></View>}
                    <Text style={styles.categoryName} numberOfLines={1}>{category.name}</Text>
                  </Pressable>
                ))}
              </ScrollView>
            )}

          {browse.categoryRecovery && categories.status === "ok" ? <Text accessibilityRole="alert" style={styles.categoryRecovery}>دسته‌بندی انتخاب‌شده دیگر منتشر نیست؛ همهٔ دسته‌ها نمایش داده می‌شوند.</Text> : null}
          {(designPreview ? designQuery : browse.search) ? <Pressable onPress={() => { setDraftSearch(""); if (designPreview) setDesignQuery(""); else controller.submitSearch(""); }} style={styles.clearSearch}><Text style={styles.sectionLink}>پاک کردن جست‌وجو</Text></Pressable> : null}
          </>}
        </ScrollView>
        {bottomNavigation}

      </KeyboardAvoidingView>
      <BuyerCatalogFilterSheet visible={catalogFilterOpen} preview={designPreview}
       categories={designPreview?REVIEW_CATALOG_CATEGORIES.map(c=>({id:c.slug,label:c.slug==="local-dairy"?"لبنیات محلی و تخم‌مرغ":c.label})):
        categories.status==="ok"?categories.data.map(item=>({id:item.id,label:item.name})):[]}
       selectedCategory={browse.categoryId} selectedPreviewCategories={catalogCategories} selectedFeatures={catalogFeatures}
       applied={appliedPreviewFilters} onClose={()=>setCatalogFilterOpen(false)}
       onApply={(category,filters,previewCategories,features)=>{if(designPreview){setCatalogCategories(previewCategories.filter((id):id is ReviewCategory=>REVIEW_CATALOG_CATEGORIES.some(c=>c.slug===id)));setCatalogFeatures(features);setAppliedPreviewFilters(filters);}
        else if(categories.status==="ok")controller.chooseCategory(category);
        setCatalogPanel(false);setCatalogFilterOpen(false);}}/>
    </SafeAreaView>
  );
}

const persianNumber = (value: number) => value.toLocaleString("fa-IR");
const rtl = { textAlign: "right", writingDirection: "rtl" } as const;
const styles = StyleSheet.create({
  fill: { flex: 1 }, safeArea: { flex: 1, backgroundColor: colors.cream },
  scrollBody: { flexGrow: 1, paddingBottom: 18, backgroundColor: colors.cream },
  header: { height: 63, paddingHorizontal: 20, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  bellButton: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.surface, borderWidth: 1, borderColor: "#F0E7DD", alignItems: "center", justifyContent: "center" },
  greeting: { flex: 1, alignItems: "flex-end", paddingRight: 16 },
  greetingEyebrow: { color: "#8E8E93", fontSize: 11, ...rtl }, greetingTitle: { color: colors.charcoal, fontSize: 12, fontWeight: "700", ...rtl },
  logo: { width: 119, height: 47 }, previewNotice: { marginHorizontal: 20, color: colors.teal, backgroundColor: colors.paleTeal, padding: 8, borderRadius: 8, fontSize: 11, ...rtl },
  searchRow: { height: 46, marginHorizontal: 20, marginTop: 8, flexDirection: "row", alignItems: "center", borderWidth: 1, borderColor: "#F0E7DD", borderRadius: 13, backgroundColor: colors.surface, paddingHorizontal: 12 },
  searchTool: { width: 28, alignItems: "center" },
  searchInput: { flex: 1, minWidth: 0, color: colors.charcoal, fontSize: 13, paddingHorizontal: 10, ...rtl },
  searchButton: { width: 28, alignItems: "center" },
  searchError: { marginHorizontal: 22, marginTop: 4, color: colors.error, fontSize: 11, ...rtl },
  filters: { height: 56, paddingHorizontal: 20, paddingTop: 8, flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 8 },
  filterChip: { backgroundColor: colors.surface, borderColor: "#F0E7DD", borderWidth: 1, borderRadius: 20, paddingHorizontal: 12, height: 34, justifyContent: "center" },
  filterChipActive: { backgroundColor: colors.teal, borderColor: colors.teal }, filterText: { color: colors.charcoal, fontSize: 12, fontWeight: "600" }, filterTextActive: { color: colors.surface },
  heroCard: { height: 158, marginHorizontal: 20, marginTop: 1, borderRadius: 20, overflow: "hidden", paddingHorizontal: 18, paddingTop: 16, paddingBottom: 14, justifyContent: "space-between", elevation: 4, shadowColor: "#000", shadowOpacity: 0.18, shadowRadius: 8, shadowOffset: { width: 0, height: 5 } },
  heroImage: { ...StyleSheet.absoluteFill, width: undefined, height: undefined }, heroShade: { ...StyleSheet.absoluteFill, backgroundColor: "rgba(15,91,90,0.85)" },
  heroTitle: { color: colors.surface, fontSize: 20, lineHeight: 28, fontWeight: "800", ...rtl }, heroCopy: { color: colors.surface, fontSize: 13, lineHeight: 20, ...rtl },
  heroBottom: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" }, heroArrow: { backgroundColor: colors.surface, width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  heroCta: { backgroundColor: colors.terracotta, borderRadius: 9, paddingHorizontal: 12, paddingVertical: 6 }, heroCtaText: { color: colors.surface, fontSize: 12, fontWeight: "700" },
  infoBanner: { minHeight: 64, marginHorizontal: 20, marginTop: 20, backgroundColor: "#E7F3F2", borderWidth: 1, borderColor: colors.teal, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8, flexDirection: "row", alignItems: "center", gap: 10 },
  infoText: { flex: 1, color: colors.teal, fontSize: 13, lineHeight: 20, fontWeight: "600", ...rtl }, infoIcon: { width: 32, height: 32, backgroundColor: colors.surface, borderRadius: 9, alignItems: "center", justifyContent: "center" },
  sectionHeadingRow: { marginTop: 20, paddingHorizontal: 20, height: 24, flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  sectionHeading: { color: colors.charcoal, fontSize: 15, fontWeight: "800", ...rtl }, sectionLink: { color: colors.terracotta, fontSize: 11, fontWeight: "700", ...rtl },
  emptyProducts: { minHeight: 128, marginTop: 9, marginHorizontal: 20, padding: 14, backgroundColor: colors.surface, borderRadius: 16, borderWidth: 1, borderColor: "#F0E7DD", justifyContent: "center", gap: 5 },
  emptyTitle: { color: colors.charcoal, fontSize: 13, fontWeight: "700", ...rtl }, emptyText: { color: "#8E8E93", fontSize: 11, lineHeight: 18, ...rtl },
  retryButton: { alignSelf: "flex-end", paddingHorizontal: 12, paddingVertical: 7, marginTop: 6, borderColor: colors.teal, borderWidth: 1, borderRadius: 8 }, retryText: { color: colors.teal, fontSize: 11, fontWeight: "700" },
  productRail: { gap: 10, paddingHorizontal: 20, paddingTop: 9, flexDirection: "row-reverse" }, productCard: { width: 138, minHeight: 208, backgroundColor: colors.surface, borderRadius: 15, padding: 8, alignItems: "stretch", elevation: 2, shadowOpacity: 0.08, shadowRadius: 5, shadowOffset: { width: 0, height: 2 } },
  productImagePlaceholder: { height: 104, borderRadius: 10, backgroundColor: "#F3EADF", alignItems: "center", justifyContent: "center" }, productPlaceholderGlyph: { color: colors.terracotta, fontSize: 30 }, productName: { minHeight: 36, marginTop: 7, color: colors.charcoal, fontSize: 12, fontWeight: "700", ...rtl }, productKind: { color: colors.teal, fontSize: 10, marginTop: 2, ...rtl },
  addButton: { height: 31, borderWidth: 1, borderColor: colors.terracotta, borderRadius: 8, flexDirection: "row", alignItems: "center", justifyContent: "center", marginTop: 7 }, addButtonText: { color: colors.terracotta, fontSize: 11, fontWeight: "700" },
  categoryRail: { gap: 18, paddingHorizontal: 25, paddingTop: 12, paddingBottom: 16, flexDirection: "row-reverse" }, categoryItem: { width: 70, alignItems: "center", gap: 6 }, categoryImage: { width: 64, height: 64, borderRadius: 32 }, categoryName: { color: colors.teal, fontSize: 14, fontWeight: "700", maxWidth: 70, ...rtl },
  categoryNotice: { color: "#8E8E93", fontSize: 11, paddingHorizontal: 20, paddingTop: 12, ...rtl }, categoryUnavailable: { minHeight: 90, justifyContent: "center", gap: 8 }, categoryRecovery: { marginHorizontal: 20, marginTop: 8, color: colors.teal, fontSize: 11, ...rtl }, clearSearch: { padding: 20, alignItems: "flex-end" },
  bottomNav: { height: 84, paddingHorizontal: 0, paddingTop: 10, paddingBottom: 20, backgroundColor: colors.surface, borderTopWidth: 1, borderTopColor: "#EFEAE3", flexDirection: "row", justifyContent: "space-around" }, navItem: { flex: 1, alignItems: "center", justifyContent: "center", gap: 4 }, navInactive: { opacity: 0.55 }, navLabel: { color: colors.teal, fontSize: 10, ...rtl },
  designNotice: { marginHorizontal: 20, marginTop: 4, color: colors.teal, fontSize: 10, ...rtl },
  designRailViewport: { direction: "rtl" },
  designProductRail: { flexDirection: "row", gap: 10, paddingHorizontal: 20, paddingTop: 9, paddingBottom: 6 },
  designProductCard: { width: 140, height: 240, backgroundColor: colors.surface, borderRadius: 16, padding: 12, justifyContent: "space-between", borderWidth: 1, borderColor: "#F0E7DD", elevation: 2, shadowColor: "#000", shadowOpacity: 0.09, shadowRadius: 4, shadowOffset: { width: 0, height: 3 } },
  designProductImageWrap: { width: 116, height: 100, borderRadius: 11, overflow: "hidden", position: "relative" },
  designProductImage: { width: 116, height: 100 },
  designBadge: { position: "absolute", right: 4, top: 4, backgroundColor: colors.terracotta, paddingHorizontal: 7, paddingVertical: 3, borderRadius: 4 },
  designBadgeText: { color: colors.surface, fontSize: 10, fontWeight: "700", ...rtl },
  designProductText: { flex: 1, justifyContent: "flex-end", paddingBottom: 6 },
  designProductName: { fontSize: 12, lineHeight: 18, fontWeight: "700", color: colors.charcoal, ...rtl },
  designPrice: { fontSize: 12, lineHeight: 18, fontWeight: "700", color: colors.teal, ...rtl },
  designOldPrice: { fontSize: 10, lineHeight: 14, color: "#8E8E93", textDecorationLine: "line-through", ...rtl },
  designAddButton: { minHeight: 32, borderWidth: 1, borderColor: colors.terracotta, backgroundColor: "#FBF0EB", borderRadius: 8, flexDirection: "row", alignItems: "center", justifyContent: "center" },
  designCategoryRail: { flexDirection: "row", justifyContent: "space-between", gap: 8, paddingHorizontal: 20, paddingTop: 12, paddingBottom: 16 },
  designCategoryItem: { flex: 1, minWidth: 0, alignItems: "center", gap: 8 },
  designCategorySelected: { borderWidth: 2, borderColor: colors.teal },
  previewHeader: { paddingHorizontal: 20, paddingVertical: 14, flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderBottomWidth: 1, borderBottomColor: "#F0E7DD" },
  previewBack: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" },
  previewHeading: { fontSize: 18, fontWeight: "700", color: colors.teal, ...rtl },
  previewBody: { padding: 20, gap: 12, paddingBottom: 30 },
  previewPanel: { marginHorizontal: 0, padding: 16, borderRadius: 16, backgroundColor: colors.surface, borderWidth: 1, borderColor: "#F0E7DD", gap: 8 },
  previewCartRow: { flexDirection: "row-reverse", padding: 12, gap: 12, borderRadius: 16, backgroundColor: colors.surface, borderWidth: 1, borderColor: "#F0E7DD" },
  previewCartImage: { width: 76, height: 76, borderRadius: 10 },
  previewCartInfo: { flex: 1, minWidth: 0, gap: 6 },
  quantityRow: { flexDirection: "row-reverse", gap: 8, alignItems: "center" },
  quantityButton: { width: 36, height: 36, borderRadius: 8, backgroundColor: colors.paleTeal, alignItems: "center", justifyContent: "center" },
  quantityText: { color: colors.teal, fontSize: 14, fontWeight: "700" },
  previewPrimary: { padding: 14, borderRadius: 12, backgroundColor: colors.teal, alignItems: "center" },
  previewPrimaryText: { color: colors.surface, fontSize: 14, fontWeight: "700" },
  previewDetailImage: { width: "100%", height: 220, borderRadius: 16 },
  journeyHeader: { height: 56, paddingHorizontal:20, flexDirection:"row", alignItems:"center", justifyContent:"space-between", gap:8 },
  journeyLogo: {width:80,height:36},
  journeyTitle: {flex:1, color:colors.charcoal,fontSize:18,fontWeight:"700",textAlign:"center"},
  catalogControls: {paddingHorizontal:20,paddingVertical:8,flexDirection:"row",alignItems:"center",justifyContent:"space-between",gap:8},
  catalogChips:{flexDirection:"row-reverse",flexWrap:"wrap",gap:8},
  catalogGrid:{paddingHorizontal:20,paddingTop:8,paddingBottom:16,flexDirection:"row-reverse",flexWrap:"wrap",justifyContent:"space-between",rowGap:16},
  catalogCard:{width:"48%",backgroundColor:colors.surface,borderWidth:1,borderColor:"#F0E7DD",borderRadius:16,padding:11,gap:6},
  catalogImageWrap:{height:100,borderRadius:11,overflow:"hidden",position:"relative"},
  catalogImage:{width:"100%",height:100},
  catalogPrice:{color:colors.teal,fontSize:14,fontWeight:"700",...rtl},
  detailTitle:{color:colors.charcoal,fontSize:20,fontWeight:"800",...rtl},
  detailPrice:{color:colors.teal,fontSize:19,fontWeight:"800",...rtl},
  detailPurchase:{flexDirection:"row",alignItems:"center",backgroundColor:colors.surface,padding:10,borderRadius:16,borderWidth:1,borderColor:"#F0E7DD",gap:12},
  terracottaButton:{backgroundColor:colors.terracotta,borderRadius:12,padding:14,alignItems:"center",justifyContent:"center"},
  comparisonNotice:{backgroundColor:colors.paleTeal,borderColor:colors.teal,borderWidth:1,borderRadius:16,padding:16,gap:10},
  summaryRow:{flexDirection:"row",alignItems:"center",justifyContent:"space-between",gap:8},
  summaryValue:{color:colors.charcoal,fontSize:13,fontWeight:"700"},
  summaryBorder:{borderTopWidth:1,borderColor:"#F0E7DD",paddingTop:12},
  modalBackdrop: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(35,31,28,0.28)" }, accountSheet: { backgroundColor: colors.cream, paddingHorizontal: 22, paddingTop: 12, paddingBottom: 30, borderTopLeftRadius: 24, borderTopRightRadius: 24, gap: 10 }, sheetHandle: { alignSelf: "center", width: 38, height: 4, borderRadius: 3, backgroundColor: "#D5CFC8", marginBottom: 6 }, accountHeading: { color: colors.charcoal, fontSize: 17, fontWeight: "800", marginBottom: 2, ...rtl }, accountAction: { minHeight: 48, paddingHorizontal: 14, borderRadius: 12, backgroundColor: colors.surface, justifyContent: "center" }, accountActionText: { color: colors.charcoal, fontSize: 13, fontWeight: "600", ...rtl }, accountLogout: { backgroundColor: colors.paleTeal }, accountLogoutText: { color: colors.teal, fontWeight: "700" },
});
