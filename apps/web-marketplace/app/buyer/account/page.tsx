import { redirect } from "next/navigation";
import { canShowBuyerPanelPreview } from "../../../lib/server-buyer-panel-preview";
import { LandingFooter, LandingHeader } from "../../../components/landing-chrome";
import { FigmaBuyerAccount } from "../../../components/figma-buyer-account";
export default async function BuyerAccountPreviewPage({ searchParams }: {
  searchParams: Promise<{ mode?: string | string[] }>;
}) {
  if (!await canShowBuyerPanelPreview((await searchParams).mode)) redirect("/account");
  return <><LandingHeader/><FigmaBuyerAccount/><LandingFooter accountPage/></>;}