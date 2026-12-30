import { redirect } from "next/navigation";
import { canShowBuyerPanelPreview } from "../../../lib/server-buyer-panel-preview";
import { LandingFooter, LandingHeader } from "../../../components/landing-chrome";
import { FigmaBuyerServices } from "../../../components/figma-buyer-services";
export const metadata={title:"پشتیبانی حنا"};
export default async function SupportPage({ searchParams }: {
  searchParams: Promise<{ mode?: string | string[] }>;
}) {
  if (!await canShowBuyerPanelPreview((await searchParams).mode)) redirect("/account");
  return <><LandingHeader/><FigmaBuyerServices kind="support"/><LandingFooter accountPage/></>;}