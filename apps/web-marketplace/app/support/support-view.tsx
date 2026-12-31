"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {useAdminAccess} from "../../components/admin-shell";
import { SupportTickets } from "./support-tickets";
import { SupportShipping, type SupportShippingHandle } from "./support-shipping";
import {
  StaffCommerceError,
  staffGet,
  staffIntent,
  staffPost,
  staffRial,
  staffTime,
  supportEvidenceUrl,
  type StaffIncident,
  type StaffIntent,
} from "../../lib/staff-commerce";
import {
  clearSupportDecisionIntent,
  persistSupportDecisionIntent,
  restoreSupportDecisionIntent,
  supportDecisionIntentDetails,
} from "../../lib/web-pending-support-decision";
import {
  clearSupportOperationIntent,
  persistSupportOperationIntent,
  restoreSupportOperationIntent,
  subscribeSupportOperationIntent,
  supportOperationIntentDetails,
} from "../../lib/web-pending-support-operations";

type Load =
  | { kind: "loading" }
  | { kind: "ready"; items: StaffIncident[] }
  | { kind: "denied"; message: string }
  | { kind: "error"; message: string };

type DecisionResult = {
  state: StaffIncident["state"];
  refundRial: number;
  reason: string;
};

const stateLabel: Record<StaffIncident["state"], string> = {
  UNDER_REVIEW: "در انتظار تصمیم",
  REJECTED: "ردشده",
  AWAITING_REPLACEMENT:"در انتظار جایگزینی سالم",
  AWAITING_RETURN: "تأیید و در انتظار مرجوعی",
  RESOLVED: "حل‌شده",
  COLLECTED: "مرجوعی تحویل شده",
  CUSTOMER_UNAVAILABLE_VERIFIED: "عدم حضور خریدار تأیید شده",
};

function message(error: unknown) {
  return error instanceof Error
    ? error.message
    : "پاسخ سرور تأیید نشد.";
}

