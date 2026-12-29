import { useEffect,useMemo,useState } from "react";
import {AppState,Image,Pressable,StyleSheet,Text,View} from "react-native";
import {fetchTrackingTile,isFreshTrackingPoint,parseBuyerTracking,trackingLabels,trackingSteps,trackingStep,trackingTilePath,type BuyerTracking,type TrackingPoint} from "../../../packages/buyer-commerce/live-tracking.ts";
import {mapTiles,MAP_TILE_SIZE} from "../../../packages/buyer-commerce/map-tiles.ts";
import type {MobileCommerceClient} from "./mobile-commerce.ts";
import {colors} from "./theme";
import {FigmaIcon} from "./figma-icon";

const TILE_ENABLED=process.env.EXPO_PUBLIC_HANA_TRACKING_MAP_TILES_ENABLED==="true";
const HEIGHT=240;
function CourierMap({point,api}:{point:TrackingPoint;api:MobileCommerceClient}){
 const [width,setWidth]=useState(320),[zoom,setZoom]=useState(15);
 const [images,setImages]=useState<{key:string;src:string}[]|null>(null),[failed,setFailed]=useState(false);
 const usable=TILE_ENABLED&&Math.abs(point.latitude)<=85.05112878;
 const tiles=useMemo(()=>usable?mapTiles(point,zoom,width,HEIGHT,0):[],[point,zoom,width,usable]);
 useEffect(()=>{
  setImages(null);setFailed(false);if(!usable||!tiles.length)return;
  const abort=new AbortController();let stopped=false;
  const timeout=setTimeout(()=>{if(!stopped)setFailed(true);abort.abort();},8000);
  void Promise.all(tiles.map(async tile=>{
   const uri=api.trackingTileUri(trackingTilePath(tile));if(!uri)throw Error();
   return {key:tile.key,src:await fetchTrackingTile(uri,abort.signal)};
  })).then(value=>{if(!abort.signal.aborted)setImages(value);},()=>{if(!abort.signal.aborted)setFailed(true);}).finally(()=>clearTimeout(timeout));
  return()=>{stopped=true;clearTimeout(timeout);abort.abort();};
 },[tiles,usable,api]);
 if(!usable)return <View style={styles.empty}><Text style={styles.muted}>نقشه زنده در حال حاضر در دسترس نیست.</Text></View>;
 const show=!!images&&!failed&&tiles.every(tile=>images.some(image=>image.key===tile.key));
 return <><View style={styles.viewport} accessible={false}
   onLayout={e=>{const w=e.nativeEvent.layout.width;if(Number.isFinite(w)&&w>=100)setWidth(Math.min(900,w));}}>
  {show?tiles.map(tile=>{
   const src=images?.find(image=>image.key===tile.key)?.src;if(!src)return null;
   return <Image key={tile.key} source={{uri:src}} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
    style={{position:"absolute",width:MAP_TILE_SIZE,height:MAP_TILE_SIZE,left:tile.left,top:tile.top}} onError={()=>setFailed(true)}/>;
  }):<View style={styles.empty}><Text style={styles.muted}>{failed?"نقشه در دسترس نیست":"در حال دریافت نقشه…"}</Text></View>}
  {show&&<View style={styles.pin} accessible accessibilityLabel="موقعیت پیک"><Text style={styles.pinText}>⌖</Text></View>}
  <View style={styles.tools}>{[[1,"+"],[-1,"−"]].map(([delta,label])=><Pressable key={label} accessibilityRole="button"
    accessibilityLabel={delta===1?"بزرگ‌نمایی نقشه":"کوچک‌نمایی نقشه"} disabled={delta===1?zoom>=18:zoom<=4}
    onPress={()=>setZoom(z=>Math.max(4,Math.min(18,z+Number(delta))))} style={styles.tool}><Text style={styles.toolText}>{label}</Text></Pressable>)}</View>
 </View>{show&&<Text style={styles.attribution}>© OpenStreetMap contributors</Text>}</>;
}

