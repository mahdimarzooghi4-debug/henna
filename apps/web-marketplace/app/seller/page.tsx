import type { Metadata } from "next";
import { canShowReviewBuyerFlow } from "../../lib/server-buyer-panel-preview";
import { SellerDashboardView } from "./dashboard-view";

export const metadata: Metadata = {
  title: "پنل فروشنده حنا",
  description: "پیشخوان مدیریت کسب‌وکار فعال‌شده در حنا",
};

export default async function SellerPanelPage() {
  return <SellerDashboardView review={await canShowReviewBuyerFlow()} />;
}
