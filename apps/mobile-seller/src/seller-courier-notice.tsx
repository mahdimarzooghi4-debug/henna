import {useEffect,useState} from "react";
import {AppState,Text,View} from "react-native";
import {sellerCourierLabels,courierAssignmentNotice,courierPollable,type SellerCourierState} from "../../../packages/seller-commerce/courier.ts";
import type {SellerCommerceClient} from "./seller-commerce.ts";
export function SellerCourierNotice({client,actor,orderId,version}:{client:SellerCommerceClient;actor:string;orderId:string;version:number}){
 const [state,setState]=useState<SellerCourierState>();
 useEffect(()=>{
  let active=true;let timer:ReturnType<typeof setTimeout>|undefined;
  setState(undefined);
  async function check(){
   if(!active)return;
   if(AppState.currentState!=="active"){setState(undefined);timer=setTimeout(check,30000);return;}
   let next:SellerCourierState="UNAVAILABLE";
   try{next=(await client.courierStatus(actor,orderId)).state;}catch{}
   if(active){setState(next);if(courierPollable(next))timer=setTimeout(check,30000);}
  }
  void check();
  return()=>{active=false;if(timer)clearTimeout(timer);};
 },[client,actor,orderId,version]);
 const assigned=state&&courierAssignmentNotice(state);
 return <View style={{padding:12,borderRadius:10,gap:5,backgroundColor:assigned?"#E8F3E9":"#F5F1EC"}}><Text style={{textAlign:"right",fontFamily:"Vazirmatn_700Bold",color:"#264D42"}}>وضعیت پیک</Text><Text accessibilityLiveRegion="polite" style={{textAlign:"right",fontFamily:"Vazirmatn_400Regular",color:"#264D42"}}>{state?sellerCourierLabels[state]:"در حال بررسی وضعیت پیک…"}</Text>{assigned&&<Text style={{textAlign:"right",fontFamily:"Vazirmatn_400Regular",color:"#264D42"}}>نام و اطلاعات تماس پیک هنوز از مونو دریافت نمی‌شود.</Text>}</View>;
}
