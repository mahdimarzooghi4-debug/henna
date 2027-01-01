import {parseBnplContracts,type BnplContracts} from "../../../packages/seller-commerce/bnpl.ts";
import {useEffect,useState} from "react";
import {View,Text,Pressable,StyleSheet} from "react-native";
import {sellerFinancialView,settlementFinancialView,dailyPayoutView,sellerDisplayDigits,sellerPersianDate,type DailyPayout,type FinancialField} from "../../../packages/seller-commerce/finance.ts";
import type {StaffReport,StaffSettlement} from "../../web-marketplace/lib/staff-commerce.ts";
import type {SellerCommerceClient} from "./seller-commerce.ts";
import {SellerInvoiceButton} from "./seller-invoice-button.tsx";
function fields(items:FinancialField[]){return items.map(f=><View key={f.label} style={styles.row}><Text style={styles.label}>{f.label}</Text><Text style={styles.amount}>{f.value}</Text></View>);}
export function SellerFinancialReport({report}:{report:StaffReport}){
  const view=sellerFinancialView(report);
  if(!view)return <Text accessibilityRole="alert" style={styles.warn}>جمع مبالغ گزارش تأیید نشد؛ دوباره تلاش کنید.</Text>;
  return <View style={{gap:12}}><View style={styles.card}><Text style={styles.title}>فروش و سفارش‌ها</Text>{fields(view.orderFields)}</View>
    <View style={styles.card}><Text style={styles.title}>گزارش تسویه و کسورات</Text>{fields(view.settlementFields)}<Text style={styles.note}>{view.notice}</Text><Text style={styles.note}>{view.schedule}</Text></View>
    {view.specialFields&&<View style={styles.card}><Text style={styles.title}>مبالغ مسدود طرح ویژه حنا</Text>{fields(view.specialFields)}<Text style={styles.note}>{view.specialNotice}</Text></View>}
    <View style={styles.card}><Text style={styles.title}>وضعیت سفارش‌های در انتظار تسویه</Text>{view.readinessFields?fields(view.readinessFields):<Text style={styles.note}>جزئیات آمادگی تسویه هنوز در دسترس نیست.</Text>}<Text style={styles.note}>{view.readinessNotice}</Text></View></View>;
}
export function SellerFinancialSettlementCard({item,client,actor}:{item:StaffSettlement;client:SellerCommerceClient;actor:string}){
  const view=settlementFinancialView(item);
  if(!view)return <View style={styles.card}><Text accessibilityRole="alert" style={styles.warn}>جمع مبالغ این تسویه تأیید نشد.</Text></View>;
  return <View style={styles.card}><Text style={styles.title}>تسویه فاکتور {sellerDisplayDigits(item.orderId.slice(0,8))}</Text>
    <Text style={view.negative||view.held?styles.warn:styles.status}>{view.status}</Text>
    <Text style={styles.note}>{sellerPersianDate(item.createdAtUtc,true)}</Text>
    {fields(view.fields)}
    <Text style={styles.note}>{view.held?view.notice:view.negative?"خالص منفی است؛ تا بررسی مالی، این مبلغ آماده انتقال نیست.":view.notice}</Text>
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
 {items?.map(item=>{const v=dailyPayoutView(item);return v?<View key={item.id} style={styles.card}><Text style={styles.title}>{v.date}</Text><Text style={styles.status}>{v.status}</Text>{fields(v.fields)}<Text style={styles.note}>{v.notice}</Text>{button(expanded===item.id?"بستن ریز فاکتورها":"ریز فاکتورهای این تسویه",()=>setExpanded(x=>x===item.id?null:item.id))}{expanded===item.id&&v.lines.map(l=><View key={l.id} style={styles.card}><Text style={styles.title}>فاکتور {sellerDisplayDigits(l.orderId.slice(0,8))}</Text>{fields(l.fields)}<SellerInvoiceButton client={client} actor={actor} orderId={l.orderId}/></View>)}</View>:<Text key={item.id} accessibilityRole="alert" style={styles.warn}>جمع مبالغ تسویه روزانه تأیید نشد.</Text>;})}
 <View style={styles.row}>{button("صفحه قبل",()=>setPage(v=>Math.max(1,v-1)),page===1)}<Text style={styles.label}>صفحه {new Intl.NumberFormat("fa-IR").format(page)}</Text>{button("صفحه بعد",()=>setPage(v=>v+1),!items||items.length<20)}</View><Text style={styles.title}>ریز تسویه فاکتورها</Text></View>;
}

