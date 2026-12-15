"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { BuyerAccountNav } from "./buyer-account-nav";
import { buyerGet, BuyerCommerceError, type BuyerAddress } from "../lib/buyer-commerce";
import accountStyles from "./figma-buyer-account.module.css";

type State =
  | { kind: "loading" }
  | { kind: "ready"; items: BuyerAddress[] }
  | { kind: "denied" }
  | { kind: "error" };
const size = 20;
const number = new Intl.NumberFormat("fa-IR");

export function BuyerSavedAddresses() {
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<State>({ kind: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    void buyerGet<BuyerAddress[]>("addresses?page=" + page, controller.signal)
      .then(items => {
        if (!controller.signal.aborted)
          setState(Array.isArray(items) ? { kind: "ready", items } : { kind: "error" });
      })
      .catch(error => {
        if (!controller.signal.aborted)
          setState(error instanceof BuyerCommerceError && error.status === 401
            ? { kind: "denied" } : { kind: "error" });
      });
    return () => controller.abort();
  }, [page, revision]);

  function changePage(next: number) {
    setState({ kind: "loading" });
    setPage(next);
  }

  return <main className={accountStyles.page} dir="rtl">
    <div className={accountStyles.layout}>
      <BuyerAccountNav active="addresses" />
      <section className={accountStyles.content} aria-labelledby="saved-addresses-title">
        <h1 id="saved-addresses-title">نشانی‌های من</h1>
        {state.kind === "loading" && <p role="status">در حال دریافت نشانی‌ها…</p>}
        {state.kind === "denied" && <div role="alert">
          <p>برای مشاهده نشانی‌های ثبت‌شده وارد حساب حنا شوید.</p>
          <Link className="commerce-button" href="/auth?returnTo=%2Faccount%2Faddresses">ورود به حساب</Link>
        </div>}
        {state.kind === "error" && <div role="alert">
          <p>دریافت نشانی‌ها تأیید نشد.</p>
          <button type="button" className="commerce-button"
            onClick={() => { setState({ kind: "loading" }); setRevision(value => value + 1); }}>
            تلاش دوباره
          </button>
        </div>}
        {state.kind === "ready" && <>
          {state.items.length === 0
            ? <p role="status">{page === 1 ? "هنوز نشانی ثبت نکرده‌اید." : "در این صفحه نشانی دیگری نیست."}</p>
            : <ul aria-label="نشانی‌های ثبت‌شده">
              {state.items.map(address => <li key={address.id}>{address.text}</li>)}
            </ul>}
          {(page > 1 || state.items.length === size) && <nav aria-label="صفحه‌بندی نشانی‌ها">
            <button type="button" disabled={page === 1} onClick={() => changePage(page - 1)}>صفحهٔ قبل</button>
            <span>صفحهٔ {number.format(page)}</span>
            <button type="button" disabled={page >= 10_000 || state.items.length < size}
              onClick={() => changePage(page + 1)}>صفحهٔ بعد</button>
          </nav>}
          <p>ثبت نشانی جدید از بخش «نشانی و نوع خرید» در مرحلهٔ خرید انجام می‌شود.</p>
          <Link className="commerce-button" href="/checkout">رفتن به مرحلهٔ خرید</Link>
        </>}
      </section>
    </div>
  </main>;
}
