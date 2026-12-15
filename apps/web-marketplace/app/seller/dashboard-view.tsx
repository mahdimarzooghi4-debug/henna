"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { sellerPanelRedirectForStatus } from "../../lib/seller-panel-access-redirect";
import { SellerCommerceOperations } from "./commerce-operations";
import { SellerBusinessOperations } from "./business-operations";
import { SellerMonoPackaging } from "./mono-packaging-operations";

type SellerAccess = {
  sellerAccess: true;
  sellerPanelEnabled: true;
  trackingCode: string;
  activatedAtUtc: string;
  storeName: string;
  businessName: string;
  offeringType: "GOOD" | "SERVICE" | "BOTH";
  capabilities: {
    dashboard: true;
    orders: boolean;
    listings: boolean;
    serviceListings: boolean;
    inventory: boolean;
    pricing: boolean;
    settlements: boolean;
    reports: boolean;
  };
};

const navigation = [
  ["داشبورد", true],
  ["سفارش‌ها", false],
  ["کالاها و خدمات", false],
  ["موجودی و دسترس‌پذیری", false],
  ["قیمت‌گذاری", false],
  ["محدوده فعالیت", true],
  ["تسویه‌حساب‌ها", false],
  ["گزارش‌ها", false],
  ["اعلان‌ها", false],
  ["اطلاعات کسب‌وکار", true],
  ["پشتیبانی", false],
] as const;

const sellerSection = {
  "داشبورد": "seller-dashboard",
  "سفارش‌ها": "seller-orders",
  "تسویه‌حساب‌ها": "seller-settlements",
  "گزارش‌ها": "seller-reports",
  "اعلان‌ها": "seller-notifications",
  "پشتیبانی": "seller-support",
  "قیمت‌گذاری": "seller-offers",
} as const;

const capabilityCards = [
  ["سفارش‌ها", "orders"],
  ["کالاها و خدمات", "listings"],
  ["موجودی و دسترس‌پذیری", "inventory"],
  ["قیمت‌گذاری", "pricing"],
  ["تسویه‌حساب‌ها", "settlements"],
  ["گزارش‌ها", "reports"],
] as const;

function offeringLabel(value: SellerAccess["offeringType"]) {
  if (value === "GOOD") return "کالا";
  if (value === "SERVICE") return "خدمت";
  return "کالا و خدمت";
}

