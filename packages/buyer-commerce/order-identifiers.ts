/** A public order tracking code is separate from the internal order UUID and invoice number. */
export const isOrderTrackingCode = (value: unknown): value is string =>
  typeof value === "string" && /^[1-9][0-9]{11}$/.test(value);

export function displayOrderTrackingCode(value: unknown): string {
  if (!isOrderTrackingCode(value)) return "ثبت نشده";
  return value.replace(/[0-9]/g, digit => "۰۱۲۳۴۵۶۷۸۹"[Number(digit)]);
}

export function displayOrderInvoiceNumber(value: unknown): string {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0
    ? new Intl.NumberFormat("fa-IR", {useGrouping:false}).format(value) : "ثبت نشده";
}
