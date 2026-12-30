import {useEffect,useState} from "react";
import {View,Text,Pressable,StyleSheet} from "react-native";
import {sellerFinancialView,settlementFinancialView,dailyPayoutView,type DailyPayout,type FinancialField} from "../../../packages/seller-commerce/finance.ts";
import type {StaffReport,StaffSettlement} from "../../web-marketplace/lib/staff-commerce.ts";
import type {SellerCommerceClient} from "./seller-commerce.ts";
import {SellerInvoiceButton} from "./seller-invoice-button.tsx";
function fields(items:FinancialField[]){return items.map(f=><View key={f.label} style={styles.row}><Text style={styles.label}>{f.label}</Text><Text style={styles.amount}>{f.value}</Text></View>);}
export function SellerFinancialReport({report}:{report:StaffReport}){
  const view=sellerFinancialView(report);
  if(!view)return <Text accessibilityRole="alert" style={styles.warn}>جمع مبالغ گزارش تأیید نشد؛ دوباره تلاش کنید.</Text>;
  return <View style={{gap:12}}><View style={styles.card}><Text style={styles.title}>فروش و سفارش‌ها</Text>{fields(view.orderFields)}</View>
    <View style={styles.card}><Text style={styles.title}>گزارش تسویه و کسورات</Text>{fields(view.settlementFields)}<Text style={styles.note}>{view.notice}</Text><Text style={styles.note}>{view.schedule}</Text></View>
    <View style={styles.card}><Text style={styles.title}>وضعیت سفارش‌های در انتظار تسویه</Text>{view.readinessFields?fields(view.readinessFields):<Text style={styles.note}>جزئیات آمادگی تسویه هنوز در دسترس نیست.</Text>}<Text style={styles.note}>{view.readinessNotice}</Text></View></View>;
}
export function SellerFinancialSettlementCard({item,client,actor}:{item:StaffSettlement;client:SellerCommerceClient;actor:string}){
  const view=settlementFinancialView(item);
  if(!view)return <View style={styles.card}><Text accessibilityRole="alert" style={styles.warn}>جمع مبالغ این تسویه تأیید نشد.</Text></View>;
  return <View style={styles.card}><Text style={styles.title}>تسویه فاکتور {item.orderId.slice(0,8)}</Text>
    <Text style={view.negative?styles.warn:styles.status}>{view.status}</Text>
    <Text style={styles.note}>{new Intl.DateTimeFormat("fa-IR",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Tehran"}).format(new Date(item.createdAtUtc))}</Text>
    {fields(view.fields)}
    <Text style={styles.note}>{view.negative?"خالص منفی است؛ تا بررسی مالی، این مبلغ آماده انتقال نیست.":view.notice}</Text>
    <SellerInvoiceButton client={client} actor={actor} orderId={item.orderId}/>
  </View>;
}
const font={fontFamily:"Vazirmatn_400Regular",writingDirection:"rtl",textAlign:"right"} as const;
const styles=StyleSheet.create({card:{backgroundColor:"#fff",borderRadius:14,borderWidth:1,borderColor:"#EAE6E1",padding:14,gap:10},
  title:{...font,fontFamily:"Vazirmatn_700Bold",fontSize:16,color:"#1C3F3A"},
  row:{flexDirection:"row-reverse",justifyContent:"space-between",alignItems:"center",gap:12,borderBottomWidth:1,borderBottomColor:"#F1ECE7",paddingVertical:6},
  label:{...font,fontSize:13,color:"#393632",flex:1},amount:{...font,fontFamily:"Vazirmatn_700Bold",fontSize:13,color:"#1C3F3A",flexShrink:1},
  note:{...font,color:"#73675E",fontSize:12,lineHeight:21},warn:{...font,color:"#A33E30",fontSize:13},
  status:{...font,fontFamily:"Vazirmatn_700Bold",color:"#1C3F3A",fontSize:13}});

export function SellerDailyPayoutList({client,actor,onDenied}:{client:SellerCommerceClient;actor:string;onDenied:()=>void}){
 const [page,setPage]=useState(1),[retry,reload]=useState(0),[result,setResult]=useState<{actor:string;items:DailyPayout[]}|null>(null),[error,setError]=useState(false),[expanded,setExpanded]=useState<string|null>(null);
 useEffect(()=>{let current=true;setResult(null);setError(false);setExpanded(null);void client.get<DailyPayout[]>(actor,"payout-batches",page).then(items=>{if(current)setResult({actor,items});}).catch(e=>{if(current){if(e?.status===401||e?.status===403)onDenied();else setError(true);}});return()=>{current=false};},[actor,client,page,retry]);
 const items=result?.actor===actor?result.items:null;
 const button=(label:string,onPress:()=>void,disabled=false)=><Pressable accessibilityRole="button" disabled={disabled} onPress={onPress} style={{padding:12,borderRadius:10,backgroundColor:"#EAF3EC",opacity:disabled?.4:1}}><Text style={styles.status}>{label}</Text></Pressable>;
 return <View style={{gap:10}}><View style={styles.card}><Text style={styles.title}>تسویه تجمیعی روزانه</Text><Text style={styles.note}>هر روز یک پرونده تسویه با ریز فاکتورهای همین فروشگاه؛ ثبت پرونده به معنی واریز نیست.</Text>{error?<><Text accessibilityRole="alert" style={styles.warn}>دریافت تسویه تجمیعی تأیید نشد.</Text>{button("تلاش دوباره",()=>reload(v=>v+1))}</>:items===null?<Text style={styles.note}>در حال دریافت تسویه‌های روزانه…</Text>:items.length===0?<Text style={styles.note}>هنوز تسویه روزانه‌ای ثبت نشده است.</Text>:null}</View>
 {items?.map(item=>{const v=dailyPayoutView(item);return v?<View key={item.id} style={styles.card}><Text style={styles.title}>{v.date}</Text><Text style={styles.status}>{v.status}</Text>{fields(v.fields)}<Text style={styles.note}>{v.notice}</Text>{button(expanded===item.id?"بستن ریز فاکتورها":"ریز فاکتورهای این تسویه",()=>setExpanded(x=>x===item.id?null:item.id))}{expanded===item.id&&v.lines.map(l=><View key={l.id} style={styles.card}><Text style={styles.title}>فاکتور {l.orderId.slice(0,8)}</Text>{fields(l.fields)}<SellerInvoiceButton client={client} actor={actor} orderId={l.orderId}/></View>)}</View>:<Text key={item.id} accessibilityRole="alert" style={styles.warn}>جمع مبالغ تسویه روزانه تأیید نشد.</Text>;})}
 <View style={styles.row}>{button("صفحه قبل",()=>setPage(v=>Math.max(1,v-1)),page===1)}<Text style={styles.label}>صفحه {new Intl.NumberFormat("fa-IR").format(page)}</Text>{button("صفحه بعد",()=>setPage(v=>v+1),!items||items.length<20)}</View><Text style={styles.title}>ریز تسویه فاکتورها</Text></View>;
}
