import {row,uuid} from "./workforce-contract";
export type AdminOrderState="PAID"|"PREPARING"|"READY_FOR_PICKUP"|"COLLECTED"|"CANCELLED";
export const adminOrderLabels:Record<AdminOrderState,string>={PAID:"ثبت‌شده",PREPARING:"در حال آماده‌سازی",READY_FOR_PICKUP:"آماده دریافت",COLLECTED:"تحویل‌شده",CANCELLED:"لغوشده"};
export const shippingLabels:Record<string,string>={PICKUP:"دریافت حضوری",UNVERIFIED:"وضعیت ارسال در دسترس نیست",NOT_CONFIRMED:"ارسال تأیید نشده",NOT_RECORDED:"ارسال ثبت نشده",RECEIVED:"درخواست ارسال ثبت شد",PROMISED:"در انتظار پیک",SEARCHING_COURIER:"جست‌وجوی پیک",COURIER_ASSIGNED:"پیک تعیین شد",ARRIVED_PICKUP:"پیک به فروشگاه رسید",HANDED_TO_COURIER:"تحویل به پیک",PICKED_UP:"تحویل به پیک",IN_TRANSIT:"در حال ارسال",ARRIVED_DROPOFF:"پیک به مقصد رسید",DELIVERED:"تحویل شد",CANCELLED:"لغوشده",FAILED:"ناموفق",UNAVAILABLE:"وضعیت ارسال در دسترس نیست"};
export const orderHistoryLabels={ORDER_CREATED:"سفارش ثبت شد",PREPARING:"آماده‌سازی سفارش",READY_FOR_PICKUP:"آماده دریافت",COLLECTED:"تحویل سفارش",CANCELLED:"لغو سفارش",HANDOFF_RECORDED:"تحویل به پیک ثبت شد",RECEIVED_RECORDED:"دریافت سفارش ثبت شد"} as const;
export type OrderHistoryCode=keyof typeof orderHistoryLabels;
export type AdminOrderRow={orderId:string;orderReference:string;trackingCode?:string;sellerName:string|null;buyerName:string|null;invoiceNumber:number|null;orderState:AdminOrderState;fulfillmentMode:"DELIVERY"|"PICKUP";totalRial:number;refundState:string;createdAtUtc:string;handoffRecorded:boolean};
export type AdminOrderPage={items:AdminOrderRow[];page:number;pageSize:20;summary:{preparing:number;handedOff:number;collected:number;attention:number}};
export type AdminOrderDetail={order:AdminOrderRow;items:{productName:string|null;quantity:number;unitPriceRial:number;refundedQuantity:number}[];history:{code:OrderHistoryCode;atUtc:string}[];incidents:{incidentId:string;type:string;state:string;quantity:number;refundRial:number}[];cancelledBy:string|null;cancellationReason:string|null;invoiceAvailable:boolean;deliveryResolution:string|null};
const text=(v:unknown,max:number):v is string=>typeof v==="string"&&v.trim().length>0&&v.length<=max&&!/[\u0000-\u001f\u007f]/.test(v);
const nullable=(v:unknown,max:number):v is string|null=>v===null||text(v,max);
const int=(v:unknown,min=0):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=min;
const date=(v:unknown):v is string=>typeof v==="string"&&v.length<=40&&Number.isFinite(Date.parse(v));
export function parseAdminOrderRow(value:unknown):AdminOrderRow|null{
 const x=row(value);if(!x||!uuid(x.orderId)||typeof x.orderReference!=="string"||x.orderReference!==x.orderId.replace(/-/g,"").slice(0,8).toUpperCase()||(x.trackingCode!=null&&(typeof x.trackingCode!=="string"||!/^[1-9][0-9]{11}$/.test(x.trackingCode)))||!nullable(x.sellerName,500)||!nullable(x.buyerName,120)||!(x.invoiceNumber===null||int(x.invoiceNumber,1))||!Object.hasOwn(adminOrderLabels,String(x.orderState))||!(x.fulfillmentMode==="DELIVERY"||x.fulfillmentMode==="PICKUP")||!int(x.totalRial,1)||!text(x.refundState,40)||!date(x.createdAtUtc)||typeof x.handoffRecorded!=="boolean")return null;
 return {orderId:x.orderId,orderReference:x.orderReference,...(typeof x.trackingCode==="string"?{trackingCode:x.trackingCode}:{}),sellerName:x.sellerName,buyerName:x.buyerName,invoiceNumber:x.invoiceNumber,orderState:x.orderState as AdminOrderState,fulfillmentMode:x.fulfillmentMode,totalRial:x.totalRial,refundState:x.refundState,createdAtUtc:x.createdAtUtc,handoffRecorded:x.handoffRecorded};
}
export function parseAdminOrderPage(value:unknown,page:number,mode:string):AdminOrderPage|null{
 const x=row(value),summary=row(x?.summary);if(!x||x.page!==page||x.pageSize!==20||!Array.isArray(x.items)||x.items.length>20||!summary||!int(summary.preparing)||!int(summary.handedOff)||!int(summary.collected)||!int(summary.attention))return null;
 const items=x.items.map(parseAdminOrderRow);if(items.some(o=>!o||mode!=="ALL"&&o.fulfillmentMode!==mode)||new Set(items.map(o=>o?.orderId)).size!==items.length)return null;
 return {items:items as AdminOrderRow[],page,pageSize:20,summary:{preparing:summary.preparing,handedOff:summary.handedOff,collected:summary.collected,attention:summary.attention}};
}
export function parseAdminOrderDetail(value:unknown,id:string):AdminOrderDetail|null{
 const x=row(value),order=parseAdminOrderRow(x?.order);if(!x||!order||order.orderId.toLowerCase()!==id.toLowerCase()||!Array.isArray(x.items)||!x.items.length||x.items.length>500||!Array.isArray(x.history)||!x.history.length||x.history.length>103||!Array.isArray(x.incidents)||x.incidents.length>100||!nullable(x.cancelledBy,40)||!nullable(x.cancellationReason,240)||!nullable(x.deliveryResolution,80)||typeof x.invoiceAvailable!=="boolean")return null;
 const items:AdminOrderDetail["items"]=[],history:AdminOrderDetail["history"]=[],incidents:AdminOrderDetail["incidents"]=[];
 for(const v of x.items){const i=row(v);if(!i||!nullable(i.productName,200)||!int(i.quantity,1)||!int(i.unitPriceRial,1)||!int(i.refundedQuantity)||i.refundedQuantity>i.quantity)return null;items.push({productName:i.productName,quantity:i.quantity,unitPriceRial:i.unitPriceRial,refundedQuantity:i.refundedQuantity});}
 const total=items.reduce((n,i)=>n+i.quantity*i.unitPriceRial,0);if(!Number.isSafeInteger(total)||total<=0)return null;
 let last=0;for(const v of x.history){const h=row(v);if(!h||!Object.hasOwn(orderHistoryLabels,String(h.code))||!date(h.atUtc)||Date.parse(h.atUtc)<last)return null;last=Date.parse(h.atUtc);history.push({code:h.code as OrderHistoryCode,atUtc:h.atUtc});}
 for(const v of x.incidents){const i=row(v);if(!i||!uuid(i.incidentId)||!text(i.type,40)||!text(i.state,40)||!int(i.quantity,1)||!int(i.refundRial))return null;incidents.push({incidentId:i.incidentId,type:i.type,state:i.state,quantity:i.quantity,refundRial:i.refundRial});}
 return {order,items,history,incidents,cancelledBy:x.cancelledBy,cancellationReason:x.cancellationReason,invoiceAvailable:x.invoiceAvailable,deliveryResolution:x.deliveryResolution};
}
