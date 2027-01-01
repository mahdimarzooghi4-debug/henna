import {displayOrderTrackingCode,displayOrderInvoiceNumber} from "../../../packages/buyer-commerce/order-identifiers.ts";
import {ownAvailability,type SellerAvailability} from "../../../packages/seller-commerce/availability.ts";
import {sellerPersianDate} from "../../../packages/seller-commerce/finance.ts";
import {SellerFinancialReport,SellerFinancialSettlementCard,SellerDailyPayoutList,SellerBnplContracts} from "./seller-financial-view.tsx";
import {useEffect,useRef,useState} from "react";
import {SvgXml} from "react-native-svg";
import {figmaIcons} from "./figma-icons";
import {Alert,Pressable,StyleSheet,Text,TextInput,View} from "react-native";
import * as Crypto from "expo-crypto";
import {sellerMoney as money,sellerPriceRial,sellerPriceText,sellerPriceUnit} from "../../../packages/seller-commerce/money.ts";
import {CatalogRequestForm,CatalogThumbnail} from "./catalog-request-form.tsx";
import {SellerTicketThread} from "./seller-ticket-thread.tsx";
import {sellerReviewImage} from "./seller-review-data.ts";
import {SellerPackagingEditor} from "./seller-packaging-editor.tsx";
import {SellerCourierNotice} from "./seller-courier-notice.tsx";
import {SellerInvoiceButton} from "./seller-invoice-button.tsx";
import {StaffCommerceError,type StaffOrder,type StaffIncident,type StaffOffer,type StaffServiceListing,type StaffSettlement,type StaffNotification,type StaffTicket,type StaffReport,type StaffMonoPackagingProfile} from "../../web-marketplace/lib/staff-commerce.ts";
import type {BuyerProduct,BuyerPage} from "../../web-marketplace/lib/buyer-catalog.ts";
import type {SellerIdentity} from "./seller-access.ts";
import type {SellerCommerceClient,SellerRead,SellerCommand} from "./seller-commerce.ts";
import {validSellerCommerceCommand} from "../../web-marketplace/lib/web-pending-staff-commerce.ts";

