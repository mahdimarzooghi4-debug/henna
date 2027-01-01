const labels = [
  "شروع ثبت‌نام", "نوع متقاضی", "احراز هویت", "اطلاعات کسب‌وکار",
  "محدوده فعالیت", "اطلاعات تکمیلی", "بازبینی و ثبت", "وضعیت درخواست",
] as const;
const numbers = ["۱", "۲", "۳", "۴", "۵", "۶", "۷", "۸"] as const;

export function RegistrationProgress({ currentStage }: { currentStage: number }) {
  return (
    <nav className="seller-registration-progress" dir="rtl" aria-label="مراحل ثبت‌نام فروشگاه">
      <ol>
        {labels.map((label, index) => {
          const step = index + 1;
          const state = step < currentStage ? "complete" : step === currentStage ? "current" : "pending";
          return (
            <li key={label} className={`seller-registration-progress__step seller-registration-progress__step--${state}`}
              aria-current={state === "current" ? "step" : undefined}>
              <span className="seller-registration-progress__marker" aria-hidden="true">
                {state === "complete" ? "✓" : numbers[index]}
              </span>
              <span className="seller-registration-progress__label">
                {label}
                <span className="seller-registration-progress__sr">
                  {state === "complete" ? "، تکمیل شده" : state === "current" ? "، مرحله فعلی" : "، در انتظار"}
                </span>
              </span>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
