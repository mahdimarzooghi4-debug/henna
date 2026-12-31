import {useEffect,useState} from "react";
import {AppState,BackHandler,Pressable,ScrollView,StyleSheet,Text,View} from "react-native";
import {SafeAreaView} from "react-native-safe-area-context";
import {BuyerCommerceError,checkoutMoney,type BuyerAddress} from "../../../packages/buyer-commerce/contracts.ts";
import type {BuyerCredit} from "../../../packages/buyer-commerce/credit-cards.ts";
import type {MobileCommerceClient} from "./mobile-commerce.ts";
import {colors} from "./theme";
type Props={api:MobileCommerceClient;kind:"addresses"|"credits";onBack:()=>void;onLogin:()=>void;onCheckout:()=>void};
const number=(n:number)=>new Intl.NumberFormat("fa-IR").format(n);
export function BuyerAccountLists({api,kind,onBack,onLogin,onCheckout}:Props){
 const [page,setPage]=useState(1),[revision,retry]=useState(0);
 const [data,setData]=useState<(BuyerAddress|BuyerCredit)[]|null>(null),[error,setError]=useState<number|null>(null);
 useEffect(()=>{const sub=BackHandler.addEventListener("hardwareBackPress",()=>{onBack();return true;});return()=>sub.remove();},[onBack]);
 useEffect(()=>{const sub=AppState.addEventListener("change",state=>{if(state==="active")retry(n=>n+1);});return()=>sub.remove();},[]);
 useEffect(()=>{let active=true;setData(null);setError(null);
  void (kind==="addresses"?api.addresses(page):api.creditCards(page)).then(value=>{if(active)setData(value);}).catch(e=>{if(active)setError(e instanceof BuyerCommerceError?e.status:503);});
  return()=>{active=false;};
 },[api,kind,page,revision]);
 const button=(label:string,run:()=>void,disabled=false)=><Pressable accessibilityRole="button" accessibilityState={{disabled}} disabled={disabled} onPress={run} style={[styles.button,disabled&&{opacity:.5}]}><Text style={styles.buttonText}>{label}</Text></Pressable>;
 return <SafeAreaView style={styles.safe}><ScrollView contentContainerStyle={styles.body}>
  <View style={styles.header}>{button("بازگشت",onBack)}<Text accessibilityRole="header" style={styles.title}>{kind==="addresses"?"آدرس‌های من":"اعتبارهای من"}</Text></View>
  {error!==null?<View style={styles.card}><Text accessibilityRole="alert" style={styles.text}>{error===401?"برای مشاهده اطلاعات حساب وارد حنا شوید.":"اطلاعات فعلاً در دسترس نیست."}</Text>{error===401?button("ورود به حنا",onLogin):button("تلاش دوباره",()=>retry(n=>n+1))}</View>:data===null?<Text accessibilityLiveRegion="polite" style={styles.text}>در حال دریافت اطلاعات…</Text>:<>
   {!data.length&&<Text style={styles.text}>{page===1?(kind==="addresses"?"هنوز نشانی ثبت نکرده‌اید.":"اعتباری برای این حساب ثبت نشده است."):"در این صفحه مورد دیگری نیست."}</Text>}
   {data.map(item=><View key={item.id} style={styles.card}>{"text" in item?<Text style={styles.text}>{item.text}</Text>:<>
     <Text style={styles.heading}>اعتبار حمایتی</Text>
     <Text style={styles.balance}>{checkoutMoney(item.availableRial)}</Text>
     <Text style={styles.text}>{Date.parse(item.expiresAtUtc)<=Date.now()?"منقضی":item.availableRial===0?"مصرف‌شده":"قابل استفاده"}</Text>
     <Text style={styles.text}>اعتبار اولیه: {checkoutMoney(item.grantedRial)}</Text>
     <Text style={styles.text}>مصرف‌شده: {checkoutMoney(item.grantedRial-item.availableRial)}</Text>
     <Text style={styles.text}>تاریخ انقضا: {new Date(item.expiresAtUtc).toLocaleDateString("fa-IR")}</Text>
     <Text style={styles.text}>دسته‌های مجاز: {number(item.categoryIds.length)}</Text>
   </>}</View>)}
   {(page>1||data.length===20)&&<View style={styles.pagination}>{button("قبل",()=>setPage(p=>p-1),page===1)}<Text style={styles.text}>صفحه {number(page)}</Text>{button("بعد",()=>setPage(p=>p+1),data.length<20||page>=9999)}</View>}
   {kind==="addresses"&&<View style={styles.card}><Text style={styles.text}>نشانی جدید در مرحله خرید ثبت می‌شود.</Text>{button("رفتن به مرحله خرید",onCheckout)}</View>}
  </>}
 </ScrollView></SafeAreaView>;
}
const rtl={textAlign:"right",writingDirection:"rtl",fontFamily:"Estedad_400Regular"} as const;
const styles=StyleSheet.create({safe:{flex:1,backgroundColor:colors.cream},body:{padding:20,gap:12,width:"100%",maxWidth:560,alignSelf:"center"},header:{flexDirection:"row",alignItems:"center",justifyContent:"space-between"},title:{...rtl,fontSize:21,fontFamily:"Estedad_700Bold",color:colors.charcoal},heading:{...rtl,fontSize:17,fontFamily:"Estedad_700Bold",color:colors.teal},text:{...rtl,fontSize:14,color:colors.charcoal,lineHeight:24},balance:{...rtl,fontSize:23,fontFamily:"Estedad_700Bold",color:colors.teal},card:{padding:16,borderRadius:14,backgroundColor:colors.surface,borderWidth:1,borderColor:colors.beige,gap:8},button:{padding:12,borderRadius:10,backgroundColor:colors.paleTeal},buttonText:{...rtl,color:colors.teal,fontFamily:"Estedad_700Bold"},pagination:{flexDirection:"row",justifyContent:"space-between",alignItems:"center"}});
