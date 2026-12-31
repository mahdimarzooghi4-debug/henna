import {useEffect,useRef,useState} from "react";
import {Pressable,ScrollView,StyleSheet,Text,TextInput,View,BackHandler} from "react-native";
import {SafeAreaView} from "react-native-safe-area-context";
import * as Crypto from "expo-crypto";
import {BuyerCommerceError,checkoutMoney} from "../../../packages/buyer-commerce/contracts.ts";
import {buyerInvoiceLabels,companyFields,emptyBuyerCompany,normalizeBuyerCompany,validBuyerCompany,validBuyerName,type BuyerCompanyFields,type BuyerProfile,type BuyerCompanyInvoice} from "../../../packages/buyer-commerce/profile.ts";
import {mobileCommerceIntent,type MobileCommerceClient,type MobileCommerceIntent} from "./mobile-commerce.ts";
import {colors} from "./theme";
import {BuyerInvoiceButton} from "./buyer-invoice-button";
type Props={api:MobileCommerceClient;onBack:()=>void;onLogin:()=>void};
export function BuyerProfileScreen({api,onBack,onLogin}:Props){
 const [profile,setProfile]=useState<BuyerProfile|null>(null),[name,setName]=useState(""),[company,setCompany]=useState<BuyerCompanyFields>(emptyBuyerCompany);
 const [editing,setEditing]=useState(false),[busy,setBusy]=useState(true),[notice,setNotice]=useState(""),[denied,setDenied]=useState(false),[pending,setPending]=useState<MobileCommerceIntent|null>(null);
 const [page,setPage]=useState(1),[invoices,setInvoices]=useState<BuyerCompanyInvoice[]>([]);
 const actor=useRef<string|null>(null),mounted=useRef(true),lock=useRef(false);
 const locked=busy||!!pending;
 async function reload(expected:string){
  const next=await api.read<BuyerProfile>("profile");
  if(await api.currentAccount()!==expected)throw new BuyerCommerceError(409,"CHECKOUT_ACCOUNT_CHANGED");
  if(mounted.current){setProfile(next);setName(next.name);setCompany(next.company??emptyBuyerCompany);}
 }
 useEffect(()=>{mounted.current=true;void(async()=>{try{const expected=await api.currentAccount();if(!mounted.current)return;actor.current=expected;await reload(expected);}catch(e){if(mounted.current){setDenied(e instanceof BuyerCommerceError&&e.status===401);setNotice(e instanceof Error?e.message:"اطلاعات دریافت نشد.");}}finally{if(mounted.current)setBusy(false);}})();return()=>{mounted.current=false;actor.current=null;};},[api]);
 useEffect(()=>{const sub=BackHandler.addEventListener("hardwareBackPress",()=>{if(!locked)onBack();return true;});return()=>sub.remove();},[locked,onBack]);
 useEffect(()=>{if(!profile)return;let active=true;const expected=actor.current;void api.companyInvoices(page).then(async v=>{if(active&&expected&&await api.currentAccount()===expected)setInvoices(v);}).catch(()=>{if(active)setNotice("درخواست‌های فاکتور قابل دریافت نیست.");});return()=>{active=false;};},[api,page,profile]);
 async function save(path:"profile"|"company",draft:object){
  const expected=actor.current;if(!expected||!profile||lock.current)return;
  lock.current=true;setBusy(true);setNotice("");
  const request=pending??mobileCommerceIntent(path,draft,Crypto.randomUUID());setPending(request);
  try{await api.post(request,expected);if(!mounted.current)return;setPending(null);await reload(expected);setNotice("اطلاعات ذخیره شد.");if(request.path==="company")setEditing(false);}
  catch(e){if(!mounted.current)return;const error=e instanceof BuyerCommerceError?e:new BuyerCommerceError(503);
   const retryable=[401,429,503].includes(error.status);
   if(!retryable){setPending(null);if(error.status===409)try{await reload(expected);}catch{}}
   if(error.code==="CHECKOUT_ACCOUNT_CHANGED"||error.status===401){actor.current=null;setProfile(null);setCompany(emptyBuyerCompany);setName("");setInvoices([]);setPending(null);setDenied(true);}
   setNotice(retryable?"نتیجه ذخیره قطعی نیست؛ همان درخواست را دوباره بررسی کنید.":error.message);
  }finally{lock.current=false;if(mounted.current)setBusy(false);}
 }
 const action=(title:string,run:()=>void,disabled=false)=><Pressable accessibilityRole="button" disabled={disabled} accessibilityState={{disabled}} style={[s.action,disabled&&{opacity:.5}]} onPress={run}><Text style={s.actionText}>{title}</Text></Pressable>;
 return <SafeAreaView style={s.safe}><ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
 <View style={s.header}>{action("بازگشت",onBack,locked)}<Text accessibilityRole="header" style={s.title}>اطلاعات حساب</Text></View>
 {!!notice&&<Text accessibilityLiveRegion="polite" style={s.text}>{notice}</Text>}
 {!profile?<>{busy?<Text style={s.text}>در حال دریافت اطلاعات…</Text>:denied?action("ورود به حنا",onLogin):action("بازگشت به حساب",onBack)}</>:<>
 <View style={s.card}><Text style={s.heading}>مشخصات شخصی</Text><Text style={s.text}>برای خرید عادی، نام و شماره همراه کافی است.</Text>
 <TextInput accessibilityLabel="نام و نام خانوادگی" placeholder="نام و نام خانوادگی" value={name} onChangeText={setName} editable={!locked} maxLength={120} style={s.input}/>
 <Text style={s.text}>شماره همراه تأییدشده</Text><Text selectable style={s.text}>{profile.mobile.replace(/\d/g,d=>"۰۱۲۳۴۵۶۷۸۹"[Number(d)])}</Text>
 {action("ذخیره اطلاعات",()=>void save("profile",{name:name.trim(),expectedVersion:profile.version}),locked||!validBuyerName(name))}</View>
 <View style={s.card}><Text style={s.heading}>اعتبار حمایتی</Text><Text style={s.text}>{profile.supportiveCreditIdentity==="VERIFIED"?"احراز هویت سازمانی تأیید شده است.":"برای استفاده از اعتبار حمایتی، کد ملی باید از مسیر سازمان مربوط تأیید شود. خرید عادی به کد ملی نیاز ندارد."}</Text></View>
 <View style={s.card}><Text style={s.heading}>اطلاعات شرکت</Text><Text style={s.text}>مشخصات شرکت برای صدور فاکتور خرید حقوقی ثبت می‌شود.</Text>
 {!editing?<><Text style={s.text}>{profile.company?.name??"هنوز مشخصات شرکت ثبت نشده است."}</Text>{action(profile.company?"ویرایش اطلاعات":"تکمیل مشخصات شرکت",()=>setEditing(true),locked)}</>:<>
 {companyFields.map(([key,label,max])=><View key={key}><Text style={s.text}>{label}</Text><TextInput accessibilityLabel={label} value={company[key]} editable={!locked} maxLength={max} keyboardType={key==="name"||key==="address"?"default":"number-pad"} onChangeText={value=>setCompany(c=>({...c,[key]:value}))} style={s.input}/></View>)}
 {action("ذخیره مشخصات شرکت",()=>void save("company",{...normalizeBuyerCompany(company),expectedVersion:profile.company?.version??0}),locked||!validBuyerCompany(company))}
 {action("انصراف",()=>{setCompany(profile.company??emptyBuyerCompany);setEditing(false);},locked)}</>}
 <Text style={s.text}>فاکتور پس از ثبت خرید صادر می‌شود؛ ثبت در سامانه مؤدیان خارج از حنا انجام می‌شود.</Text></View>
 <View style={s.card}><Text style={s.heading}>فاکتورهای خرید حقوقی</Text>{invoices.length===0?<Text style={s.text}>در این صفحه فاکتوری ثبت نشده است.</Text>:invoices.map(i=><View key={i.orderId}><Text style={s.text}>{i.companyName}</Text><Text style={s.text}>{checkoutMoney(i.totalRial)} · {buyerInvoiceLabels[i.state]}</Text><BuyerInvoiceButton api={api} orderId={i.orderId} disabled={locked}/></View>)}
 <View style={s.header}>{action("قبلی",()=>setPage(p=>p-1),page<=1||locked)}{action("بعدی",()=>setPage(p=>p+1),invoices.length<20||page>=10000||locked)}</View></View>
 {pending&&action("تکرار امن همان ذخیره",()=>void save(pending.path as "profile"|"company",{}),busy)}
 </>}
 </ScrollView></SafeAreaView>;
}
const rtl={textAlign:"right",writingDirection:"rtl",fontFamily:"Estedad_400Regular"} as const;
const s=StyleSheet.create({safe:{flex:1,backgroundColor:colors.cream},body:{padding:20,gap:12,width:"100%",maxWidth:560,alignSelf:"center"},header:{flexDirection:"row",alignItems:"center",justifyContent:"space-between"},title:{...rtl,fontSize:21,fontFamily:"Estedad_700Bold",color:colors.charcoal},heading:{...rtl,fontSize:17,fontFamily:"Estedad_700Bold",color:colors.teal},text:{...rtl,fontSize:14,color:colors.charcoal,lineHeight:24},card:{padding:16,borderRadius:14,backgroundColor:colors.surface,borderWidth:1,borderColor:colors.beige,gap:10},action:{padding:12,borderRadius:10,backgroundColor:colors.paleTeal},actionText:{...rtl,color:colors.teal,fontFamily:"Estedad_700Bold"},input:{...rtl,borderColor:colors.beige,borderWidth:1,borderRadius:8,padding:12,backgroundColor:colors.cream,color:colors.charcoal}});
