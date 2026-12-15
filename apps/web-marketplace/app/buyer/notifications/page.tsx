import { redirect } from "next/navigation";
import { canShowBuyerPanelPreview } from "../../../lib/server-buyer-panel-preview";
import { LandingFooter, LandingHeader } from "../../../components/landing-chrome";
import { FigmaBuyerNotifications } from "../../../components/figma-buyer-notifications";
export default async function BuyerNotificationsPreviewPage({ searchParams }: {
  searchParams: Promise<{ mode?: string | string[] }>;
}) {
  if (!await canShowBuyerPanelPreview((await searchParams).mode)) redirect("/account#notifications");
  return <><LandingHeader/><FigmaBuyerNotifications/><LandingFooter/></>;}