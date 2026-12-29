import {View,Text,StyleSheet} from "react-native";
import {sellerFinancialView,settlementFinancialView,type FinancialField} from "../../../packages/seller-commerce/finance.ts";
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
