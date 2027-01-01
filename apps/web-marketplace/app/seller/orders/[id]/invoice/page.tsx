import Link from "next/link";
import {BuyerPurchaseInvoice} from "../../../../../components/buyer-purchase-invoice";
import {canShowReviewBuyerFlow} from "../../../../../lib/server-buyer-panel-preview";
import {purchaseInvoiceHtml} from "../../../../../../../packages/buyer-commerce/purchase-invoice";
import {reviewInvoice,reviewOrderId} from "../../../review-seller-data";
import {notFound} from "next/navigation";
export default async function SellerInvoicePage({params}:{params:Promise<{id:string}>}){
 const {id}=await params;
 if(await canShowReviewBuyerFlow()){
  if(id!==reviewOrderId)notFound();
  return <main dir="rtl" style={{maxWidth:940,margin:"24px auto",padding:16}} data-testid="review-seller-invoice"><Link className="commerce-button commerce-button--secondary" href="/seller?mode=preview#seller-orders">بازگشت به سفارش‌ها</Link><h1>فاکتور نمونه آزمایشی — فاقد اعتبار مالی</h1><p>این سند برای بررسی ظاهر است و سفارش یا پرداخت واقعی نیست.</p><iframe title="فاکتور نمونه حنا" sandbox="" srcDoc={purchaseInvoiceHtml(reviewInvoice)} style={{width:"100%",minHeight:850,border:"1px solid #e4d9ce",borderRadius:12,background:"#fff"}}/></main>;
 }
 return <BuyerPurchaseInvoice key={id} orderId={id} seller/>;
}