export function SellerDashboardView() {
  const [state, setState] = useState<
    | { kind: "loading" }
    | { kind: "ready"; value: SellerAccess }
    | { kind: "denied"; message: string }
  >({ kind: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/seller/access", {
      cache: "no-store",
      signal: controller.signal,
    }).then(async (response) => {
      if (controller.signal.aborted) return;
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok || !body || typeof body !== "object") {
        const next = sellerPanelRedirectForStatus(response.status);
        if (next) {
          window.location.replace(next);
          return;
        }
        setState({
          kind: "denied",
          message: typeof (body as Record<string, unknown>).message === "string"
            ? (body as Record<string, unknown>).message as string
            : "دسترسی پنل فروشنده قابل تأیید نیست.",
        });
        return;
      }
      setState({ kind: "ready", value: body as SellerAccess });
    }).catch(() => {
      if (!controller.signal.aborted)
        setState({
          kind: "denied",
          message: "دسترسی پنل فروشنده قابل تأیید نیست.",
        });
    });
    return () => controller.abort();
  }, []);

  if (state.kind === "loading") {
    return (
      <main className="seller-panel-gate">
        <p className="form-status" role="status">
          در حال بررسی دسترسی فروشندگی…
        </p>
      </main>
    );
  }

  if (state.kind === "denied") {
    // Outage or unverifiable response must remain fail-closed, never
    // mistaken for logout or seller activation.
    return (
      <main className="seller-panel" aria-label="وضعیت دسترسی پذیرنده">
        <p role="alert">{state.message}</p>
        <button type="button" className="primary-button"
          onClick={() => window.location.reload()}>
          تلاش مجدد
        </button>
      </main>
    );
  }

  const seller = state.value;
  const availabilityReady = seller.capabilities.inventory ||
    seller.capabilities.serviceListings;
  const sellerNavigation = navigation.map(([label, enabled]) => {
    const connected =
      label === "سفارش‌ها" ? seller.capabilities.orders :
      label === "کالاها و خدمات" ? seller.capabilities.listings || seller.capabilities.serviceListings :
      label === "موجودی و دسترس‌پذیری" ? availabilityReady :
      label === "قیمت‌گذاری" ? seller.capabilities.pricing :
      label === "تسویه‌حساب‌ها" ? seller.capabilities.settlements :
      label === "گزارش‌ها" ? seller.capabilities.reports :
      label === "اعلان‌ها" || label === "پشتیبانی"
        ? seller.capabilities.orders
        : enabled;
    return [label, connected] as const;
  });
  return (
    <main className="seller-panel">
      <aside className="seller-panel__sidebar">
        <div className="seller-panel__identity">
          <span className="seller-panel__avatar" aria-hidden="true">م‌آ</span>
          <div>
            <strong>مدیریت پنل</strong>
            <p>{seller.businessName}</p>
          </div>
        </div>

        <nav className="seller-panel__nav" aria-label="ناوبری پنل فروشنده">
          {sellerNavigation.map(([label, enabled]) => {
            if (label === "اطلاعات کسب‌وکار" || label === "محدوده فعالیت")
              return <Link key={label} href="/seller/register/status"
                className="seller-panel__nav-item seller-panel__nav-item--active">
                {label}
              </Link>;
            const sectionId = label === "کالاها و خدمات" || label === "موجودی و دسترس‌پذیری"
              ? seller.capabilities.inventory ? "seller-offers" : "seller-service-listings"
              : sellerSection[label];
            return enabled
              ? <a key={label} href={`#${sectionId}`}
                  onClick={event => {
                    // A secondary request can still be loading, or its
                    // section may have been replaced by an actionable error.
                    if (document.getElementById(sectionId)) return;
                    const fallback = label === "سفارش‌ها" ? "seller-commerce" : "seller-business";
                    if (!document.getElementById(fallback)) return;
                    event.preventDefault();
                    window.location.hash = fallback;
                  }}
                  className="seller-panel__nav-item seller-panel__nav-item--active">
                  {label}
                </a>
              : <span key={label}
                  className="seller-panel__nav-item seller-panel__nav-item--disabled"
                  aria-disabled="true">
                  {label}
                  <small>متصل نشده</small>
                </span>;
          })}
        </nav>
      </aside>

      <section className="seller-panel__content">
        <header id="seller-dashboard" tabIndex={-1} className="seller-panel__header">
          <div>
            <p className="seller-panel__eyebrow">
              پنل فروشندگان و ارائه‌دهندگان
            </p>
            <h1>پیشخوان مدیریت کسب‌وکار</h1>
            <p>
              وضعیت فعال‌سازی و قابلیت‌های متصل‌شده کسب‌وکار شما
              در این صفحه نمایش داده می‌شود.
            </p>
          </div>
          <Link className="auth-card__secondary"
            href="/seller/register/status">
            وضعیت ثبت‌نام
          </Link>
        </header>

        <section className="seller-panel__business-card">
          <div>
            <span>کسب‌وکار فعال</span>
            <h2>{seller.businessName}</h2>
            <p>{seller.storeName}</p>
          </div>
          <dl>
            <div>
              <dt>نوع ارائه</dt>
              <dd>{offeringLabel(seller.offeringType)}</dd>
            </div>
            <div>
              <dt>وضعیت فروشندگی</dt>
              <dd className="seller-panel__active">فعال</dd>
            </div>
            <div>
              <dt>کد پیگیری</dt>
              <dd dir="ltr">{seller.trackingCode}</dd>
            </div>
            <div>
              <dt>زمان فعال‌سازی</dt>
              <dd>
                <time dateTime={seller.activatedAtUtc}>
                  {new Intl.DateTimeFormat("fa-IR", {
                    dateStyle: "medium",
                    timeStyle: "short",
                  }).format(new Date(seller.activatedAtUtc))}
                </time>
              </dd>
            </div>
          </dl>
        </section>

        {seller.capabilities.orders && <SellerCommerceOperations />}
        {seller.capabilities.orders && (
          <SellerBusinessOperations
            offerManagementEnabled={seller.capabilities.inventory}
            serviceListingEnabled={seller.capabilities.serviceListings}
            settlementsEnabled={seller.capabilities.settlements}
            reportsEnabled={seller.capabilities.reports}
          />
        )}

        {seller.capabilities.inventory && (seller.offeringType === "GOOD" || seller.offeringType === "BOTH") && <SellerMonoPackaging />}

        <section className="seller-panel__capabilities"
          aria-labelledby="seller-capabilities-heading">
          <div className="seller-panel__section-heading">
            <div>
              <h2 id="seller-capabilities-heading">قابلیت‌های عملیاتی</h2>
              <p>
                فقط قابلیت‌هایی که backend واقعی دارند فعال می‌شوند.
              </p>
            </div>
          </div>

          <div className="seller-panel__capability-grid">
            {capabilityCards.map(([label, key]) => {
              const ready = key === "inventory"
                ? availabilityReady : seller.capabilities[key];
              const serviceOnlyAvailability = key === "inventory" &&
                !seller.capabilities.inventory &&
                seller.capabilities.serviceListings;
              return (
                <article className="seller-panel__capability" key={key}>
                  <strong>{label}</strong>
                  <span className={ready
                    ? "seller-panel__capability-state seller-panel__capability-state--ready"
                    : "seller-panel__capability-state"}>
                    {ready ? "فعال" : "هنوز متصل نشده"}
                  </span>
                  <p>
                    {serviceOnlyAvailability
                      ? "برای خدمت، موجودی کالایی وجود ندارد؛ متن دسترس‌پذیری نسخه‌دار از سرویس واقعی حنا مدیریت می‌شود."
                      : ready
                        ? "این قابلیت از سرویس واقعی حنا تغذیه می‌شود."
                        : "برای این بخش هنوز قرارداد اجرایی متصل نشده است؛ داده نمونه نمایش داده نمی‌شود."}
                  </p>
                </article>
              );
            })}          </div>
        </section>

        <section className="seller-panel__notice">
          <strong>دسترسی فروشندگی فعال است.</strong>
          <p>
            فعال‌شدن نقش فروشنده فقط دسترسی این پنل را باز کرده است.
            {seller.capabilities.orders
              ? seller.capabilities.listings
                ? "سفارش، مرجوعی، قیمت، موجودی، تسویه آماده‌شده، اعلان و تیکت به backend واقعی حنا متصل‌اند. انتقال بانکی و سرویس بیرونی جعل نمی‌شوند."
                : "سفارش، مرجوعی، تسویه آماده‌شده، اعلان و تیکت متصل‌اند؛ برای فروشنده صرفاً خدماتی، مدیریت offer کالای GOOD عمداً فعال نیست."
              : "CommerceDb در این محیط آماده نیست؛ عملیات تجاری عمداً غیرفعال مانده‌اند و داده نمونه نمایش داده نمی‌شود."}
          </p>
        </section>
      </section>
    </main>
  );
}
