import {useEffect,useState} from "react";
import {Pressable,ScrollView,StyleSheet,Text,View} from "react-native";
import {SafeAreaView} from "react-native-safe-area-context";
import {checkoutMoney,type BuyerImpactReport} from "../../../packages/buyer-commerce/contracts.ts";
import type {MobileCommerceClient} from "./mobile-commerce.ts";
import {colors} from "./theme";
const months=["فروردین","اردیبهشت","خرداد","تیر","مرداد","شهریور","مهر","آبان","آذر","دی","بهمن","اسفند"];
const format=(n:number)=>new Intl.NumberFormat("fa-IR").format(n);
export function BuyerSocialReportsScreen({api,onBack}:{api:MobileCommerceClient;onBack:()=>void}){
 const [reports,setReports]=useState<BuyerImpactReport[]|null>(null),[error,setError]=useState(false),[retry,setRetry]=useState(0);
 useEffect(()=>{let active=true;setReports(null);setError(false);void api.impactReports().then(r=>{if(active)setReports(r);}).catch(()=>{if(active)setError(true);});return()=>{active=false;};},[api,retry]);
 const button=(label:string,run:()=>void)=><Pressable accessibilityRole="button" onPress={run} style={styles.button}><Text style={styles.text}>{label}</Text></Pressable>;
 return <SafeAreaView style={styles.safe}><ScrollView contentContainerStyle={styles.content}>{button("بازگشت",onBack)}<Text style={styles.title}>گزارش ماهانه حنا</Text>
 <Text style={styles.text}>نتایج خریدهای واقعی و مصرف ثبت‌شده اعتبار حمایتی. این گزارش به معنای کمک مالی شخصی هر خریدار نیست.</Text>
 {error?<><Text accessibilityRole="alert" style={styles.text}>گزارش‌ها فعلاً دریافت نشد.</Text>{button("تلاش دوباره",()=>setRetry(n=>n+1))}</>:reports===null?<Text style={styles.text}>در حال دریافت گزارش‌ها…</Text>:reports.length===0?<Text style={styles.text}>در انتظار گزارش تأییدشده</Text>:reports.map(r=><View key={r.id} style={styles.card}><Text style={styles.heading}>{months[r.month-1]} {format(r.year)}</Text>
 <Text style={styles.text}>خریدهای تکمیل‌شده: {format(r.completedOrders)}</Text><Text style={styles.text}>مبلغ خالص خریدها: {checkoutMoney(r.netPurchasesRial)}</Text><Text style={styles.text}>خرید با اعتبار حمایتی: {format(r.supportFundedOrders)}</Text><Text style={styles.text}>مصرف اعتبار حمایتی: {checkoutMoney(r.supportSpentRial)}</Text><Text style={styles.text}>خانوارهای دارای شناسه ثبت‌شده در تخصیص: {format(r.verifiedHouseholds)}</Text><Text style={styles.text}>تا زمان انتشار {new Date(r.publishedAtUtc).toLocaleDateString("fa-IR")}</Text></View>)}
 </ScrollView></SafeAreaView>;
}
const rtl={textAlign:"right",writingDirection:"rtl",fontFamily:"Estedad_400Regular"} as const;
const styles=StyleSheet.create({safe:{flex:1,backgroundColor:colors.cream},content:{padding:20,gap:16,width:"100%",maxWidth:560,alignSelf:"center"},title:{...rtl,fontFamily:"Estedad_700Bold",fontSize:24,color:colors.charcoal},heading:{...rtl,fontFamily:"Estedad_700Bold",fontSize:18,color:colors.teal},text:{...rtl,fontSize:14,lineHeight:25,color:colors.charcoal},card:{padding:16,borderRadius:14,backgroundColor:colors.surface,borderWidth:1,borderColor:colors.beige,gap:8},button:{padding:12,borderWidth:1,borderColor:colors.teal,borderRadius:10,alignSelf:"flex-start"}});
