"use client";

import Link from "next/link";
import {AdminAiHeader} from "../../../components/admin-ai-header";
import {AdminAccess} from "../../../components/admin-shell";
const recordedTime=(v:string)=>new Intl.DateTimeFormat("fa-IR",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Tehran"}).format(new Date(v));
import { useEffect, useState } from "react";
import {
  parseAllocationRetentionEvents,
  parseAllocationRetentionPreview,
  parseAllocationRetentionResult,
  type AllocationRetentionEvent,
  type AllocationRetentionPreview,
} from "../../../lib/allocation-retention";
import {
  allocationRetentionDetails,
  clearAllocationRetentionIntent,
  createAllocationRetentionIntent,
  persistAllocationRetentionIntent,
  restoreAllocationRetentionIntent,
  type AllocationRetentionIntent,
} from "../../../lib/web-pending-allocation-retention";
import styles from "../allocation-proposals/page.module.css";

class RequestError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

async function readJson(response: Response) {
  return response.json().catch(() => null);
}

async function fetchPreview(cutoffUtc: string) {
  const response = await fetch(
    "/api/admin/allocation-proposals/research/retention/preview?cutoffUtc=" +
      encodeURIComponent(cutoffUtc),
    { cache: "no-store" },
  );
  const payload = await readJson(response);
  if (!response.ok) {
    const message = payload && typeof payload === "object" &&
      "message" in payload && typeof payload.message === "string"
      ? payload.message : "پیش‌نمایش retention ممکن نشد.";
    throw new RequestError(message, response.status);
  }
  const parsed = parseAllocationRetentionPreview(payload);
  if (!parsed)
    throw new RequestError("پاسخ پیش‌نمایش retention قابل تأیید نیست.", 503);
  return parsed;
}

async function fetchEvents(page: number) {
  const response = await fetch(
    "/api/admin/allocation-proposals/research/retention/events?page=" + page,
    { cache: "no-store" },
  );
  const payload = await readJson(response);
  if (!response.ok) {
    const message = payload && typeof payload === "object" &&
      "message" in payload && typeof payload.message === "string"
      ? payload.message : "دریافت سابقه retention ممکن نشد.";
    throw new RequestError(message, response.status);
  }
  const parsed = parseAllocationRetentionEvents(payload);
  if (!parsed)
    throw new RequestError("پاسخ سابقه retention قابل تأیید نیست.", 503);
  return parsed;
}

async function sendPurge(intent: AllocationRetentionIntent) {
  const response = await fetch(
    "/api/admin/allocation-proposals/research/retention/purge",
    {
      method: "POST",
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": intent.key,
      },
      body: intent.body,
    },
  );
  const payload = await readJson(response);
  if (!response.ok) {
    const message = payload && typeof payload === "object" &&
      "message" in payload && typeof payload.message === "string"
      ? payload.message : "اجرای retention ممکن نشد.";
    throw new RequestError(message, response.status);
  }
  const parsed = parseAllocationRetentionResult(payload);
  if (!parsed)
    throw new RequestError("پاسخ اجرای retention قابل تأیید نیست.", 503);
  return parsed;
}

