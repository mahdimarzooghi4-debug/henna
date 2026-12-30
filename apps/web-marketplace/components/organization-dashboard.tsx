"use client";

import { useCallback, useEffect, useState } from "react";
import { safeAuthReturnTo } from "../lib/auth-return";
import directoryStyles from "./organization-directory.module.css";
import {OrganizationSupportPanel} from "./organization-support-panel";
import {OrganizationCreditRequestsPanel} from "./organization-credit-requests-panel";
import {OrganizationMemberUsagePanel} from "./organization-member-usage-panel";
import {organizationReportXlsx} from "../lib/organization-report-xlsx";
import {
  filterOrganizationPrograms,
  organizationDate,
  organizationProgramExpiry,
  organizationProgramExpiryLabel,
  organizationReportSummary,
  organizationUsageTotals,
  organizationMonthlyTrend,
  type ProgramExpiry,
  organizationRial,
  parseOrganizationDashboard,
  selectOrganizationProgram,
  type OrganizationDashboardData,
} from "../lib/organization-portal";

type State =
  | { kind: "loading" }
  | { kind: "ready"; value: OrganizationDashboardData; fetchedAt: number }
  | { kind: "denied"; message: string; needsSignIn: boolean }
  | { kind: "error"; message: string };

export function OrganizationDashboard({ programId, view = "home" }: { programId?: string; view?: "home" | "programs" | "status" | "usage" | "reports" | "finance" | "support" | "account" | "notifications" | "requests" } = {}) {
  const [state, setState] = useState<State>({ kind: "loading" });

  const load = useCallback(async (signal?: AbortSignal) => {
    setState({ kind: "loading" });
    try {
      const response = await fetch("/api/organization/dashboard", {
        method: "GET",
        cache: "no-store",
        credentials: "same-origin",
        redirect: "error",
        signal,
        headers: { Accept: "application/json" },
      });
      const raw: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const message = raw && typeof raw === "object" && "message" in raw &&
          typeof raw.message === "string"
          ? raw.message
          : "دریافت وضعیت سازمان تأیید نشد.";
        setState(response.status === 401 || response.status === 403
          ? { kind: "denied", message, needsSignIn: response.status === 401 }
          : { kind: "error", message });
        return;
      }
      const parsed = parseOrganizationDashboard(raw);
      setState(parsed
        ? { kind: "ready", value: parsed, fetchedAt: Date.now() }
        : { kind: "error", message: "پاسخ سازمانی قابل اعتماد نیست." });
    } catch {
      if (!signal?.aborted)
        setState({
          kind: "error",
          message: "ارتباط با سرویس سازمانی برقرار نشد.",
        });
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  if (state.kind === "loading") {
    return (
      <main className="organization-portal organization-portal--gate" dir="rtl">
        <p className="form-status" role="status">
          در حال دریافت وضعیت واقعی سازمان…
        </p>
      </main>
    );
  }

  if (state.kind === "denied") {
    const returnTo = programId !== undefined
      ? safeAuthReturnTo(`/organization/programs/${programId.toLowerCase()}`) ?? "/organization/programs"
       : view === "home" ? "/organization" : view==="requests"?"/organization/programs/requests":`/organization/${view}`;
    return (
      <main className="organization-portal organization-portal--gate" dir="rtl">
        <img className="organization-portal__logo" src="/hana-logo.png" alt="حنا" />
        <section className="organization-portal__message">
          <h1>پرتال سازمانی حنا</h1>
          <p role="alert">{state.message}</p>
          {state.needsSignIn && (
            <a className="primary-button" href={`/auth?returnTo=${encodeURIComponent(returnTo)}`}>
              ورود به حساب سازمانی
            </a>
          )}
          <a className="auth-card__secondary" href="/">بازگشت به حنا</a>
        </section>
      </main>
    );
  }

  if (state.kind === "error") {
    return (
      <main className="organization-portal organization-portal--gate" dir="rtl">
        <img className="organization-portal__logo" src="/hana-logo.png" alt="حنا" />
        <section className="organization-portal__message">
          <h1>پرتال سازمانی حنا</h1>
          <p role="alert">{state.message}</p>
          <button type="button" className="primary-button"
            onClick={() => void load()}>
            تلاش دوباره
          </button>
        </section>
      </main>
    );
  }

  const data = state.value;
  if(view==="requests")return <OrganizationCreditRequestsPanel data={data}/>;
  if(view==="finance"||view==="support"||view==="account"||view==="notifications"){
    return <OrganizationAuxiliary data={data} view={view} refresh={()=>void load()}/>;
  }
  if (view === "usage" || view === "reports") {
    return <OrganizationReportPage data={data} asOf={state.fetchedAt} view={view} refresh={() => void load()} />;
  }
  if (view === "programs" || view === "status") {
    return <OrganizationDirectory data={data} asOf={state.fetchedAt} view={view} refresh={() => void load()} />;
  }
  if (programId !== undefined) {
    const selection = selectOrganizationProgram(data, programId);
    return (
      <main className="organization-portal" dir="rtl">
        <a className="auth-card__secondary" href="/organization/programs">بازگشت به فهرست طرح‌ها</a>
        <section className="organization-portal__panel">
          {!selection ? (
            <p role="status">این طرح در دسترس نیست.</p>
          ) : (
            <>
              <h1>{selection.program.name}</h1>
              <p>سازمان: {selection.organization.name} · {selection.program.programKind==="WELFARE"?"رفاهی":"حمایتی"}</p>
              <dl className="seller-commerce__facts">
                <div><dt>انقضا</dt><dd>{organizationDate(selection.program.expiresAtUtc)}</dd></div>
                <div><dt>وضعیت تاریخ انقضا</dt><dd>{organizationProgramExpiryLabel(organizationProgramExpiry(selection.program, state.fetchedAt))}</dd></div>
                <div><dt>منبع اعتبار</dt><dd>{selection.program.fundingOrigin==="HANA"?"حنا":selection.program.fundingOrigin==="ORGANIZATION"?"سازمان":"تعیین‌نشده (سابقه قدیمی)"}</dd></div><div><dt>روش تخصیص</dt><dd>{selection.program.allocationMode==="ORGANIZATION_DEFINED"?"مبالغ مصوب سازمان":selection.program.allocationMode==="HANA_MODEL"?"مدل حنا":"مدل قبلی حنا"}</dd></div><div><dt>اعتبار ثبت‌شده</dt><dd>{organizationRial(selection.program.fundedRial)}</dd></div>
                <div><dt>باقی‌مانده تخصیص</dt><dd>{organizationRial(selection.program.unallocatedRial)}</dd></div>
                <div><dt>دستهٔ مجاز</dt><dd>{new Intl.NumberFormat("fa-IR").format(selection.program.categoryCount)}</dd></div>
              </dl>
              <p className="organization-portal__boundary">
                این ارقام گزارش مصرف یا تأیید واریز بانکی نیستند.
              </p>
            </>
          )}
        </section>
      </main>
    );
  }
  const funded = data.programs.reduce((sum, item) => sum + item.fundedRial, 0);
  const remaining = data.programs.reduce(
    (sum, item) => sum + item.unallocatedRial, 0);
  const beneficiaries = data.organizations.reduce(
    (sum, item) => sum + item.beneficiaryCount, 0);

  return (
    <main className="organization-portal" dir="rtl">
      <header className="organization-portal__header">
        <div>
          <img className="organization-portal__logo" src="/hana-logo.png" alt="حنا" />
          <p className="seller-panel__eyebrow">پرتال سازمانی</p>
          <h1>داشبورد سازمان‌های تحت مدیریت</h1>
          <p>
            این صفحه فقط دادهٔ ثبت‌شده و مجاز همان سازمان‌ها را نشان می‌دهد؛
            ورودی منبع داده یا تخصیص جدید بدون مسیر مصوب مالی ساخته نمی‌شود.
          </p>
        </div>
        <div className="organization-portal__header-actions">
          <button type="button" className="seller-commerce__refresh"
            onClick={() => void load()}>
            تازه‌سازی
          </button>
        </div>
      </header>

      <section className="organization-portal__metrics"
        aria-label="خلاصه واقعی پرتال سازمانی">
        <article>
          <span>سازمان تحت مدیریت</span>
          <strong>{new Intl.NumberFormat("fa-IR").format(data.organizations.length)}</strong>
        </article>
        <article>
          <span>عضویت مشمولان در سازمان‌ها</span>
          <strong>{new Intl.NumberFormat("fa-IR").format(beneficiaries)}</strong>
        </article>
        <article>
          <span>طرح ثبت‌شده</span>
          <strong>{new Intl.NumberFormat("fa-IR").format(data.programs.length)}</strong>
        </article>
        <article>
          <span>اعتبار تخصیص‌نیافته</span>
          <strong>{organizationRial(remaining)}</strong>
        </article>
      </section>

      <section className="organization-portal__panel">
        <div className="seller-commerce__section-title">
          <div>
            <h2>سازمان‌ها</h2>
            <p>عضویت مدیریتی فعال، بدون نمایش هویت مشمولان. مجموع عضویت‌ها شمار افراد یکتا نیست.</p>
          </div>
        </div>
        <div className="organization-portal__org-grid">
          {data.organizations.map(item => (
            <article key={item.id} className="organization-portal__org-card">
              <h3>{item.name}</h3>
              <dl className="seller-commerce__facts">
                <div><dt>مدیر فعال</dt><dd>{item.managerCount}</dd></div>
                <div><dt>گروه‌های ثبت‌شده</dt><dd>{item.beneficiaryCount}</dd></div><div><dt>نوع سازمان</dt><dd>{item.cooperationType==="SUPPORTIVE"?"حمایتی":item.cooperationType==="COMMERCIAL"?"تجاری":"تعیین‌نوع‌نشده"}</dd></div>{item.employeeCount!==undefined&&<div><dt>کارکنان</dt><dd>{item.employeeCount}</dd></div>}{item.supportRecipientCount!==undefined&&<div><dt>مددجویان</dt><dd>{item.supportRecipientCount}</dd></div>}
                <div><dt>طرح</dt><dd>{item.programCount}</dd></div>
              </dl>
            </article>
          ))}
        </div>
      </section>

      <section className="organization-portal__panel">
        <div className="seller-commerce__section-title">
          <div>
            <h2>طرح‌های مرتبط</h2>
            <p>
              منابع و ضرایب فقط از رکوردهای مصوب سرور می‌آیند؛ این نما امکان
              تغییر خودسرانه الگوریتم یا تأمین مالی نمی‌دهد.
            </p>
          </div>
          <span>کل ثبت‌شده: {organizationRial(funded)}</span>
        </div>

        {data.programs.length === 0 ? (
          <p className="seller-commerce__empty">
            هنوز طرحی برای سازمان‌های تحت مدیریت ثبت نشده است.
          </p>
        ) : (
          <div className="organization-portal__programs">
            {data.programs.map(program => (
              <article key={program.id} className="organization-portal__program">
                <div>
                  <h3>
                    <a href={"/organization/programs/" + encodeURIComponent(program.id)}>
                      {program.name}
                    </a>
                  </h3>
                  <p>سازمان: {data.organizations.find(item => item.id === program.organizationId)?.name}</p>
                  <p>انقضا: {organizationDate(program.expiresAtUtc)}</p>
                </div>
                <dl>
                  <div>
                    <dt>اعتبار ثبت‌شده</dt>
                    <dd>{organizationRial(program.fundedRial)}</dd>
                  </div>
                  <div>
                    <dt>باقی‌مانده تخصیص</dt>
                    <dd>{organizationRial(program.unallocatedRial)}</dd>
                  </div>
                  <div>
                    <dt>دسته مجاز</dt>
                    <dd>{new Intl.NumberFormat("fa-IR").format(program.categoryCount)}</dd>
                  </div>
                </dl>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="organization-portal__signals">
        <article>
          <span>اعلان خوانده‌نشده مدیر</span>
          <strong>{new Intl.NumberFormat("fa-IR").format(data.unreadNotifications)}</strong>
        </article>
        <article>
          <span>تیکت باز مدیر</span>
          <strong>{new Intl.NumberFormat("fa-IR").format(data.openTickets)}</strong>
        </article>
      </section>

      <p className="organization-portal__boundary">
        اعتبار ثبت‌شده و باقی‌مانده تخصیص، گزارش مصرف یا تأیید واریز بانکی نیستند.
        گزارش تطبیق مشمولان، مصرف اعتبار و روند توزیع در این نما در دسترس نیستند.
        همگام‌سازی افراد/API بیرونی سازمان و ایجاد منبع مالی واقعی هنوز نیازمند
        اتصال و دادهٔ مورد تأیید است؛ این صفحه هیچ «همگام‌سازی موفق» یا تخصیص
        ساختگی نمایش نمی‌دهد.
      </p>
    </main>
  );
}

function OrganizationDirectory({ data, asOf, view, refresh }: {
  data: OrganizationDashboardData;
  asOf: number;
  view: "programs" | "status";
  refresh: () => void;
}) {
  const [organizationId, setOrganizationId] = useState("all");
  const [expiry, setExpiry] = useState<"all" | ProgramExpiry>("all");
  const [query, setQuery] = useState("");
  const programs = filterOrganizationPrograms(data, {
    organizationId,
    expiry: view === "programs" ? expiry : "all",
    query: view === "programs" ? query : "",
  }, asOf);
  const scope = data.organizations.filter(org => organizationId === "all" || org.id === organizationId);
  const sortByExpiry = [...programs].sort((a, b) =>
    Date.parse(a.expiresAtUtc) - Date.parse(b.expiresAtUtc) || a.id.localeCompare(b.id));
  const fa = new Intl.NumberFormat("fa-IR");
  return (
    <main className="organization-portal" dir="rtl">
      <header className="organization-portal__header">
        <div>
          <p className="seller-panel__eyebrow">پرتال سازمانی</p>
          <h1>{view === "programs" ? "فهرست طرح‌های سازمانی" : "وضعیت سازمان‌های تحت مدیریت"}</h1>
          <p>وضعیت انقضا فقط بر اساس زمان دریافت اطلاعات و تاریخ ثبت‌شدهٔ طرح است.</p>
        </div>
        <div className="organization-portal__header-actions">
          <a className="auth-card__secondary" href="/organization">داشبورد سازمانی</a>
          {view === "programs"
            ? <><a className="primary-button" href="/organization/programs/requests">تعریف و پیگیری طرح</a><a className="auth-card__secondary" href="/organization/status">وضعیت سازمان‌ها</a></>
            : <a className="auth-card__secondary" href="/organization/programs">فهرست طرح‌ها</a>}
          <button type="button" className="seller-commerce__refresh" onClick={refresh}>تازه‌سازی</button>
        </div>
      </header>
      <section className="organization-portal__panel" aria-label="فیلترهای سازمان">
        <div className={directoryStyles.filters}>
          <div className={directoryStyles.control}>
            <label htmlFor="organization-directory-scope">سازمان</label>
            <select id="organization-directory-scope" value={organizationId}
              onChange={event => setOrganizationId(event.target.value)}>
              <option value="all">همهٔ سازمان‌های تحت مدیریت</option>
              {data.organizations.map(org => <option key={org.id} value={org.id}>{org.name}</option>)}
            </select>
          </div>
          {view === "programs" && <>
            <div className={directoryStyles.control}>
              <label htmlFor="organization-directory-expiry">تاریخ انقضا</label>
              <select id="organization-directory-expiry" value={expiry} onChange={event => {
                const value = event.target.value;
                if (value === "all" || value === "expired" || value === "not-expired") setExpiry(value);
              }}>
                <option value="all">همهٔ طرح‌ها</option>
                <option value="not-expired">هنوز منقضی نشده</option>
                <option value="expired">منقضی</option>
              </select>
            </div>
            <div className={directoryStyles.control}>
              <label htmlFor="organization-directory-query">نام طرح</label>
              <input id="organization-directory-query" value={query} type="search" maxLength={120}
                onChange={event => setQuery(event.target.value)} />
            </div>
          </>}
        </div>
      </section>
      {view === "programs" ? (
        <section className="organization-portal__panel" aria-label="نتایج طرح‌ها">
          <p role="status">{fa.format(programs.length)} طرح</p>
          {programs.length === 0 ? <p>طرحی با این فیلترها پیدا نشد.</p> : (
            <div className="organization-portal__programs">
              {sortByExpiry.map(program => (
                <article key={program.id} className="organization-portal__program">
                  <div>
                    <h2><a href={"/organization/programs/" + encodeURIComponent(program.id)}>{program.name}</a> · {program.programKind==="WELFARE"?"رفاهی":"حمایتی"}</h2>
                    <p>{scope.find(org => org.id === program.organizationId)?.name}</p>
                  </div>
                  <dl className="seller-commerce__facts">
                    <div><dt>انقضا</dt><dd>{organizationDate(program.expiresAtUtc)}</dd></div>
                    <div><dt>وضعیت تاریخ انقضا</dt><dd>{organizationProgramExpiryLabel(organizationProgramExpiry(program, asOf))}</dd></div>
                  </dl>
                </article>
              ))}
            </div>
          )}
        </section>
      ) : (
        <section className="organization-portal__panel" aria-label="خلاصهٔ سازمان‌ها">
          <div className="organization-portal__org-grid">
            {scope.map(org => {
              const owned = programs.filter(program => program.organizationId === org.id);
              const expired = owned.filter(program => organizationProgramExpiry(program, asOf) === "expired").length;
              return <article key={org.id} className="organization-portal__org-card">
                <h2>{org.name}</h2><p>{org.cooperationType==="SUPPORTIVE"?"حمایتی":org.cooperationType==="COMMERCIAL"?"تجاری":"تعیین‌نوع‌نشده"}</p>
                <dl className="seller-commerce__facts">
                  <div><dt>عضویت مدیریتی فعال</dt><dd>{fa.format(org.managerCount)}</dd></div>
                  <div><dt>عضویت مشمولان</dt><dd>{fa.format(org.beneficiaryCount)}</dd></div>
                  <div><dt>کل طرح‌ها</dt><dd>{fa.format(owned.length)}</dd></div>
                  <div><dt>طرح منقضی</dt><dd>{fa.format(expired)}</dd></div>
                  <div><dt>طرح هنوز منقضی‌نشده</dt><dd>{fa.format(owned.length - expired)}</dd></div>
                </dl>
              </article>;
            })}
          </div>
        </section>
      )}
      <p className="organization-portal__boundary">وضعیت تاریخ انقضا تأیید آمادگی تخصیص، گزارش مصرف یا تأیید پرداخت نیست. شمار عضویت مشمولان تعداد افراد یکتا نیست.</p>
    </main>
  );
}

function OrganizationReportPage({ data, asOf, view, refresh }: {
  data: OrganizationDashboardData;
  asOf: number;
  view: "usage" | "reports";
  refresh: () => void;
}) {
  const reports = view === "reports";
  const [selected, setSelected] = useState(data.organizations[0]?.id ?? "");
  const summary = organizationReportSummary(data, selected, asOf);
  const fa = new Intl.NumberFormat("fa-IR");
  const usage=organizationUsageTotals(data,selected);
  const scopedPlans=data.programs.filter(p=>p.organizationId===selected);
  const selectedOrg=data.organizations.find(o=>o.id===selected),trend=organizationMonthlyTrend(data,selected);
  const monthNames=["فروردین","اردیبهشت","خرداد","تیر","مرداد","شهریور","مهر","آبان","آذر","دی","بهمن","اسفند"];
  function download(){const content=organizationReportXlsx(data,selected);if(!content)return;const url=URL.createObjectURL(new Blob([content],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}));const a=document.createElement("a");a.href=url;a.download="hana-organization-report.xlsx";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  const unavailable = "در دسترس نیست";
  return (
    <main className="organization-portal" dir="rtl">
      <header className="organization-portal__header">
        <div>
          <p className="seller-panel__eyebrow">پرتال سازمانی</p>
          <h1>{reports ? "گزارش‌های سازمانی" : "مصرف و وضعیت اعتبار"}</h1>
          <p>اطلاعات فقط برای سازمان‌های تحت مدیریت این حساب نمایش داده می‌شود.</p>
        </div>
        <div className="organization-portal__header-actions">
          <a className="auth-card__secondary" href="/organization">داشبورد سازمانی</a>
          <a className="auth-card__secondary" href={reports ? "/organization/usage" : "/organization/reports"}>
            {reports ? "مصرف و وضعیت اعتبار" : "گزارش‌های سازمانی"}
          </a>
          <button type="button" className="seller-commerce__refresh" onClick={refresh}>تازه‌سازی</button>
        </div>
      </header>
      <section className="organization-portal__panel" aria-label="انتخاب سازمان گزارش">
        <div className={directoryStyles.filters}>
          <div className={directoryStyles.control}>
            <label htmlFor="organization-report-scope">سازمان گزارش</label>
            <select id="organization-report-scope" value={selected} onChange={event => setSelected(event.target.value)}>
              {data.organizations.map(org => <option key={org.id} value={org.id}>{org.name}</option>)}
            </select>
          </div>
        </div>
      </section>
      {summary && reports && (
        <section className="organization-portal__panel" aria-label="گزارش ثبت‌شدهٔ سازمان">
          <h2>{summary.organizationName}</h2>
          <dl className="seller-commerce__facts">
            <div><dt>عضویت مدیریتی فعال</dt><dd>{fa.format(summary.managerMembershipCount)}</dd></div>
            <div><dt>عضویت مشمولان</dt><dd>{fa.format(summary.beneficiaryMembershipCount)}</dd></div>
            <div><dt>طرح ثبت‌شده</dt><dd>{fa.format(summary.recordedPlanCount)}</dd></div>
            <div><dt>طرح منقضی</dt><dd>{fa.format(summary.expiredPlanCount)}</dd></div>
            <div><dt>طرح هنوز منقضی‌نشده</dt><dd>{fa.format(summary.unexpiredPlanCount)}</dd></div>
          </dl>
          <p>شمار عضویت‌ها تعداد افراد یکتا یا مشمولان تطبیق‌یافته نیست.</p>
        </section>
      )}
      {summary && <section className="organization-portal__panel" aria-label="گزارش مصرف اعتبار">
        <div className="organization-portal__header-actions"><h2>مصرف ثبت‌شده اعتبار</h2><button className="primary-button" type="button" disabled={!usage} onClick={download}>دریافت گزارش اکسل</button></div>
        <p>مصرف خالص پس از بازگشت اعتبار است؛ این گزارش به معنای تأیید واریز یا موجودی حساب بانکی نیست.</p>
        {usage ? <dl className="seller-commerce__facts">
          <div><dt>کل اعتبار تخصیص‌یافته</dt><dd>{organizationRial(usage.allocatedRial)}</dd></div>
          <div><dt>اعتبار مصرف‌شده</dt><dd>{organizationRial(usage.consumedRial)}</dd></div>
          <div><dt>مانده اعتبار افراد</dt><dd>{organizationRial(usage.availableRial)}</dd></div>
          <div><dt>مبلغ برگشت اعتبار</dt><dd>{organizationRial(usage.refundedRial)}</dd></div>
          <div><dt>تعداد تخصیص‌ها</dt><dd>{fa.format(usage.grantCount)}</dd></div>
          <div><dt>تعداد سفارش اعتباری</dt><dd>{fa.format(usage.orderCount)}</dd></div>
        </dl>:<p role="status">گزارش کامل قابل تأیید نیست. مانده یا مصرف نامشخص را صفر نمایش نمی‌دهیم.</p>}
        <div className="organization-portal__org-grid">{scopedPlans.map(p=><article className="organization-portal__org-card" key={p.id}><h3>{p.name}</h3><dl className="seller-commerce__facts"><div><dt>اعتبار ثبت‌شده</dt><dd>{organizationRial(p.fundedRial)}</dd></div><div><dt>مانده تخصیص</dt><dd>{organizationRial(p.unallocatedRial)}</dd></div><div><dt>مصرف خالص</dt><dd>{p.usage?organizationRial(p.usage.consumedRial):unavailable}</dd></div><div><dt>مانده افراد</dt><dd>{p.usage?organizationRial(p.usage.availableRial):unavailable}</dd></div></dl></article>)}</div>
        {!scopedPlans.length&&<p>طرح اعتباری ثبت نشده است.</p>}
      </section>}
      {summary&&<OrganizationMemberUsagePanel key={selected} organizationId={selected} programs={scopedPlans}/>}
      {summary && <section className="organization-portal__panel" aria-label="تطبیق افراد ثبت‌شده"><h2>وضعیت ثبت و احراز افراد</h2>
      {selectedOrg?.enrollmentPendingCount!==undefined&&selectedOrg.enrollmentLinkedCount!==undefined&&selectedOrg.enrollmentRevokedCount!==undefined?<dl className="seller-commerce__facts"><div><dt>در انتظار احراز</dt><dd>{fa.format(selectedOrg.enrollmentPendingCount)}</dd></div><div><dt>عضویت تأییدشده</dt><dd>{fa.format(selectedOrg.enrollmentLinkedCount)}</dd></div><div><dt>عضویت لغوشده</dt><dd>{fa.format(selectedOrg.enrollmentRevokedCount)}</dd></div></dl>:<p>{unavailable}</p>}<p>فقط افرادی که از مسیر ثبت دستی یا گروهی سازمان تعریف شده‌اند در این آمار هستند.</p></section>}
      {summary&&<section className="organization-portal__panel" aria-label="روند ماهانه اعتبار"><h2>روند ماهانه اعتبار</h2><p>گزارش گردش داخلی اعتبار بر پایه زمان ثبت تراکنش‌ها، نه گردش حساب بانکی.</p>{trend===null?<p>{unavailable}</p>:trend.length===0?<p>گردش اعتباری ثبت نشده است.</p>:<div className="organization-portal__org-grid">{[...trend].reverse().map(m=><article className="organization-portal__org-card" key={m.year+"-"+m.month}><h3>{monthNames[m.month-1]} {fa.format(m.year)}</h3><dl className="seller-commerce__facts"><div><dt>منابع ثبت‌شده</dt><dd>{organizationRial(m.fundedRial)}</dd></div><div><dt>تخصیص اعتبار</dt><dd>{organizationRial(m.allocatedRial)}</dd></div><div><dt>مصرف ثبت‌شده</dt><dd>{organizationRial(m.chargedRial)}</dd></div><div><dt>بازگشت اعتبار</dt><dd>{organizationRial(m.refundedRial)}</dd></div></dl></article>)}</div>}</section>}
    </main>
  );
}

function OrganizationAuxiliary({data,view,refresh}:{data:OrganizationDashboardData;view:"finance"|"support"|"account"|"notifications";refresh:()=>void}){
 if(view==="support"||view==="notifications")return <OrganizationSupportPanel organizations={data.organizations} notifications={view==="notifications"}/>;
 const title={finance:"امور مالی سازمان",support:"پشتیبانی سازمان",account:"اطلاعات و دسترسی‌ها",notifications:"اعلان‌ها"}[view];
 const fa=new Intl.NumberFormat("fa-IR");
 return <main className="organization-portal" dir="rtl"><header className="organization-portal__header"><div><p className="seller-panel__eyebrow">پنل سازمان</p><h1>{title}</h1></div><button type="button" className="seller-commerce__refresh" onClick={refresh}>تازه‌سازی</button></header>
 {view==="finance"&&<section className="organization-portal__panel"><h2>اعتبار ثبت‌شده و مانده تخصیص</h2><p>این گزارش از برنامه‌های ثبت‌شده است؛ مانده تخصیص با مانده بانکی یا مصرف متفاوت است.</p><div className="organization-portal__org-grid">{data.programs.map(p=><article key={p.id} className="organization-portal__org-card"><h3><a href={"/organization/programs/"+encodeURIComponent(p.id)}>{p.name}</a></h3><p>{data.organizations.find(o=>o.id===p.organizationId)?.name}</p><dl className="seller-commerce__facts"><div><dt>منبع</dt><dd>{p.fundingOrigin==="HANA"?"حنا":p.fundingOrigin==="ORGANIZATION"?"سازمان":"قدیمی؛ تعیین نشده"}</dd></div><div><dt>منابع ثبت‌شده</dt><dd>{organizationRial(p.fundedRial)}</dd></div><div><dt>مانده تخصیص</dt><dd>{organizationRial(p.unallocatedRial)}</dd></div><div><dt>مصرف خالص</dt><dd>{p.usage?organizationRial(p.usage.consumedRial):"در دسترس نیست"}</dd></div><div><dt>مانده تخصیص‌یافته نزد افراد</dt><dd>{p.usage?organizationRial(p.usage.availableRial):"در دسترس نیست"}</dd></div><div><dt>برگشت اعتبار</dt><dd>{p.usage?organizationRial(p.usage.refundedRial):"در دسترس نیست"}</dd></div></dl></article>)}</div>{!data.programs.length&&<p>طرح اعتباری ثبت نشده است.</p>}</section>}
 {view==="account"&&<section className="organization-portal__panel"><h2>سازمان‌های تحت مدیریت</h2>{data.organizations.map(o=><article className="organization-portal__org-card" key={o.id}><h3>{o.name}</h3><p>نوع سازمان: {o.cooperationType==="SUPPORTIVE"?"حمایتی":o.cooperationType==="COMMERCIAL"?"تجاری":"تعیین نشده"}</p><p>مدیران فعال: {fa.format(o.managerCount)}</p></article>)}<a className="auth-card__secondary" href="/organization/roster">افراد و عضویت‌ها</a><p>تغییر سطح دسترسی سازمان توسط حنا بررسی می‌شود.</p></section>}
 </main>;
}
