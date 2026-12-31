// Strict allowlist; never invent or expose a provider identity/contact/ETA.
export const sellerCourierLabels={
 PICKUP:"دریافت حضوری توسط مشتری",
 NOT_ACTIVE:"ارسال فعال برای این سفارش وجود ندارد.",
 DISABLED:"اطلاعات پیک هنوز از مونو دریافت نمی‌شود.",
 NOT_RECORDED:"درخواست ارسال هنوز ثبت نشده است.",
 NOT_CONFIRMED:"ثبت درخواست ارسال هنوز تأیید نشده است.",
 UNAVAILABLE:"وضعیت پیک قابل تأیید نیست؛ دوباره بررسی کنید.",
 RECEIVED:"درخواست ارسال دریافت شده؛ پیک هنوز تعیین نشده است.",
 PROMISED:"درخواست ارسال ثبت شده است.",
 SEARCHING_COURIER:"در حال یافتن پیک",
 COURIER_ASSIGNED:"پیک برای دریافت سفارش تعیین شد.",
 ARRIVED_PICKUP:"پیک به فروشگاه رسیده است.",
 HANDED_TO_COURIER:"بسته به پیک سپرده شد.",
 PICKED_UP:"پیک بسته را دریافت کرد.",
 IN_TRANSIT:"بسته در مسیر مشتری است.",
 ARRIVED_DROPOFF:"پیک به مقصد رسیده است.",
 DELIVERED:"تحویل بسته ثبت شد.",
 CANCELLED:"ارسال لغو شد.",
 FAILED:"ارسال انجام نشد."
} as const;
export type SellerCourierState=keyof typeof sellerCourierLabels;
export type SellerCourierRead={orderId:string;state:SellerCourierState};
const guid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function isCourierOrderId(v:unknown):v is string{return typeof v==="string"&&guid.test(v);}
export function parseSellerCourier(value:unknown,expected:string):SellerCourierRead|null {
 if(!isCourierOrderId(expected)||!value||typeof value!=="object"||Array.isArray(value))return null;
 const v=value as Record<string,unknown>;
 if(Object.keys(v).sort().join(",")!=="orderId,state"||!isCourierOrderId(v.orderId)||v.orderId.toLowerCase()!==expected.toLowerCase()||typeof v.state!=="string"||!Object.hasOwn(sellerCourierLabels,v.state))return null;
 return {orderId:v.orderId,state:v.state as SellerCourierState};
}
export function courierAssignmentNotice(state:SellerCourierState):boolean{return state==="COURIER_ASSIGNED"||state==="ARRIVED_PICKUP";}
export const courierPollable=(state:SellerCourierState|undefined)=>state===undefined||["NOT_RECORDED","NOT_CONFIRMED","UNAVAILABLE","RECEIVED","PROMISED","SEARCHING_COURIER","COURIER_ASSIGNED","ARRIVED_PICKUP","HANDED_TO_COURIER","PICKED_UP","IN_TRANSIT","ARRIVED_DROPOFF"].includes(state);
