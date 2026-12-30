import { redirect } from "next/navigation";
import { canShowBuyerPanelPreview } from "../../../lib/server-buyer-panel-preview";
import { LandingFooter, LandingHeader } from "../../../components/landing-chrome";
import { FigmaBuyerOrders } from "../../../components/figma-buyer-orders";
export default async function BuyerOrdersPreviewPage({ searchParams }: {
  searchParams: Promise<{ mode?: string | string[] }>;
}) {
  if (!await canShowBuyerPanelPreview((await searchParams).mode)) redirect("/orders");
  return <><LandingHeader/><FigmaBuyerOrders/><LandingFooter accountPage/></>;}