export function SellerBnplContracts({client,actor,revision,locked,mutate,onDenied}:{client:SellerCommerceClient,actor:string,revision:number,locked:boolean,mutate:(path:string,input:object)=>void,onDenied:()=>void}){
 const [data,setData]=useState<BnplContracts|null>(null),[error,setError]=useState(false),[page,setPage]=useState(1),[retry,setRetry]=useState(0);
 useEffect(()=>{let active=true;setData(null);setError(false);void client.get<BnplContracts>(actor,"bnpl-contracts",page).then(raw=>{const r=parseBnplContracts(raw,page,true);if(!r||r.sellerId!==actor)throw Error();if(active)setData(r);}).catch(e=>{if(active){if(e?.status===401||e?.status===403)onDenied();else setError(true);}});return()=>{active=false;};},[actor,client,page,retry,revision]);
 const percent=(bp:number)=>new Intl.NumberFormat("fa-IR",{maximumFractionDigits:2}).format(bp/100)+"٪",money=(r:number)=>new Intl.NumberFormat("fa-IR").format(Math.floor(r/10))+" تومان"+(r%10?" و "+sellerDisplayDigits(String(r%10))+" ریال":"");
 const button=(label:string,fn:()=>void,disabled=false)=><Pressable accessibilityRole="button" disabled={disabled} onPress={fn} style={{padding:12,borderRadius:10,backgroundColor:"#EAF3EC",opacity:disabled?.4:1}}><Text style={styles.status}>{label}</Text></Pressable>;
 return <View style={{gap:10}}><View style={styles.card}><Text style={styles.title}>کارمزد خرید اقساطی</Text><Text style={styles.note}>فقط اصل تأییدشده خرید اقساطی خارجی مشمول کارمزد فروشنده است. اعتبار حمایتی و رفاهی و کیف پول مشمول نیستند؛ اتصال واقعی هنوز فعال نیست.</Text></View>{error?<>{<Text accessibilityRole="alert" style={styles.warn}>دریافت قرارداد اقساطی تأیید نشد.</Text>}{button("تلاش دوباره",()=>setRetry(v=>v+1))}</>:!data?<Text style={styles.note}>در حال دریافت قراردادها…</Text>:<>
 {!data.policies.length?<Text style={styles.note}>قرارداد اقساطی فعالی تعریف نشده است.</Text>:data.policies.map(p=><View style={styles.card} key={p.policyId}><Text style={styles.title}>{p.providerName}</Text>{fields([{label:"نرخ کارمزد",value:percent(p.rateBasisPoints)},{label:"نسخه قرارداد",value:sellerDisplayDigits(String(p.version))},{label:"مرجع قرارداد",value:p.approvalReference}])}{p.accepted?<Text style={styles.status}>این نسخه قرارداد تأیید شده است.</Text>:button("تأیید شرایط و نرخ قرارداد",()=>mutate("bnpl-contracts",{policyId:p.policyId,expectedVersion:p.version,accepted:true}),locked)}</View>)}
 <Text style={styles.title}>کارمزدهای ثبت‌شده در انتظار تسویه بیرونی</Text>{!data.items.length?<Text style={styles.note}>کارمزد اقساطی تأییدشده‌ای ثبت نشده است.</Text>:data.items.map(x=><View style={styles.card} key={x.orderId}><Text style={styles.title}>سفارش {sellerDisplayDigits(x.orderReference)}</Text>{fields([{label:"اصل خرید اقساطی",value:money(x.principalRial)},{label:"کارمزد تأییدشده",value:money(x.commissionRial)},{label:"کارمزد برگشتی",value:money(x.returnedCommissionRial)},{label:"خالص کسورات اقساطی",value:money(x.netCommissionRial)}])}</View>)}
 {button("قبلی",()=>setPage(v=>v-1),page===1)}{button("بعدی",()=>setPage(v=>v+1),data.items.length!==20)}</>}</View>;
}
