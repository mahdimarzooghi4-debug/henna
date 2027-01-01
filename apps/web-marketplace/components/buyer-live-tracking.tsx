"use client";
import {useEffect,useMemo,useRef,useState} from "react";
import {buyerGet,resolveBuyerAccount} from "../lib/buyer-commerce";
import {fetchTrackingTile,isFreshTrackingPoint,parseBuyerTracking,trackingLabels,trackingSteps,trackingStep,trackingTilePath,type BuyerTracking,type TrackingPoint} from "../../../packages/buyer-commerce/live-tracking.ts";
import {mapTiles,MAP_TILE_SIZE,type MapTile} from "../../../packages/buyer-commerce/map-tiles.ts";
import styles from "./buyer-live-tracking.module.css";

const TILE_ENABLED=process.env.NEXT_PUBLIC_HANA_TRACKING_MAP_TILES_ENABLED==="true";
const HEIGHT=340;
function CourierMap({point}:{point:TrackingPoint}){
 const ref=useRef<HTMLDivElement|null>(null);
 const [width,setWidth]=useState(320),[zoom,setZoom]=useState(15);
 const [images,setImages]=useState<{key:string;src:string}[]|null>(null);
 const [failed,setFailed]=useState(false);
 const usable=TILE_ENABLED&&Math.abs(point.latitude)<=85.05112878;
 useEffect(()=>{const el=ref.current;if(!el)return;const observer=new ResizeObserver(([entry])=>setWidth(Math.max(100,Math.min(1200,entry.contentRect.width))));observer.observe(el);return()=>observer.disconnect();},[usable]);
 const tiles=useMemo(()=>usable?mapTiles(point,zoom,width,HEIGHT,0):[],[point,zoom,width,usable]);
 // Only same-origin tile requests. Location is never transmitted to public OSM.
 useEffect(()=>{
  setImages(null);setFailed(false);if(!usable||!tiles.length)return;
  const abort=new AbortController();let cancelled=false;
  const timeout=setTimeout(()=>{if(!cancelled)setFailed(true);abort.abort();},8000);
  void Promise.all(tiles.map(async tile=>({key:tile.key,src:await fetchTrackingTile(new URL(trackingTilePath(tile),window.location.origin).href,abort.signal)})))
   .then(value=>{if(!abort.signal.aborted)setImages(value);},()=>{if(!abort.signal.aborted)setFailed(true);})
   .finally(()=>clearTimeout(timeout));
  return()=>{cancelled=true;clearTimeout(timeout);abort.abort();};
 },[tiles,usable]);
 if(!usable)return <div className={styles.empty}>نقشه زنده در حال حاضر در دسترس نیست.</div>;
 const show=!!images&&!failed&&tiles.every(tile=>images.some(image=>image.key===tile.key));
 return <><div className={styles.viewport} ref={ref} aria-label="نقشه آخرین موقعیت تأییدشده پیک" role="group">
  {show?tiles.map((tile:MapTile)=>{
   const src=images?.find(image=>image.key===tile.key)?.src;if(!src)return null;
   // Tiles are decoded in memory; no uncontrolled remote image loads.
   return <img alt="" key={tile.key} src={src} width={MAP_TILE_SIZE} height={MAP_TILE_SIZE}
    onError={()=>setFailed(true)} style={{position:"absolute",left:tile.left,top:tile.top}}/>;
  }):<p className={styles.empty}>{failed?"نقشه در دسترس نیست":"در حال دریافت نقشه…"}</p>}
  {show&&<div className={styles.pin} aria-label="موقعیت پیک" data-testid="courier-map-pin"><span className={styles.pinLabel}>موقعیت پیک</span><svg viewBox="0 0 32 32" width="30" height="30" aria-hidden="true"><circle cx="7" cy="21" r="5" fill="none" stroke="white" strokeWidth="2"/><circle cx="25" cy="21" r="5" fill="none" stroke="white" strokeWidth="2"/><path d="M7 21l8-12 6 12 4 0M15 9h6l4 4" fill="none" stroke="white" strokeWidth="2"/></svg></div>}
  <div className={styles.tools}><button type="button" disabled={zoom>=18} aria-label="بزرگ‌نمایی نقشه" onClick={()=>setZoom(z=>Math.min(18,z+1))}>+</button><button type="button" disabled={zoom<=4} aria-label="کوچک‌نمایی نقشه" onClick={()=>setZoom(z=>Math.max(4,z-1))}>−</button></div>
 </div>{show&&<small>© OpenStreetMap contributors</small>}</>;
}

