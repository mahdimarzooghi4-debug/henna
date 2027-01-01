/** Isolated review fixtures. None are backed by a real account, API, order or payment. */
import type {StaffReport, StaffSettlement} from "../../lib/staff-commerce";
import type {PurchaseInvoiceRead} from "../../../../packages/buyer-commerce/purchase-invoice";
export const reviewOrderId="11111111-1111-4111-8111-111111111111";
export const reviewInvoice:PurchaseInvoiceRead={
 orderId:reviewOrderId,invoiceId:"22222222-2222-4222-8222-222222222222",trackingCode:"123456789012",number:1000,
 issuedAtUtc:"2026-12-01T08:00:00Z",buyerName:"خریدار نمونه",sellerName:"فروشگاه نمونه حنا",purchaseType:"PERSONAL",
 issuer:{legalName:"حنا — فاکتور نمونه آزمایشی؛ فاقد اعتبار مالی",stampPngBase64:null},
 seller:{applicantType:"NATURAL",name:"فروشنده نمونه",storeName:"فروشگاه نمونه حنا",legalNationalId:null,registrationNumber:null,economicCode:null,address:"نشانی نمونه",postalCode:null,businessPhone:null},
 buyerAddress:"نشانی نمونه خریدار",company:null,items:[{productName:"ماست همزده نمونه",quantity:2,unitPriceRial:485000},{productName:"پنیر سفید نمونه",quantity:1,unitPriceRial:650000}],
 totalRial:1620000,cashPaidRial:1620000,creditPaidRial:0,state:"ISSUED",taxRegistrationState:"NOT_RECORDED"
};
export const reviewSellerReport:StaffReport={
 orders:3,paid:1,preparing:1,readyForPickup:0,collected:1,cancelled:0,grossRial:4860000,openIncidents:1,incidentRefundRial:0,
 preparedSettlements:1,settlementGrossRial:1620000,settlementRefundRial:0,settlementPenaltyRial:0,settlementFeeRial:100000,settlementNetRial:1520000,financeReviewRequired:0
};
export const reviewSettlement:StaffSettlement={
 id:"33333333-3333-4333-8333-333333333333",orderId:reviewOrderId,grossRial:1620000,refundRial:0,penaltyRial:0,fixedFeeRial:100000,
 feeVersion:"نمونه",netRial:1520000,state:"READY_FOR_BANK_TRANSFER",createdAtUtc:reviewInvoice.issuedAtUtc
};
