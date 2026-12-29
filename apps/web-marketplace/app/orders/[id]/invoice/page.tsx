import {BuyerPurchaseInvoice} from "../../../../components/buyer-purchase-invoice";
export default async function InvoicePage({params}:{params:Promise<{id:string}>}){
 const {id}=await params;
 return <BuyerPurchaseInvoice key={id} orderId={id}/>;
}
