"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { FormField } from "../../../components/form-field";
import { normalizeDigits, toPersianDigits } from "../../../lib/normalize-digits";
import { RegistrationProgress } from "./registration-progress";

// Entirely local UI fixture, only shipped by the server-gated owner review page.
// Never calls OTP, session, identity, registration, or other real APIs.
export function RegistrationPreview() {
  const [entry, setEntry] = useState<"phone" | "code" | "form">("phone");
  const [otp, setOtp] = useState("");
  const [error, setError] = useState("");
  const [stage, setStage] = useState(1);
  const [kind, setKind] = useState<"NATURAL" | "LEGAL">("NATURAL");
  const [confirm, setConfirm] = useState(false);
  const [values, setValues] = useState<Record<string, string>>({
    givenName: "کاربر", familyName: "نمونه", storeName: "فروشگاه نمونه",
    province: "تهران", city: "تهران", address: "خیابان نمونه، پلاک ۱۲",
    postalCode: "0000000000", nationalCode: "0000000000",
    legalName: "شرکت نمونه", legalNationalId: "00000000000",
    legalRegistrationNumber: "", legalEconomicCode: "",
    representative: "کاربر نمونه", businessName: "فروشگاه نمونه",
    category: "سوپرمارکت", businessDescription: "عرضه محصولات روزمره",
    businessPhone: "02100000000", offeringType: "کالا",
    activityProvince: "تهران", activityCity: "تهران",
    activityAddress: "خیابان نمونه، پلاک ۱۲", hours: "۹ تا ۲۰",
    area: "محله نمونه", contact: "کاربر نمونه", role: "",
    backupPhone: "", website: "", email: "", responseHours: "۹ تا ۲۰",
  });
  const [delivery, setDelivery] = useState(true);
  const [pickup, setPickup] = useState(true);
  const phone = "09000000000";
  const steps = ["شروع ثبت‌نام", "نوع متقاضی", "احراز هویت", "اطلاعات کسب‌وکار", "محدوده فعالیت", "اطلاعات تکمیلی", "بازبینی و ثبت", "وضعیت درخواست"];

  function field(key: string, label: string, options: { digits?: boolean; length?: number; optional?: boolean; type?: string } = {}): ReactNode {
    return <FormField key={key} id={`preview-seller-${key}`} label={label}
      required={!options.optional} maxLength={options.length ?? 120}
      type={options.type ?? "text"} inputMode={options.digits ? "numeric" : undefined}
      autoComplete="off"
      value={options.digits ? toPersianDigits(values[key] ?? "") : (values[key] ?? "")}
      onChange={(event) => setValues(old => ({ ...old, [key]: options.digits ? normalizeDigits(event.target.value).replace(/\D/g, "") : event.target.value }))} />;
  }
  function next(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (stage === 1 && !/^\d{10}$/.test(values.postalCode)) { setError("کدپستی باید دقیقاً ۱۰ رقم باشد."); return; }
    if (stage === 3 && (kind === "NATURAL" ? !/^\d{10}$/.test(values.nationalCode) : !/^\d{11}$/.test(values.legalNationalId))) { setError("شناسه نمونه را با تعداد رقم مشخص وارد کنید."); return; }
    if (stage === 5 && !pickup && !delivery) { setError("حداقل یک روش تحویل انتخاب کنید."); return; }
    if (stage === 7 && !confirm) { setError("برای ثبت نمایشی، صحت اطلاعات نمونه را تأیید کنید."); return; }
    setError("");
    setStage(old => Math.min(8, old + 1));
  }

  return <>
    <p className="seller-registration-preview-banner" role="status">
      نسخه نمایشی ثبت‌نام فروشگاه — فقط اطلاعات نمونه؛ پیامک، احراز هویت و درخواست واقعی ثبت نمی‌شود.
    </p>
    {entry !== "form" ? <section className="surface-card seller-card seller-registration-preview seller-registration-entry" aria-labelledby="seller-preview-entry-heading">
      <h2 id="seller-preview-entry-heading">ورود برای ثبت‌نام فروشگاه</h2>
      <form onSubmit={event => {
        event.preventDefault();
        if (entry === "phone") { setEntry("code"); setError(""); }
        else if (otp === "123456") { setEntry("form"); setError(""); }
        else setError("کد آزمایشی ۱۲۳۴۵۶ را وارد کنید.");
      }}>
        <FormField id="preview-seller-phone" label="شماره موبایل نمونه" value={toPersianDigits(phone)} readOnly />
        {entry === "code" && <>
          <p>پیامکی ارسال نشده است؛ کد آزمایشی ۱۲۳۴۵۶ را وارد کنید.</p>
          <FormField id="preview-seller-otp" label="کد تأیید نمونه" autoComplete="off" required inputMode="numeric" maxLength={6}
            value={toPersianDigits(otp)} onChange={e => setOtp(normalizeDigits(e.target.value).replace(/\D/g, ""))} />
        </>}
        {error && <p role="alert" className="form-status form-status--error">{error}</p>}
        <button className="primary-button" type="submit">{entry === "phone" ? "دریافت کد تأیید (نمونه)" : "ورود و ادامه"}</button>
      </form>
    </section> : <>
      <RegistrationProgress currentStage={stage} />
      <section className="surface-card seller-card seller-registration-preview" aria-labelledby="seller-preview-heading">
        <h2 id="seller-preview-heading">{steps[stage - 1]}</h2>
        <form onSubmit={next}>
          <div className="seller-fields">
            {stage === 1 && <>
              {field("storeName", "نام فروشگاه")}
              {field("givenName", "نام")}{field("familyName", "نام خانوادگی")}
              <FormField id="preview-verified-phone" label="شماره موبایل تأییدشده نمونه" value={toPersianDigits(phone)} readOnly />
              {field("province", "استان")}{field("city", "شهر")}
              {field("address", "نشانی کامل (شهر، روستا یا محله)", { length: 500 })}
              {field("postalCode", "کدپستی ۱۰ رقمی", { digits: true, length: 10 })}
            </>}
            {stage === 2 && <div className="seller-applicant-type__options">
              <button type="button" aria-pressed={kind === "NATURAL"} className={`seller-applicant-type__option ${kind === "NATURAL" ? "seller-applicant-type__option--selected" : ""}`} onClick={() => setKind("NATURAL")}>شخص حقیقی</button>
              <button type="button" aria-pressed={kind === "LEGAL"} className={`seller-applicant-type__option ${kind === "LEGAL" ? "seller-applicant-type__option--selected" : ""}`} onClick={() => setKind("LEGAL")}>شخص حقوقی</button>
            </div>}
            {stage === 3 && (kind === "NATURAL" ? <>
              {field("nationalCode", "کد ملی نمونه", { digits: true, length: 10 })}
            </> : <>
              {field("legalName", "نام شخصیت حقوقی / سازمان")}
              {field("legalNationalId", "شناسه ملی ۱۱ رقمی نمونه", { digits: true, length: 11 })}
              {field("legalRegistrationNumber", "شماره ثبت (اختیاری)", { digits: true, optional: true })}
              {field("legalEconomicCode", "کد اقتصادی (اختیاری)", { digits: true, optional: true })}
              {field("representative", "نام نماینده")}
              <FormField id="preview-representative-phone" label="شماره نماینده نمونه" value={toPersianDigits(phone)} readOnly />
            </>)}
            {stage === 4 && <>
              {field("businessName", "نام فروشگاه / کسب‌وکار")}
              {field("category", "دسته‌بندی")}
              {field("businessDescription", "توضیح کسب‌وکار", { length: 500 })}
              {field("businessPhone", "شماره تماس کسب‌وکار", { digits: true, length: 11 })}
              <label className="field"><span className="field__label">نوع ارائه / محصول اصلی</span>
                <select className="field__input" value={values.offeringType} onChange={e => setValues(old => ({ ...old, offeringType: e.target.value }))}>
                  <option>کالا</option><option>خدمت</option><option>کالا و خدمت</option>
                </select>
              </label>
            </>}
            {stage === 5 && <>
              {field("activityProvince", "استان محل فعالیت")}{field("activityCity", "شهر محل فعالیت")}
              {field("activityAddress", "نشانی محل فعالیت", { length: 500 })}
              <p className="form-status">موقعیت روی نقشه در این نسخه نمایشی ثبت نمی‌شود.</p>
              {field("hours", "ساعات فعالیت")}
              <fieldset><legend>روش ارائه / تحویل</legend>
                <label><input type="checkbox" checked={delivery} onChange={e => setDelivery(e.target.checked)} /> ارسال توسط فروشنده</label>
                <label><input type="checkbox" checked={pickup} onChange={e => setPickup(e.target.checked)} /> تحویل حضوری</label>
              </fieldset>
              {field("area", "محدوده ارائه خدمت")}
            </>}
            {stage === 6 && <>
              {field("contact", "نام رابط یا مسئول ثبت‌نام")}
              {field("role", "سمت در کسب‌وکار (اختیاری)", { optional: true })}
              {field("backupPhone", "تلفن همراه پشتیبان (اختیاری)", { digits: true, length: 11, optional: true })}
              {field("website", "وب‌سایت / شبکه اجتماعی (اختیاری)", { optional: true })}
              {field("email", "ایمیل (اختیاری)", { type: "email", optional: true })}
              {field("responseHours", "ساعات پاسخگویی")}
            </>}
            {stage === 7 && <div className="seller-review__card">
              <h3>بازبینی اطلاعات نمونه</h3>
              <p>{values.givenName} {values.familyName} — {kind === "NATURAL" ? "شخص حقیقی" : "شخص حقوقی"}</p>
              <p>{values.businessName}، {values.category}</p>
              <p>{values.province}، {values.city}، {values.address}</p>
              <p>کدپستی: <bdi>{toPersianDigits(values.postalCode)}</bdi></p>
              <label><input type="checkbox" checked={confirm} onChange={e => setConfirm(e.target.checked)} /> صحت اطلاعات نمونه را تأیید می‌کنم.</label>
            </div>}
            {stage === 8 && <div className="seller-review__card" role="status">
              <h3>درخواست نمونه ثبت شد</h3>
              <p>این صرفاً نمایش وضعیت است؛ هیچ درخواست واقعی برای فروشندگی ارسال نشده و هیچ حسابی فعال نشده است.</p>
              <Link className="primary-button" href="/seller?mode=preview">مشاهده پنل نمونه فروشنده</Link>
            </div>}
          </div>
          {error && <p role="alert" className="form-status form-status--error">{error}</p>}
          {stage < 8 && <button className="primary-button" type="submit">{stage === 7 ? "ثبت نهایی نمونه" : "ذخیره و ادامه (نمونه)"}</button>}
          {stage > 1 && <button type="button" className="auth-card__secondary" onClick={() => { setStage(old => old - 1); setError(""); }}>بازگشت و ویرایش</button>}
        </form>
      </section>
    </>}
  </>;
}
