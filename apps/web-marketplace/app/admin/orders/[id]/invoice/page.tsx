import {AdminAccess} from "../../../../../components/admin-shell";
import {BuyerPurchaseInvoice} from "../../../../../components/buyer-purchase-invoice";
export default async function Page({params}:{params:Promise<{id:string}>}){const {id}=await params;return <AdminAccess roles={["admin","operations","finance"]}><BuyerPurchaseInvoice key={id} orderId={id} admin/></AdminAccess>}
