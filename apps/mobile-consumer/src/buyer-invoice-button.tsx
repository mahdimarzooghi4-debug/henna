import {useEffect,useRef,useState} from "react";
import {Pressable,StyleSheet,Text,View} from "react-native";
import * as Print from "expo-print";
import * as Sharing from "expo-sharing";
import {File} from "expo-file-system";
import {purchaseInvoiceHtml,parsePurchaseInvoice,invoiceNumber} from "../../../packages/buyer-commerce/purchase-invoice.ts";
import {type MobileCommerceClient} from "./mobile-commerce.ts";
import {colors} from "./theme";
export function BuyerInvoiceButton({api,orderId,disabled=false}:{api:MobileCommerceClient;orderId:string;disabled?:boolean}){
 const [busy,setBusy]=useState(false),[message,setMessage]=useState("");
 const lock=useRef(false),mounted=useRef(true),previous=useRef<string|null>(null);
 useEffect(()=>{mounted.current=true;setMessage("");return()=>{mounted.current=false;};},[orderId]);
 async function download(){
  if(disabled||lock.current)return;
  lock.current=true;setBusy(true);setMessage("");
  let file:string|null=null,shared=false;
  try{
   const expected=await api.currentAccount();
   const invoice=parsePurchaseInvoice(await api.purchaseInvoice(orderId),orderId);
   if(!invoice||!mounted.current||await api.currentAccount()!==expected)throw Error();
   if(!(await Sharing.isAvailableAsync()))throw Error();
   if(previous.current){try{const old=new File(previous.current);if(old.exists)old.delete();}catch{}previous.current=null;}
   const rendered=await Print.printToFileAsync({html:purchaseInvoiceHtml(invoice),width:595,height:842});
   file=rendered.uri;
   if(!mounted.current||await api.currentAccount()!==expected)throw Error();
   await Sharing.shareAsync(file,{mimeType:"application/pdf",UTI:"com.adobe.pdf",dialogTitle:"ذخیره یا ارسال فاکتور "+invoiceNumber(invoice.number)});
   shared=true;previous.current=file;
  }catch{if(mounted.current)setMessage("فاکتور دریافت نشد؛ از اتصال و ورود به حساب اطمینان حاصل کنید و دوباره تلاش کنید.");}
  finally{
   // Failed or abandoned render remains private and is removed. Successfully
   // shared files stay in the app cache until the next generation so the OS
   // can finish reading the PDF.
   if(!shared&&file)try{const pending=new File(file);if(pending.exists)pending.delete();}catch{}
   lock.current=false;if(mounted.current)setBusy(false);
  }
 }
 return <View style={{gap:6}}><Pressable accessibilityRole="button" disabled={disabled||busy} accessibilityState={{disabled:disabled||busy}} onPress={()=>void download()} style={[s.button,(disabled||busy)&&{opacity:.5}]}><Text style={s.label}>{busy?"در حال آماده‌سازی فاکتور…":"دریافت PDF فاکتور"}</Text></Pressable>{!!message&&<Text accessibilityRole="alert" style={s.notice}>{message}</Text>}</View>;
}
const s=StyleSheet.create({button:{minHeight:44,borderColor:colors.teal,borderWidth:1,borderRadius:12,padding:12,justifyContent:"center"},label:{textAlign:"center",fontFamily:"Estedad_700Bold",color:colors.teal},notice:{textAlign:"right",fontFamily:"Estedad_400Regular",color:colors.charcoal}});
