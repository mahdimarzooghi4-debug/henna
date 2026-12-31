import { ReviewBuyerGate } from "../../../components/review-buyer-gate";
import { canShowReviewBuyerFlow } from "../../../lib/server-buyer-panel-preview";
import { MarketplaceChrome } from "../../../components/marketplace-chrome";
import { FigmaCheckoutPreview } from "../../../components/figma-checkout-preview";

export default async function BuyerCheckoutPreviewPage() {
  return <><MarketplaceChrome basket /><ReviewBuyerGate enabled={await canShowReviewBuyerFlow()} returnTo="/buyer/checkout?mode=preview"><FigmaCheckoutPreview review={await canShowReviewBuyerFlow()}/></ReviewBuyerGate><MarketplaceChrome basket footerOnly /></>;
}
