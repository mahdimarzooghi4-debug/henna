import { canShowBuyerPanelPreview } from "../../../lib/server-buyer-panel-preview";
import { BuyerAccountUnavailable } from "../../../components/buyer-account-unavailable";
import { LandingFooter, LandingHeader } from "../../../components/landing-chrome";
import { FigmaBuyerProfile } from "../../../components/figma-buyer-profile";
export default async function BuyerProfilePage({ searchParams }: {
  searchParams: Promise<{ mode?: string | string[] }>;
}) {
  const preview = await canShowBuyerPanelPreview((await searchParams).mode);
  return <><LandingHeader/>{preview ? <FigmaBuyerProfile/> : <BuyerAccountUnavailable kind="profile"/>}<LandingFooter accountPage/></>;
}