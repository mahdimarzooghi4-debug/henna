"use client";

import Link from "next/link";
import {staffGet,type StaffReport} from "../../lib/staff-commerce";
import {SellerProfileDetails} from "./profile-details";
import {resolveBuyerAccount,BuyerCommerceError} from "../../lib/buyer-commerce";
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
    | { kind: "ready"; value: SellerAccess; actor:string }
    | { kind: "denied"; message: string }
  >({ kind: "loading" });
  const [summary,setSummary]=useState<StaffReport|null>(null);
  const [logoutBusy,setLogoutBusy]=useState(false);const [logoutError,setLogoutError]=useState("");
  async function logout(){if(logoutBusy)return;setLogoutBusy(true);setLogoutError("");try{const r=await fetch("/api/auth/session",{method:"DELETE",cache:"no-store",credentials:"same-origin",redirect:"error"});if(r.status===204||r.status===401){window.location.replace("/seller/login");return;}throw Error();}catch{setLogoutError("خروج از حساب تأیید نشد؛ دوباره تلاش کنید.");}finally{setLogoutBusy(false);}}

  useEffect(() => {
    const controller = new AbortController();
    void (async()=>{
      const actor=await resolveBuyerAccount(controller.signal);
      const response=await fetch("/api/seller/access", {
      cache: "no-store",
      signal: controller.signal,
    });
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
          message: body&&typeof (body as Record<string, unknown>).message === "string"
            ? (body as Record<string, unknown>).message as string
            : "دسترسی پنل فروشنده قابل تأیید نیست.",
        });
        return;
      }
      if(await resolveBuyerAccount(controller.signal)!==actor)throw Error();
      setState({ kind: "ready", value: body as SellerAccess, actor });
    })().catch((e) => {
      if(e instanceof BuyerCommerceError&&e.status===401){window.location.replace("/seller/login");return;}
      if (!controller.signal.aborted)
        setState({
          kind: "denied",
          message: "دسترسی پنل فروشنده قابل تأیید نیست.",
        });
    });
    return () => controller.abort();
  }, []);

  useEffect(()=>{
    if(state.kind!=="ready")return;
    const actor=state.actor;let active=true;
    const verify=()=>{if(document.visibilityState!=="visible")return;void resolveBuyerAccount().then(id=>{if(active&&id!==actor)setState({kind:"denied",message:"حساب کاربری تغییر کرده است؛ دوباره وارد پنل شوید."});}).catch(()=>{if(active)setState({kind:"denied",message:"نشست قابل تأیید نیست؛ دوباره تلاش کنید."});});};
    document.addEventListener("visibilitychange",verify);window.addEventListener("focus",verify);
    return()=>{active=false;document.removeEventListener("visibilitychange",verify);window.removeEventListener("focus",verify);};
  },[state]);
  useEffect(()=>{
    if(state.kind!=="ready"||!state.value.capabilities.reports)return;
    const abort=new AbortController();setSummary(null);
    void staffGet<StaffReport>("seller","report",abort.signal,state.actor).then(v=>{if(!abort.signal.aborted)setSummary(v);}).catch(()=>{});
    return()=>abort.abort();
  },[state]);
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
          <img src="/hana-logo.png" alt="حنا" width={73} height={30} style={{objectFit:"contain"}}/>
          <div>
            <strong>پنل فروشنده</strong>
            <p>{seller.businessName}</p>
          </div>
        </div>

        <nav className="seller-panel__nav" aria-label="ناوبری پنل فروشنده">
          {sellerNavigation.map(([label, enabled]) => {
            if (label === "اطلاعات کسب‌وکار" || label === "محدوده فعالیت")
              return <a key={label} href={label==="اطلاعات کسب‌وکار"?"#seller-profile":"#seller-activity"} className="seller-panel__nav-item seller-panel__nav-item--active">{label}</a>;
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
        <button type="button" className="seller-panel__nav-item" style={{marginTop:16,color:"#A33E30",width:"100%",textAlign:"right",cursor:"pointer",border:"1px solid #E8CAC3",background:"#F8ECE9",borderRadius:8,fontFamily:"inherit",fontWeight:600}} disabled={logoutBusy} onClick={()=>void logout()}>{logoutBusy?"در حال خروج…":"خروج از حساب"}</button>
        {logoutError&&<p role="alert">{logoutError}</p>}
      </aside>

      <section className="seller-panel__content">
        <header id="seller-dashboard" tabIndex={-1} className="seller-panel__header">
          <div>
            <p className="seller-panel__eyebrow">
              پنل فروشندگان و ارائه‌دهندگان
            </p>
            <h1>پیشخوان مدیریت کسب‌وکار</h1>
            <p>
              سفارش‌ها، کالاها و امور مالی فروشگاه را اینجا مدیریت کنید.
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

        {seller.capabilities.reports&&<section aria-label="خلاصه عملکرد فروشگاه" className="seller-panel__capability-grid" style={{marginBottom:24}}>
          {([["سفارش‌های جدید",summary?.paid],["در حال آماده‌سازی",summary?.preparing],["نیازمند رسیدگی",summary?.openIncidents],["سفارش‌های تحویل‌شده",summary?.collected]] as const).map(([label,count])=><article className="seller-panel__capability" key={label}><p>{label}</p><strong style={{fontSize:24,color:"#1C3F3A"}}>{typeof count==="number"?new Intl.NumberFormat("fa-IR").format(count):"—"}</strong></article>)}
        </section>}
        {seller.capabilities.orders && <SellerCommerceOperations actor={state.actor} />}
        {seller.capabilities.orders && (
          <SellerBusinessOperations
            actor={state.actor}
            offerManagementEnabled={seller.capabilities.inventory}
            serviceListingEnabled={seller.capabilities.serviceListings}
            settlementsEnabled={seller.capabilities.settlements}
            reportsEnabled={seller.capabilities.reports}
          />
        )}

        {seller.capabilities.inventory && (seller.offeringType === "GOOD" || seller.offeringType === "BOTH") && <SellerMonoPackaging />}

        <SellerProfileDetails actor={state.actor}/>

        <section className="seller-panel__capabilities"
          aria-labelledby="seller-capabilities-heading">
          <div className="seller-panel__section-heading">
            <div>
              <h2 id="seller-capabilities-heading">قابلیت‌های عملیاتی</h2>
              <p>
                خدمات در دسترس فروشگاه شما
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
                      ? "برای خدمات، زمان و شرایط دسترس‌پذیری را مشخص کنید."
                      : ready
                        ? "آماده استفاده"
                        : "این بخش فعلاً در دسترس نیست."}
                  </p>
                </article>
              );
            })}          </div>
        </section>

        <section className="seller-panel__notice">
          <strong>دسترسی فروشندگی فعال است.</strong>
          <p>
            
            {seller.capabilities.orders
              ? seller.capabilities.listings
                ? "از منوی پنل، فروشگاه و سفارش‌ها را مدیریت کنید."
                : "خدمات، سفارش‌ها و امور مالی را مدیریت کنید."
              : "بخش عملیاتی فعلاً در دسترس نیست."}
          </p>
        </section>
      </section>
    </main>
  );
}
