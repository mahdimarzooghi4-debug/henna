import {LandingHeader,LandingFooter} from "../../../../components/landing-chrome";
import {BuyerIssuePanel} from "../../../../components/buyer-issue-panel";
export default async function Page({params}:{params:Promise<{id:string}>}){const {id}=await params;return <><LandingHeader/><BuyerIssuePanel orderId={id} key={id}/><LandingFooter/></>;}
