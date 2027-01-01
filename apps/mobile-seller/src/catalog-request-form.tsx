import {useState} from "react";
import {Image,Pressable,Text,TextInput,View,type ImageSourcePropType} from "react-native";
import * as ImagePicker from "expo-image-picker";
import * as ImageManipulator from "expo-image-manipulator";
import * as FileSystem from "expo-file-system/legacy";
import {catalogPhotoValid,validCatalogRequest,type SellerCatalogRequest} from "../../../packages/seller-commerce/catalog-request.ts";
import type {BuyerProduct} from "../../web-marketplace/lib/buyer-catalog.ts";

export function CatalogThumbnail({uri,source}:{uri:string|null;source?:ImageSourcePropType}){
 return source||uri?<Image source={source??{uri:uri!}} accessibilityLabel="تصویر تأییدشده کالا" style={{width:64,height:64,alignSelf:"flex-end",backgroundColor:"#fff",borderRadius:8}} resizeMode="contain"/>:<Text style={{textAlign:"right",color:"#6c6d63"}}>بدون تصویر تأییدشده</Text>;
}
async function pickPhoto(){
 const p=await ImagePicker.launchImageLibraryAsync({mediaTypes:["images"],allowsEditing:false,selectionLimit:1,quality:1,exif:false});
 if(p.canceled)return null;
 const a=p.assets[0];if(!a||!a.width||!a.height)throw Error();
 const scale=Math.min(1,640/Math.max(a.width,a.height));
 for(const compress of [.7,.4,.2]){
  const r=await ImageManipulator.manipulateAsync(a.uri,[{resize:{width:Math.max(1,Math.round(a.width*scale)),height:Math.max(1,Math.round(a.height*scale))}}],{compress,format:ImageManipulator.SaveFormat.JPEG,base64:true});
  try{if(catalogPhotoValid(r.base64))return r.base64;}finally{await FileSystem.deleteAsync(r.uri,{idempotent:true}).catch(()=>{});}
 }
 throw Error();
}
export function CatalogRequestForm({product,locked,readOnly=false,mutate}:{product:BuyerProduct|null;locked:boolean;readOnly?:boolean;mutate:(path:string,body:object)=>void}){
 const [open,setOpen]=useState(false),[name,setName]=useState(product?.name??""),[details,setDetails]=useState(""),[photo,setPhoto]=useState(""),[error,setError]=useState(""),[busy,setBusy]=useState(false);
 const payload:SellerCatalogRequest={productId:product?.id??null,name:(product?.name??name).trim(),details:details.trim(),photoBase64:photo};
 const btn=(title:string,onPress:()=>void,disabled:boolean)=> <Pressable accessibilityRole="button" accessibilityState={{disabled}} disabled={disabled} onPress={onPress} style={{padding:12,borderRadius:8,backgroundColor:disabled?"#eee":"#e7efe8"}}><Text style={{textAlign:"center",color:"#204B43"}}>{title}</Text></Pressable>;
 if(!open)return btn(product?"درخواست افزودن عکس کالا":"کالای موردنظر در کتابخانه نیست؟",()=>setOpen(true),locked&&!readOnly);
 const field=(title:string,value:string,set:(v:string)=>void,maxLength:number)=><TextInput accessibilityLabel={title} placeholder={title} value={value} onChangeText={set} maxLength={maxLength} editable={!locked} style={{borderColor:"#bfc8bf",borderWidth:1,borderRadius:8,padding:12,textAlign:"right"}}/>;
 return <View style={{gap:8,padding:12,borderColor:"#d5ddd5",borderWidth:1,borderRadius:12}}>
 <Text style={{textAlign:"right",fontWeight:"600",color:"#204B43"}}>{product?"پیشنهاد تصویر کالا برای بررسی":"درخواست افزودن کالا به کاتالوگ"}</Text>
 <Text style={{textAlign:"right"}}>اطلاعات و عکس برای بررسی حنا ثبت می‌شود و بدون تأیید منتشر نمی‌شود.</Text>
 {!product&&field("نام دقیق کالا",name,setName,120)}
 {field("توضیحات، برند، بارکد یا مشخصات بسته",details,setDetails,500)}
 {btn(busy?"در حال آماده‌سازی عکس…":"انتخاب عکس واقعی کالا",()=>{setBusy(true);setError("");void pickPhoto().then(v=>{if(v)setPhoto(v)}).catch(()=>setError("تصویر قابل خواندن نیست یا حجم آن زیاد است.")).finally(()=>setBusy(false));},locked||busy)}
 {photo&&<Text accessibilityRole="alert" style={{textAlign:"right"}}>عکس برای ارسال آماده است.</Text>}{error&&<Text accessibilityRole="alert">{error}</Text>}
 {btn("ارسال برای بررسی",()=>mutate("catalog-requests",payload),locked||busy||!validCatalogRequest(payload))}
 {btn("انصراف",()=>{setPhoto("");setOpen(false)},(locked&&!readOnly)||busy)}
 </View>;
}
