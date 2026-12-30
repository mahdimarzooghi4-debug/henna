import {BuyerPurchaseInvoice} from "../../../../../components/buyer-purchase-invoice";
export default async function SellerInvoicePage({params}:{params:Promise<{id:string}>}){
 const {id}=await params;
 return <BuyerPurchaseInvoice key={id} orderId={id} seller/>;
}
