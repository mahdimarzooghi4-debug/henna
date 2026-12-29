import {useEffect,useState} from "react";
import {Pressable,StyleSheet,Text,View} from "react-native";
import type {SellerCommerceClient} from "./seller-commerce.ts";
import type {SellerPreflight} from "../../web-marketplace/lib/seller-draft-preflight.ts";
export function SellerProfileView({client,actor,section,onBack,onSupport}:{client:SellerCommerceClient;actor:string;section:"business"|"activity";onBack:()=>void;onSupport?:()=>void}){
 const [profile,setProfile]=useState<Extract<SellerPreflight,{status:"submitted"}>|null>(null),[failed,setFailed]=useState(false),[revision,retry]=useState(0);
 useEffect(()=>{let active=true;setProfile(null);setFailed(false);void client.profile(actor).then(v=>{if(active)setProfile(v)}).catch(()=>{if(active)setFailed(true)});return()=>{active=false;};},[actor,client,revision]);
 const field=(label:string,value:string|null|undefined)=><View style={s.field} key={label}><Text style={s.label}>{label}</Text><Text style={s.text}>{value||"ثبت نشده"}</Text></View>;
 return <View style={s.body}><Text style={s.title}>{section==="business"?"اطلاعات کسب‌وکار":"محدوده فعالیت"}</Text>
 {failed?<><Text style={s.text}>دریافت اطلاعات تأیید نشد.</Text><Pressable onPress={()=>retry(x=>x+1)} style={s.button}><Text style={s.label}>تلاش دوباره</Text></Pressable></>:!profile?<Text style={s.text}>در حال دریافت اطلاعات…</Text>:<View style={s.card}>
 {section==="business"?<>
 {field("نام فروشگاه",profile.fields.storeName)}{field("نام کسب‌وکار",profile.businessName)}{field("نوع متقاضی",profile.applicantType==="LEGAL"?"حقوقی":"حقیقی")}
 {profile.applicantType==="LEGAL"&&<>{field("نام حقوقی",profile.legalName)}{field("شناسه ملی",profile.legalNationalId)}{field("شماره ثبت",profile.legalRegistrationNumber)}{field("کد اقتصادی",profile.legalEconomicCode)}</>}
 {field("تلفن کاری",profile.businessPhone)}{field("نشانی ثبت‌شده",profile.fields.address)}{field("کد پستی",profile.fields.postalCode)}
 </>:<>{field("استان",profile.activityProvinceName)}{field("شهر",profile.activityCityName)}{field("نشانی فعالیت",profile.activityAddress)}{field("ساعات فعالیت",profile.activityHours)}{field("محدوده",profile.serviceArea)}{field("دریافت حضوری",profile.pickup===true?"بله":profile.pickup===false?"خیر":null)}</>}
 </View>}
 {profile&&onSupport&&<><Text style={s.text}>برای درخواست تغییر اطلاعات تأییدشدهٔ کسب‌وکار و محدوده فعالیت، با پشتیبانی حنا در ارتباط باشید.</Text><Pressable accessibilityRole="button" onPress={onSupport} style={s.button}><Text style={s.label}>ارسال درخواست به پشتیبانی</Text></Pressable></>}
 <Pressable onPress={onBack} style={s.button}><Text style={s.label}>بازگشت به حساب فروشنده</Text></Pressable>
 </View>;
}
const rtl={writingDirection:"rtl",textAlign:"right",fontFamily:"Vazirmatn_400Regular"} as const;
const s=StyleSheet.create({body:{padding:16,gap:12},card:{padding:14,backgroundColor:"#fff",borderRadius:14,borderWidth:1,borderColor:"#EAE6E1"},field:{paddingVertical:8,gap:4,borderBottomWidth:1,borderBottomColor:"#EAE6E1"},title:{...rtl,fontSize:18,fontFamily:"Vazirmatn_700Bold",color:"#1C3F3A"},label:{...rtl,fontFamily:"Vazirmatn_700Bold",color:"#1C3F3A"},text:{...rtl,color:"#393632",fontSize:14},button:{padding:12,borderRadius:10,backgroundColor:"#EAF3EC"}});
