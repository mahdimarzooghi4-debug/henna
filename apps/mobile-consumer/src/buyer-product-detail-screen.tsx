import { useEffect, useState } from "react";
import {
  BackHandler, Image, Pressable, ScrollView, StatusBar,
  StyleSheet, Text, View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { BuyerDetailController, type BuyerDetailState } from "./buyer-detail-controller.ts";
import {
  MobileCatalogClient, publishedCategoryName, type CatalogCategory, type CatalogServiceListing,
} from "./mobile-catalog.ts";
import { colors } from "./theme";
import { MobileCatalogImage } from "./mobile-catalog-image";

const logo = require("../assets/figma/logo-badge.png");
const rtl = { textAlign: "right", writingDirection: "rtl" } as const;

/** Owner-approved Figma 480:3/480:5/480:7 — real public detail only. */
export function BuyerProductDetailScreen({
  id, catalog, publishedCategories, onBack, onCart, active=true,
}: { active?:boolean; id: string; catalog: MobileCatalogClient; publishedCategories: readonly CatalogCategory[]; onBack: () => void; onCart: (productId?:string,quantity?:number)=>void }) {
  const [quantity,setQuantity]=useState(1);
  const [state, setState] = useState<BuyerDetailState>({ status: "loading", id });
  const [serviceListings,setServiceListings] = useState<
    {status:"idle"|"loading"|"unavailable";items:CatalogServiceListing[]}
  >({status:"idle",items:[]});
  const [controller] = useState(
    () => new BuyerDetailController(catalog, setState, id),
  );

  useEffect(() => {
    controller.start();
    return () => controller.stop();
  }, [controller]);

  useEffect(() => {
    const detail=state.id===id?state:null;
    if(detail?.status!=="ok" || detail.product.kind!=="SERVICE"){
      setServiceListings({status:"idle",items:[]});
      return;
    }
    const abort=new AbortController();
    setServiceListings({status:"loading",items:[]});
    void catalog.serviceListings(id,abort.signal).then(result=>{
      if(abort.signal.aborted)return;
      setServiceListings(result.status==="ok"
        ?{status:"idle",items:result.data}
        :{status:"unavailable",items:[]});
    });
    return()=>abort.abort();
  },[catalog,id,state]);

  useEffect(() => {
    if (!active) return;
    const subscription = BackHandler.addEventListener(
      "hardwareBackPress", () => { onBack(); return true; },
    );
    return () => subscription.remove();
  }, [onBack, active]);

  const detail: BuyerDetailState = state.id === id
    ? state : { status: "loading", id };
  const categoryName = detail.status === "ok"
    ? publishedCategoryName(detail.product.categoryId, publishedCategories) : null;
  return (
    <SafeAreaView style={styles.safeArea} edges={["top", "bottom"]}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.surface} />
      <ScrollView contentContainerStyle={styles.scrollBody}
        showsVerticalScrollIndicator={false}>
        <View style={styles.header}>
          <Image source={logo} style={styles.logo} resizeMode="contain"
            accessibilityLabel="حنا" />
          <Pressable onPress={onBack} accessibilityRole="button"
            accessibilityLabel="بازگشت به فهرست"
            style={styles.headerBack}>
            <Text style={styles.headerBackText}>بازگشت</Text>
          </Pressable>
        </View>
        <View style={styles.content}>
          <Text style={styles.eyebrow}>جزئیات کاتالوگ عمومی حنا</Text>
          <Text style={styles.title} accessibilityRole="header">
            جزئیات کالا یا خدمت
          </Text>
          <Text style={styles.subtitle}>
            اطلاعات منتشرشده از API حنا؛ کالا را برای بررسی پیشنهادها در سبد نگه دارید.
          </Text>

          {detail.status === "loading" ? (
            <View style={styles.card}>
              <Text accessibilityLiveRegion="polite" style={styles.text}>
                در حال دریافت جزئیات…
              </Text>
            </View>
          ) : detail.status === "missing" ? (
            <View style={styles.card}>
              <Text style={styles.cardTitle} accessibilityRole="header">
                این کالا یا خدمت پیدا نشد
              </Text>
              <Text style={styles.text}>
                این شناسه در کاتالوگ منتشرشدهٔ حنا قابل مشاهده نیست.
              </Text>
            </View>
          ) : detail.status === "unavailable" ? (
            <>
              <View style={styles.card}>
                <Text style={[styles.cardTitle, styles.error]}
                  accessibilityRole="header">
                  دریافت جزئیات تأیید نشد
                </Text>
                <Text style={styles.text} accessibilityRole="alert">
                  قطع ارتباط یا پاسخ نامعتبر به معنای نبود کالا نیست؛ دوباره تلاش کنید.
                </Text>
              </View>
              <Pressable accessibilityRole="button"
                accessibilityLabel="تلاش دوباره برای دریافت جزئیات"
                onPress={() => void controller.refresh()}
                style={styles.primaryButton}>
                <Text style={styles.primaryText}>
                  تلاش دوباره برای دریافت جزئیات
                </Text>
              </Pressable>
            </>
          ) : (
            <>
              <View style={styles.card}>
                <Text style={styles.cardEyebrow}>
                  محتوای منتشرشدهٔ کاتالوگ
                </Text>
                <Text style={styles.cardTitle} accessibilityRole="header">
                  {detail.product.name}
                </Text>
                {detail.product.imageUrl && <View style={{ height: 220, width: "100%" }}><MobileCatalogImage catalog={catalog} imageUrl={detail.product.imageUrl} name={detail.product.name}/></View>}
                <Text style={styles.text}>
                  نوع: {detail.product.kind === "SERVICE" ? "خدمت" : "کالا"}
                </Text>
                <Text style={styles.category}>
                  {categoryName === null ? "نام دسته‌بندی در دسترس نیست" : "دسته‌بندی: " + categoryName}
                </Text>
                {detail.product.description !== null ? (
                  <Text style={styles.description}>
                    {detail.product.description}
                  </Text>
                ) : null}
              </View>
              {detail.product.kind === "GOOD" ? (
                <View style={styles.purchaseRow}>
                  <Pressable accessibilityRole="button" accessibilityLabel="کاهش تعداد محصول" disabled={quantity<=1} onPress={()=>setQuantity(n=>Math.max(1,n-1))} style={styles.quantityButton}><Text style={styles.primaryText}>−</Text></Pressable>
                  <Text accessibilityLabel="تعداد محصول" style={styles.quantityText}>{new Intl.NumberFormat("fa-IR").format(quantity)}</Text>
                  <Pressable accessibilityRole="button" accessibilityLabel="افزایش تعداد محصول" disabled={quantity>=99} onPress={()=>setQuantity(n=>Math.min(99,n+1))} style={styles.quantityButton}><Text style={styles.primaryText}>+</Text></Pressable>
                  <Pressable accessibilityRole="button" accessibilityLabel="انتخاب برای سبد خرید" onPress={()=>onCart(detail.product.id,quantity)} style={[styles.primaryButton,{flex:1}]}>
                    <Text style={styles.primaryText}>افزودن به سبد خرید</Text>
                  </Pressable>
                </View>
              ) : (
                <View style={styles.card}>
                  <Text style={styles.cardTitle} accessibilityRole="header">
                    ارائه‌دهندگان این خدمت
                  </Text>
                  {serviceListings.status==="loading" ? (
                    <Text style={styles.text} accessibilityLiveRegion="polite">
                      در حال دریافت ارائه‌دهندگان…
                    </Text>
                  ) : serviceListings.status==="unavailable" ? (
                    <Text style={styles.error} accessibilityRole="alert">
                      دریافت ارائه‌دهندگان تأیید نشد.
                    </Text>
                  ) : serviceListings.items.length===0 ? (
                    <Text style={styles.text}>
                      در حال حاضر ارائه‌دهنده‌ای برای این خدمت منتشر نشده است.
                    </Text>
                  ) : serviceListings.items.map(item=>(
                    <View key={item.id} style={styles.serviceItem}>
                      <Text style={styles.serviceStore}>{item.storeName}</Text>
                      <Text style={styles.text}>
                        قیمت پایه: {new Intl.NumberFormat("fa-IR").format(item.priceRial)} ریال
                      </Text>
                      <Text style={styles.text}>{item.availabilityNote}</Text>
                    </View>
                  ))}
                </View>
              )}
              <View style={styles.disclosure}>
                <Text style={styles.disclosureText}>
                  {detail.product.kind==="GOOD"
                    ? "قیمت و موجودی قطعی هنگام بررسی پیشنهاد فروشگاه کنترل می‌شوند؛ انتخاب سبد سفارش یا رزرو نیست."
                    : "این اطلاعات، دسترس‌پذیری اعلام‌شده است؛ رزرو زمان، پرداخت بانکی و هماهنگی لجستیک در این مسیر انجام نمی‌شود."}
                </Text>
              </View>
            </>
          )}

          <Pressable onPress={onBack} accessibilityRole="button"
            accessibilityLabel="بازگشت به فهرست کالاها"
            style={styles.backButton}>
            <Text style={styles.backText}>بازگشت به فهرست کالاها</Text>
          </Pressable>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  purchaseRow:{flexDirection:"row",alignItems:"center",gap:8},
  quantityButton:{backgroundColor:colors.teal,borderRadius:8,width:44,height:44,alignItems:"center",justifyContent:"center"},
  quantityText:{fontFamily:"Estedad_700Bold",fontSize:14,color:colors.charcoal},
  safeArea: { flex: 1, backgroundColor: colors.surface },
  scrollBody: { flexGrow: 1, backgroundColor: colors.surface },
  header: {
    height: 80, paddingHorizontal: 20, paddingVertical: 14,
    flexDirection: "row-reverse", alignItems: "center",
    justifyContent: "space-between", backgroundColor: colors.surface,
  },
  logo: { width: 145, height: 48 },
  headerBack: {
    minHeight: 44, minWidth: 64, justifyContent: "center",
    paddingHorizontal: 8,
  },
  headerBackText: { color: colors.teal, fontWeight: "700", fontSize: 14, ...rtl },
  content: {
    width: "100%", maxWidth: 560, alignSelf: "center",
    paddingHorizontal: 20, paddingTop: 25, paddingBottom: 60, gap: 14,
  },
  eyebrow: { color: colors.terracotta, fontSize: 12, fontWeight: "700", ...rtl },
  title: {
    color: colors.charcoal, fontSize: 24, fontWeight: "700",
    lineHeight: 38, ...rtl,
  },
  subtitle: { color: colors.muted, fontSize: 14, lineHeight: 24, ...rtl },
  card: {
    minHeight: 190, borderWidth: 1, borderColor: colors.beige,
    backgroundColor: colors.surface, borderRadius: 16,
    paddingHorizontal: 16, paddingVertical: 17, gap: 10,
  },
  cardTitle: {
    color: colors.teal, fontSize: 19, fontWeight: "700",
    lineHeight: 32, ...rtl,
  },
  error: { color: colors.error },
  cardEyebrow: {
    color: colors.terracotta, fontSize: 12, fontWeight: "700", ...rtl,
  },
  text: { color: colors.muted, fontSize: 14, lineHeight: 26, ...rtl },
  category: { color: colors.muted, fontSize: 13, lineHeight: 24, ...rtl },
  description: { color: colors.muted, fontSize: 14, lineHeight: 26, ...rtl },
  serviceItem: {
    borderTopWidth: 1, borderTopColor: colors.beige,
    paddingTop: 10, marginTop: 4, gap: 4,
  },
  serviceStore: {
    color: colors.teal, fontSize: 15, fontWeight: "700", ...rtl,
  },
  disclosure: {
    backgroundColor: colors.paleTeal, borderRadius: 12,
    paddingHorizontal: 15, paddingVertical: 13,
  },
  disclosureText: { color: colors.teal, fontSize: 13, lineHeight: 25, ...rtl },
  primaryButton: {
    backgroundColor: colors.teal, minHeight: 54, borderRadius: 12,
    justifyContent: "center", paddingHorizontal: 15, paddingVertical: 10,
  },
  primaryText: {
    color: colors.surface, fontSize: 14, fontWeight: "700", ...rtl,
  },
  backButton: {
    borderWidth: 1, borderColor: colors.teal, borderRadius: 12,
    minHeight: 54, justifyContent: "center", paddingHorizontal: 15,
    paddingVertical: 10, backgroundColor: colors.surface,
  },
  backText: { color: colors.teal, fontSize: 14, fontWeight: "700", ...rtl },
});