const fmt=(n:number)=>new Intl.NumberFormat("fa-IR").format(n);
const time=(s:string)=>sellerPersianDate(s,true);
const int=(s:string)=>{const a=s.trim().replace(/[۰-۹٠-٩]/g,d=>String(d.charCodeAt(0)-(d>="۰"?0x6f0:0x660)));if(!/^\d+$/.test(a)&&!/^\d{1,3}(?:[٬,]\d{3})+$/.test(a))return null;const n=Number(a.replace(/[٬,]/g,""));return Number.isSafeInteger(n)?n:null;};
const orderLabels={PAID:"پرداخت‌شده",PREPARING:"در حال آماده‌سازی",READY_FOR_PICKUP:"آماده دریافت",COLLECTED:"تحویل‌شده",CANCELLED:"لغوشده"};
const incidentLabels={UNDER_REVIEW:"در بررسی پشتیبانی",REJECTED:"رد شده",AWAITING_RETURN:"در انتظار جمع‌آوری",AWAITING_REPLACEMENT:"در انتظار جایگزینی سالم",RESOLVED:"حل شده",COLLECTED:"مرجوعی دریافت شد",CUSTOMER_UNAVAILABLE_VERIFIED:"عدم حضور مشتری تأیید شد"};
const reasons=[["STORE_CLOSED","فروشگاه امکان آماده‌سازی ندارد"],["STOCK_UNAVAILABLE","کالا در دسترس نیست"],["TECHNICAL_ISSUE","مشکل فنی"],["OTHER","سایر"]] as const;
const ticketLabels={OPEN:"باز",ANSWERED:"پاسخ داده شد",RESOLVED:"بسته شد"};
const noticeLabel:Record<string,string>={MONO_COURIER_ASSIGNED:"پیک برای دریافت سفارش تعیین شد",MONO_COURIER_ARRIVED_PICKUP:"پیک به فروشگاه رسید",PLACE_ORDER:"سفارش جدید",SELLER_ORDER_STATE:"تغییر وضعیت سفارش",SELLER_ORDER_CANCELLED:"لغو فروشگاه",CANCEL_ORDER:"لغو سفارش مشتری",CONFIRM_PICKUP:"تأیید دریافت سفارش",DECIDE_INCIDENT:"تصمیم پشتیبانی درباره گزارش",REPLY_TICKET:"پاسخ پشتیبانی", SELLER_CATALOG_REQUEST_REVIEWED:"نتیجه بررسی درخواست کالا"};
type Row=StaffOrder|StaffIncident|StaffOffer|StaffServiceListing|StaffSettlement|StaffNotification|StaffTicket|StaffMonoPackagingProfile;
type Props={client:SellerCommerceClient;actor:string;seller:SellerIdentity;section:"dashboard"|"orders"|"products"|"inventory"|"pricing"|"settlements"|"notifications"|"reports"|"support";onDenied:()=>void;onNavigate:(s:"products"|"inventory"|"pricing"|"orders"|"reports")=>void};
const button=(label:string,onPress:()=>void,disabled=false,variant:"normal"|"primary"|"danger"="normal")=><Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{disabled}} disabled={disabled} onPress={onPress} style={[styles.button,variant==="primary"&&styles.primary,variant==="danger"&&styles.danger,disabled&&styles.disabled]}><Text style={[styles.buttonText,variant==="primary"&&{color:"white"},variant==="danger"&&{color:"#A33E30"}]}>{label}</Text></Pressable>;
const info=(s:string)=><Text style={styles.text}>{s}</Text>;
const input=(label:string,value:string,set:(s:string)=>void,maxLength=120,numeric=false,locked=false)=><View style={{gap:4}}><Text style={styles.fieldLabel}>{label}</Text><TextInput accessibilityLabel={label} placeholder={label} value={numeric?value.replace(/[0-9]/g,d=>"۰۱۲۳۴۵۶۷۸۹"[Number(d)]):value} onChangeText={set} maxLength={maxLength} editable={!locked} keyboardType={numeric?"number-pad":"default"} style={styles.input}/></View>;

