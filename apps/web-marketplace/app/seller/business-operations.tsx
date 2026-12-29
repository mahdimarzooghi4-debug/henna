"use client";
import {resolveBuyerAccount} from "../../lib/buyer-commerce";
import {SellerTicketThread} from "./ticket-thread";
import {sellerMoney as staffRial,sellerPriceRial,sellerPriceText,sellerPriceUnit} from "../../../../packages/seller-commerce/money";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  parseBuyerPage,
  parseBuyerProduct,
  type BuyerProduct,
} from "../../lib/buyer-catalog";
import {
  StaffCommerceError,
  staffGet,
  staffIntent,
  staffPost,
  staffTime,
  type StaffIntent,
  type StaffNotification,
  type StaffOffer,
  type StaffReport,
  type StaffServiceListing,
  type StaffSettlement,
  type StaffTicket,
} from "../../lib/staff-commerce";
import {
  clearSellerCommerceIntent,
  persistSellerCommerceIntent,
  restoreSellerCommerceIntent,
  sellerCommerceIntentArea,
  subscribeSellerCommerceIntent,
} from "../../lib/web-pending-staff-commerce";

type Load<T> =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "ready"; items: T[] }
  | { kind: "error"; message: string };

type OfferDraft = { price: string; stock: string; version: number };
type ServiceDraft = { price: string; availability: string; version: number };

function withoutDraft<T>(drafts: Record<string, T>, id: string) {
  const next = { ...drafts };
  delete next[id];
  return next;
}

const faDigits=(value:string)=>value.replace(/[0-9]/g,d=>"۰۱۲۳۴۵۶۷۸۹"[Number(d)]);
function sellerInteger(value: string) {
  const digits = value.trim().replace(/[۰-۹٠-٩]/g, digit => String(
    digit.charCodeAt(0) - (digit >= "۰" ? 0x06f0 : 0x0660),
  ));
  if (!/^\d+$/.test(digits) && !/^\d{1,3}(?:[٬,]\d{3})+$/.test(digits))
    return null;
  const result = Number(digits.replace(/[٬,]/g, ""));
  return Number.isSafeInteger(result) ? result : null;
}