export function SupportCommerceView() {
  const adminAccess=useAdminAccess();
  const shipping = useRef<SupportShippingHandle>(null);
  const [page, setPage] = useState(1);
  const [state, setState] = useState<Load>({ kind: "loading" });
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [unavailabilityReasons, setUnavailabilityReasons] =
    useState<Record<string, string>>({});
  const [busyPath, setBusyPath] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [storageFailure, setStorageFailure] = useState<string | null>(null);
  const [pendingDecisionIntent, setPendingDecisionIntent] =
    useState<StaffIntent | null>(null);
  const [pendingOperationIntent, setPendingOperationIntent] =
    useState<StaffIntent | null>(null);
  const [uncertain, setUncertain] = useState<Record<string, boolean>>({});
  const [uncertainDecision, setUncertainDecision] =
    useState<Record<string, "APPROVE" | "REJECT" | undefined>>({});
  const [results, setResults] = useState<Record<string, DecisionResult>>({});

  const load = useCallback(async (
    requestedPage: number,
    signal?: AbortSignal,
  ) => {
    setState({ kind: "loading" });
    try {
      const items = await staffGet<StaffIncident[]>(
        "support", "incidents?page=" + requestedPage, signal);
      setState({ kind: "ready", items });
    } catch (error) {
      if (signal?.aborted) return;
      if (error instanceof StaffCommerceError &&
          (error.status === 401 || error.status === 403)) {
        setState({ kind: "denied", message: error.message });
      } else {
        setState({ kind: "error", message: message(error) });
      }
    }
  }, []);

  useEffect(() => {
    try {
      const restoredDecision = restoreSupportDecisionIntent();
      const restoredOperation = restoreSupportOperationIntent();
      if (restoredDecision && restoredOperation)
        throw Error("Multiple unresolved support mutations.");

      if (restoredDecision) {
        const details = supportDecisionIntentDetails(restoredDecision);
        if (!details) throw Error();
        setPendingDecisionIntent(restoredDecision);
        setReasons({ [details.incidentId]: details.reason });
        setUncertain({ [restoredDecision.path]: true });
        setUncertainDecision({ [details.incidentId]: details.decision });
        setNotice(
          "یک تصمیم پشتیبانی نتیجه قطعی ندارد. همان دلیل، تصمیم و کلید برای تکرار امن بازیابی شد.");
        return;
      }

      if (restoredOperation) {
        const details = supportOperationIntentDetails(restoredOperation);
        if (!details) throw Error();
        setPendingOperationIntent(restoredOperation);
        setUncertain({ [restoredOperation.path]: true });
        if (details.kind === "unavailability")
          setUnavailabilityReasons({
            [details.incidentId]: details.reason,
          });
        setNotice(details.kind === "return-sla"
          ? "یک ارزیابی SLA نتیجه قطعی ندارد. همان کلید و بدنه برای تکرار امن بازیابی شد."
          : details.kind === "unavailability"
            ? "یک تأیید عدم حضور نتیجه قطعی ندارد. همان دلیل، کلید و بدنه برای تکرار امن بازیابی شد."
            : "یک پاسخ تیکت نتیجه قطعی ندارد. تا تعیین تکلیف همان پاسخ، سایر mutationهای پشتیبانی قفل هستند.");
      }
    } catch {
      setStorageFailure(
        "وضعیت retry امن پشتیبانی قابل اعتماد نیست. عملیات جدید برای جلوگیری از ارسال تکراری متوقف شد.");
    }
  }, []);

  useEffect(() => subscribeSupportOperationIntent(() => {
    try {
      setPendingOperationIntent(restoreSupportOperationIntent());
    } catch {
      setStorageFailure(
        "وضعیت retry امن پشتیبانی قابل اعتماد نیست. عملیات جدید برای جلوگیری از ارسال تکراری متوقف شد.");
    }
  }), []);

  useEffect(() => {
    const controller = new AbortController();
    void load(page, controller.signal);
    return () => controller.abort();
  }, [load, page]);

  const decide = useCallback(async (
    incident: StaffIncident,
    decision: "APPROVE" | "REJECT",
  ) => {
    const path = `incidents/${incident.id}/decision`;
    const reason = reasons[incident.id]?.trim() ?? "";
    if (!reason) {
      setNotice("ثبت دلیل برای تصمیم پشتیبانی الزامی است.");
      return;
    }

    if (pendingOperationIntent) {
      setNotice(
        "ابتدا عملیات پشتیبانی قبلی تعیین تکلیف شود؛ ثبت تصمیم جدید مجاز نیست.");
      return;
    }

    const restored = pendingDecisionIntent
      ? supportDecisionIntentDetails(pendingDecisionIntent)
      : null;
    if (pendingDecisionIntent &&
        (!restored || restored.incidentId !== incident.id ||
          restored.decision !== decision || restored.reason !== reason)) {
      setNotice(
        "ابتدا تصمیم پشتیبانی قبلی با همان دلیل و همان انتخاب تعیین تکلیف شود.");
      return;
    }

    const intent = staffIntent(pendingDecisionIntent, path, {
      decision,
      reason,
    });
    try {
      persistSupportDecisionIntent(intent);
    } catch {
      setStorageFailure(
        "ذخیره retry امن تصمیم پشتیبانی تأیید نشد؛ هیچ تصمیمی به سرور ارسال نشد.");
      return;
    }
    setPendingDecisionIntent(intent);
    setBusyPath(path);
    setNotice(null);
    try {
      const response = await staffPost<{
        incident: StaffIncident;
        reason: string;
      }>("support", intent);
      if (!clearSupportDecisionIntent(intent.key)) {
        setStorageFailure(
          "پاسخ سرور دریافت شد، اما پاک‌سازی retry تصمیم تأیید نشد. تصمیم جدید متوقف است.");
        return;
      }
      setPendingDecisionIntent(null);
      setUncertain(current => ({ ...current, [path]: false }));
      setUncertainDecision(current => ({ ...current, [incident.id]: undefined }));
      setResults(current => ({
        ...current,
        [incident.id]: {
          state: response.incident.state,
          refundRial: response.incident.refundRial,
          reason: response.reason,
        },
      }));
      setNotice(decision === "APPROVE"
        ? "تصمیم تأیید شد و نتیجه واقعی سرور ثبت شد."
        : "تصمیم رد شد و نتیجه واقعی سرور ثبت شد.");
      await load(page);
    } catch (error) {
      if (error instanceof StaffCommerceError && error.status === 503) {
        setUncertain(current => ({ ...current, [path]: true }));
        setUncertainDecision(current => ({
          ...current,
          [incident.id]: decision,
        }));
        setNotice(
          "نتیجه تصمیم هنوز قطعی نیست. همان تصمیم، دلیل، کلید و بدنه در این تب حفظ شده‌اند و پس از reload نیز قابل تکرار امن هستند.");
      } else {
        if (!clearSupportDecisionIntent(intent.key)) {
          setStorageFailure(
            "نتیجه سرور قطعی است، اما پاک‌سازی retry تصمیم تأیید نشد. تصمیم جدید متوقف است.");
          return;
        }
        setPendingDecisionIntent(null);
        setUncertain(current => ({ ...current, [path]: false }));
        setUncertainDecision(current => ({ ...current, [incident.id]: undefined }));
        setNotice(message(error));
        if (error instanceof StaffCommerceError && error.status === 409)
          await load(page);
      }
    } finally {
      setBusyPath(null);
    }
  }, [load, page, pendingDecisionIntent, pendingOperationIntent, reasons]);

  const verifyUnavailable = useCallback(async (incident: StaffIncident) => {
    const path = `returns/${incident.id}/unavailability`;
    const reason = unavailabilityReasons[incident.id]?.trim() ?? "";
    if (!reason) {
      setNotice("ثبت دلیل مستند عدم حضور خریدار الزامی است.");
      return;
    }
    if (pendingDecisionIntent) {
      setNotice(
        "ابتدا تصمیم پشتیبانی قبلی تعیین تکلیف شود؛ تأیید عدم حضور جدید مجاز نیست.");
      return;
    }

    const restored = pendingOperationIntent
      ? supportOperationIntentDetails(pendingOperationIntent)
      : null;
    if (pendingOperationIntent &&
        (!restored || restored.kind !== "unavailability" ||
          restored.incidentId !== incident.id || restored.reason !== reason)) {
      setNotice(
        "ابتدا عملیات پشتیبانی قبلی با همان ورودی تعیین تکلیف شود.");
      return;
    }

    const intent = staffIntent(pendingOperationIntent, path, { reason });
    try {
      persistSupportOperationIntent(intent);
    } catch {
      setStorageFailure(
        "ذخیره retry امن پشتیبانی تأیید نشد؛ هیچ عملیاتی به سرور ارسال نشد.");
      return;
    }
    setPendingOperationIntent(intent);
    setBusyPath(path);
    setNotice(null);
    try {
      const response = await staffPost<{
        incident: StaffIncident;
        reason: string;
      }>("support", intent);
      if (!clearSupportOperationIntent(intent.key)) {
        setStorageFailure(
          "پاسخ سرور دریافت شد، اما پاک‌سازی retry پشتیبانی تأیید نشد. عملیات جدید متوقف است.");
        return;
      }
      setPendingOperationIntent(null);
      setUncertain(current => ({ ...current, [path]: false }));
      setResults(current => ({
        ...current,
        [incident.id]: {
          state: response.incident.state,
          refundRial: response.incident.refundRial,
          reason: response.reason,
        },
      }));
      setNotice("عدم حضور خریدار با نتیجه واقعی سرور تأیید شد.");
      await load(page);
    } catch (error) {
      if (error instanceof StaffCommerceError && error.status === 503) {
        setUncertain(current => ({ ...current, [path]: true }));
        setNotice(
          "نتیجه ثبت عدم حضور هنوز قطعی نیست. همان دلیل، کلید و بدنه پس از reload نیز برای تکرار امن حفظ شده‌اند.");
      } else {
        if (!clearSupportOperationIntent(intent.key)) {
          setStorageFailure(
            "نتیجه سرور قطعی است، اما پاک‌سازی retry پشتیبانی تأیید نشد. عملیات جدید متوقف است.");
          return;
        }
        setPendingOperationIntent(null);
        setUncertain(current => ({ ...current, [path]: false }));
        setNotice(message(error));
        if (error instanceof StaffCommerceError && error.status === 409)
          await load(page);
      }
    } finally {
      setBusyPath(null);
    }
  }, [
    load, page, pendingDecisionIntent, pendingOperationIntent,
    unavailabilityReasons,
  ]);

  const assessReturnSla = useCallback(async () => {
    const path = "return-sla";
    if (pendingDecisionIntent) {
      setNotice(
        "ابتدا تصمیم پشتیبانی قبلی تعیین تکلیف شود؛ ارزیابی SLA جدید مجاز نیست.");
      return;
    }

    const restored = pendingOperationIntent
      ? supportOperationIntentDetails(pendingOperationIntent)
      : null;
    if (pendingOperationIntent &&
        (!restored || restored.kind !== "return-sla")) {
      setNotice(
        "ابتدا عملیات پشتیبانی قبلی تعیین تکلیف شود؛ ارزیابی SLA جدید مجاز نیست.");
      return;
    }

    const intent = staffIntent(pendingOperationIntent, path, {});
    try {
      persistSupportOperationIntent(intent);
    } catch {
      setStorageFailure(
        "ذخیره retry امن پشتیبانی تأیید نشد؛ هیچ عملیاتی به سرور ارسال نشد.");
      return;
    }
    setPendingOperationIntent(intent);
    setBusyPath(path);
    setNotice(null);
    try {
      const response = await staffPost<{ assessed: number }>(
        "support", intent);
      if (!clearSupportOperationIntent(intent.key)) {
        setStorageFailure(
          "پاسخ سرور دریافت شد، اما پاک‌سازی retry پشتیبانی تأیید نشد. عملیات جدید متوقف است.");
        return;
      }
      setPendingOperationIntent(null);
      setUncertain(current => ({ ...current, [path]: false }));
      setNotice(
        "SLA مرجوعی ارزیابی شد؛ " +
        new Intl.NumberFormat("fa-IR").format(response.assessed) +
        " پروندهٔ معوق علامت‌گذاری شد. این عملیات انتقال بانکی انجام نمی‌دهد.");
      await load(page);
    } catch (error) {
      if (error instanceof StaffCommerceError && error.status === 503) {
        setUncertain(current => ({ ...current, [path]: true }));
        setNotice(
          "نتیجه ارزیابی SLA هنوز قطعی نیست. همان کلید و بدنه پس از reload نیز برای تکرار امن حفظ شده‌اند.");
      } else {
        if (!clearSupportOperationIntent(intent.key)) {
          setStorageFailure(
            "نتیجه سرور قطعی است، اما پاک‌سازی retry پشتیبانی تأیید نشد. عملیات جدید متوقف است.");
          return;
        }
        setPendingOperationIntent(null);
        setUncertain(current => ({ ...current, [path]: false }));
        setNotice(message(error));
        if (error instanceof StaffCommerceError && error.status === 409)
          await load(page);
      }
    } finally {
      setBusyPath(null);
    }
  }, [load, page, pendingDecisionIntent, pendingOperationIntent]);

  const pendingDecision = pendingDecisionIntent
    ? supportDecisionIntentDetails(pendingDecisionIntent)
    : null;
  const pendingOperation = pendingOperationIntent
    ? supportOperationIntentDetails(pendingOperationIntent)
    : null;

  if (storageFailure) {
    return (
      <main className="support-panel support-panel--gate">
        <section className="support-panel__denied">
          <h1>پنل پشتیبانی</h1>
          <p role="alert">{storageFailure}</p>
        </section>
      </main>
    );
  }

  if (state.kind === "denied") {
    return (
      <main className="support-panel support-panel--gate">
        <img className="support-panel__logo" src="/hana-logo.png" alt="حنا" />
        <section className="support-panel__denied">
          <h1>پنل پشتیبانی</h1>
          <p role="alert">{state.message}</p>
          <a className="auth-card__secondary" href="/">بازگشت به حنا</a>
        </section>
      </main>
    );
  }

  return (
    <main className="support-panel">
      <header className="support-panel__header">
        <div>
          <img className="support-panel__logo" src="/hana-logo.png" alt="حنا" />
          <p className="seller-panel__eyebrow">پشتیبانی عملیاتی حنا</p>
          <h1>بررسی گزارش آسیب و کسری</h1><a href="/admin/workforce#leads">درخواست‌های همکاری</a>
          <p>
            گزارش‌ها و تصاویر خصوصی فقط با مجوز SUPPORT خوانده می‌شوند.
            تصمیم نهایی و بازپرداخت توسط backend تراکنشی حنا اعمال می‌شود.
          </p>
        </div>
        <div className="support-panel__header-actions">
          <button type="button" className="seller-commerce__refresh"
            disabled={busyPath !== null || pendingDecisionIntent !== null ||
              (pendingOperationIntent !== null &&
                pendingOperation?.kind !== "return-sla")}
            onClick={() => void assessReturnSla()}>
            {busyPath === "return-sla"
              ? "در حال ارزیابی…"
              : pendingOperation?.kind === "return-sla"
                ? "تکرار امن ارزیابی SLA"
                : "ارزیابی SLA مرجوعی"}
          </button>
          <button type="button" className="seller-commerce__refresh"
            disabled={busyPath !== null}
            onClick={() => void load(page)}>
            تازه‌سازی
          </button>
        </div>
      </header>

      {notice && <p className="form-status support-panel__notice" role="status">
        {notice}
      </p>}

      <SupportShipping ref={shipping} />

      <section className="support-panel__content">
        <div className="seller-commerce__section-title">
          <h2>گزارش‌های قابل بررسی</h2>
          <span>صفحه {new Intl.NumberFormat("fa-IR").format(page)}</span>
        </div>

        {state.kind === "loading" &&
          <p className="form-status" role="status">در حال دریافت گزارش‌ها…</p>}
        {state.kind === "error" &&
          <p className="form-status form-status--error" role="alert">
            {state.message}
          </p>}
        {state.kind === "ready" && state.items.length === 0 &&
          <p className="seller-commerce__empty">گزارشی در این صفحه نیست.</p>}

        {state.kind === "ready" && state.items.map(incident => {
          const path = `incidents/${incident.id}/decision`;
          const pendingHere = pendingDecision?.incidentId === incident.id;
          const frozen = pendingDecisionIntent !== null ||
            pendingOperationIntent !== null;
          const frozenDecision = pendingHere
            ? pendingDecision?.decision
            : uncertainDecision[incident.id];
          const result = results[incident.id];
          return (
            <article className="support-incident" key={incident.id}>
              <div className="support-incident__summary">
                <div>
                  <p className="seller-panel__eyebrow">
                    {incident.type==="EXPIRED_ITEM"?"گزارش کالای تاریخ‌گذشته":incident.type==="COUNTERFEIT_ITEM"?"گزارش کالای تقلبی":incident.type === "DAMAGED_ITEM"?"گزارش آسیب‌دیدگی":"گزارش کسری"}
                  </p>
                  <h3>
                    سفارش <bdi dir="ltr">{incident.orderId.slice(0, 8)}</bdi>
                  </h3>
                  <p>ثبت‌شده در {staffTime(incident.reportedAtUtc)}</p>
                  <button type="button" className="seller-commerce__refresh"
                    onClick={() => shipping.current?.openOrder(incident.orderId)}>
                    پیگیری ارسال این سفارش
                  </button>
                </div>
                <span className="seller-commerce__state">
                  {stateLabel[incident.state]}
                </span>
              </div>

              <div className="support-incident__body">
                <figure className="support-incident__evidence">
                  <img
                    src={supportEvidenceUrl(incident.evidenceId)}
                    alt="تصویر خصوصی پیوست گزارش خریدار"
                  />
                  <figcaption>
                    تصویر خصوصی فقط از مسیر احراز هویت‌شده پشتیبانی بارگذاری می‌شود.
                  </figcaption>
                </figure>

                <div className="support-incident__review">
                  <dl className="seller-commerce__facts">
                    <div><dt>تعداد گزارش‌شده</dt><dd>{incident.quantity}</dd></div>
                    <div><dt>بازپرداخت ثبت‌شده</dt><dd>{staffRial(incident.refundRial)}</dd></div>
                    <div><dt>مهلت مرجوعی</dt><dd>{staffTime(incident.returnDueAtUtc)}</dd></div>
                    <div><dt>تماس اول فروشنده</dt><dd>{staffTime(incident.firstContactAtUtc)}</dd></div>
                    <div><dt>مراجعه فروشنده</dt><dd>{staffTime(incident.doorVisitAtUtc)}</dd></div>
                  </dl>

                  {result && (
                    <div className="support-incident__result" role="status">
                      <strong>آخرین پاسخ واقعی سرور</strong>
                      <p>وضعیت: {stateLabel[result.state]}</p>
                      <p>مبلغ بازپرداخت: {staffRial(result.refundRial)}</p>
                      <p>دلیل ثبت‌شده: {result.reason}</p>
                    </div>
                  )}

                  {incident.state==="AWAITING_REPLACEMENT"&&<p>جایگزینی سالم یا ثبت عدم اقدام در <a href="/admin/sellers">نظارت و تخلفات فروشندگان</a> پیگیری می‌شود.</p>}
                  {incident.state==="UNDER_REVIEW"&&(incident.type==="EXPIRED_ITEM"||incident.type==="COUNTERFEIT_ITEM")&&adminAccess.kind==="ready"&&adminAccess.caps.admin&&<p>تصمیم پرونده کیفیت فقط توسط پشتیبان مجاز انجام می‌شود.</p>}
                  {incident.state === "UNDER_REVIEW" && (!(incident.type==="EXPIRED_ITEM"||incident.type==="COUNTERFEIT_ITEM")||adminAccess.kind!=="ready"||!adminAccess.caps.admin) && (
                    <>
                      <label className="field">
                        <span className="field__label">دلیل تصمیم</span>
                        <textarea className="field__input support-incident__reason"
                          maxLength={1000}
                          value={reasons[incident.id] ?? ""}
                          disabled={frozen || busyPath !== null}
                          onChange={event => setReasons(current => ({
                            ...current,
                            [incident.id]: event.target.value,
                          }))}
                          placeholder="دلیل مستند تأیید یا رد را وارد کنید." />
                      </label>
                      <div className="support-incident__actions">
                        <button type="button" className="primary-button"
                          disabled={!reasons[incident.id]?.trim() ||
                            busyPath !== null ||
                            (frozen && frozenDecision !== "APPROVE")}
                          onClick={() => void decide(incident, "APPROVE")}>
                          {busyPath === path
                            ? "در حال ثبت…"
                            : frozen && frozenDecision === "APPROVE"
                              ? "تکرار امن همان تأیید"
                              : "تأیید گزارش"}
                        </button>
                        <button type="button"
                          className="support-incident__reject"
                          disabled={!reasons[incident.id]?.trim() ||
                            busyPath !== null ||
                            (frozen && frozenDecision !== "REJECT")}
                          onClick={() => void decide(incident, "REJECT")}>
                          {frozen && frozenDecision === "REJECT"
                            ? "تکرار امن همان رد"
                            : "رد گزارش"}
                        </button>
                      </div>
                    </>
                  )}

                  {incident.state === "AWAITING_RETURN" &&
                    incident.firstContactAtUtc !== null &&
                    incident.doorVisitAtUtc !== null &&
                    incident.collectedAtUtc === null && (() => {
                      const verifyPath =
                        `returns/${incident.id}/unavailability`;
                      const pendingVerifyHere =
                        pendingOperation?.kind === "unavailability" &&
                        pendingOperation.incidentId === incident.id;
                      const verifyFrozen = pendingOperationIntent !== null;
                      return (
                        <div className="support-unavailability">
                          <p>
                            فروشنده تماس و مراجعه را ثبت کرده است. تأیید عدم حضور
                            فقط پس از بررسی مستندات و کنترل مهلت توسط سرور مجاز است.
                          </p>
                          <label className="field">
                            <span className="field__label">
                              دلیل مستند تأیید عدم حضور
                            </span>
                            <textarea
                              className="field__input support-incident__reason"
                              maxLength={1000}
                              value={unavailabilityReasons[incident.id] ?? ""}
                              disabled={verifyFrozen || busyPath !== null ||
                                pendingDecisionIntent !== null}
                              onChange={event =>
                                setUnavailabilityReasons(current => ({
                                  ...current,
                                  [incident.id]: event.target.value,
                                }))}
                              placeholder="نتیجه بررسی تماس، مراجعه و شواهد را ثبت کنید." />
                          </label>
                          <button type="button" className="primary-button"
                            disabled={!unavailabilityReasons[incident.id]?.trim() ||
                              busyPath !== null || pendingDecisionIntent !== null ||
                              (pendingOperationIntent !== null &&
                                !pendingVerifyHere)}
                            onClick={() => void verifyUnavailable(incident)}>
                            {busyPath === verifyPath
                              ? "در حال ثبت…"
                              : pendingVerifyHere
                                ? "تکرار امن همان تأیید"
                                : "تأیید عدم حضور خریدار"}
                          </button>
                        </div>
                      );
                    })()}
                </div>
              </div>
            </article>
          );
        })}

        <div className="seller-commerce__pager">
          <button type="button" disabled={page === 1 || busyPath !== null}
            onClick={() => setPage(value => Math.max(1, value - 1))}>
            صفحه قبل
          </button>
          <button type="button"
            disabled={state.kind !== "ready" ||
              state.items.length < 20 || busyPath !== null}
            onClick={() => setPage(value => value + 1)}>
            صفحه بعد
          </button>
        </div>
      </section>

      {state.kind === "ready" && <SupportTickets onLookupOrder={id=>shipping.current?.openOrder(id)} />}
    </main>
  );
}