export function NativeBuyerLiveTracking({api,orderId}:{api:MobileCommerceClient;orderId:string}){
 const [tracking,setTracking]=useState<BuyerTracking|null>(null);
 useEffect(()=>{
  let stopped=false,generation=0,pending=false,owner:string|null=null,foreground=AppState.currentState==="active";
  let timer:ReturnType<typeof setTimeout>|undefined,expiry:ReturnType<typeof setTimeout>|undefined;
  const clear=()=>{generation++;clearTimeout(timer);clearTimeout(expiry);if(!stopped)setTracking(null);};
  const schedule=()=>{clearTimeout(timer);if(!stopped&&foreground)timer=setTimeout(()=>void read(),15000);};
  const read=async()=>{
   if(stopped||!foreground||pending)return;
   pending=true;const v=generation;
   const current=()=>!stopped&&foreground&&generation===v;
   let repeat=true;
   try{
    const before=await api.currentAccount();if(!current())return;
    if(owner!==null&&owner!==before){setTracking(null);repeat=false;return;}
    owner=before;
    const raw=await api.tracking(orderId);
    const after=await api.currentAccount();if(!current())return;
    if(after!==owner){setTracking(null);repeat=false;return;}
    const value=parseBuyerTracking(raw,Date.now(),true);
    if(value===null||value.id.toLowerCase()!==orderId.toLowerCase())throw Error();
    setTracking(value);clearTimeout(expiry);
    if(value.location)expiry=setTimeout(()=>{if(current())setTracking(prior=>prior?.location?{...prior,state:"UNAVAILABLE",location:null}:prior);},Math.max(0,Date.parse(value.location.observedAtUtc)+60000-Date.now()));
    if(value.state==="DISABLED")repeat=false;
   }catch{if(current())setTracking(null);}
   finally{pending=false;if(repeat&&!stopped&&foreground)schedule();}
  };
  const sub=AppState.addEventListener("change",state=>{foreground=state==="active";clear();if(foreground){void read();schedule();}});
  void read();
  return()=>{stopped=true;generation++;clearTimeout(timer);clearTimeout(expiry);sub.remove();};
 },[api,orderId]);
 const point=tracking?.location&&isFreshTrackingPoint(tracking.location)?tracking.location:null;
 const index=trackingStep(tracking?.missionStatus??null);
 return <View style={styles.layout}>
  <View style={styles.card}><Text style={styles.heading}>رهگیری سفارش روی نقشه</Text>
   <Text accessibilityLiveRegion="polite" style={styles.muted}>{point?"موقعیت به‌روز":tracking?.state==="AVAILABLE"?trackingLabels.UNAVAILABLE:tracking?trackingLabels[tracking.state]:"موقعیت پیک در دسترس نیست"}</Text>
   {point?<><CourierMap api={api} point={point}/><Text style={styles.muted}>آخرین به‌روزرسانی: {new Date(point.observedAtUtc).toLocaleTimeString("fa-IR")}</Text></>:<View style={styles.empty}><Text style={styles.muted}>با دریافت موقعیت تأییدشده پیک، نقشه در همین قسمت نمایش داده می‌شود.</Text></View>}
   <View style={styles.eta}><Text style={styles.etaValue}>هنوز اعلام نشده</Text><Text style={styles.heading}>زمان تقریبی رسیدن</Text></View>
   <View style={styles.destination}><Text style={styles.muted}>نشانی ثبت‌شده سفارش شما</Text><Text style={styles.heading}>مقصد</Text></View>
  </View><View style={styles.card}><Text style={styles.heading}>پیک سفارش شما</Text><View style={styles.driver}><View style={styles.driverCopy}><Text style={styles.heading}>اطلاعات پیک در دسترس نیست</Text><Text style={styles.muted}>شماره تماس هنوز اعلام نشده است.</Text></View><View style={styles.avatar}><FigmaIcon name="user" size={26} color={colors.teal}/></View></View>
    <Pressable accessibilityRole="button" accessibilityLabel="تماس با پیک" accessibilityState={{disabled:true}} disabled style={styles.contact}><Text style={styles.muted}>تماس با پیک</Text></Pressable></View>
  <View style={styles.card}><Text style={styles.heading}>مراحل ارسال</Text>{trackingSteps.map((label,i)=><View key={label} style={styles.step}><View style={[styles.dot,i===index&&styles.activeDot]}><Text style={[styles.dotText,i===index&&styles.activeDotText]}>{i<index?"✓":i===index?"●":"○"}</Text></View><Text style={[styles.stepText,i===index&&styles.activeText]}>{label}</Text></View>)}</View>
 </View>;
}
const rtl={textAlign:"right",writingDirection:"rtl",fontFamily:"Estedad_400Regular"} as const;
const styles=StyleSheet.create({eta:{padding:12,borderRadius:10,backgroundColor:"#F7EDE4",flexDirection:"row",justifyContent:"space-between",alignItems:"center",gap:8},etaValue:{...rtl,color:colors.terracotta,fontSize:12},destination:{paddingTop:10,borderTopWidth:1,borderTopColor:colors.beige,flexDirection:"row",justifyContent:"space-between",gap:8,alignItems:"center"},driver:{flexDirection:"row",alignItems:"center",gap:12},driverCopy:{flex:1,minWidth:0,gap:3},avatar:{width:44,height:44,borderRadius:22,backgroundColor:"#E8EFE3",alignItems:"center",justifyContent:"center"},contact:{minHeight:44,borderRadius:10,backgroundColor:"#ECEAE4",alignItems:"center",justifyContent:"center"},layout:{gap:12},card:{padding:14,gap:12,borderRadius:14,backgroundColor:colors.surface,borderColor:colors.beige,borderWidth:1},heading:{...rtl,fontFamily:"Estedad_700Bold",fontSize:17,color:colors.charcoal},muted:{...rtl,fontSize:12,lineHeight:22,color:colors.charcoal},empty:{minHeight:130,borderRadius:12,padding:14,alignItems:"center",justifyContent:"center",backgroundColor:colors.cream},viewport:{height:HEIGHT,overflow:"hidden",position:"relative",backgroundColor:colors.cream,borderRadius:12,direction:"ltr"},pin:{position:"absolute",top:"50%",left:"50%",marginTop:-20,marginLeft:-20,width:40,height:40,backgroundColor:colors.terracotta,borderWidth:3,borderColor:"white",borderRadius:20,alignItems:"center",justifyContent:"center"},pinText:{fontSize:23,color:"white"},tools:{position:"absolute",top:10,left:10,gap:5},tool:{width:38,height:38,borderRadius:8,borderColor:colors.beige,borderWidth:1,alignItems:"center",justifyContent:"center",backgroundColor:"white"},toolText:{fontSize:20,color:colors.charcoal},attribution:{fontSize:10,textAlign:"left",color:colors.charcoal},step:{flexDirection:"row-reverse",gap:10,alignItems:"center"},dot:{width:26,height:26,borderRadius:13,backgroundColor:colors.cream,alignItems:"center",justifyContent:"center"},dotText:{color:colors.teal,fontSize:14},activeDot:{backgroundColor:colors.terracotta},activeDotText:{color:"white"},stepText:{...rtl,fontSize:13,color:colors.charcoal},activeText:{fontFamily:"Estedad_700Bold",color:colors.terracotta}});
