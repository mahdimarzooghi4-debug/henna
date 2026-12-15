import { canShowBuyerPanelPreview } from "../../../lib/server-buyer-panel-preview";
import { LandingHeader, LandingFooter } from "../../../components/landing-chrome";
import { BuyerAccountUnavailable } from "../../../components/buyer-account-unavailable";
export default async function Page({ searchParams }: {
  searchParams: Promise<{ mode?: string | string[] }>;
}) {
  const preview = await canShowBuyerPanelPreview((await searchParams).mode);
  return <><LandingHeader/><BuyerAccountUnavailable kind="settings" preview={preview}/><LandingFooter accountPage/></>;
}
