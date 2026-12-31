import type { Metadata } from "next";
import HennaHomepage from "../components/henna-homepage";

export const metadata: Metadata = {
  title: "حنا(حمایت های نوآورانه اجتماعی)",
  description: "بازارگاه حنا؛ خرید روزانه از فروشگاه‌های محلی و مشارکت در توسعه اجتماعی.",
};

// The homepage's markup must not outlive a subsequent deploy for a year in a shared cache.
export const revalidate = 60;

export default function HomePage() {
  return <HennaHomepage />;
}
