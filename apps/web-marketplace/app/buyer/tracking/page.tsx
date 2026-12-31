import { ReviewBuyerGate } from "../../../components/review-buyer-gate";
import { canShowReviewBuyerFlow } from "../../../lib/server-buyer-panel-preview";
import { redirect } from "next/navigation";
import { canShowBuyerPanelPreview } from "../../../lib/server-buyer-panel-preview";
import { MarketplaceChrome } from "../../../components/marketplace-chrome";
import { FigmaOrderTracking } from "../../../components/figma-order-tracking";

export default async function BuyerTrackingPreviewPage({ searchParams }: {
  searchParams: Promise<{ mode?: string | string[] }>;
}) {
  if (!await canShowBuyerPanelPreview((await searchParams).mode)) redirect("/orders");
  
  return <><MarketplaceChrome basket /><ReviewBuyerGate enabled={await canShowReviewBuyerFlow()} returnTo="/buyer/tracking?mode=preview"><FigmaOrderTracking/></ReviewBuyerGate><MarketplaceChrome basket footerOnly /></>;
}