export default function AllocationRetentionPage() {return <AdminAccess roles={["admin"]}><AllocationRetentionPageBody/></AdminAccess>}
function AllocationRetentionPageBody() {
  const [cutoff, setCutoff] = useState("");
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [preview, setPreview] =
    useState<AllocationRetentionPreview | null>(null);
  const [events, setEvents] = useState<AllocationRetentionEvent[]>([]);
  const [eventsPage, setEventsPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const [eventsBusy, setEventsBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] =
    useState<AllocationRetentionIntent | null>(null);
  const [storageFailure, setStorageFailure] = useState<string | null>(null);

  useEffect(() => {
    try {
      const restored = restoreAllocationRetentionIntent();
      if (!restored) return;
      setPending(restored);
      setNotice(
        "نتیجه حذف قبلی قطعی نیست؛ همان درخواست و دلیل برای تکرار ایمن بازیابی شد.",
      );
    } catch {
      setStorageFailure(
        "وضعیت retry امن retention قابل اعتماد نیست. Preview جدید یا حذف جدید متوقف شد.",
      );
    }
  }, []);

  useEffect(() => {
    let active = true;
    setEventsBusy(true);
    fetchEvents(eventsPage)
      .then(data => {
        if (active) setEvents(data.items);
      })
      .catch(e => {
        if (active) {
          setEvents([]);
          setError(e instanceof Error
            ? e.message : "دریافت سابقه retention ممکن نشد.");
        }
      })
      .finally(() => {
        if (active) setEventsBusy(false);
      });
    return () => { active = false; };
  }, [eventsPage]);

  async function loadPreview() {
    if (pending || storageFailure) return;
    setBusy(true);
    setError("");
    setNotice("");
    setConfirmed(false);
    setPreview(null);
    try {
      const parsedDate = new Date(cutoff);
      if (!cutoff || Number.isNaN(parsedDate.getTime())) {
        setError("تاریخ و ساعت cutoff معتبر لازم است.");
        return;
      }
      const data = await fetchPreview(parsedDate.toISOString());
      setPreview(data);
      setNotice(data.selectedSnapshotCount === 0
        ? "در این cutoff هیچ رکورد پژوهشی واجد شرایط حذف نیست."
        : "پیش‌نمایش آماده است. قبل از حذف، تعدادها و شناسه پیش‌نمایش را بررسی کنید.");
    } catch (e) {
      setError(e instanceof Error
        ? e.message : "پیش‌نمایش retention ممکن نشد.");
    } finally {
      setBusy(false);
    }
  }

  async function performPurge(intent: AllocationRetentionIntent) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await sendPurge(intent);
      if (!clearAllocationRetentionIntent(intent.key)) {
        setStorageFailure(
          "پاسخ حذف دریافت شد، اما پاک‌سازی retry محلی تأیید نشد. عملیات جدید متوقف است.",
        );
        return;
      }
      setPending(null);
      setPreview(null);
      setConfirmed(false);
      setReason("");
      setNotice(
        "حذف پژوهشی انجام و ثبت شد: " +
        result.deletedSnapshotCount +
        " ارزیابی و " +
        result.deletedOutcomeCount +
        " مشاهده حذف شد.",
      );
      setEventsPage(1);
      const history = await fetchEvents(1);
      setEvents(history.items);
    } catch (e) {
      if (e instanceof RequestError && e.status === 503) {
        setPending(intent);
        setNotice(
          "نتیجه حذف پژوهشی قطعی نیست. فقط همان درخواست ذخیره‌شده را تکرار کنید؛ درخواست جدید مجاز نیست.",
        );
      } else {
        if (!clearAllocationRetentionIntent(intent.key)) {
          setStorageFailure(
            "نتیجه سرور قطعی است، اما پاک‌سازی retry retention تأیید نشد. عملیات جدید متوقف است.",
          );
          return;
        }
        setPending(null);
        setPreview(null);
        setConfirmed(false);
        setError(e instanceof Error ? e.message : "اجرای retention ممکن نشد.");
      }
    } finally {
      setBusy(false);
    }
  }

  async function startPurge() {
    if (!preview || pending || storageFailure ||
        preview.selectedSnapshotCount < 1 || !confirmed)
      return;

    let intent: AllocationRetentionIntent;
    try {
      intent = createAllocationRetentionIntent(
        preview.cutoffUtc,
        preview.previewDigest,
        reason,
      );
      persistAllocationRetentionIntent(intent);
    } catch {
      setStorageFailure(
        "ذخیره retry امن retention تأیید نشد؛ هیچ حذف جدیدی به سرور ارسال نشد.",
      );
      return;
    }
    setPending(intent);
    await performPurge(intent);
  }

  const pendingDetails = pending
    ? allocationRetentionDetails(pending)
    : null;

  return <main className={styles.page}>
    <AdminAiHeader active="retention" subtitle="کنترل نگهداری داده پژوهشی با پیش‌نمایش و دلیل"/>
    <h1>نگهداری داده پژوهشی</h1>
    <aside className={styles.note}>
      این ابزار فقط برای داده‌های منتسبِ پژوهشی است. حنا هیچ مدت نگهداری
      پیش‌فرضی تعیین نمی‌کند. داده‌های داخلی حنا و داده‌های مرتبط با امتیازدهی، آموزش، پیشنهاد یا اجرای مدل از این حذف مستثنا هستند. ابتدا پیش‌نمایش را بگیرید و فقط همان مجموعه را با دلیل صریح تأیید کنید.
    </aside>

    {storageFailure &&
      <p role="alert" className={styles.error}>{storageFailure}</p>}
    {error && <p role="alert" className={styles.error}>{error}</p>}
    {notice && <p role="status">{notice}</p>}

    {pending && !storageFailure && pendingDetails &&
      <section className={styles.card}>
        <h2>درخواست حذف با نتیجه نامشخص</h2>
        <p>
          تاریخ پایان نگهداری: <b dir="ltr" className={styles.version}>
            {recordedTime(pendingDetails.cutoffUtc)}
          </b>
        </p>
        <p>
          شناسه پیش‌نمایش: <b dir="ltr" className={styles.version}>
            {pendingDetails.previewDigest.slice(-12).toUpperCase()}
          </b>
        </p>
        <p>دلیل ثبت‌شده: {pendingDetails.reason}</p>
        <button
          type="button"
          disabled={busy}
          onClick={() => void performPurge(pending)}
        >
          {busy ? "در حال تکرار امن…" : "تکرار امن همان حذف قبلی"}
        </button>
      </section>}

    <section className={styles.card}>
      <h2>۱. پیش‌نمایش رکوردهای واجد شرایط</h2>
      <label htmlFor="retention-cutoff">بازه پایان نگهداری</label>
      <input
        id="retention-cutoff"
        type="datetime-local"
        value={cutoff}
        disabled={busy || pending !== null || storageFailure !== null}
        onChange={e => {
          setCutoff(e.target.value);
          setPreview(null);
          setConfirmed(false);
        }}
      />
      <p>
        زمان بر اساس منطقه زمانی دستگاه شما ثبت می‌شود؛ تاریخ خودکار انتخاب نمی‌شود.
      </p>
      <button
        type="button"
        disabled={busy || pending !== null ||
          storageFailure !== null || !cutoff}
        onClick={() => void loadPreview()}
      >
        {busy ? "در حال بررسی…" : "پیش‌نمایش رکوردهای واجد شرایط"}
      </button>
    </section>

    {preview && <section className={styles.card}>
      <h2>۲. بررسی پیش‌نمایش و تأیید حذف</h2>
      <dl className={styles.weights}>
        <div><dt>کل ارزیابی‌های واجد شرایط</dt>
          <dd>{preview.totalEligibleSnapshotCount.toLocaleString("fa-IR")}</dd></div>
        <div><dt>ارزیابی پژوهشی این مرحله</dt>
          <dd>{preview.selectedSnapshotCount.toLocaleString("fa-IR")}</dd></div>
        <div><dt>مشاهدات وابسته</dt>
          <dd>{preview.selectedOutcomeCount.toLocaleString("fa-IR")}</dd></div>
      </dl>
      {preview.truncated &&
        <p className={styles.error}>
          بیش از ۵۰۰۰ ارزیابی واجد شرایط است. این درخواست فقط مجموعه نمایش‌داده‌شده را حذف می‌کند؛ برای مجموعه بعدی باید پیش‌نمایش جدید بگیرید.
        </p>}
      <p>
        تاریخ پایان نگهداری: <b dir="ltr" className={styles.version}>
          {recordedTime(preview.cutoffUtc)}
        </b>
      </p>
      <p>
        شناسه پیش‌نمایش: <b dir="ltr" className={styles.version}>
          {preview.previewDigest.slice(-12).toUpperCase()}
        </b>
      </p>
      <label htmlFor="retention-reason">دلیل مصوب حذف</label>
      <textarea
        id="retention-reason"
        maxLength={2000}
        rows={4}
        value={reason}
        disabled={busy || pending !== null || storageFailure !== null}
        onChange={e => setReason(e.target.value)}
      />
      <label>
        <input
          type="checkbox"
          checked={confirmed}
          disabled={busy || pending !== null ||
            storageFailure !== null ||
            preview.selectedSnapshotCount < 1}
          onChange={e => setConfirmed(e.target.checked)}
        />
        تعداد، تاریخ و شناسه پیش‌نمایش را بررسی کرده‌ام و حذف همین مجموعه پژوهشی را تأیید می‌کنم.
      </label>
      <button
        type="button"
        disabled={busy || pending !== null || storageFailure !== null ||
          preview.selectedSnapshotCount < 1 ||
          !confirmed || !reason.trim()}
        onClick={() => void startPurge()}
      >
        {busy ? "در حال حذف…" : "حذف داده پژوهشی و ثبت سابقه"}
      </button>
    </section>}

    <section className={styles.card}>
      <h2>سوابق نگهداری داده</h2>
      {eventsBusy && <p>در حال دریافت سابقه…</p>}
      {!eventsBusy && events.length === 0 &&
        <p>سابقه نگهداری در این صفحه وجود ندارد.</p>}
      {events.length > 0 && <div className={styles.table}>
        <table>
          <thead><tr>
            <th>زمان اجرا</th>
            <th>پایان نگهداری</th>
            <th>ارزیابی</th>
            <th>مشاهده</th>
            <th>مدیر</th>
            <th>دلیل</th>
          </tr></thead>
          <tbody>{events.map(event => <tr key={event.id}>
            <td>{recordedTime(event.recordedAtUtc)}</td>
            <td>{recordedTime(event.cutoffUtc)}</td>
            <td>{event.deletedSnapshotCount.toLocaleString("fa-IR")}</td>
            <td>{event.deletedOutcomeCount.toLocaleString("fa-IR")}</td>
            <td dir="ltr">{event.actorAccountId.slice(-8).toUpperCase()}</td>
            <td>{event.reason}</td>
          </tr>)}</tbody>
        </table>
      </div>}
      <nav>
        <button
          type="button"
          disabled={eventsBusy || eventsPage === 1}
          onClick={() => setEventsPage(page => page - 1)}
        >
          قبلی
        </button>
        <span>صفحه {eventsPage.toLocaleString("fa-IR")}</span>
        <button
          type="button"
          disabled={eventsBusy || events.length < 20 || eventsPage >= 10000}
          onClick={() => setEventsPage(page => page + 1)}
        >
          بعدی
        </button>
      </nav>
    </section>
  </main>;
}
