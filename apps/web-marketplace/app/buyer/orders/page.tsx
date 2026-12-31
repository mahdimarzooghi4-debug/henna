import { ReviewBuyerGate } from "../../../components/review-buyer-gate";
import { canShowReviewBuyerFlow } from "../../../lib/server-buyer-panel-preview";
import { redirect } from "next/navigation";
import { canShowBuyerPanelPreview } from "../../../lib/server-buyer-panel-preview";
import { LandingFooter, LandingHeader } from "../../../components/landing-chrome";
import { FigmaBuyerOrders } from "../../../components/figma-buyer-orders";
export default async function BuyerOrdersPreviewPage({ searchParams }: {
  searchParams: Promise<{ mode?: string | string[] }>;
}) {
  if (!await canShowBuyerPanelPreview((await searchParams).mode)) redirect("/orders");
  return <><LandingHeader/><ReviewBuyerGate enabled={await canShowReviewBuyerFlow()} returnTo="/buyer/orders?mode=preview"><FigmaBuyerOrders review={await canShowReviewBuyerFlow()}/></ReviewBuyerGate><LandingFooter accountPage/></>;}