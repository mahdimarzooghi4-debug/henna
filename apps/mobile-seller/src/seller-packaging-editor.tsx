import {useEffect,useRef,useState} from "react";
import {Pressable,StyleSheet,Text,TextInput,View} from "react-native";
import {parseMonoPackagingCommand,type MonoPackagingFields,type StaffMonoPackagingProfile} from "../../web-marketplace/lib/mono-packaging-contract.ts";
import type {SellerCommerceClient} from "./seller-commerce.ts";
const empty:MonoPackagingFields={shipmentModel:"BAG_BASED",bagCount:1,loadClass:"S",estimatedWeightKg:null,fragile:null,liquid:null,keepUpright:null,packageCount:null,estimatedVolumeM3:null,temperatureClass:null};
export function SellerPackagingEditor({client,actor,productId,locked,readOnly=false,mutate}:{client:SellerCommerceClient;actor:string;productId:string;locked:boolean;readOnly?:boolean;mutate:(path:string,body:object)=>void}){
 const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[version,setVersion]=useState<number|null>(null),[draft,setDraft]=useState<MonoPackagingFields>(empty),[error,setError]=useState("");
 const running=useRef(false),active=useRef(true);
 useEffect(()=>{active.current=true;return()=>{active.current=false;};},[]);
 async function load(){
  if(running.current||(locked&&!readOnly))return;running.current=true;setOpen(true);setBusy(true);setVersion(null);setError("");
  try{
   const seen=new Set<string>();let found:StaffMonoPackagingProfile|null=null;let complete=false;
   for(let page=1;page<=9999;page++){const items=await client.get<StaffMonoPackagingProfile[]>(actor,"mono-packaging-profiles",page);
    if(!active.current)return;
    for(const entry of items){if(seen.has(entry.productId))throw Error();seen.add(entry.productId);if(entry.productId===productId)found=entry;}
    if(found||items.length<20){complete=true;break;}
   }
   if(!complete)throw Error();
   if(active.current){setVersion(found?.version??0);if(found){const {id,productId,version,updatedAtUtc,...fields}=found;setDraft(fields);}else setDraft(empty);}
  }catch{if(active.current)setError("دریافت مشخصات بسته‌بندی تأیید نشد.");}
  finally{running.current=false;if(active.current)setBusy(false);}
 }
 function update<T extends keyof MonoPackagingFields>(key:T,value:MonoPackagingFields[T]){setDraft(prev=>({...prev,[key]:value}));}
 const disabled=locked||busy;
 const btn=(label:string,action:()=>void,off=disabled)=><Pressable accessibilityRole="button" disabled={off} onPress={action} style={[s.button,off&&{opacity:.5}]}><Text style={s.label}>{label}</Text></Pressable>;
 const num=(key:"bagCount"|"estimatedWeightKg"|"packageCount"|"estimatedVolumeM3",label:string,optional=false)=><View><Text style={s.text}>{label}</Text><TextInput key={key} style={s.input} accessibilityLabel={label} editable={!disabled} defaultValue={draft[key]===null?"":String(draft[key]).replace(/[0-9]/g,d=>"۰۱۲۳۴۵۶۷۸۹"[Number(d)])} keyboardType="decimal-pad" onChangeText={v=>{const n=Number(v.replace(/[۰-۹٠-٩]/g,d=>String(d.charCodeAt(0)-(d>="۰"?0x6f0:0x660))).replace("٫","."));update(key,(v.trim()===""&&optional?null:n) as never)}}/></View>;
 const tri=(key:"fragile"|"liquid"|"keepUpright",label:string)=><View><Text style={s.text}>{label}</Text><View style={s.row}>{([["نامشخص",null],["بله",true],["خیر",false]] as const).map(([name,value])=><View key={name}>{btn((draft[key]===value?"✓ ":"")+name,()=>update(key,value))}</View>)}</View></View>;
 return <View style={{gap:8}}>
 {btn(open?"دریافت دوباره مشخصات بسته‌بندی":"مشخصات بسته‌بندی مونو",()=>void load(),busy||(locked&&!readOnly))}
 {error&&<Text accessibilityRole="alert" style={s.text}>{error}</Text>}
 {open&&busy&&<Text style={s.text}>در حال دریافت اطلاعات…</Text>}
 {open&&!busy&&version!==null&&<View style={s.card}>
 <Text style={s.title}>مشخصات بسته‌بندی</Text>
 <Text style={s.text}>ثبت مشخصات صرفاً برای هماهنگی ارسال است؛ مأموریت یا هزینه ارسال ایجاد نمی‌شود.</Text>
 {num("bagCount","تعداد کیسه")}
 <Text style={s.text}>اندازه بار</Text><View style={s.row}>{(["S","M","L"] as const).map((value,i)=><View key={value}>{btn((draft.loadClass===value?"✓ ":"")+["کوچک","متوسط","بزرگ"][i],()=>update("loadClass",value))}</View>)}</View>
 {num("estimatedWeightKg","وزن تقریبی (کیلوگرم)",true)}{num("packageCount","تعداد بسته (اختیاری)",true)}{num("estimatedVolumeM3","حجم تقریبی (متر مکعب)",true)}
 {tri("fragile","شکستنی")}{tri("liquid","مایع")}{tri("keepUpright","نیاز به حمل عمودی")}
 <Text style={s.text}>شرایط دمایی</Text><View style={s.row}>{([["نامشخص",null],["عادی","AMBIENT"],["خنک","CHILLED"],["منجمد","FROZEN"]] as const).map(([name,value])=><View key={name}>{btn((draft.temperatureClass===value?"✓ ":"")+name,()=>update("temperatureClass",value))}</View>)}</View>
 {btn("ذخیره مشخصات",()=>{const result=parseMonoPackagingCommand({productId,expectedVersion:version,...draft});if(result){mutate("mono-packaging-profiles",result);setOpen(false);setVersion(null);}else setError("مقادیر بسته‌بندی معتبر نیستند.");},disabled||!parseMonoPackagingCommand({productId,expectedVersion:version,...draft}))}
 </View>}
 </View>;
}
const rtl={writingDirection:"rtl",textAlign:"right",fontFamily:"Vazirmatn_400Regular"} as const;
const s=StyleSheet.create({card:{borderWidth:1,borderColor:"#EAE6E1",padding:10,borderRadius:10,gap:8},title:{...rtl,fontFamily:"Vazirmatn_700Bold",color:"#1C3F3A",fontSize:15},text:{...rtl,color:"#393632",fontSize:13},button:{backgroundColor:"#EAF3EC",padding:10,borderRadius:8,minHeight:44,justifyContent:"center"},label:{...rtl,textAlign:"center",fontFamily:"Vazirmatn_700Bold",color:"#1C3F3A"},row:{flexDirection:"row-reverse",flexWrap:"wrap",gap:6},input:{...rtl,padding:10,borderWidth:1,borderColor:"#EAE6E1",borderRadius:8,minHeight:44}});
