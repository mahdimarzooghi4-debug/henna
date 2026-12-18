export const shippingLabels = {
  PICKUP: "روش تحویل این سفارش دریافت حضوری است.",
  UNVERIFIED: "رهگیری مونو در این پنل هنوز فعال نیست.",
  NOT_RECORDED: "برای این سفارش در حنا سابقهٔ اتصال به مرسولهٔ مونو ثبت نشده است.",
  NOT_CONFIRMED: "ثبت مرسوله در مونو هنوز تأیید نشده است.",
  UNAVAILABLE: "مونو در دسترس نیست یا پاسخ آن قابل تأیید نیست؛ دوباره استعلام بگیرید.",
  RECEIVED: "درخواست در مونو دریافت شده است؛ هنوز تخصیص پیک تأیید نشده.",
  PROMISED: "مونو مأموریت ارسال را ثبت کرده است.",
  SEARCHING_COURIER: "مونو در حال پیدا کردن پیک است.",
  COURIER_ASSIGNED: "پیک برای این مرسوله تعیین شده است.",
  ARRIVED_PICKUP: "پیک به محل دریافت رسیده است.",
  HANDED_TO_COURIER: "مرسوله به پیک سپرده شده است.",
  PICKED_UP: "پیک مرسوله را دریافت کرده است.",
  IN_TRANSIT: "مرسوله در مسیر است.",
  ARRIVED_DROPOFF: "پیک به مقصد رسیده؛ تحویل هنوز تأیید نشده است.",
  DELIVERED: "مونو تحویل مرسوله را ثبت کرده است.",
  CANCELLED: "ارسال در مونو لغو شده است.",
  FAILED: "مونو گزارش کرده که ارسال انجام نشده است.",
} as const;

export const supportOrderLabels = {
  PAID: "پرداخت‌شده",
  PREPARING: "در حال آماده‌سازی",
  READY_FOR_PICKUP: "آمادهٔ دریافت حضوری",
  COLLECTED: "تحویل حضوری ثبت شده",
  CANCELLED: "لغوشده",
  UNKNOWN: "تأیید نشده",
} as const;

export type SupportShippingResult = {
  orderId: string;
  orderState: keyof typeof supportOrderLabels;
  shippingState: keyof typeof shippingLabels;
};

export function parseSupportShipping(value: unknown, orderId: string): SupportShippingResult | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { orderId: id, orderState, shippingState } = value as Record<string, unknown>;
  if (typeof id !== "string" || id.toLowerCase() !== orderId.toLowerCase() ||
      typeof orderState !== "string" || !Object.hasOwn(supportOrderLabels, orderState) ||
      typeof shippingState !== "string" || !Object.hasOwn(shippingLabels, shippingState))
    return null;
  return { orderId: id, orderState: orderState as SupportShippingResult["orderState"],
    shippingState: shippingState as SupportShippingResult["shippingState"] };
}
