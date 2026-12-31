import { ReviewBuyerGate } from "../../../components/review-buyer-gate";
import { canShowReviewBuyerFlow } from "../../../lib/server-buyer-panel-preview";
import { MarketplaceChrome } from "../../../components/marketplace-chrome";
import { FigmaSellerComparisonPreview } from "../../../components/figma-seller-comparison-preview";

export default async function BuyerComparePreviewPage() {
  return <><MarketplaceChrome basket /><ReviewBuyerGate enabled={await canShowReviewBuyerFlow()} returnTo="/buyer/compare?mode=preview"><FigmaSellerComparisonPreview/></ReviewBuyerGate><MarketplaceChrome basket footerOnly /></>;
}
