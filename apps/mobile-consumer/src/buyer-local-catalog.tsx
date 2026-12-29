import {readAllBuyerAddresses,addressTitle} from "../../../packages/buyer-commerce/saved-addresses.ts";
import {useEffect,useState} from "react";
import {Pressable,StyleSheet,Text,TextInput,View} from "react-native";
import {type BuyerAddress} from "../../../packages/buyer-commerce/contracts.ts";
import {localPriceRial,localPriceLabel,type LocalCatalogPage,type LocalCatalogQuery} from "../../../packages/buyer-commerce/local-catalog.ts";
import {MobileCommerceClient} from "./mobile-commerce.ts";
import {MobileCatalogClient} from "./mobile-catalog.ts";
import {MobileCatalogImage} from "./mobile-catalog-image";
import {colors} from "./theme";
export function BuyerLocalCatalog({api,catalog,categoryId,search,onClose,onAddresses,onDetail,onCart}:{api:MobileCommerceClient;catalog:MobileCatalogClient;categoryId:string|null;search:string;onClose:()=>void;onAddresses:()=>void;onDetail:(id:string)=>void;onCart:(id:string)=>void}){
 const [addresses,setAddresses]=useState<BuyerAddress[]|null>(null),[account,setAccount]=useState("");
 const [address,setAddress]=useState(""),[min,setMin]=useState(""),[max,setMax]=useState(""),[stock,setStock]=useState(true);
 const [sort,setSort]=useState<"name"|"cheapest"|"expensive">("name");
 const [applied,setApplied]=useState<LocalCatalogQuery|null>(null),[status,setStatus]=useState("در حال دریافت نشانی‌ها…");
 const [result,setResult]=useState<LocalCatalogPage|null>(null),[error,setError]=useState("");
 useEffect(()=>{let active=true;
  void (async()=>{try{const id=await api.currentAccount();
   const list=await readAllBuyerAddresses(page=>api.addresses(page));
   if(await api.currentAccount()!==id)throw Error();
   if(active){setAccount(id);setAddresses(list);setStatus(list.length?"":"ابتدا نشانی خود را ثبت کنید.");}
  }catch{if(active)setStatus("برای دریافت قیمت و موجودی نزدیک، وارد حساب شوید.");}})();
  return()=>{active=false;};
 },[api]);
 useEffect(()=>{setApplied(null);setResult(null);},[categoryId,search,address]);
 useEffect(()=>{if(!applied||!account)return;let active=true;
  setResult(null);setError("");setStatus("در حال دریافت کالاهای نزدیک…");
  void (async()=>{try{if(await api.currentAccount()!==account)throw Error();
   const page=await api.localCatalog(applied);if(await api.currentAccount()!==account)throw Error();
   if(active){setResult(page);setStatus("");}
  }catch{if(active)setStatus("دریافت قیمت و موجودی تأیید نشد؛ دوباره تلاش کنید.");}})();
  return()=>{active=false;};
 },[applied,account,api]);
 const reset=()=>{setApplied(null);setResult(null);};
 function apply(){const minRial=localPriceRial(min),maxRial=localPriceRial(max);setResult(null);
  if(minRial===null||maxRial===null||(minRial!==undefined&&maxRial!==undefined&&minRial>maxRial)||!address){
   setError("لطفاً نشانی و بازه قیمت معتبر را انتخاب کنید.");return;}
  setError("");setApplied({addressId:address,categoryId,search,minRial,maxRial,inStock:stock,sort,page:1});
 }
 return <View style={s.wrap} testID="buyer-local-catalog">
  <View style={s.panel}><Text style={s.title}>کالاهای نزدیک شما</Text>
   <Pressable onPress={onClose} accessibilityRole="button"><Text style={s.link}>بازگشت به فهرست کالاها</Text></Pressable>
   {addresses===null||addresses.length===0?<><Text style={s.hint}>{status}</Text><Pressable onPress={onAddresses}><Text style={s.link}>نشانی‌های من</Text></Pressable></>:<>
    <Text style={s.title}>نشانی خرید</Text>
    {addresses.map(a=><Pressable key={a.id} onPress={()=>{setAddress(a.id);reset();}} accessibilityRole="radio" accessibilityState={{checked:address===a.id}} style={[s.option,address===a.id&&s.selected]}><Text style={s.text}>{addressTitle(a)}</Text></Pressable>)}
    <View style={s.row}><TextInput accessibilityLabel="حداکثر قیمت (تومان)" keyboardType="number-pad" placeholder="تا (تومان)" style={s.input} value={max} onChangeText={v=>{setMax(v);reset();}}/><TextInput accessibilityLabel="حداقل قیمت (تومان)" keyboardType="number-pad" placeholder="از (تومان)" style={s.input} value={min} onChangeText={v=>{setMin(v);reset();}}/></View>
    <Pressable accessibilityRole="checkbox" accessibilityState={{checked:stock}} onPress={()=>{setStock(v=>!v);reset();}} style={[s.option,stock&&s.selected]}><Text style={s.text}>{stock?"✓ ":""}فقط کالاهای موجود</Text></Pressable>
    <View style={s.row}>{([["name","نام کالا"],["cheapest","ارزان‌ترین"],["expensive","گران‌ترین"]] as const).map(([v,label])=><Pressable key={v} accessibilityRole="radio" accessibilityState={{checked:v===sort}} style={[s.option,v===sort&&s.selected]} onPress={()=>{setSort(v);reset();}}><Text style={s.text}>{label}</Text></Pressable>)}</View>
    <Text style={s.hint}>تخفیف تأییدشدهٔ فروشگاه هنوز در دسترس نیست.</Text>
    <Pressable accessibilityRole="button" disabled={!address} style={[s.primary,!address&&{opacity:.5}]} onPress={apply}><Text style={s.primaryText}>نمایش کالاها</Text></Pressable>
    {!!status&&<Text style={s.hint}>{status}</Text>}</>}
   {!!error&&<Text accessibilityRole="alert" style={s.error}>{error}</Text>}
  </View>
  {result&&applied&&<><View style={s.grid}>{result.items.map(p=><View key={p.id} style={s.card}>
    <Pressable accessibilityRole="button" accessibilityLabel={"جزئیات "+p.name} onPress={()=>onDetail(p.id)} style={s.image}><MobileCatalogImage catalog={catalog} name={p.name} imageUrl={p.imageUrl}/></Pressable>
    <Text style={s.title}>{p.name}</Text><Text style={s.link}>{localPriceLabel(p.priceRial)}</Text><Text style={s.hint}>{p.inStock?"موجود":"ناموجود"}</Text>{p.inStock&&<Pressable accessibilityRole="button" style={s.primary} onPress={()=>onCart(p.id)}><Text style={s.primaryText}>افزودن</Text></Pressable>}
   </View>)}</View>{!result.items.length&&<Text style={s.hint}>کالای مطابق این فیلتر در فروشگاه‌های نزدیک یافت نشد.</Text>}
   <View style={s.row}><Pressable disabled={result.page===1} onPress={()=>setApplied({...applied,page:result.page-1})}><Text style={s.link}>صفحه قبل</Text></Pressable><Text style={s.text}>{result.page.toLocaleString("fa-IR")}</Text><Pressable disabled={result.page*20>=result.total} onPress={()=>setApplied({...applied,page:result.page+1})}><Text style={s.link}>صفحه بعد</Text></Pressable></View>
  </>}
 </View>;
}
const s=StyleSheet.create({wrap:{paddingHorizontal:20,gap:12},panel:{padding:14,backgroundColor:colors.surface,borderRadius:12,gap:10},title:{fontSize:14,fontWeight:"700",textAlign:"right",color:"#1C3F3A"},link:{fontSize:13,color:colors.terracotta,fontWeight:"700",textAlign:"right"},text:{fontSize:12,color:"#1C3F3A",textAlign:"right"},hint:{color:"#706963",fontSize:12,textAlign:"right"},error:{color:colors.error,textAlign:"right"},option:{padding:10,borderWidth:1,borderColor:"#EAE6E1",borderRadius:8},selected:{borderColor:colors.terracotta,backgroundColor:"#FAF8F5"},input:{flex:1,borderWidth:1,borderColor:"#EAE6E1",borderRadius:8,padding:8,textAlign:"right",color:colors.charcoal},row:{flexDirection:"row",alignItems:"center",justifyContent:"space-between",gap:8},primary:{backgroundColor:colors.terracotta,borderRadius:8,padding:10,alignItems:"center"},primaryText:{color:colors.surface,fontWeight:"700"},grid:{flexDirection:"row",flexWrap:"wrap",justifyContent:"space-between",gap:10},card:{width:"48%",padding:10,backgroundColor:colors.surface,borderRadius:12,gap:6},image:{height:110,width:"100%"}});
