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
import { reviewSellerReport, reviewSellerActor } from "./review-seller-data";

type SellerAccess = {
  sellerAccess: true;
  sellerPanelEnabled: true;
  trackingCode: string;
  activatedAtUtc: string;
  storeName: string;
  businessName: string;
  displayName?: string|null;
  jobTitle?: "مدیر فروشگاه"|"نماینده فروشگاه";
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
  ["داشبورد", true, "اصلی", "/admin-assets/list-imgStoreIcon.svg"],
  ["سفارش‌ها", false, "اصلی", "/landing/icons/shopping-bag.svg"],
  ["کالاها و خدمات", false, "فروشگاه", "/admin-assets/list-imgFolderIcon.svg"],
  ["موجودی و دسترس‌پذیری", false, "فروشگاه", "/admin-assets/list-imgClipboardIcon.svg"],
  ["قیمت‌گذاری", false, "فروشگاه", "/landing/icons/percent.svg"],
  ["تسویه‌حساب‌ها", false, "مالی", "/landing/icons/credit-card.svg"],
  ["گزارش‌ها", false, "مالی", "/admin-assets/list-imgFileIcon.svg"],
  ["اعلان‌ها", false, "حساب و پشتیبانی", "/admin-assets/list-imgMessageIcon.svg"],
  ["اطلاعات کسب‌وکار", true, "حساب و پشتیبانی", "/admin-assets/list-imgUsersIcon.svg"],
  ["محدوده فعالیت", true, "حساب و پشتیبانی", "/admin-assets/list-imgSettingsIcon.svg"],
  ["پشتیبانی", false, "حساب و پشتیبانی", "/admin-assets/list-imgHelpIcon.svg"],
] as const;
type SellerNavLabel = typeof navigation[number][0];
const sellerSection: Record<SellerNavLabel, string> = {
  "داشبورد": "seller-dashboard",
  "سفارش‌ها": "seller-orders",
  "کالاها و خدمات": "seller-offers",
  "موجودی و دسترس‌پذیری": "seller-inventory",
  "قیمت‌گذاری": "seller-pricing",
  "تسویه‌حساب‌ها": "seller-settlements",
  "گزارش‌ها": "seller-reports",
  "اعلان‌ها": "seller-notifications",
  "پشتیبانی": "seller-support",
  "اطلاعات کسب‌وکار": "seller-profile",
  "محدوده فعالیت": "seller-activity",
};
const groupTitles = ["اصلی", "فروشگاه", "مالی", "حساب و پشتیبانی"] as const;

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

const reviewSeller: SellerAccess = {
  sellerAccess:true, sellerPanelEnabled:true, trackingCode:"نمونه آزمایشی",
  activatedAtUtc:"2026-12-01T08:00:00Z", storeName:"فروشگاه نمونه حنا",
  businessName:"کسب‌وکار نمونه حنا", displayName:"مدیر نمونه", jobTitle:"مدیر فروشگاه",
  offeringType:"BOTH",capabilities:{dashboard:true,orders:true,listings:true,serviceListings:true,
    inventory:true,pricing:true,settlements:true,reports:true},
};