export function BuyerLiveTracking({orderId}:{orderId:string}){
 const [tracking,setTracking]=useState<BuyerTracking|null>(null);
 useEffect(()=>{
  const abort=new AbortController();let timer:ReturnType<typeof setTimeout>|undefined,expiry:ReturnType<typeof setTimeout>|undefined;
  let generation=0,pending=false,owner:string|null=null;
  const clear=()=>{generation++;clearTimeout(timer);clearTimeout(expiry);setTracking(null);};
  const schedule=()=>{clearTimeout(timer);if(!abort.signal.aborted&&!document.hidden)timer=setTimeout(()=>void read(),15000);};
  const read=async()=>{
   if(abort.signal.aborted||document.hidden||pending)return;
   pending=true;const v=generation;
   const current=()=>!abort.signal.aborted&&!document.hidden&&v===generation;
   let repeat=true;
   try{
    const before=await resolveBuyerAccount(abort.signal);if(!current())return;
    if(owner!==null&&owner!==before){setTracking(null);repeat=false;return;}
    owner=before;
    const raw=await buyerGet<unknown>("orders/"+orderId+"/tracking",abort.signal);
    const after=await resolveBuyerAccount(abort.signal);if(!current())return;
    if(after!==owner){setTracking(null);repeat=false;return;}
    const value=parseBuyerTracking(raw,Date.now(),true);
    if(value===null||value.id.toLowerCase()!==orderId.toLowerCase())throw Error("Tracking not confirmed");
    setTracking(value);clearTimeout(expiry);
    if(value.location)expiry=setTimeout(()=>{if(current())setTracking(prior=>prior?.location?{...prior,state:"UNAVAILABLE",location:null}:prior);},Math.max(0,Date.parse(value.location.observedAtUtc)+60000-Date.now()));
    if(value.state==="DISABLED")repeat=false;
   }catch{if(current())setTracking(null);}
   finally{pending=false;if(repeat&&!abort.signal.aborted&&!document.hidden)schedule();}
  };
  const visibility=()=>{clear();if(!document.hidden){void read();schedule();}};
  document.addEventListener("visibilitychange",visibility);
  void read();
  return()=>{abort.abort();generation++;clearTimeout(timer);clearTimeout(expiry);document.removeEventListener("visibilitychange",visibility);};
 },[orderId]);
 const point=tracking?.location&&isFreshTrackingPoint(tracking.location)?tracking.location:null;
 const index=trackingStep(tracking?.missionStatus??null);
 return <section className={styles.layout} data-testid="buyer-live-tracking" dir="rtl" aria-label="رهگیری سفارش">
  <article className={`${styles.card} ${styles.mapCard}`}>
   <div className={styles.heading}><h2>رهگیری سفارش روی نقشه</h2><span role="status">{point?"موقعیت به‌روز":tracking?.state==="AVAILABLE"?trackingLabels.UNAVAILABLE:tracking?trackingLabels[tracking.state]:"موقعیت پیک در دسترس نیست"}</span></div>
   {point?<><CourierMap point={point}/><p className={styles.updated}>آخرین به‌روزرسانی: {new Date(point.observedAtUtc).toLocaleTimeString("fa-IR")}</p></>:<div className={styles.empty}>با دریافت موقعیت تأییدشده پیک، نقشه در همین قسمت نمایش داده می‌شود.</div>}
   <div className={styles.eta}><strong>زمان تقریبی رسیدن</strong><span>هنوز اعلام نشده</span></div>
   <div className={styles.destination}><strong>مقصد</strong><span>نشانی ثبت‌شده سفارش شما</span></div>
  </article>
  <div className={styles.side}>
   <article className={styles.card}><h2>پیک سفارش شما</h2><div className={styles.driver}><div className={styles.avatar} aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><circle cx="12" cy="7" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/></svg></div><div><strong>اطلاعات پیک در دسترس نیست</strong><p>شماره تماس هنوز اعلام نشده است.</p></div></div><button type="button" className={styles.callButton} disabled>تماس با پیک</button></article>
   <article className={styles.card}><h2>مراحل ارسال</h2><ol className={styles.steps}>{trackingSteps.map((label,i)=><li className={i===index?styles.active:i<index?styles.done:styles.waiting} key={label} aria-current={i===index?"step":undefined}><span className={styles.stepDot} aria-hidden="true">{i<index?"✓":i===index?"●":new Intl.NumberFormat("fa-IR").format(i+1)}</span><span><strong>{label}</strong><small>{i<index?"انجام شد":i===index?"در حال انجام":"در انتظار"}</small></span></li>)}</ol></article>
  </div>
 </section>;
}

/** Visual-only counterpart of the approved tracking panel. No real location,
 * provider requests, identity or phone is invented in the isolated preview. */
export function PreviewCourierMap({address}:{address:string}){
 return <article className={`${styles.card} ${styles.mapCard}`} data-testid="preview-courier-map" dir="rtl" aria-label="پیش‌نمایش رهگیری روی نقشه">
  <div className={styles.heading}><h2>رهگیری سفارش روی نقشه</h2><span role="status">نقشه نمونه</span></div>
  <figure className={styles.previewMap}><img src="/landing/optimized/checkout-map-07f2583ad5a0.webp" alt="نقشه نمونه، بدون موقعیت زنده پیک"/>
   <figcaption>تصویر نمایشی است و موقعیت واقعی پیک را نشان نمی‌دهد.</figcaption>
  </figure>
  <div className={styles.eta}><strong>زمان تقریبی رسیدن</strong><span>هنوز اعلام نشده</span></div>
  <div className={styles.destination}><strong>مقصد</strong><span>{address}</span></div>
 </article>;
}
export function PreviewCourierContact(){
 return <article className={styles.card} data-testid="preview-courier-contact" dir="rtl">
  <h2>پیک سفارش شما</h2>
  <div className={styles.driver}><div className={styles.avatar} aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><circle cx="12" cy="7" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/></svg></div><div><strong>اطلاعات پیک در دسترس نیست</strong><p>پس از تعیین پیک و دریافت اطلاعات تأییدشده از مونو، تماس در دسترس خواهد بود.</p></div></div>
  <button type="button" className={styles.callButton} disabled>تماس با پیک</button>
 </article>;
}
