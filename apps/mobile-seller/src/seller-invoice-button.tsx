import {useEffect,useRef,useState} from "react";
import {Pressable,Text,View} from "react-native";
import * as Print from "expo-print";
import * as Sharing from "expo-sharing";
import {File} from "expo-file-system";
import {purchaseInvoiceHtml,parsePurchaseInvoice} from "../../../packages/buyer-commerce/purchase-invoice.ts";
import type {SellerCommerceClient} from "./seller-commerce.ts";
export function SellerInvoiceButton({client,actor,orderId}:{client:SellerCommerceClient;actor:string;orderId:string}){
 const [busy,setBusy]=useState(false),[error,setError]=useState("");const active=useRef(true),lock=useRef(false),previous=useRef<string|null>(null);
 useEffect(()=>{active.current=true;return()=>{active.current=false;};},[actor,orderId]);
 async function download(){
  if(client.reviewOnly||lock.current)return;lock.current=true;setBusy(true);setError("");let file:string|null=null,shared=false;
  try{
   const invoice=parsePurchaseInvoice(await client.purchaseInvoice(actor,orderId),orderId);
   if(!invoice||!active.current||!(await Sharing.isAvailableAsync()))throw Error();
   if(previous.current){try{const old=new File(previous.current);if(old.exists)old.delete();}catch{}previous.current=null;}
   const pdf=await Print.printToFileAsync({html:purchaseInvoiceHtml(invoice),width:595,height:842});file=pdf.uri;
   await client.verifyAccount(actor);if(!active.current)throw Error();
   await Sharing.shareAsync(file,{mimeType:"application/pdf",UTI:"com.adobe.pdf",dialogTitle:"فاکتور سفارش"});shared=true;previous.current=file;
  }catch{if(active.current)setError("دریافت یا ذخیره فاکتور تأیید نشد.");}
  finally{if(file&&!shared)try{const f=new File(file);if(f.exists)f.delete();}catch{}lock.current=false;if(active.current)setBusy(false);}
 }
 return <View style={{gap:6}}><Pressable accessibilityRole="button" accessibilityState={{disabled:busy||client.reviewOnly}} disabled={busy||client.reviewOnly} onPress={()=>void download()} style={{backgroundColor:"#EAF3EC",padding:12,borderRadius:10,opacity:(busy||client.reviewOnly)?.5:1}}><Text style={{textAlign:"center",fontFamily:"Vazirmatn_700Bold",color:"#1C3F3A"}}>{busy?"در حال آماده‌سازی…":"دریافت PDF فاکتور"}</Text></Pressable>{error&&<Text accessibilityRole="alert" style={{textAlign:"right",fontFamily:"Vazirmatn_400Regular",color:"#A33E30"}}>{error}</Text>}</View>;
}
