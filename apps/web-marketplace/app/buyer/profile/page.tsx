import { ReviewBuyerGate } from "../../../components/review-buyer-gate";
import { canShowReviewBuyerFlow } from "../../../lib/server-buyer-panel-preview";
import { canShowBuyerPanelPreview } from "../../../lib/server-buyer-panel-preview";
import { BuyerProfileScreen } from "../../../components/buyer-profile";
import { LandingFooter, LandingHeader } from "../../../components/landing-chrome";
import { FigmaBuyerProfile } from "../../../components/figma-buyer-profile";
export default async function BuyerProfilePage({ searchParams }: {
  searchParams: Promise<{ mode?: string | string[] }>;
}) {
  const preview = await canShowBuyerPanelPreview((await searchParams).mode);
  return <><LandingHeader/>{preview ? <ReviewBuyerGate enabled={await canShowReviewBuyerFlow()} returnTo="/buyer/profile?mode=preview"><FigmaBuyerProfile/></ReviewBuyerGate> : <BuyerProfileScreen/>}<LandingFooter accountPage/></>;
}