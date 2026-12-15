import { redirect } from "next/navigation";
import { canShowBuyerPanelPreview } from "../../../lib/server-buyer-panel-preview";
import { MarketplaceChrome } from "../../../components/marketplace-chrome";
import { FigmaOrderTracking } from "../../../components/figma-order-tracking";

export default async function BuyerTrackingPreviewPage({ searchParams }: {
  searchParams: Promise<{ mode?: string | string[] }>;
}) {
  if (!await canShowBuyerPanelPreview((await searchParams).mode)) redirect("/orders");
  
  return <><MarketplaceChrome basket /><FigmaOrderTracking /><MarketplaceChrome basket footerOnly /></>;
}
