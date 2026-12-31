import { ReviewBuyerGate } from "../../../components/review-buyer-gate";
import { canShowReviewBuyerFlow } from "../../../lib/server-buyer-panel-preview";
import { MarketplaceChrome } from "../../../components/marketplace-chrome";
import { FigmaBasketReviewPreview } from "../../../components/figma-basket-review-preview";

export default async function BuyerBasketReviewPreviewPage() {
  return <><MarketplaceChrome basket /><ReviewBuyerGate enabled={await canShowReviewBuyerFlow()} returnTo="/buyer/review?mode=preview"><FigmaBasketReviewPreview/></ReviewBuyerGate><MarketplaceChrome basket footerOnly /></>;
}