function PublishedSellerCatalog({
  kind, disabled, selected, onSelect,
}: {
  kind: BuyerProduct["kind"]; disabled: boolean; selected: string | null;
  onSelect: (product: BuyerProduct | null) => void;
}) {
  const name = kind === "GOOD" ? "کالا" : "خدمت";
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [result, setResult] = useState<{
    term: string; page: number; hasNext: boolean; items: BuyerProduct[];
  } | null>(null);

  async function search(term: string, page: number) {
    if (disabled || loading || !term || term.length > 80 || page < 1 || page > 10000)
      return;
    setLoading(true);
    setFailed(false);
    onSelect(null);
    try {
      const response = await fetch(
        "/api/catalog/products?page=" + page + "&pageSize=20&search=" +
          encodeURIComponent(term),
        { cache: "no-store", credentials: "omit", redirect: "error",
          headers: { Accept: "application/json" } },
      );
      const data = response.ok ? parseBuyerPage(await response.json(), page) : null;
      if (!data) throw Error();
      setResult({
        term, page,
        hasNext: page < 10000 && page * data.pageSize < data.total,
        items: data.items.filter(item => item.kind === kind),
      });
    } catch {
      setResult(null);
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }

  return <>
    <form className="seller-offer-search" onSubmit={event => {
      event.preventDefault();
      void search(query.trim(), 1);
    }}>
      <label className="field">
        <span className="field__label">جست‌وجوی {name}ی منتشرشده</span>
        <input className="field__input" maxLength={80}
          value={query} disabled={disabled || loading}
          onChange={event => {
            setQuery(event.target.value);
            setResult(null);
            setFailed(false);
            onSelect(null);
          }} placeholder={"نام " + name} />
      </label>
      <button type="submit" className="seller-commerce__refresh"
        disabled={disabled || loading || !query.trim()}>جست‌وجو</button>
    </form>
    {loading && <p className="form-status" role="status">در حال جست‌وجوی کاتالوگ…</p>}
    {failed && <p className="form-status form-status--error" role="status">
      نتیجه کاتالوگ تأیید نشد.
    </p>}
    {!loading && result && <>
      {result.items.length ? <div className="seller-offer-results">
        {result.items.map(product => <button key={product.id} type="button"
          className={selected === product.id
            ? "seller-offer-result seller-offer-result--selected"
            : "seller-offer-result"}
          aria-pressed={selected === product.id}
          disabled={disabled}
          onClick={() => onSelect(product)}>
          <strong>{product.name}</strong><small>{name}</small>
        </button>)}
      </div> : <p className="form-status" role="status">در این صفحه نتیجه‌ای برای {name} نیست.</p>}
      <nav className="seller-commerce__pager" aria-label={"صفحه‌بندی کاتالوگ " + name}>
        <button type="button" disabled={disabled || result.page <= 1}
          onClick={() => void search(result.term, result.page - 1)}>صفحه قبل کاتالوگ</button>
        <span>صفحه {new Intl.NumberFormat("fa-IR").format(result.page)}</span>
        <button type="button" disabled={disabled || !result.hasNext}
          onClick={() => void search(result.term, result.page + 1)}>صفحه بعد کاتالوگ</button>
      </nav>
    </>}
  </>;
}

function failure(error: unknown) {
  return error instanceof Error
    ? error.message
    : "پاسخ سرور تأیید نشد.";
}

function notificationLabel(code: string) {
  const labels: Record<string, string> = {
    SELLER_ORDER_STATE: "تغییر وضعیت سفارش",
    CANCEL_ORDER: "لغو سفارش",
    CONFIRM_PICKUP: "تأیید دریافت سفارش",
    DECIDE_INCIDENT: "تصمیم پشتیبانی درباره گزارش",
    REPLY_TICKET: "پاسخ پشتیبانی",
    WITHDRAWAL_SLA_BREACHED: "پیگیری برداشت",
  };
  return labels[code] ?? code.replaceAll("_", " ");
}

async function publicProduct(
  productId: string,
  signal?: AbortSignal,
): Promise<BuyerProduct | null> {
  try {
    const response = await fetch("/api/catalog/products/" + productId, {
      method: "GET",
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      signal,
      headers: { Accept: "application/json" },
    });
    if (response.status !== 200 ||
        !response.headers.get("content-type")?.includes("application/json"))
      return null;
    return parseBuyerProduct(await response.json(), productId);
  } catch {
    return null;
  }
}

export function SellerBusinessOperations({
  actor,offerManagementEnabled,
  serviceListingEnabled,
  settlementsEnabled,
  reportsEnabled,
}: {
  actor:string;
  offerManagementEnabled: boolean;
  serviceListingEnabled: boolean;
  settlementsEnabled: boolean;
  reportsEnabled: boolean;
}) {
  const [activated, setActivated] = useState(false);
  const [offersPage, setOffersPage] = useState(1);
  const [serviceListingsPage, setServiceListingsPage] = useState(1);
  const [settlementsPage, setSettlementsPage] = useState(1);
  const [notificationsPage, setNotificationsPage] = useState(1);
  const [ticketsPage, setTicketsPage] = useState(1);
  const [report, setReport] = useState<
    { kind: "idle" } | { kind: "loading" } |
    { kind: "ready"; value: StaffReport } |
    { kind: "error"; message: string }
  >({ kind: "idle" });
  const [offers, setOffers] = useState<Load<StaffOffer>>({ kind: "idle" });
  const [serviceListings, setServiceListings] =
    useState<Load<StaffServiceListing>>({ kind: "idle" });
  const [settlements, setSettlements] =
    useState<Load<StaffSettlement>>({ kind: "idle" });
  const [notifications, setNotifications] =
    useState<Load<StaffNotification>>({ kind: "idle" });
  const [tickets, setTickets] = useState<Load<StaffTicket>>({ kind: "idle" });
  const [productNames, setProductNames] = useState<Record<string, string>>({});
  const [drafts, setDrafts] = useState<Record<string, OfferDraft>>({});
  const [serviceDrafts, setServiceDrafts] = useState<Record<string, ServiceDraft>>({});
  const [selectedProduct, setSelectedProduct] = useState<BuyerProduct | null>(null);
  const [selectedService, setSelectedService] = useState<BuyerProduct | null>(null);
  const [newPrice, setNewPrice] = useState("");
  const [newStock, setNewStock] = useState("");
  const [servicePrice, setServicePrice] = useState("");
  const [serviceAvailability, setServiceAvailability] = useState("");
  const [ticketSubject, setTicketSubject] = useState("");
  const [ticketMessage, setTicketMessage] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [busyPath, setBusyPath] = useState<string | null>(null);
  const [storageFailure, setStorageFailure] = useState<string | null>(null);
  const [pendingIntent, setPendingIntent] = useState<StaffIntent | null>(null);

  const loadReport = useCallback(async (signal?: AbortSignal) => {
    if (!reportsEnabled) return;
    setReport({ kind: "loading" });
    try {
      const value = await staffGet<StaffReport>("seller", "report", signal, actor);
      setReport({ kind: "ready", value });
    } catch (error) {
      if (!signal?.aborted)
        setReport({ kind: "error", message: failure(error) });
    }
  }, [actor,reportsEnabled]);

  const loadOffers = useCallback(async (page: number, signal?: AbortSignal) => {
    if (!offerManagementEnabled) return;
    setOffers({ kind: "loading" });
    try {
      const items = await staffGet<StaffOffer[]>(
        "seller", "offers?page=" + page, signal, actor);
      setOffers({ kind: "ready", items });
      const missing = [...new Set(items.map(item => item.productId))]
        .filter(productId => !(productId in productNames));
      if (missing.length) {
        const resolved = await Promise.all(missing.map(async productId => ({
          productId,
          product: await publicProduct(productId, signal),
        })));
        if (!signal?.aborted)
          setProductNames(current => {
            const next = { ...current };
            for (const entry of resolved)
              next[entry.productId] = entry.product?.name ??
                "کالای خارج‌شده از کاتالوگ منتشرشده";
            return next;
          });
      }
    } catch (error) {
      if (!signal?.aborted)
        setOffers({ kind: "error", message: failure(error) });
    }
  }, [actor,offerManagementEnabled, productNames]);

  const loadServiceListings = useCallback(async (
    page: number,
    signal?: AbortSignal,
  ) => {
    if (!serviceListingEnabled) return;
    setServiceListings({ kind: "loading" });
    try {
      const items = await staffGet<StaffServiceListing[]>(
        "seller", "service-listings?page=" + page, signal, actor);
      setServiceListings({ kind: "ready", items });
      const missing = [...new Set(items.map(item => item.productId))]
        .filter(productId => !(productId in productNames));
      if (missing.length) {
        const resolved = await Promise.all(missing.map(async productId => ({
          productId,
          product: await publicProduct(productId, signal),
        })));
        if (!signal?.aborted)
          setProductNames(current => {
            const next = { ...current };
            for (const entry of resolved)
              next[entry.productId] = entry.product?.name ??
                "خدمت خارج‌شده از کاتالوگ منتشرشده";
            return next;
          });
      }
    } catch (error) {
      if (!signal?.aborted)
        setServiceListings({ kind: "error", message: failure(error) });
    }
  }, [actor,serviceListingEnabled, productNames]);

  const loadSettlements = useCallback(async (
    page: number,
    signal?: AbortSignal,
  ) => {
    if (!settlementsEnabled) return;
    setSettlements({ kind: "loading" });
    try {
      const items = await staffGet<StaffSettlement[]>(
        "seller", "settlements?page=" + page, signal, actor);
      setSettlements({ kind: "ready", items });
    } catch (error) {
      if (!signal?.aborted)
        setSettlements({ kind: "error", message: failure(error) });
    }
  }, [actor,settlementsEnabled]);

  const loadNotifications = useCallback(async (
    page: number,
    signal?: AbortSignal,
  ) => {
    setNotifications({ kind: "loading" });
    try {
      const items = await staffGet<StaffNotification[]>(
        "seller", "notifications?page=" + page, signal, actor);
      setNotifications({ kind: "ready", items });
    } catch (error) {
      if (!signal?.aborted)
        setNotifications({ kind: "error", message: failure(error) });
    }
  }, []);

  const loadTickets = useCallback(async (page: number, signal?: AbortSignal) => {
    setTickets({ kind: "loading" });
    try {
      const items = await staffGet<StaffTicket[]>(
        "seller", "tickets?page=" + page, signal, actor);
      setTickets({ kind: "ready", items });
    } catch (error) {
      if (!signal?.aborted)
        setTickets({ kind: "error", message: failure(error) });
    }
  }, []);

  useEffect(() => {
    try {
      const restored = restoreSellerCommerceIntent();
      if (!restored) return;
      setPendingIntent(restored);
      const area = sellerCommerceIntentArea(restored);
      setNotice(area === "business"
        ? "یک درخواست قبلی در عملیات تکمیلی نتیجه قطعی ندارد. همان کلید و بدنه برای تکرار امن بازیابی شد."
        : "یک درخواست دیگر فروشنده نتیجه قطعی ندارد؛ تا تعیین تکلیف آن، تغییرات عملیات تکمیلی قفل است.");
      if (area === "business") setActivated(true);
    } catch {
      setStorageFailure(
        "درخواست قبلی هنوز مشخص نیست. برای جلوگیری از ثبت تکراری، تغییر جدید متوقف شد.");
    }
  }, []);


  useEffect(() => subscribeSellerCommerceIntent(() => {
    try {
      setPendingIntent(restoreSellerCommerceIntent());
    } catch {
      setStorageFailure(
        "درخواست قبلی هنوز مشخص نیست. برای جلوگیری از ثبت تکراری، تغییر جدید متوقف شد.");
    }
  }), []);

  useEffect(() => {
    if (!activated) return;
    const controller = new AbortController();
    void Promise.all([
      loadReport(controller.signal),
      loadOffers(offersPage, controller.signal),
      loadServiceListings(serviceListingsPage, controller.signal),
      loadSettlements(settlementsPage, controller.signal),
      loadNotifications(notificationsPage, controller.signal),
      loadTickets(ticketsPage, controller.signal),
    ]);
    return () => controller.abort();
  }, [
    activated, loadOffers, loadNotifications, loadReport, loadServiceListings,
    loadSettlements, loadTickets, notificationsPage, offersPage,
    serviceListingsPage, settlementsPage, ticketsPage,
  ]);

  const refreshBusinessPath = useCallback(async (path: string) => {
    if (path === "offers") {
      setSelectedProduct(null);
      setNewPrice("");
      setNewStock("");
      await loadOffers(offersPage);
      return;
    }
    if (path === "service-listings") {
      setSelectedService(null);
      setServicePrice("");
      setServiceAvailability("");
      await loadServiceListings(serviceListingsPage);
      return;
    }
    if (path === "tickets" || /^tickets\/[0-9a-f-]+\/messages$/i.test(path)) {
      setTicketSubject("");
      setTicketMessage("");
      await loadTickets(ticketsPage);
      return;
    }
    if (/^notifications\/[0-9a-f-]+\/read$/i.test(path))
      await loadNotifications(notificationsPage);
  }, [
    loadNotifications, loadOffers, loadServiceListings, loadTickets,
    notificationsPage, offersPage, serviceListingsPage, ticketsPage,
  ]);

  const sendIntent = useCallback(async <T,>(
    intent: StaffIntent,
    onSuccess: (value: T) => Promise<void> | void,
    successMessage: string,
  ) => {
    setBusyPath(intent.path);
    setNotice(null);
    try {
      if(intent.accountId!==actor||await resolveBuyerAccount().catch(()=>null)!==actor)throw new StaffCommerceError(503,"PACKAGING_ACCOUNT_CHANGED");
      const value = await staffPost<T>("seller", intent);
      if(await resolveBuyerAccount().catch(()=>null)!==actor)throw new StaffCommerceError(503,"PACKAGING_ACCOUNT_CHANGED");
      if (!clearSellerCommerceIntent(intent.key)) {
        setStorageFailure(
          "نتیجه دریافت شد؛ قبل از تغییر دیگر وضعیت درخواست را بررسی کنید.");
        return;
      }
      setPendingIntent(null);
      await onSuccess(value);
      setNotice(successMessage);
    } catch (error) {
      if (error instanceof StaffCommerceError && ([401,429,503].includes(error.status)||error.code==="PACKAGING_ACCOUNT_CHANGED")) {
        setPendingIntent(intent);
        setNotice(error.code==="PACKAGING_ACCOUNT_CHANGED"?"حساب فروشنده تغییر کرده؛ برای بررسی درخواست قبلی به حساب اولیه برگردید.":"نتیجه درخواست هنوز قطعی نیست. همان کلید و بدنه در همین تب حفظ شده‌اند و پس از reload نیز فقط همان درخواست قابل تکرار است.");
      } else {
        if (!clearSellerCommerceIntent(intent.key)) {
          setStorageFailure(
            "نتیجه درخواست مشخص شد؛ قبل از تغییر دیگر صفحه را تازه‌سازی کنید.");
          return;
        }
        setPendingIntent(null);
        setNotice(failure(error));
      }
    } finally {
      setBusyPath(null);
    }
  }, []);

  const mutate = useCallback(async <T,>(
    path: string,
    input: unknown,
    onSuccess: (value: T) => Promise<void> | void,
    successMessage: string,
  ) => {
    if (pendingIntent) return;
    const intent = {...staffIntent(null, path, input),accountId:actor};
    try {
      if(await resolveBuyerAccount().catch(()=>null)!==actor)throw Error();
      persistSellerCommerceIntent(intent);
    } catch {
      setStorageFailure(
        "درخواست ثبت نشد؛ هیچ تغییری انجام نشده است.");
      return;
    }
    setPendingIntent(intent);
    await sendIntent(intent, onSuccess, successMessage);
  }, [actor,pendingIntent, sendIntent]);

  const retryPending = useCallback(async () => {
    if (!pendingIntent || sellerCommerceIntentArea(pendingIntent) !== "business")
      return;
    const path = pendingIntent.path;
    await sendIntent<unknown>(
      pendingIntent,
      async () => refreshBusinessPath(path),
      "درخواست قبلی با همان کلید و بدنه با موفقیت تأیید شد.",
    );
  }, [pendingIntent, refreshBusinessPath, sendIntent]);

  async function saveExisting(offer: StaffOffer) {
    const draft = drafts[offer.id];
    if (!draft || draft.version !== offer.version) return;
    const priceRial = sellerPriceRial(draft.price,offer.priceRial);
    const stock = sellerInteger(draft.stock);
    if (priceRial === null || priceRial < 1 ||
        stock === null || stock > 1000000) {
      setNotice("قیمت یا موجودی معتبر نیست.");
      return;
    }
    const payload = {
      offerId: offer.id,
      productId: offer.productId,
      priceRial,
      stock,
      expectedVersion: draft.version,
    };
    await mutate<StaffOffer>("offers", payload, async () => {
      setDrafts(current => withoutDraft(current, offer.id));
      await loadOffers(offersPage);
    }, "قیمت و موجودی پیشنهاد از سرور به‌روزرسانی شد.");
  }

  async function createOffer() {
    if (!selectedProduct || selectedProduct.kind !== "GOOD") return;
    const priceRial = sellerPriceRial(newPrice);
    const stock = sellerInteger(newStock);
    if (priceRial === null || priceRial < 1 ||
        stock === null || stock > 1000000) {
      setNotice("قیمت یا موجودی پیشنهاد معتبر نیست.");
      return;
    }
    const payload = {
      offerId: crypto.randomUUID(),
      productId: selectedProduct.id,
      priceRial,
      stock,
      expectedVersion: 0,
    };
    await mutate<StaffOffer>("offers", payload, async () => {
      setSelectedProduct(null);
      setNewPrice("");
      setNewStock("");
      await loadOffers(offersPage);
    }, "پیشنهاد کالا با قیمت و موجودی واقعی ثبت شد.");
  }

  async function saveExistingService(item: StaffServiceListing) {
    const draft = serviceDrafts[item.id];
    if (!draft || draft.version !== item.version) return;
    const priceRial = sellerPriceRial(draft.price,item.priceRial);
    const availabilityNote = draft.availability.trim();
    if (priceRial === null || priceRial < 1 ||
        !availabilityNote || availabilityNote.length > 500) {
      setNotice("قیمت یا توضیح دسترس‌پذیری خدمت معتبر نیست.");
      return;
    }
    const payload = {
      listingId: item.id,
      productId: item.productId,
      priceRial,
      availabilityNote,
      expectedVersion: draft.version,
    };
    await mutate<StaffServiceListing>("service-listings", payload, async () => {
      setServiceDrafts(current => withoutDraft(current, item.id));
      await loadServiceListings(serviceListingsPage);
    }, "قیمت و دسترس‌پذیری خدمت از سرور به‌روزرسانی شد.");
  }

  async function createServiceListing() {
    if (!selectedService || selectedService.kind !== "SERVICE") return;
    const priceRial = sellerPriceRial(servicePrice);
    const availabilityNote = serviceAvailability.trim();
    if (priceRial === null || priceRial < 1 ||
        !availabilityNote || availabilityNote.length > 500) {
      setNotice("قیمت یا توضیح دسترس‌پذیری خدمت معتبر نیست.");
      return;
    }
    const payload = {
      listingId: crypto.randomUUID(),
      productId: selectedService.id,
      priceRial,
      availabilityNote,
      expectedVersion: 0,
    };
    await mutate<StaffServiceListing>("service-listings", payload, async () => {
      setSelectedService(null);
      setServicePrice("");
      setServiceAvailability("");
      await loadServiceListings(serviceListingsPage);
    }, "خدمت با قیمت و دسترس‌پذیری واقعی ثبت شد.");
  }

  async function markRead(item: StaffNotification) {
    const path = `notifications/${item.id}/read`;
    await mutate<StaffNotification>(path, {}, async () => {
      await loadNotifications(notificationsPage);
    }, "اعلان خوانده شد.");
  }

  async function openTicket(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const subject = ticketSubject.trim();
    const message = ticketMessage.trim();
    if (!subject || !message) {
      setNotice("موضوع و متن تیکت الزامی است.");
      return;
    }
    await mutate<StaffTicket>("tickets", { subject, message }, async () => {
      setTicketSubject("");
      setTicketMessage("");
      await loadTickets(ticketsPage);
    }, "تیکت پشتیبانی ثبت شد.");
  }

  const pendingArea = pendingIntent
    ? sellerCommerceIntentArea(pendingIntent)
    : null;
  const mutationFrozen = pendingIntent !== null;

  if (storageFailure) {
    return (
      <section id="seller-business" tabIndex={-1} className="seller-commerce" aria-label="کسب‌وکار و مالی فروشنده">
        <p className="form-status form-status--error" role="alert">
          {storageFailure}
        </p>
      </section>
    );
  }

  if (!activated) {
    return (
      <section id="seller-business" tabIndex={-1} className="seller-commerce" aria-label="کسب‌وکار و مالی فروشنده">
        <div className="seller-commerce__heading">
          <div>
            <p className="seller-panel__eyebrow">قیمت، موجودی و پیگیری</p>
            <h2>عملیات تکمیلی فروشگاه</h2>
            <p>
              قیمت و موجودی، گزارش‌های مالی و درخواست‌های پشتیبانی فروشگاه را مدیریت کنید.
            </p>
          </div>
          <button type="button" className="seller-commerce__refresh"
            disabled={pendingIntent !== null}
            onClick={() => setActivated(true)}>
            بارگیری عملیات تکمیلی
          </button>
        </div>
      </section>
    );
  }

  const offerFrozen = mutationFrozen;
  const serviceFrozen = mutationFrozen;
  const ticketFrozen = mutationFrozen;

  return (
    <section id="seller-business" tabIndex={-1} className="seller-business-ops" aria-label="عملیات تکمیلی فروشگاه">
      {notice && <p className="form-status" role="status">{notice}</p>}
      {pendingIntent && pendingArea === "business" && (
        <button type="button" className="primary-button seller-commerce__action"
          disabled={busyPath !== null}
          onClick={() => void retryPending()}>
          {busyPath === pendingIntent.path
            ? "در حال تکرار امن…"
            : "تکرار امن درخواست تکمیلی قبلی"}
        </button>
      )}

      {reportsEnabled && (
        <section id="seller-reports" tabIndex={-1} className="seller-commerce__section">
          <div className="seller-commerce__section-title">
            <div>
              <h3>گزارش عملیاتی فروشگاه</h3>
              <p>
                خلاصه فروش، سفارش‌ها و تسویه‌های در انتظار انتقال را ببینید.
              </p>
            </div>
          </div>
          {report.kind === "loading" &&
            <p className="form-status">در حال دریافت گزارش…</p>}
          {report.kind === "error" &&
            <p className="form-status form-status--error">{report.message}</p>}
          {report.kind === "ready" && (
            <>
              <div className="seller-report-grid">
                <article><span>کل سفارش</span><strong>{report.value.orders}</strong></article>
                <article><span>پرداخت‌شده</span><strong>{report.value.paid}</strong></article>
                <article><span>آماده‌سازی</span><strong>{report.value.preparing}</strong></article>
                <article><span>آماده دریافت</span><strong>{report.value.readyForPickup}</strong></article>
                <article><span>تحویل‌شده</span><strong>{report.value.collected}</strong></article>
                <article><span>لغوشده</span><strong>{report.value.cancelled}</strong></article>
                <article><span>فروش ناخالص فعال</span><strong>{staffRial(report.value.grossRial)}</strong></article>
                <article><span>پرونده باز</span><strong>{report.value.openIncidents}</strong></article>
                <article><span>بازپرداخت پرونده‌ها</span><strong>{staffRial(report.value.incidentRefundRial)}</strong></article>
                <article><span>تسویه آماده</span><strong>{report.value.preparedSettlements}</strong></article>
                <article><span>خالص آماده تسویه</span><strong>{staffRial(report.value.settlementNetRial)}</strong></article>
                <article><span>نیازمند بررسی مالی</span><strong>{report.value.financeReviewRequired}</strong></article>
              </div>
              <dl className="seller-commerce__facts seller-report-breakdown">
                <div><dt>ناخالص تسویه‌ها</dt><dd>{staffRial(report.value.settlementGrossRial)}</dd></div>
                <div><dt>بازپرداخت تسویه‌ها</dt><dd>{staffRial(report.value.settlementRefundRial)}</dd></div>
                <div><dt>جریمه‌ها</dt><dd>{staffRial(report.value.settlementPenaltyRial)}</dd></div>
                <div><dt>کارمزدها</dt><dd>{staffRial(report.value.settlementFeeRial)}</dd></div>
              </dl>
            </>
          )}
        </section>
      )}

      {serviceListingEnabled && (
        <section id="seller-service-listings" tabIndex={-1} className="seller-commerce__section">
          <div className="seller-commerce__section-title">
            <div>
              <h3>خدمات و دسترس‌پذیری</h3>
              <p>
                فقط SERVICEهای منتشرشده ثبت می‌شوند؛ این بخش موجودی کالایی،
                ارسال یا رزرو زمان را جعل نمی‌کند.
              </p>
            </div>
            <span>
              صفحه {new Intl.NumberFormat("fa-IR").format(serviceListingsPage)}
            </span>
          </div>

          <PublishedSellerCatalog kind="SERVICE"
            disabled={serviceFrozen || busyPath !== null} selected={selectedService?.id ?? null}
            onSelect={product => {
              if (product?.id !== selectedService?.id) {
                setServicePrice("");
                setServiceAvailability("");
              }
              setSelectedService(product);
            }} />

          {selectedService && (
            <div className="seller-offer-new">
              <strong>{selectedService.name}</strong>
              <label className="field">
                <span className="field__label">قیمت پایه، تومان</span>
                <input className="field__input" inputMode="numeric"
                  value={faDigits(servicePrice)}
                  disabled={serviceFrozen || busyPath !== null}
                  onChange={event => setServicePrice(event.target.value)}
                  placeholder="مثلاً 250000" />
              </label>
              <label className="field">
                <span className="field__label">توضیح دسترس‌پذیری</span>
                <textarea className="field__input support-incident__reason"
                  maxLength={500}
                  value={serviceAvailability}
                  disabled={serviceFrozen || busyPath !== null}
                  onChange={event => setServiceAvailability(event.target.value)}
                  placeholder="مثلاً شنبه تا چهارشنبه، هماهنگی زمان پس از ثبت درخواست" />
              </label>
              <button type="button" className="primary-button"
                disabled={busyPath !== null || serviceFrozen}
                onClick={() => void createServiceListing()}>
                {busyPath === "service-listings"
                  ? "در حال ثبت…"
                  : "ثبت خدمت"}
              </button>
            </div>
          )}

          {serviceListings.kind === "loading" &&
            <p className="form-status">در حال دریافت خدمات…</p>}
          {serviceListings.kind === "error" &&
            <p className="form-status form-status--error">
              {serviceListings.message}
            </p>}
          {serviceListings.kind === "ready" &&
            serviceListings.items.length === 0 &&
            <p className="seller-commerce__empty">
              هنوز خدمتی برای این کسب‌وکار ثبت نشده است.
            </p>}
          {serviceListings.kind === "ready" &&
            serviceListings.items.map(item => {
              const draft = serviceDrafts[item.id] ?? {
                price: sellerPriceText(item.priceRial),
                availability: item.availabilityNote, version: item.version,
              };
              const changed = draft.version !== item.version;
              return (
                <article className="seller-offer-card" key={item.id}>
                  <div>
                    <strong>
                      {productNames[item.productId] ??
                        "در حال دریافت نام خدمت…"}
                    </strong>
                    <p>
                      {item.published ? "منتشر" : "غیرفعال"}
                    </p>
                  </div>
                  <label className="field">
                    <span className="field__label">قیمت پایه، {sellerPriceUnit(item.priceRial)}</span>
                    <input className="field__input" inputMode="numeric"
                      value={faDigits(draft.price)}
                      disabled={serviceFrozen || busyPath !== null || changed}
                      onChange={event => setServiceDrafts(current => ({
                        ...current,
                        [item.id]: {
                          ...draft,
                          price: event.target.value,
                        },
                      }))} />
                  </label>
                  <label className="field">
                    <span className="field__label">دسترس‌پذیری</span>
                    <textarea className="field__input support-incident__reason"
                      maxLength={500}
                      value={draft.availability}
                      disabled={serviceFrozen || busyPath !== null || changed}
                      onChange={event => setServiceDrafts(current => ({
                        ...current,
                        [item.id]: {
                          ...draft,
                          availability: event.target.value,
                        },
                      }))} />
                  </label>
                  <button type="button" className="seller-commerce__refresh"
                    disabled={busyPath !== null || serviceFrozen || changed || !serviceDrafts[item.id]}
                    onClick={() => void saveExistingService(item)}>
                    {busyPath === "service-listings"
                      ? "در حال ثبت…"
                      : "ذخیره"}
                  </button>
                  {changed && <button type="button" className="seller-commerce__refresh"
                    disabled={serviceFrozen || busyPath !== null}
                    onClick={() => setServiceDrafts(current => withoutDraft(current, item.id))}>
                    نسخهٔ تازهٔ سرور را جایگزین کن
                  </button>}
                </article>
              );
            })}
          <div className="seller-commerce__pager">
            <button type="button"
              disabled={serviceListingsPage === 1 ||
                busyPath !== null || serviceFrozen}
              onClick={() => setServiceListingsPage(page =>
                Math.max(1, page - 1))}>
              صفحه قبل
            </button>
            <button type="button"
              disabled={serviceListings.kind !== "ready" ||
                serviceListings.items.length < 20 ||
                busyPath !== null || serviceFrozen}
              onClick={() => setServiceListingsPage(page => page + 1)}>
              صفحه بعد
            </button>
          </div>
        </section>
      )}

      {offerManagementEnabled && (
        <section id="seller-offers" tabIndex={-1} className="seller-commerce__section">
          <div className="seller-commerce__section-title">
            <div>
              <h3>قیمت و موجودی کالاها</h3>
              <p>
                فقط کالاهای منتشرشدهٔ کاتالوگ قابل ثبت‌اند. ثبت پیشنهاد، آن را منتشر می‌کند.
              </p>
            </div>
            <div>
              <span>صفحه {new Intl.NumberFormat("fa-IR").format(offersPage)}</span>
              <button type="button" className="seller-commerce__refresh"
                disabled={offerFrozen || busyPath !== null || offers.kind === "loading"}
                onClick={() => void loadOffers(offersPage)}>تازه‌سازی پیشنهادها</button>
            </div>
          </div>

          <PublishedSellerCatalog kind="GOOD"
            disabled={offerFrozen || busyPath !== null} selected={selectedProduct?.id ?? null}
            onSelect={product => {
              if (product?.id !== selectedProduct?.id) {
                setNewPrice("");
                setNewStock("");
              }
              setSelectedProduct(product);
            }} />

          {selectedProduct && (
            <div className="seller-offer-new">
              <strong>{selectedProduct.name}</strong>
              <label className="field">
                <span className="field__label">قیمت، تومان</span>
                <input className="field__input" inputMode="numeric"
                  value={faDigits(newPrice)}
                  disabled={offerFrozen || busyPath !== null}
                  onChange={event => setNewPrice(event.target.value)}
                  placeholder="مثلاً 250000" />
              </label>
              <label className="field">
                <span className="field__label">موجودی</span>
                <input className="field__input" inputMode="numeric"
                  value={faDigits(newStock)}
                  disabled={offerFrozen || busyPath !== null}
                  onChange={event => setNewStock(event.target.value)}
                  placeholder="مثلاً 12" />
              </label>
              <button type="button" className="primary-button"
                disabled={busyPath !== null || offerFrozen}
                onClick={() => void createOffer()}>
                {busyPath === "offers"
                  ? "در حال ثبت…"
                  : "ثبت پیشنهاد"}
              </button>
            </div>
          )}

          {offers.kind === "loading" &&
            <p className="form-status">در حال دریافت پیشنهادها…</p>}
          {offers.kind === "error" &&
            <p className="form-status form-status--error">{offers.message}</p>}
          {offers.kind === "ready" && offers.items.length === 0 &&
            <p className="seller-commerce__empty">
              هنوز پیشنهاد کالایی برای این فروشگاه ثبت نشده است.
            </p>}
          {offers.kind === "ready" && offers.items.map(offer => {
            const draft = drafts[offer.id] ?? {
              price: sellerPriceText(offer.priceRial), stock: String(offer.stock),
              version: offer.version,
            };
            const changed = draft.version !== offer.version;
            return (
              <article className="seller-offer-card" key={offer.id}>
                <div>
                  <strong>{productNames[offer.productId] ?? "در حال دریافت نام کالا…"}</strong>
                  <p>
                    {offer.published ? "منتشر" : "غیرفعال"}
                  </p>
                </div>
                <label className="field">
                  <span className="field__label">قیمت، {sellerPriceUnit(offer.priceRial)}</span>
                  <input className="field__input" inputMode="numeric"
                    value={faDigits(draft.price)}
                    disabled={offerFrozen || busyPath !== null || changed}
                    onChange={event => setDrafts(current => ({
                      ...current,
                      [offer.id]: { ...draft, price: event.target.value },
                    }))} />
                </label>
                <label className="field">
                  <span className="field__label">موجودی</span>
                  <input className="field__input" inputMode="numeric"
                    value={faDigits(draft.stock)}
                    disabled={offerFrozen || busyPath !== null || changed}
                    onChange={event => setDrafts(current => ({
                      ...current,
                      [offer.id]: { ...draft, stock: event.target.value },
                    }))} />
                </label>
                <button type="button" className="seller-commerce__refresh"
                  disabled={busyPath !== null || offerFrozen || changed || !drafts[offer.id]}
                  onClick={() => void saveExisting(offer)}>
                  {busyPath === "offers" ? "در حال ثبت…" : "ذخیره"}
                </button>
                {changed && <button type="button" className="seller-commerce__refresh"
                  disabled={offerFrozen || busyPath !== null}
                  onClick={() => setDrafts(current => withoutDraft(current, offer.id))}>
                  نسخهٔ تازهٔ سرور را جایگزین کن
                </button>}
              </article>
            );
          })}
          <div className="seller-commerce__pager">
            <button type="button"
              disabled={offersPage === 1 || busyPath !== null || offerFrozen}
              onClick={() => setOffersPage(page => Math.max(1, page - 1))}>
              صفحه قبل
            </button>
            <button type="button"
              disabled={offers.kind !== "ready" || offers.items.length < 20 ||
                busyPath !== null || offerFrozen}
              onClick={() => setOffersPage(page => page + 1)}>
              صفحه بعد
            </button>
          </div>
        </section>
      )}

      {settlementsEnabled && (
        <section id="seller-settlements" tabIndex={-1} className="seller-commerce__section">
          <div className="seller-commerce__section-title">
            <div>
              <h3>تسویه‌های آماده‌شده</h3>
              <p>
                این وضعیت داخلی حناست؛ «آماده انتقال» به معنی واریز بانکی نیست.
              </p>
            </div>
            <span>صفحه {new Intl.NumberFormat("fa-IR").format(settlementsPage)}</span>
          </div>
          {settlements.kind === "loading" &&
            <p className="form-status">در حال دریافت تسویه‌ها…</p>}
          {settlements.kind === "error" &&
            <p className="form-status form-status--error">
              {settlements.message}
            </p>}
          {settlements.kind === "ready" && settlements.items.length === 0 &&
            <p className="seller-commerce__empty">
              هنوز تسویه آماده‌شده‌ای برای این فروشگاه وجود ندارد.
            </p>}
          {settlements.kind === "ready" && settlements.items.map(item => (
            <article className="seller-settlement-card" key={item.id}>
              <div className="seller-commerce__card-head">
                <div>
                  <strong>
                    فاکتور <bdi dir="ltr">{item.orderId.slice(0, 8)}</bdi>
                  </strong>
                  <p>{staffTime(item.createdAtUtc)}</p>
                </div>
                <span className="seller-commerce__state">
                  {item.state === "READY_FOR_BANK_TRANSFER"
                    ? "آماده انتقال بانکی"
                    : "نیازمند بررسی مالی"}
                </span>
              </div>
              <dl className="seller-commerce__facts">
                <div><dt>فروش ناخالص</dt><dd>{staffRial(item.grossRial)}</dd></div>
                <div><dt>بازپرداخت</dt><dd>{staffRial(item.refundRial)}</dd></div>
                <div><dt>جریمه</dt><dd>{staffRial(item.penaltyRial)}</dd></div>
                <div><dt>کارمزد</dt><dd>{staffRial(item.fixedFeeRial)}</dd></div>
                <div><dt>خالص</dt><dd>{staffRial(item.netRial)}</dd></div>
              </dl>
            </article>
          ))}
          <div className="seller-commerce__pager">
            <button type="button"
              disabled={settlementsPage === 1 || busyPath !== null}
              onClick={() => setSettlementsPage(page => Math.max(1, page - 1))}>
              صفحه قبل
            </button>
            <button type="button"
              disabled={settlements.kind !== "ready" ||
                settlements.items.length < 20 || busyPath !== null}
              onClick={() => setSettlementsPage(page => page + 1)}>
              صفحه بعد
            </button>
          </div>
        </section>
      )}

      <section id="seller-notifications" tabIndex={-1} className="seller-commerce__section">
        <div className="seller-commerce__section-title">
          <h3>اعلان‌های داخلی</h3>
          <span>بدون ادعای ارسال پیامک</span>
        </div>
        {notifications.kind === "loading" &&
          <p className="form-status">در حال دریافت اعلان‌ها…</p>}
        {notifications.kind === "error" &&
          <p className="form-status form-status--error">
            {notifications.message}
          </p>}
        {notifications.kind === "ready" && notifications.items.length === 0 &&
          <p className="seller-commerce__empty">اعلان داخلی جدیدی نیست.</p>}
        {notifications.kind === "ready" && notifications.items.map(item => (
          <article className="seller-notification-card" key={item.id}>
            <div>
              <strong>{notificationLabel(item.code)}</strong>
              <p>{staffTime(item.createdAtUtc)}</p>
            </div>
            {item.read ? (
              <span className="seller-commerce__state">خوانده‌شده</span>
            ) : (
              <button type="button" className="seller-commerce__refresh"
                disabled={busyPath !== null || mutationFrozen}
                onClick={() => void markRead(item)}>
                {busyPath === `notifications/${item.id}/read`
                  ? "در حال ثبت…"
                  : "علامت خوانده"}
              </button>
            )}
          </article>
        ))}
      </section>

      <section id="seller-support" tabIndex={-1} className="seller-commerce__section">
        <div className="seller-commerce__section-title">
          <div>
            <h3>پشتیبانی</h3>
            <p>تیکت داخلی حنا؛ پیامک یا تماس بیرونی ثبت‌شده تلقی نمی‌شود.</p>
          </div>
        </div>
        <form className="seller-ticket-form" onSubmit={openTicket}>
          <label className="field">
            <span className="field__label">موضوع</span>
            <input className="field__input" maxLength={120}
              value={ticketSubject}
              disabled={ticketFrozen || busyPath !== null}
              onChange={event => setTicketSubject(event.target.value)} />
          </label>
          <label className="field">
            <span className="field__label">متن درخواست</span>
            <textarea className="field__input support-incident__reason"
              maxLength={2000}
              value={ticketMessage}
              disabled={ticketFrozen || busyPath !== null}
              onChange={event => setTicketMessage(event.target.value)} />
          </label>
          <button type="submit" className="primary-button"
            disabled={busyPath !== null || !ticketSubject.trim() ||
              !ticketMessage.trim()}>
            {busyPath === "tickets"
              ? "در حال ثبت…"
              : "ثبت تیکت"}
          </button>
        </form>

        {tickets.kind === "loading" &&
          <p className="form-status">در حال دریافت تیکت‌ها…</p>}
        {tickets.kind === "error" &&
          <p className="form-status form-status--error">{tickets.message}</p>}
        {tickets.kind === "ready" && tickets.items.map(item => (
          <article className="seller-ticket-card" key={item.id}>
            <div className="seller-commerce__card-head">
              <div>
                <strong>{item.subject}</strong>
                <p>{staffTime(item.createdAtUtc)}</p>
              </div>
              <span className="seller-commerce__state">
                {item.state === "RESOLVED" ? "رسیدگی پایان یافت" : item.state === "ANSWERED" ? "پاسخ داده شده" : "باز"}
              </span>
            </div>
            <p>{item.message}</p>
            {item.reply && (
              <div className="seller-ticket-card__reply">
                <strong>پاسخ پشتیبانی</strong>
                <p>{item.reply}</p>
              </div>
            )}
            <SellerTicketThread ticket={item} disabled={busyPath!==null||pendingIntent!==null}/>
          </article>
        ))}
      </section>
    </section>
  );
}
