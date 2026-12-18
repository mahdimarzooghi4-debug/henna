"use client";

import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState, type FormEvent } from "react";
import { commerceId, staffGet, StaffCommerceError } from "../../lib/staff-commerce";
import { parseSupportShipping, shippingLabels, supportOrderLabels,
  type SupportShippingResult } from "../../lib/support-shipping";

type Lookup =
  | { kind: "idle" | "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; value: SupportShippingResult };

export type SupportShippingHandle = { openOrder(id: string): void };

export const SupportShipping = forwardRef<SupportShippingHandle>(
function SupportShipping(_props, ref) {
  const [id, setId] = useState("");
  const [lookup, setLookup] = useState<Lookup>({ kind: "idle" });
  const active = useRef<AbortController | null>(null);
  const title = useRef<HTMLHeadingElement | null>(null);
  useEffect(() => () => active.current?.abort(), []);

  const fetchOrder = useCallback(async (value: string) => {
    const orderId = value.trim().toLowerCase();
    active.current?.abort();
    active.current = null;
    if (!commerceId(orderId)) {
      setLookup({ kind: "error", message: "شناسهٔ کامل سفارش حنا را وارد کنید." });
      return;
    }
    const controller = new AbortController();
    active.current = controller;
    setLookup({ kind: "loading" });
    try {
      const data = await staffGet<unknown>("support", "orders/" + orderId + "/shipping", controller.signal);
      const value = parseSupportShipping(data, orderId);
      if (!value) throw new StaffCommerceError(503);
      if (active.current === controller && !controller.signal.aborted)
        setLookup({ kind: "ready", value });
    } catch (error) {
      if (active.current !== controller || controller.signal.aborted) return;
      const status = error instanceof StaffCommerceError ? error.status : 503;
      setLookup({ kind: "error", message: status === 401 ? "نشست پایان یافته؛ دوباره وارد شوید."
        : status === 403 ? "مجوز مشاهدهٔ وضعیت ارسال را ندارید."
        : status === 404 ? "این سفارش پیدا نشد یا قابل مشاهده نیست."
        : "وضعیت ارسال تأیید نشد؛ دوباره استعلام بگیرید." });
    } finally {
      if (active.current === controller) active.current = null;
    }
  }, []);

  useImperativeHandle(ref, () => ({
    openOrder(orderId) {
      setId(orderId);
      title.current?.focus();
      void fetchOrder(orderId);
    },
  }), [fetchOrder]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void fetchOrder(id);
  }

  return <section className="support-panel__content" aria-labelledby="support-shipping-title" dir="rtl">
    <h2 id="support-shipping-title" ref={title} tabIndex={-1}>پیگیری ارسال سفارش</h2>
    <p>برای پاسخ به مشتری، شناسهٔ سفارش حنا را وارد کنید. این بخش فقط وضعیت را می‌خواند.</p>
    <form onSubmit={submit} aria-busy={lookup.kind === "loading"}>
      <label htmlFor="support-shipping-order">شناسهٔ سفارش حنا</label>
      <input id="support-shipping-order" className="field__input" dir="ltr"
        autoComplete="off" maxLength={36} required value={id}
        onChange={event => {
          active.current?.abort();
          active.current = null;
          setId(event.target.value);
          setLookup({ kind: "idle" });
        }}/>
      <button className="button button--primary" type="submit"
        disabled={lookup.kind === "loading"}>استعلام وضعیت ارسال</button>
    </form>
    {lookup.kind === "loading" && <p role="status">در حال استعلام وضعیت ارسال…</p>}
    {lookup.kind === "error" && <p role="alert">{lookup.message}</p>}
    {lookup.kind === "ready" && <div role="status">
      <p>سفارش حنا: <bdi dir="ltr">{lookup.value.orderId}</bdi></p>
      <p>وضعیت سفارش: {supportOrderLabels[lookup.value.orderState]}</p>
      <p>وضعیت ارسال: {shippingLabels[lookup.value.shippingState]}</p>
    </div>}
  </section>;
});
