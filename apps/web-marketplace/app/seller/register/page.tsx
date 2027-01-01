import type { Metadata } from "next";
import { SiteHeader } from "../../../components/site-header";
import { RegistrationForm } from "./registration-form";
import { RegistrationPreview } from "./registration-preview";
import { canShowReviewBuyerFlow } from "../../../lib/server-buyer-panel-preview";

export const metadata: Metadata = {
  title: "ثبت‌نام فروشگاه در حنا",
  description: "اطلاعات اولیه فروشگاه برای ثبت‌نام در حنا",
};

export default async function SellerRegistrationPage() {
  const review = await canShowReviewBuyerFlow();
  return (
    <>
      <SiteHeader backHref="/" backLabel="صفحه اصلی" minimal />
      <main>
        <div className="page-intro page-intro--seller">
          <h1>ثبت‌نام فروشگاه در حنا</h1>
          <p>فروشگاه شما بعد از بررسی و تأیید می‌تواند در شبکه فروشندگان حنا فعال شود.</p>
        </div>
        {review ? <RegistrationPreview /> : <RegistrationForm />}
      </main>
    </>
  );
}
