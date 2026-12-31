import type { MapTile } from "./map-tiles.ts";

/** Minimal projection of Mono's customer-safe location read. No courier identity or ETA exists in the pinned contract. */
export const activeCourierStages=["COURIER_ASSIGNED","ARRIVED_PICKUP","HANDED_TO_COURIER","PICKED_UP","IN_TRANSIT","ARRIVED_DROPOFF"] as const;
export type ActiveCourierStage=typeof activeCourierStages[number];
export type TrackingPoint={latitude:number;longitude:number;accuracyMeters:number|null;observedAtUtc:string};
export type BuyerTracking={id:string;state:"DISABLED"|"NOT_ACTIVE"|"UNAVAILABLE"|"AVAILABLE";missionStatus:ActiveCourierStage|null;location:TrackingPoint|null};
export const trackingLabels={DISABLED:"رهگیری زنده هنوز فعال نشده است",NOT_ACTIVE:"هنوز موقعیت قابل نمایش نیست",UNAVAILABLE:"موقعیت پیک در دسترس نیست",AVAILABLE:"موقعیت پیک به‌روز است"} as const;
export const trackingSteps=["پیک تعیین شد","پیک به فروشگاه رسید","سفارش به پیک تحویل شد","پیک در مسیر شماست","پیک به نشانی رسید"] as const;
export function trackingStep(stage:ActiveCourierStage|null):number {
 switch(stage){
 case "COURIER_ASSIGNED":return 0;case "ARRIVED_PICKUP":return 1;
 case "HANDED_TO_COURIER":case "PICKED_UP":return 2;
 case "IN_TRANSIT":return 3;case "ARRIVED_DROPOFF":return 4;
 default:return -1;
 }
}
const isId=(value:unknown):value is string=>typeof value==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
const within=(n:unknown,min:number,max:number):n is number=>typeof n==="number"&&Number.isFinite(n)&&n>=min&&n<=max;
export function isFreshTrackingPoint(raw:unknown,now=Date.now()):raw is TrackingPoint{
 if(!raw||typeof raw!=="object"||Array.isArray(raw))return false;
 const p=raw as Record<string,unknown>;
 if(!within(p.latitude,-90,90)||!within(p.longitude,-180,180)||
    !(p.accuracyMeters===null||typeof p.accuracyMeters==="number"&&Number.isFinite(p.accuracyMeters)&&p.accuracyMeters>=0)||
    typeof p.observedAtUtc!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,7})?(?:Z|\+00:00)$/.test(p.observedAtUtc))return false;
 const age=now-Date.parse(p.observedAtUtc);
 return Number.isFinite(age)&&age>=0&&age<60000;
}
function exactKeys(r:Record<string,unknown>,keys:string[]){return Object.keys(r).length===keys.length&&keys.every(k=>Object.hasOwn(r,k));}
export function parseBuyerTracking(raw:unknown,now=Date.now(),normalized=false):BuyerTracking|null {
 if(!raw||typeof raw!=="object"||Array.isArray(raw))return null;
 const r=raw as Record<string,unknown>,key=normalized?"id":"orderId";
 const orderId=r[key];
 if(!exactKeys(r,[key,"state","missionStatus","location"])||!isId(orderId)||
    !["DISABLED","NOT_ACTIVE","UNAVAILABLE","AVAILABLE"].includes(String(r.state)))return null;
 const state=r.state as BuyerTracking["state"];
 const missionStatus=r.missionStatus;
 if(missionStatus!==null&&!activeCourierStages.includes(missionStatus as ActiveCourierStage))return null;
 if(state==="AVAILABLE"){
  if(missionStatus===null||!isFreshTrackingPoint(r.location,now)||
    !exactKeys(r.location as unknown as Record<string,unknown>,["latitude","longitude","accuracyMeters","observedAtUtc"]))return null;
  const {latitude,longitude,accuracyMeters,observedAtUtc}=r.location;
  return {id:orderId,state,missionStatus:missionStatus as ActiveCourierStage,location:{latitude,longitude,accuracyMeters,observedAtUtc}};
 }
 if(r.location!==null||(state!=="UNAVAILABLE"&&missionStatus!==null))return null;
 return{id:orderId,state,missionStatus:missionStatus as ActiveCourierStage|null,location:null};
}
/** A separately provisioned first-party tile mount; deliberately no public OSM fallback for precise courier coordinates. */
export function trackingTilePath(tile:Pick<MapTile,"zoom"|"x"|"y">):string{
 const {zoom,x,y}=tile;
 if(!Number.isInteger(zoom)||zoom<4||zoom>18||!Number.isInteger(x)||!Number.isInteger(y)||x<0||y<0||x>=2**zoom||y>=2**zoom)throw Error("Invalid tile");
 return `/tracking-tiles/${zoom}/${x}/${y}.png`;
}

// Map responses come only from an explicitly enabled Henna-hosted tile mount.
// Reject redirects (native fetch may ignore the option), unexpected media and oversized tiles.
const B64="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function pngData(bytes:Uint8Array){
 let out="";
 for(let n=0;n<bytes.length;n+=3){
  const a=bytes[n],b=bytes[n+1]??0,c=bytes[n+2]??0;
  out+=B64[a>>2]+B64[((a&3)<<4)|(b>>4)]+(n+1<bytes.length?B64[((b&15)<<2)|(c>>6)]:"=")+(n+2<bytes.length?B64[c&63]:"=");
 }
 return "data:image/png;base64,"+out;
}
export async function fetchTrackingTile(url:string,signal:AbortSignal,fetchFn:typeof fetch=fetch):Promise<string>{
 const response=await fetchFn(url,{credentials:"omit",redirect:"error",cache:"no-store",referrerPolicy:"no-referrer",signal,headers:{Accept:"image/png"}});
 if(response.status!==200||response.redirected||response.url&&response.url!==url||
    response.headers.get("content-type")?.split(";")[0]!=="image/png")throw Error("Tile unavailable");
 const length=response.headers.get("content-length");
 if(length&&(!/^\d+$/.test(length)||Number(length)>262144))throw Error("Tile too large");
 const bytes=new Uint8Array(await response.arrayBuffer());
 if(bytes.length<24||bytes.length>262144||![137,80,78,71,13,10,26,10].every((v,k)=>bytes[k]===v))throw Error("Invalid tile");
 return pngData(bytes);
}