export function SellerDashboardView({review=false}:{review?:boolean}) {
  const [state, setState] = useState<
    | { kind: "loading" }
    | { kind: "ready"; value: SellerAccess; actor:string }
    | { kind: "denied"; message: string }
  >(review?{kind:"ready",value:reviewSeller,actor:reviewSellerActor}:{ kind: "loading" });
  const [summary,setSummary]=useState<StaffReport|null>(review?reviewSellerReport:null);
  const [activeNav,setActiveNav]=useState<SellerNavLabel>("داشبورد");
  const [navExpanded,setNavExpanded]=useState(false);
  useEffect(()=>{
    const syncHash=()=>{
      const hash=window.location.hash.slice(1);
      const target=hash==="seller-commerce"?"سفارش‌ها":hash==="seller-business"?"کالاها و خدمات":hash==="seller-service-listings"?"کالاها و خدمات":navigation.find(([label])=>sellerSection[label]===hash)?.[0];
      setActiveNav(target??"داشبورد");
    };
    syncHash();
    window.addEventListener("hashchange",syncHash);
    if(review)window.addEventListener("popstate",syncHash);
    return()=>{window.removeEventListener("hashchange",syncHash);if(review)window.removeEventListener("popstate",syncHash);};
  },[review]);
  // The chosen section may not exist until the authenticated panel loads.
  useEffect(()=>{
    if(state.kind!=="ready")return;
    if(review){const frame=requestAnimationFrame(()=>window.scrollTo({top:0,behavior:"instant"}));return()=>cancelAnimationFrame(frame);}
    if(!window.location.hash)return;
    const frame=requestAnimationFrame(()=>{
      const target=document.getElementById(sellerSection[activeNav]);
      target?.scrollIntoView({block:"start"});
    });
    return()=>cancelAnimationFrame(frame);
  },[activeNav,state.kind,review]);
  const [logoutBusy,setLogoutBusy]=useState(false);const [logoutError,setLogoutError]=useState("");
  async function logout(){if(review){window.location.assign("/");return;}if(logoutBusy)return;setLogoutBusy(true);setLogoutError("");try{const r=await fetch("/api/auth/session",{method:"DELETE",cache:"no-store",credentials:"same-origin",redirect:"error"});if(r.status===204||r.status===401){window.location.replace("/seller/login");return;}throw Error();}catch{setLogoutError("خروج از حساب تأیید نشد؛ دوباره تلاش کنید.");}finally{setLogoutBusy(false);}}

  useEffect(() => {
    if(review)return;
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
  }, [review]);

  useEffect(()=>{
    if(review||state.kind!=="ready")return;
    const actor=state.actor;let active=true;
    const verify=()=>{if(document.visibilityState!=="visible")return;void resolveBuyerAccount().then(id=>{if(active&&id!==actor)setState({kind:"denied",message:"حساب کاربری تغییر کرده است؛ دوباره وارد پنل شوید."});}).catch(()=>{if(active)setState({kind:"denied",message:"نشست قابل تأیید نیست؛ دوباره تلاش کنید."});});};
    document.addEventListener("visibilitychange",verify);window.addEventListener("focus",verify);
    return()=>{active=false;document.removeEventListener("visibilitychange",verify);window.removeEventListener("focus",verify);};
  },[state,review]);
  useEffect(()=>{
    if(review||state.kind!=="ready"||!state.value.capabilities.reports)return;
    const abort=new AbortController();setSummary(null);
    void staffGet<StaffReport>("seller","report",abort.signal,state.actor).then(v=>{if(!abort.signal.aborted)setSummary(v);}).catch(()=>{});
    return()=>abort.abort();
  },[state,review]);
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
  const dashboardVisible=!review||activeNav==="داشبورد";
  const businessFocus=activeNav==="کالاها و خدمات"?"catalog":activeNav==="موجودی و دسترس‌پذیری"?"inventory":activeNav==="قیمت‌گذاری"?"pricing":activeNav==="تسویه‌حساب‌ها"?"settlements":activeNav==="گزارش‌ها"?"reports":activeNav==="اعلان‌ها"?"notifications":activeNav==="پشتیبانی"?"support":null;
  const availabilityReady = seller.capabilities.inventory ||
    seller.capabilities.serviceListings;
  const sellerNavigation = navigation.map(([label, enabled, group, icon]) => {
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
    return [label, connected, group, icon] as const;
  });
  return (
    <main className="seller-panel" data-testid={review?"review-seller-panel":undefined}>
      <aside className="seller-panel__sidebar seller-panel__sidebar--polished">
        <div className="seller-panel__identity">
          <div className="seller-panel__brand">
            <img src="/hana-logo.png" alt="حنا" width={104} height={42}/>
            <div className="seller-panel__person"><strong title={seller.displayName??undefined}>{seller.displayName??"نام حساب ثبت نشده"}</strong><span>{seller.jobTitle??"حساب فروشنده"}</span></div>
            <button type="button" className="seller-panel__menu-toggle"
              aria-expanded={navExpanded} aria-controls="seller-panel-menu"
              onClick={()=>setNavExpanded(value=>!value)}>
              <span aria-hidden="true">☰</span>
              <span>{navExpanded?"بستن منو":"منو"}</span>
            </button>
          </div>
          <div className="seller-panel__store">
            <div className="seller-panel__store-icon" aria-hidden="true">
              <img src="/admin-assets/list-imgStoreIcon.svg" alt="" width={18} height={18}/>
            </div>
            <div className="seller-panel__store-text">
              <strong title={seller.businessName}>{seller.businessName}</strong>
              <p>{seller.storeName} <span className="seller-panel__live-dot" aria-label={review?"نمونه":"فعال"}/></p>
            </div>
          </div>
        </div>
        <div className={`seller-panel__menu-body${navExpanded?" seller-panel__menu-body--expanded":""}`} id="seller-panel-menu">
          <nav className="seller-panel__nav" aria-label="ناوبری پنل فروشنده">
            {groupTitles.map(group=><div className="seller-panel__nav-group" key={group}>
              <p className="seller-panel__nav-heading">{group}</p>
              {sellerNavigation.filter(item=>item[2]===group).map(([label, enabled, , icon])=>{
                const sectionId=sellerSection[label];
                const current=enabled&&activeNav===label;
                const itemParts=<><span className="seller-panel__nav-icon" aria-hidden="true" style={{maskImage:`url(${icon})`,WebkitMaskImage:`url(${icon})`}}/><span>{label}</span>{!enabled&&<small>متصل نشده</small>}</>;
                return enabled
                  ? <a key={label} href={`#${sectionId}`} aria-current={current?"location":undefined}
                      onClick={event=>{
                        if(review){event.preventDefault();if(window.location.hash!==`#${sectionId}`)window.history.pushState(null,"",`#${sectionId}`);window.scrollTo({top:0,behavior:"instant"});}
                        setActiveNav(label);
                        setNavExpanded(false);
                        // Allow the hash to identify focused sections even before their data loads.
                        if(!review)requestAnimationFrame(()=>document.getElementById(sectionId)?.scrollIntoView({block:"start"}));
                      }} className={`seller-panel__nav-item${current?" seller-panel__nav-item--active":""}`}>
                      {itemParts}
                    </a>
                  : <span key={label} className="seller-panel__nav-item seller-panel__nav-item--disabled"
                      aria-disabled="true">{itemParts}</span>;
              })}
            </div>)}
          </nav>
          <div className="seller-panel__exit">
            <button type="button" className="seller-panel__logout" disabled={logoutBusy}
              onClick={()=>void logout()}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M10 17l-5-5 5-5M5 12h12M15 4h4a1 1 0 011 1v14a1 1 0 01-1 1h-4"/>
              </svg>
              <span>{review?"خروج از پیش‌نمایش":logoutBusy?"در حال خروج…":"خروج از حساب"}</span>
            </button>
            {logoutError&&<p role="alert">{logoutError}</p>}
          </div>
        </div>
      </aside>

      <section className="seller-panel__content">
        {dashboardVisible&&<header id="seller-dashboard" tabIndex={-1} className="seller-panel__header">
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
            href={review?"/seller/register?mode=preview":"/seller/register/status"}>
            وضعیت ثبت‌نام
          </Link>
        </header>}

        {review&&<section className="seller-panel__notice" role="status" data-testid="review-seller-disclosure">
          <strong>حساب فروشنده نمونه — پیش‌نمایش آزمایشی و فقط‌خواندنی</strong>
          <p>تمام اطلاعات و مبالغ این صفحه ساختگی‌اند؛ هیچ حساب، سفارش، ثبت کالا، تسویه یا تغییر واقعی انجام نمی‌شود.</p>
        </section>}
        {dashboardVisible&&<section className="seller-panel__business-card">
          <div>
            <span>{review?"کسب‌وکار نمونه":"کسب‌وکار فعال"}</span>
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
              <dd className="seller-panel__active">{review?"نمونه":"فعال"}</dd>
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
                    ...(review?{timeZone:"Asia/Tehran"}:{})
                  }).format(new Date(seller.activatedAtUtc))}
                </time>
              </dd>
            </div>
          </dl>
        </section>}

        {dashboardVisible&&seller.capabilities.reports&&<section aria-label="خلاصه عملکرد فروشگاه" className="seller-panel__summary">
          {([["سفارش‌های جدید",summary?.paid],["در حال آماده‌سازی",summary?.preparing],["نیازمند رسیدگی",summary?.openIncidents],["سفارش‌های تحویل‌شده",summary?.collected]] as const).map(([label,count])=><article className="seller-panel__capability" key={label}><p>{label}</p><strong style={{fontSize:24,color:"#1C3F3A"}}>{typeof count==="number"?new Intl.NumberFormat("fa-IR").format(count):"—"}</strong></article>)}
        </section>}
        {seller.capabilities.orders && (!review||activeNav==="سفارش‌ها") && <SellerCommerceOperations actor={state.actor} autoActivate={activeNav==="سفارش‌ها"} review={review} />}
        {seller.capabilities.orders && (!review||businessFocus!==null) && (
          <SellerBusinessOperations
            key={review?businessFocus??"review":undefined}
            actor={state.actor}
            review={review}
            focus={businessFocus}
            offerManagementEnabled={seller.capabilities.inventory}
            serviceListingEnabled={seller.capabilities.serviceListings}
            settlementsEnabled={seller.capabilities.settlements}
            reportsEnabled={seller.capabilities.reports}
          />
        )}

        {seller.capabilities.inventory && (seller.offeringType === "GOOD" || seller.offeringType === "BOTH") && ((!review&&activeNav==="داشبورد")||activeNav==="کالاها و خدمات") && <SellerMonoPackaging review={review} />}

        {(!review||activeNav==="اطلاعات کسب‌وکار"||activeNav==="محدوده فعالیت")&&<SellerProfileDetails actor={state.actor} review={review} focus={review?(activeNav==="اطلاعات کسب‌وکار"?"profile":"activity"):undefined} supportEnabled={seller.capabilities.orders}/>}

        {dashboardVisible&&<section className="seller-panel__capabilities"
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
                    {ready ? (review?"نمونه":"فعال") : "هنوز متصل نشده"}
                  </span>
                  <p>
                    {serviceOnlyAvailability
                      ? "برای خدمات، زمان و شرایط دسترس‌پذیری را مشخص کنید."
                      : ready
                        ? (review?"قابل مشاهده در پیش‌نمایش":"آماده استفاده")
                        : "این بخش فعلاً در دسترس نیست."}
                  </p>
                </article>
              );
            })}          </div>
        </section>}

        {dashboardVisible&&<section className="seller-panel__notice">
          <strong>{review?"پیش‌نمایش فروشندگی؛ دسترسی واقعی فعال نشده است.":"دسترسی فروشندگی فعال است."}</strong>
          <p>
            
            {seller.capabilities.orders
              ? seller.capabilities.listings
                ? "از منوی پنل، فروشگاه و سفارش‌ها را مدیریت کنید."
                : "خدمات، سفارش‌ها و امور مالی را مدیریت کنید."
              : "بخش عملیاتی فعلاً در دسترس نیست."}
          </p>
        </section>}
      </section>
    </main>
  );
}
