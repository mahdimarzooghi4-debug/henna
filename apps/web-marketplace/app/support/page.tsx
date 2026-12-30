import Link from "next/link";
import type { Metadata } from "next";
import { SupportCommerceView } from "./support-view";

export const metadata: Metadata = {
  title: "پنل پشتیبانی حنا",
  description: "بررسی انسانی گزارش آسیب، کسری و مرجوعی در حنا",
};

export default function SupportPage() {
  return <><div dir="rtl" style={{padding:"12px 24px"}}><Link href="/support/organizations" className="auth-card__secondary">درخواست‌های سازمان‌ها</Link></div><SupportCommerceView /></>;
}
