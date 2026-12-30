import {AdminAccess} from "../../../../../components/admin-shell";
import {AdminOrderDetailView} from "../../../../../components/admin-order-detail";
export default async function Page({params}:{params:Promise<{id:string}>}){const {id}=await params;return <AdminAccess roles={["admin","operations"]}><AdminOrderDetailView orderId={id} logistics/></AdminAccess>}
