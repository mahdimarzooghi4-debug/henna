import {useCallback,useEffect,useRef,useState} from "react";
import {AppState,BackHandler,Pressable,ScrollView,StyleSheet,Text,TextInput,View} from "react-native";
import {SafeAreaView} from "react-native-safe-area-context";
import * as Crypto from "expo-crypto";
import {BuyerCommerceError,buyerAddressPoint,checkoutRetryableStatus,type BuyerAddress} from "../../../packages/buyer-commerce/contracts.ts";
import {addressDraft,addressResponseMatches,addressSaveInput,addressTitle,readAllBuyerAddresses,type AddressDraft,type SavedAddressPath} from "../../../packages/buyer-commerce/saved-addresses.ts";
import {mobileCommerceIntent,type MobileCommerceClient,type MobileCommerceIntent} from "./mobile-commerce.ts";
import {MobileGeographyClient,type GeographyProvince,type GeographyCity} from "./mobile-geography.ts";
import {normalizeDigits} from "./phone.ts";
import {NativeCoordinateMapPicker} from "./native-coordinate-map-picker.tsx";
import {requestNativeAddressCoordinates} from "./native-device-location.ts";
import {colors} from "./theme";

type Props={api:MobileCommerceClient;onBack:()=>void;onLogin:()=>void;onCheckout:()=>void};
type Pending={intent:MobileCommerceIntent;account:string;path:SavedAddressPath};
export function BuyerSavedAddresses({api,onBack,onLogin,onCheckout}:Props){
 const [items,setItems]=useState<BuyerAddress[]|null>(null),[draft,setDraft]=useState<AddressDraft|null>(null),[deleting,setDeleting]=useState<BuyerAddress|null>(null);
 const [error,setError]=useState(""),[denied,setDenied]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState(""),[pending,setPending]=useState<Pending|null>(null);
 const [geo]=useState(()=>new MobileGeographyClient(process.env.EXPO_PUBLIC_HANA_API_BASE_URL,fetch,__DEV__));
 const [provinces,setProvinces]=useState<GeographyProvince[]>([]),[province,setProvince]=useState(""),[cities,setCities]=useState<GeographyCity[]>([]),[locationBusy,setLocationBusy]=useState(false);
 const actor=useRef<string|null>(null),lock=useRef(false),active=useRef(true);
 const load=useCallback(async()=>{
  try{
   const account=await api.currentAccount();
   const addresses=await readAllBuyerAddresses(page=>api.addresses(page));
   if(await api.currentAccount()!==account)throw new BuyerCommerceError(503,"CHECKOUT_ACCOUNT_CHANGED");
   if(!active.current)return;
   if(actor.current!==null&&actor.current!==account){setDraft(null);setDeleting(null);setPending(null);}
   actor.current=account;setItems(addresses);setDenied(false);setError("");
  }catch(e){if(!active.current)return;setItems(null);setDenied(e instanceof BuyerCommerceError&&e.status===401);setError("دریافت نشانی‌ها تأیید نشد.");}
 },[api]);
 const locked=busy||!!pending||locationBusy;
 useEffect(()=>{active.current=true;void load();const sub=AppState.addEventListener("change",state=>{if(state==="active"&&!lock.current)void load();});return()=>{active.current=false;sub.remove();};},[load]);
 useEffect(()=>{const sub=BackHandler.addEventListener("hardwareBackPress",()=>{if(!locked)onBack();return true;});return()=>sub.remove();},[locked,onBack]);
 useEffect(()=>{if(!draft)return;let alive=true;void geo.provinces().then(r=>{if(alive){if(r.status==="ok")setProvinces(r.data);else setError("فهرست استان‌ها دریافت نشد.");}});return()=>{alive=false;};},[geo,!!draft]);
 useEffect(()=>{setCities([]);if(!province)return;let alive=true;void geo.cities(province).then(r=>{if(alive){if(r.status==="ok")setCities(r.data);else setError("فهرست شهرها دریافت نشد.");}});return()=>{alive=false;};},[geo,province]);
 function edit(address:BuyerAddress|null){if(locked)return;setDeleting(null);setError("");setProvince("");setDraft(addressDraft(address,Crypto.randomUUID()));}
 function patch(v:Partial<AddressDraft>){setDraft(d=>d?{...d,...v}:d);}
 async function send(command:Pending){
  if(lock.current)return;lock.current=true;setBusy(true);setError("");setPending(command);
  try{
   const result=await api.post<BuyerAddress>(command.intent,command.account);
   if(!addressResponseMatches(command.path,JSON.parse(command.intent.body),result))throw new BuyerCommerceError(503);
   if(!active.current)return;setPending(null);setDraft(null);setDeleting(null);
   setMessage(command.path==="address-remove"?"نشانی حذف شد.":command.path==="address-default"?"نشانی پیش‌فرض تغییر کرد.":"نشانی ذخیره شد.");
   await load();
  }catch(e){
   if(!active.current)return;const failure=e instanceof BuyerCommerceError?e:new BuyerCommerceError(503);setError(failure.message);
   if(failure.status===401)setDenied(true);
   if(failure.status!==401&&!checkoutRetryableStatus(failure.status)&&!["CHECKOUT_ACCOUNT_REQUIRED","CHECKOUT_ACCOUNT_CHANGED"].includes(failure.code)){
    setPending(null);setDraft(null);setDeleting(null);await load();setError(failure.message);
   }
  }finally{lock.current=false;if(active.current)setBusy(false);}
 }
 function begin(path:SavedAddressPath,input:object){if(!actor.current||locked)return;void send({intent:mobileCommerceIntent(path,input,Crypto.randomUUID()),account:actor.current,path});}
 async function locate(){
  if(locked)return;setLocationBusy(true);
  try{const r=await requestNativeAddressCoordinates();if(!active.current)return;
   if(r.status==="ok"){patch({latitude:String(r.coordinates.latitude),longitude:String(r.coordinates.longitude)});setMessage("موقعیت دریافت شد؛ نشانی متنی را بررسی کنید.");}
   else setError("موقعیت دریافت نشد؛ مختصات را از روی نقشه یا دستی انتخاب کنید.");
  }finally{if(active.current)setLocationBusy(false);}
 }
 const button=(label:string,run:()=>void,disabled=false,selected=false)=><Pressable accessibilityRole="button" accessibilityState={{disabled,selected}} disabled={disabled} onPress={run} style={[styles.button,selected&&styles.selected,disabled&&{opacity:.5}]}><Text style={[styles.buttonText,selected&&{color:"white"}]}>{label}</Text></Pressable>;
 const input=draft?addressSaveInput(draft):null,point=draft?buyerAddressPoint(draft.latitude,draft.longitude):null;
 return <SafeAreaView style={styles.safe}><ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
  <View style={styles.header}>{button("بازگشت",onBack,locked)}<Text accessibilityRole="header" style={styles.title}>آدرس‌های من</Text></View>
  {error!==""&&<Text accessibilityRole="alert" style={styles.text}>{error}</Text>}
  {message!==""&&<Text accessibilityLiveRegion="polite" style={styles.text}>{message}</Text>}
  {denied&&button("ورود به حنا",onLogin,busy)}
  {pending&&<View style={styles.card}><Text style={styles.text}>نتیجه درخواست قبلی هنوز تأیید نشده است.</Text>{button("بررسی همان درخواست",()=>void send(pending),busy)}</View>}
  {!items&&!denied&&(error?button("تلاش دوباره",()=>void load(),locked):<Text accessibilityLiveRegion="polite" style={styles.text}>در حال دریافت اطلاعات…</Text>)}
  {items&&<>
   {button("ثبت نشانی جدید",()=>edit(null),locked)}
   {!items.length&&<Text style={styles.text}>هنوز نشانی ثبت نکرده‌اید.</Text>}
   {items.map(address=><View key={address.id} style={styles.card}><Text style={styles.heading}>{addressTitle(address)}</Text>
    {button("ویرایش",()=>edit(address),locked)}
    {!address.isDefault&&button("انتخاب به عنوان پیش‌فرض",()=>begin("address-default",{addressId:address.id,expectedVersion:address.version??0}),locked)}
    {button("حذف",()=>{setDraft(null);setDeleting(address);},locked)}
   </View>)}
   {deleting&&<View style={styles.card}><Text style={styles.heading}>حذف نشانی</Text><Text style={styles.text}>{deleting.text}</Text><Text style={styles.text}>نشانی سفارش‌های قبلی بدون تغییر می‌ماند.</Text>
    {button("تأیید حذف",()=>begin("address-remove",{addressId:deleting.id,expectedVersion:deleting.version??0}),locked)}{button("انصراف",()=>setDeleting(null),locked)}
   </View>}
   {draft&&<View style={styles.card}><Text style={styles.heading}>ثبت یا ویرایش نشانی</Text>
    <TextInput accessibilityLabel="عنوان نشانی" placeholder="خانه، محل کار و …" value={draft.label} maxLength={80} editable={!locked} onChangeText={label=>patch({label})} style={styles.input}/>
    <Text style={styles.text}>استان</Text>{provinces.map(p=><View key={p.id}>{button(p.name,()=>{setProvince(p.id);patch({cityId:""});},locked,province===p.id)}</View>)}
    <Text style={styles.text}>شهر</Text>{draft.cityId&&!cities.some(c=>c.id===draft.cityId)&&<Text style={styles.text}>شهر ذخیره‌شده</Text>}{cities.map(c=><View key={c.id}>{button(c.name,()=>patch({cityId:c.id}),locked,draft.cityId===c.id)}</View>)}
    <TextInput accessibilityLabel="نشانی کامل" placeholder="نشانی کامل" multiline value={draft.text} maxLength={1000} editable={!locked} onChangeText={text=>patch({text})} style={styles.input}/>
    {button(locationBusy?"در حال دریافت موقعیت…":"استفاده از موقعیت فعلی",()=>void locate(),locked)}
    <NativeCoordinateMapPicker key={draft.addressId} value={point} disabled={locked} onChange={p=>patch({latitude:String(p.latitude),longitude:String(p.longitude)})}/>
    <TextInput accessibilityLabel="عرض جغرافیایی" placeholder="عرض جغرافیایی" value={draft.latitude} editable={!locked} onChangeText={latitude=>patch({latitude:normalizeDigits(latitude)})} style={styles.input}/>
    <TextInput accessibilityLabel="طول جغرافیایی" placeholder="طول جغرافیایی" value={draft.longitude} editable={!locked} onChangeText={longitude=>patch({longitude:normalizeDigits(longitude)})} style={styles.input}/>
    {button("ذخیره نشانی",()=>input&&begin("addresses",input),locked||!input)}{button("انصراف",()=>setDraft(null),locked)}
   </View>}
   {button("رفتن به مرحله خرید",onCheckout,locked)}
  </>}
 </ScrollView></SafeAreaView>;
}
const rtl={textAlign:"right",writingDirection:"rtl",fontFamily:"Estedad_400Regular"} as const;
const styles=StyleSheet.create({safe:{flex:1,backgroundColor:colors.cream},body:{padding:20,gap:12,width:"100%",maxWidth:560,alignSelf:"center"},header:{flexDirection:"row",alignItems:"center",justifyContent:"space-between"},title:{...rtl,fontSize:21,fontFamily:"Estedad_700Bold",color:colors.charcoal},heading:{...rtl,fontSize:17,fontFamily:"Estedad_700Bold",color:colors.teal},text:{...rtl,fontSize:14,color:colors.charcoal,lineHeight:24},card:{padding:16,borderRadius:14,backgroundColor:colors.surface,borderWidth:1,borderColor:colors.beige,gap:8},button:{padding:12,borderRadius:10,backgroundColor:colors.paleTeal},buttonText:{...rtl,color:colors.teal,fontFamily:"Estedad_700Bold"},selected:{backgroundColor:colors.teal},input:{...rtl,padding:12,borderWidth:1,borderColor:colors.beige,borderRadius:10,minHeight:44,color:colors.charcoal}});
