import { LandingHeader,LandingFooter } from "../../../components/landing-chrome";
import { BuyerOrders } from "../../../components/buyer-orders";
export default async function OrderPage({ params }: { params: Promise<{ id: string }> }) {
 const {id}=await params;
 return <><LandingHeader/><BuyerOrders id={id} key={id.toLowerCase()}/><LandingFooter/></>;
}
