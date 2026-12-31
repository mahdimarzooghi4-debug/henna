import { ReviewBuyerGate } from "../../../components/review-buyer-gate";
import { canShowReviewBuyerFlow } from "../../../lib/server-buyer-panel-preview";
import { LandingFooter, LandingHeader } from "../../../components/landing-chrome";
import { FigmaOrderSuccess } from "../../../components/figma-order-success";
export default async function BuyerSuccessPreviewPage() { return <><LandingHeader /><ReviewBuyerGate enabled={await canShowReviewBuyerFlow()} returnTo="/buyer/success?mode=preview"><FigmaOrderSuccess/></ReviewBuyerGate><LandingFooter /></>; }