import {redirect} from "next/navigation";
import {canShowReviewBuyerFlow} from "../../../lib/server-buyer-panel-preview";
import {LandingHeader,LandingFooter} from "../../../components/landing-chrome";
import {ReviewBuyerGate} from "../../../components/review-buyer-gate";
import {ReviewBuyerInvoice} from "../../../components/review-buyer-invoice";
export default async function Page(){if(!await canShowReviewBuyerFlow())redirect("/orders");return <><LandingHeader/><ReviewBuyerGate enabled returnTo="/buyer/invoice?mode=preview"><ReviewBuyerInvoice/></ReviewBuyerGate><LandingFooter accountPage/></>}