function OfferEditor({row,product,locked,mutate,client,purpose="products"}:{purpose?:"products"|"inventory"|"pricing";client:SellerCommerceClient;row:StaffOffer|StaffServiceListing|null;product:BuyerProduct;locked:boolean;mutate:(path:string,body:object)=>void}){
 const [price,setPrice]=useState(row?sellerPriceText(row.priceRial):""),[quantity,setQuantity]=useState(row&&"stock" in row?String(row.stock):""),[availability,setAvailability]=useState(row&&"availabilityNote" in row?row.availabilityNote:"");
 const priceRial=purpose==="inventory"&&row?row.priceRial:sellerPriceRial(price,row?.priceRial),stock=purpose==="pricing"&&row&&"stock" in row?row.stock:int(quantity);
 const note=purpose==="pricing"&&row&&"availabilityNote" in row?row.availabilityNote:availability.trim();
 const validPrice=priceRial!==null&&priceRial>0&&Number.isSafeInteger(priceRial);
 const isGood=product.kind==="GOOD";
 const localImage=client.reviewOnly?sellerReviewImage(product.id):undefined;
 const valid=validPrice&&(isGood?stock!==null&&stock<=1000000:note.length>0);
 return <View style={styles.card}>
  <Text style={styles.title}>{product.name}</Text>
  {isGood&&<CatalogThumbnail uri={client.catalogImage(product.imageUrl)} source={localImage}/>}
  {purpose==="products"&&isGood&&!localImage&&!client.catalogImage(product.imageUrl)&&<CatalogRequestForm product={product} locked={locked} readOnly={client.reviewOnly} mutate={mutate}/>}
  {row&&info("قیمت فعلی: "+money(row.priceRial))}
  {input("قیمت ("+sellerPriceUnit(row?.priceRial)+")",price,setPrice,20,true,locked||purpose==="inventory")}
  {isGood?input("موجودی",quantity,setQuantity,12,true,locked||purpose==="pricing"):input("توضیح دسترس‌پذیری",availability,setAvailability,500,false,locked||purpose==="pricing")}
  {button(row?"ذخیره تغییرات":"افزودن به فروشگاه",()=>{
   if(!valid||priceRial===null)return;
   if(isGood)mutate("offers",{offerId:row?.id??Crypto.randomUUID(),productId:product.id,priceRial,stock,expectedVersion:row?.version??0});
   else mutate("service-listings",{listingId:row?.id??Crypto.randomUUID(),productId:product.id,priceRial,availabilityNote:note,expectedVersion:row?.version??0});
  },locked||!valid,"primary")}
 </View>;
}
function OrderCard({row,locked,mutate,client,actor}:{row:StaffOrder;locked:boolean;mutate:(path:string,body:object)=>void;client:SellerCommerceClient;actor:string}){
 const [reason,setReason]=useState(""),[cancelling,setCancelling]=useState(false);
 const path="orders/"+row.id+"/state";
 return <View style={styles.card}>
 <Text style={styles.title}>کد رهگیری سفارش: {displayOrderTrackingCode((row as StaffOrder & {trackingCode?:string}).trackingCode)}</Text>
 {info("شماره فاکتور: "+displayOrderInvoiceNumber((row as StaffOrder & {invoiceNumber?:number}).invoiceNumber))}
 {info(row.deliveryResolution?"عدم تحویل تأیید شد":orderLabels[row.state])}{info(time(row.createdAtUtc))}{info("مبلغ سفارش: "+money(row.totalRial))}
 {row.items.map((item,k)=><Text key={item.productId+k} style={styles.text}>{item.productName??"کالای ثبت‌شده"} · {fmt(item.quantity)} × {money(item.unitPriceRial)}</Text>)}
 {!client.reviewOnly&&row.fulfillmentMode==="DELIVERY"&&!row.deliveryResolution&&row.refundState==="NONE"&&["PAID","PREPARING","READY_FOR_PICKUP"].includes(row.state)&&<SellerCourierNotice client={client} actor={actor} orderId={row.id} version={row.version}/>}
 <SellerInvoiceButton client={client} actor={actor} orderId={row.id}/>
 {!row.deliveryResolution&&row.state==="PAID"&&button("شروع آماده‌سازی",()=>mutate(path,{expectedVersion:row.version,state:"PREPARING"}),locked,"primary")}
 {!row.deliveryResolution&&row.state==="PREPARING"&&button("اعلام آماده دریافت",()=>mutate(path,{expectedVersion:row.version,state:"READY_FOR_PICKUP"}),locked,"primary")}
 {!row.deliveryResolution&&row.fulfillmentMode==="PICKUP"&&["PAID","PREPARING","READY_FOR_PICKUP"].includes(row.state)&&<>
 {button(cancelling?"انصراف از لغو":"لغو سفارش",()=>{setCancelling(v=>!v);setReason("");},locked,"danger")}
 {cancelling&&<>
 <Text style={styles.fieldLabel}>علت لغو سفارش</Text>
 {reasons.map(([key,label])=><View key={key}>{button((key===reason?"✓ ":"")+label,()=>setReason(key),locked)}</View>)}
 {button("تأیید لغو سفارش",()=>Alert.alert("لغو سفارش","از لغو سفارش و بازپرداخت به مشتری مطمئن هستید؟",[{text:"انصراف",style:"cancel"},{text:"تأیید لغو",style:"destructive",onPress:()=>mutate(path,{expectedVersion:row.version,state:"CANCELLED",reason})}]),locked||!reason,"danger")}
 </>}
 </>}
 </View>;
}
function ReturnCard({row,locked,mutate}:{row:StaffIncident;locked:boolean;mutate:(path:string,body:object)=>void}){
 const [ref,setRef]=useState("");
 const contact=!row.firstContactAtUtc,visit=!!row.firstContactAtUtc&&!row.doorVisitAtUtc;
 return <View style={styles.card}><Text style={styles.title}>{row.type==="DAMAGED_ITEM"?"کالای آسیب‌دیده":row.type==="MISSING_ITEM"?"کسری کالا":row.type==="EXPIRED_ITEM"?"کالای تاریخ‌گذشته":"گزارش تقلبی"}</Text>{info("سفارش "+row.orderId.slice(0,8))}{info(incidentLabels[row.state])}{info("تعداد: "+fmt(row.quantity))}{row.returnDueAtUtc&&info("مهلت جمع‌آوری: "+time(row.returnDueAtUtc))}
 {(row.state==="AWAITING_RETURN"&&row.type==="DAMAGED_ITEM"||row.state==="AWAITING_REPLACEMENT")&&(contact||visit)&&<>
 {input("شناسه مستند تماس یا مراجعه",ref,setRef,240,false,locked)}
 {button(contact?"ثبت تماس اول":"ثبت مراجعه",()=>mutate("returns/"+row.id+(contact?"/contact":"/visit"),{evidenceReference:ref.trim()}),locked||!ref.trim())}</>}{row.state==="AWAITING_REPLACEMENT"&&!contact&&!visit&&!row.replacementOfferedAtUtc&&<>{input("مرجع تحویل جایگزین سالم",ref,setRef,240,false,locked)}{button("ثبت گزارش جایگزینی",()=>mutate("returns/"+row.id+"/replacement",{evidenceReference:ref.trim()}),locked||!ref.trim())}</>}{row.state==="AWAITING_REPLACEMENT"&&row.replacementOfferedAtUtc&&info("در انتظار تأیید مشتری یا بررسی مستند پشتیبانی")}
 </View>;
}
export function SellerLiveOperations({client,actor,seller,section,onDenied,onNavigate}:Props){
 const [mode,setMode]=useState<SellerRead>(section==="orders"?"orders":section==="products"||section==="inventory"||section==="pricing"?(seller.offeringType==="SERVICE"?"service-listings":"offers"):section==="settlements"?"settlements":section==="notifications"?"notifications":section==="support"?"tickets":"report");
 const [page,setPage]=useState(1),[revision,refresh]=useState(0),[response,setData]=useState<{client:SellerCommerceClient;actor:string;mode:SellerRead;page:number;revision:number;value:Row[]|StaffReport}|null>(null),[error,setError]=useState(""),[pending,setPending]=useState<SellerCommand|null|undefined>(undefined),[busy,setBusy]=useState(false),[notice,setNotice]=useState(""),[names,setNames]=useState<Record<string,BuyerProduct|null>>({}),[query,setQuery]=useState(""),[results,setResults]=useState<BuyerPage|null>(null),[searchPage,setSearchPage]=useState(1),[selected,setSelected]=useState<BuyerProduct|null>(null),[searching,setSearching]=useState(false),[subject,setSubject]=useState(""),[message,setMessage]=useState("");
 // A prior mode/page response must never be rendered as a different DTO during the next render.
 const data=response&&response.client===client&&response.actor===actor&&response.mode===mode&&response.page===page&&response.revision===revision?response.value:null;
 const [availability,setAvailability]=useState<SellerAvailability|null>(null),[availabilityError,setAvailabilityError]=useState("");
 useEffect(()=>{
  if(!seller.capabilities.orders||(section!=="dashboard"&&section!=="inventory"))return;
  let active=true;setAvailability(null);setAvailabilityError("");
  void client.get<SellerAvailability>(actor,"availability").then(raw=>{
    const checked=ownAvailability(raw,actor);if(!checked)throw Error();
    if(active)setAvailability(checked);
  }).catch((e)=>{if(!active)return;if(e instanceof StaffCommerceError&&[401,403].includes(e.status))onDenied();else setAvailabilityError("دریافت وضعیت پذیرش سفارش تأیید نشد.");});
  return()=>{active=false;};
 },[client,actor,section,revision]);
 const alive=useRef(true),lock=useRef(false);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
 useEffect(()=>{let current=true;void client.pendingCommand().then(v=>{if(current)setPending(v)}).catch(()=>{if(current){setPending(undefined);setError("درخواست قبلی قابل بازیابی نیست؛ تغییر جدید مجاز نیست.");}});return()=>{current=false}},[client,revision]);
 useEffect(()=>{let current=true;setData(null);setError("");setNames({});setSelected(null);setResults(null);setSearchPage(1);const allowed= mode==="offers"?seller.capabilities.inventory:mode==="service-listings"?seller.capabilities.serviceListings:mode==="settlements"?seller.capabilities.settlements:mode==="report"?seller.capabilities.reports:seller.capabilities.orders;
 if(!allowed){setError("این بخش برای حساب شما فعال نیست.");return;}
 void client.get<Row[]|StaffReport>(actor,mode,mode==="report"?1:page).then(async v=>{if(!current)return;setData({client,actor,mode,page,revision,value:v});if(Array.isArray(v)&&(mode==="offers"||mode==="service-listings")){const entries=await Promise.all((v as (StaffOffer|StaffServiceListing)[]).map(async r=>[r.productId,await client.product(r.productId).catch(()=>null)] as const));if(current)setNames(Object.fromEntries(entries));}}).catch(e=>{if(!current)return;if(e instanceof StaffCommerceError&&[401,403].includes(e.status))onDenied();else setError("دریافت اطلاعات تأیید نشد.");});return()=>{current=false;};},[client,actor,mode,page,revision]);
 const readLocked=busy||pending!==null;
 const locked=client.reviewOnly||readLocked;
 const mutate=(path:string,body:object)=>{if(locked||!validSellerCommerceCommand(path,body))return;void send({path,body:JSON.stringify(body),key:Crypto.randomUUID(),accountId:actor});};
 async function send(command:SellerCommand){if(client.reviewOnly||lock.current||command.accountId!==actor)return;lock.current=true;setBusy(true);setNotice("");try{await client.submit(command);if(alive.current){setNotice(command.path==="catalog-requests"?"درخواست و عکس برای بررسی حنا ثبت شد؛ هنوز منتشر نشده است.":"تغییر ثبت و تأیید شد.");setSubject("");setMessage("");refresh(v=>v+1);}}catch(e){if(alive.current){setNotice(e instanceof StaffCommerceError?e.message:"نتیجه درخواست تأیید نشد.");refresh(v=>v+1);if(e instanceof StaffCommerceError&&e.status===401)onDenied();}}finally{lock.current=false;if(alive.current)setBusy(false);}}
 async function search(p:number){if(searching||readLocked||!query.trim())return;setSearching(true);setSelected(null);try{const r=await client.catalog(query,p);if(alive.current){setResults(r);setSearchPage(p);}}catch{if(alive.current){setResults(null);setNotice("دریافت کالاهای منتشرشده تأیید نشد.");}}finally{if(alive.current)setSearching(false);}}
 const switchMode=(m:SellerRead)=>{setMode(m);setPage(1);setQuery("");};
 const list=Array.isArray(data)?data:null,report=data&&!Array.isArray(data)?data:null;
 return <View style={styles.body}>
 {section==="dashboard"&&<Text style={styles.storeName}>{seller.storeName}</Text>}
 {pending===undefined&&info("در حال بررسی درخواست قبلی…")}
 {pending&&<View style={styles.card}>{info(pending.accountId===actor?"نتیجه درخواست قبلی هنوز قطعی نیست. همان درخواست را بررسی کنید.":"درخواست قبلی متعلق به حساب دیگری است؛ به همان حساب برگردید.")}{button("بررسی همان درخواست",()=>void send(pending),busy||pending.accountId!==actor)}</View>}
 {notice&&<Text accessibilityRole="alert" style={styles.text}>{notice}</Text>}
 {(section==="dashboard"||section==="inventory")&&seller.capabilities.orders&&<View style={styles.card}>
  <Text style={styles.title}>پذیرش سفارش جدید</Text>
  {info("در صورت تعطیلی موقت، پذیرش سفارش‌های جدید را متوقف کنید. سفارش‌های قبلی لغو نمی‌شوند و همچنان قابل رسیدگی هستند.")}
  {availabilityError?<>{info(availabilityError)}{button("دریافت مجدد وضعیت",()=>refresh(v=>v+1),busy)}</>:!availability?info("در حال دریافت وضعیت پذیرش…"):<>
   {info(availability.qualityHoldState&&availability.qualityHoldState!=="CLEAR"?"فروش جدید به دلیل بررسی کیفیت متوقف است؛ سفارش‌های قبلی قابل رسیدگی‌اند.":availability.acceptingOrders?"در حال پذیرش":"پذیرش موقتاً متوقف است")}
   {button(availability.acceptingOrders?"توقف موقت سفارش‌های جدید":"از سرگیری پذیرش سفارش‌ها",()=>{
    const acceptingOrders=!availability.acceptingOrders;
    Alert.alert("پذیرش سفارش جدید",acceptingOrders?"پذیرش سفارش‌های جدید از سر گرفته شود؟":"پذیرش سفارش‌های جدید موقتاً متوقف شود؟ سفارش‌های قبلی لغو نمی‌شوند.",[{text:"انصراف",style:"cancel"},{text:"تأیید",onPress:()=>mutate("availability",{acceptingOrders,expectedVersion:availability.version})}]);
   },locked,availability.acceptingOrders?"normal":"primary")}
   {availability.updatedAtUtc&&info("آخرین تغییر: "+time(availability.updatedAtUtc))}
  </>}
 </View>}
 {section==="orders"&&<View style={styles.row}>{button("سفارش‌ها",()=>switchMode("orders"),mode==="orders")}{button("مرجوعی‌ها",()=>switchMode("returns"),mode==="returns")}</View>}
 {(section==="products"||section==="inventory"||section==="pricing")&&seller.offeringType==="BOTH"&&<View style={styles.row}>{button("کالاها",()=>switchMode("offers"),mode==="offers")}{button("خدمات",()=>switchMode("service-listings"),mode==="service-listings")}</View>}
 {error?<View style={styles.card}>{info(error)}{button("تلاش دوباره",()=>refresh(v=>v+1),busy)}</View>:data===null?info("در حال دریافت اطلاعات…"):null}
 {list&&list.length===0&&mode!=="settlements"&&info("موردی در این صفحه ثبت نشده است.")}
 {report&&<>
 <View style={styles.metricGrid}>{([["سفارش‌های جدید",report.paid,"dashboardOrders","#B94D35"],["در حال آماده‌سازی",report.preparing,"dashboardProgress","#C98543"],["نیازمند رسیدگی",report.openIncidents,"dashboardAlert","#B94D35"],["سفارش‌های تحویل‌شده",report.collected,"dashboardProducts","#204B43"]] as const).map(([label,count,icon,color])=><View key={label} style={styles.metricCard}><View style={styles.metricTop}><View style={[styles.metricIcon,{backgroundColor:color+"18"}]}><SvgXml xml={figmaIcons[icon].replace(/stroke="[^"]+"/g,'stroke="'+color+'"')} width={20} height={20}/></View><Text style={[styles.metricValue,{color}]}>{fmt(count)}</Text></View><Text style={styles.metricLabel}>{label}</Text></View>)}</View>
 {section==="reports"?<SellerFinancialReport report={report}/>:<View style={styles.card}><Text style={styles.title}>خلاصه فروش و تسویه</Text>{info("آماده دریافت: "+fmt(report.readyForPickup))}{info("لغو شده: "+fmt(report.cancelled))}{info("فروش ناخالص سفارش‌های لغونشده: "+money(report.grossRial))}{info("خالص کل محاسبه‌شده: "+money(report.settlementNetRial))}{info("نیازمند بررسی مالی: "+fmt(report.financeReviewRequired))}</View>}
 {section==="dashboard"&&<View style={styles.card}>{button(seller.offeringType==="SERVICE"?"افزودن خدمت":"افزودن کالا",()=>onNavigate("products"),!seller.capabilities.listings,"primary")}{button("مدیریت موجودی و دسترس‌پذیری",()=>onNavigate("inventory"),!seller.capabilities.inventory&&!seller.capabilities.serviceListings)}{button("ویرایش قیمت‌ها",()=>onNavigate("pricing"),!seller.capabilities.pricing)}{button("مشاهده سفارش‌ها",()=>onNavigate("orders"),!seller.capabilities.orders)}</View>}
 </>}
 {list&&mode==="orders"&&(list as StaffOrder[]).map(r=><OrderCard key={r.id+":"+r.version} row={r} locked={locked} mutate={mutate} client={client} actor={actor}/>)}
 {list&&mode==="returns"&&(list as StaffIncident[]).map(r=><ReturnCard key={r.id+":"+r.state} row={r} locked={locked} mutate={mutate}/>)}
 {list&&(mode==="offers"||mode==="service-listings")&&<>
 {(list as (StaffOffer|StaffServiceListing)[]).map(r=>names[r.productId]?<View key={r.id+":"+r.version} style={{gap:6}}><OfferEditor purpose={section==="inventory"||section==="pricing"?section:"products"} client={client} product={names[r.productId]!} row={r} locked={locked} mutate={mutate}/>{section==="products"&&mode==="offers"&&r.published&&<SellerPackagingEditor client={client} actor={actor} productId={r.productId} locked={locked} readOnly={client.reviewOnly} mutate={mutate}/>}</View>:<View style={styles.card} key={r.id}>{info("نام کالا یا خدمت فعلاً تأیید نشده است.")}{info("قیمت ثبت‌شده: "+money(r.priceRial))}</View>)}
 {section==="products"&&<View style={styles.card}><Text style={styles.title}>افزودن {mode==="offers"?"کالا":"خدمت"}</Text>{input("جست‌وجوی کاتالوگ",query,v=>{setQuery(v);setResults(null);setSelected(null)},80,false,readLocked||searching)}{button("جست‌وجو",()=>void search(1),readLocked||searching||!query.trim())}
 {results&&<>{results.items.filter(p=>p.kind===(mode==="offers"?"GOOD":"SERVICE")).map(p=><View key={p.id}>{mode==="offers"&&<CatalogThumbnail uri={client.catalogImage(p.imageUrl)} source={client.reviewOnly?sellerReviewImage(p.id):undefined}/>} {button(p.name+" · انتخاب",()=>setSelected(p),readLocked)}</View>)}<View style={styles.row}>{button("قبل",()=>void search(searchPage-1),searchPage<=1||readLocked||searching)}{button("بعد",()=>void search(searchPage+1),searchPage*results.pageSize>=results.total||readLocked||searching)}</View></>}
 {mode==="offers"&&<CatalogRequestForm key={"catalog-request:"+revision} product={null} locked={locked} readOnly={client.reviewOnly} mutate={mutate}/>}
 {selected&&<OfferEditor client={client} key={selected.id} product={selected} row={null} locked={locked} mutate={mutate}/>}
 </View>}
 </>}
 {section==="settlements"&&seller.capabilities.settlements&&<><SellerDailyPayoutList key={actor} client={client} actor={actor} onDenied={onDenied}/><SellerBnplContracts client={client} actor={actor} revision={revision} locked={locked} mutate={mutate} onDenied={onDenied}/></>}
 {list&&mode==="settlements"&&list.length===0&&info("ریز تسویه مستقل در این صفحه ثبت نشده است.")}
 {list&&mode==="settlements"&&(list as StaffSettlement[]).map(r=><SellerFinancialSettlementCard key={r.id} item={r} client={client} actor={actor}/>)}
 {list&&mode==="notifications"&&(list as StaffNotification[]).map(r=><View key={r.id} style={styles.card}><Text style={styles.title}>{noticeLabel[r.code]??"اعلان فروشگاه"}</Text>{r.code.startsWith("MONO_COURIER_")&&info("سفارش "+r.resourceId)}{info(time(r.createdAtUtc))}{info(r.read?"خوانده شده":"خوانده نشده")}{!r.read&&button("علامت‌گذاری به عنوان خوانده شده",()=>mutate("notifications/"+r.id+"/read",{}),locked)}</View>)}
 {list&&mode==="tickets"&&<><View style={styles.card}><Text style={styles.title}>تیکت جدید</Text>{input("موضوع",subject,setSubject,120,false,locked)}{input("شرح درخواست",message,setMessage,2000,false,locked)}{button("ثبت تیکت",()=>mutate("tickets",{subject:subject.trim(),message:message.trim()}),locked||!subject.trim()||!message.trim(),"primary")}</View>{(list as StaffTicket[]).map(r=><View key={r.id} style={styles.card}><Text style={styles.title}>{r.subject}</Text>{info(ticketLabels[r.state])}{info(r.message)}{r.reply&&info("پاسخ پشتیبانی: "+r.reply)}<SellerTicketThread client={client} actor={actor} ticket={r} locked={locked} mutate={mutate}/></View>)}</>}
 {list&&<View style={styles.row}>{button("قبلی",()=>setPage(p=>p-1),page<=1||busy)}{info("صفحه "+fmt(page))}{button("بعدی",()=>setPage(p=>p+1),list.length<20||page>=10000||busy)}</View>}
 </View>;
}
const rtl={writingDirection:"rtl",textAlign:"right",fontFamily:"Vazirmatn_400Regular"} as const;
const styles=StyleSheet.create({metricGrid:{flexDirection:"row-reverse",flexWrap:"wrap",justifyContent:"space-between",gap:10},metricCard:{width:"48%",minHeight:108,backgroundColor:"#fff",borderWidth:1,borderColor:"#EAE6E1",borderRadius:14,padding:12,justifyContent:"space-between",gap:6},metricTop:{flexDirection:"row-reverse",gap:8,alignItems:"center",justifyContent:"space-between"},metricIcon:{width:36,height:36,borderRadius:12,alignItems:"center",justifyContent:"center"},metricLabel:{...rtl,minHeight:36,lineHeight:18,color:"#59514A",fontSize:12},metricValue:{fontFamily:"Vazirmatn_700Bold",fontSize:25,lineHeight:34,textAlign:"left"},storeName:{...rtl,fontFamily:"Vazirmatn_700Bold",fontSize:13,color:"#1C3F3A"},body:{padding:16,gap:12},card:{padding:14,backgroundColor:"#fff",borderColor:"#EAE6E1",borderWidth:1,borderRadius:14,gap:8},title:{...rtl,fontFamily:"Vazirmatn_700Bold",color:"#1C3F3A",fontSize:16},text:{...rtl,color:"#393632",fontSize:13,lineHeight:23},button:{padding:12,borderRadius:10,backgroundColor:"#EAF3EC",minHeight:44,justifyContent:"center"},buttonText:{...rtl,fontFamily:"Vazirmatn_700Bold",color:"#1C3F3A",fontSize:13,textAlign:"center"},primary:{backgroundColor:"#1C3F3A"},danger:{backgroundColor:"#F8ECE9"},fieldLabel:{...rtl,fontFamily:"Vazirmatn_700Bold",color:"#393632",fontSize:12},disabled:{opacity:.4},input:{...rtl,borderWidth:1,borderColor:"#EAE6E1",padding:10,borderRadius:10,minHeight:44,color:"#2D2D2D"},row:{flexDirection:"row-reverse",gap:8,flexWrap:"wrap",justifyContent:"space-between",alignItems:"center"}});
