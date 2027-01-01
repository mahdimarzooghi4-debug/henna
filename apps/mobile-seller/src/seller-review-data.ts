/** Isolated review fixtures. None are backed by a real account, API, order or payment. */
import type {StaffReport, StaffSettlement} from "../../web-marketplace/lib/staff-commerce";
import type {PurchaseInvoiceRead} from "../../../packages/buyer-commerce/purchase-invoice.ts";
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

/** Local data for the same approved panel components, explicitly passed only by the review page.
 * No HTTP/session/storage transport, no mutation, no real identifiers.
 */
import type { StaffOrder, StaffIncident, StaffOffer, StaffServiceListing, StaffNotification, StaffTicket } from "../../web-marketplace/lib/staff-commerce";
import type { BuyerProduct } from "../../web-marketplace/lib/buyer-catalog";
import type { SellerPreflight } from "../../web-marketplace/lib/seller-draft-preflight";
import type { StaffMonoPackagingProfile } from "../../web-marketplace/lib/mono-packaging-contract";
export const reviewSellerActor="60000000-0000-4000-8000-000000000001";
const category="60000000-0000-4000-8000-000000000002";
const yogurt="60000000-0000-4000-8000-000000000003",cheese="60000000-0000-4000-8000-000000000004",service="60000000-0000-4000-8000-000000000005";
const date=reviewInvoice.issuedAtUtc;
const products:BuyerProduct[]=[
 {id:yogurt,categoryId:category,name:"ماست همزده نمونه",kind:"GOOD",description:"۹۰۰ گرم"},
 {id:cheese,categoryId:category,name:"پنیر سفید نمونه",kind:"GOOD",description:"۴۰۰ گرم"},
 {id:service,categoryId:category,name:"خدمت بسته‌بندی نمونه",kind:"SERVICE",description:"آزمایشی"}
];
export const reviewCatalogProduct=(id:string)=>products.find(p=>p.id===id)??null;
export const reviewCatalogImage=(id:string)=>id===yogurt?"/landing/optimized/catalog-product-2-6e06d729354e.webp":id===cheese?"/landing/optimized/catalog-product-1-dd5bdf8945f7.webp":null;
export const reviewCatalogSearch=(term:string,page:number)=>{const hits=products.filter(p=>p.name.includes(term)||p.description?.includes(term));return {items:page===1?hits:[],page,pageSize:20,total:hits.length};};
export const reviewOffers:StaffOffer[]=[
 {id:"60000000-0000-4000-8000-000000000006",productId:yogurt,categoryId:category,priceRial:485000,stock:12,version:1,published:true},
 {id:"60000000-0000-4000-8000-000000000007",productId:cheese,categoryId:category,priceRial:650000,stock:8,version:1,published:true},
];
const orders:StaffOrder[]=[{id:reviewOrderId,trackingCode:reviewInvoice.trackingCode,invoiceNumber:reviewInvoice.number,state:"PAID",refundState:"NONE",fulfillmentMode:"PICKUP",version:1,totalRial:reviewInvoice.totalRial,createdAtUtc:date,items:reviewInvoice.items.map((p,i)=>({productId:i?cheese:yogurt,productName:p.productName,quantity:p.quantity,unitPriceRial:p.unitPriceRial,refundedQuantity:0}))}];
const incidents:StaffIncident[]=[{id:"60000000-0000-4000-8000-000000000008",orderId:reviewOrderId,orderItemId:"60000000-0000-4000-8000-000000000009",type:"DAMAGED_ITEM",quantity:1,evidenceId:"60000000-0000-4000-8000-000000000010",state:"AWAITING_RETURN",reportedAtUtc:date,approvedAtUtc:date,returnDueAtUtc:date,firstContactAtUtc:null,doorVisitAtUtc:null,collectedAtUtc:null,penaltyApplied:false,refundRial:485000}];
const services:StaffServiceListing[]=[{id:"60000000-0000-4000-8000-000000000011",productId:service,categoryId:category,priceRial:100000,availabilityNote:"شنبه تا پنجشنبه",version:1,published:true}];
const notifications:StaffNotification[]=[{id:"60000000-0000-4000-8000-000000000012",code:"SELLER_ORDER_STATE",resourceId:reviewOrderId,createdAtUtc:date,read:false}];
const tickets:StaffTicket[]=[{id:"60000000-0000-4000-8000-000000000013",subject:"پیگیری ثبت کالا (نمونه)",message:"درخواست بررسی نمونه",state:"ANSWERED",createdAtUtc:date,reply:"پاسخ آزمایشی پشتیبانی"}];
export const reviewPackaging:StaffMonoPackagingProfile={id:"60000000-0000-4000-8000-000000000014",productId:yogurt,version:1,updatedAtUtc:date,shipmentModel:"BAG_BASED",bagCount:1,loadClass:"S",estimatedWeightKg:null,estimatedVolumeM3:null,packageCount:null,fragile:false,liquid:false,keepUpright:true,temperatureClass:"CHILLED"};
export const reviewProfile:Extract<SellerPreflight,{status:"submitted"}>={
 status:"submitted",revision:6,completedStep:6,fields:{storeName:"فروشگاه نمونه حنا",ownerName:"مدیر نمونه",phone:"۰۹۰۰۰۰۰۰۰۰۰",city:"تهران",address:"نشانی آزمایشی",postalCode:"۰۰۰۰۰۰۰۰۰۰"},
 applicantType:"NATURAL",identityStatus:"RECORDED",nationalCodeMasked:null,legalNationalId:null,legalName:null,legalRegistrationNumber:null,legalEconomicCode:null,legalRepresentativeName:null,legalRepresentativePhone:null,businessCategoryId:category,businessCategoryName:"مواد غذایی",businessName:"کسب‌وکار نمونه حنا",businessDescription:"نمونه آزمایشی",businessPhone:"۰۲۱۰۰۰۰۰۰۰۰",offeringType:"BOTH",activityProvinceId:category,activityProvinceName:"تهران",activityCityId:category,activityCityName:"تهران",activityAddress:"نشانی آزمایشی",activityLatitude:null,activityLongitude:null,activityHours:"۹ تا ۲۰",sellerDelivery:false,pickup:true,serviceArea:"محله نمونه",registrationContactName:"مدیر نمونه",registrationContactRole:"مدیر فروشگاه",backupPhone:null,websiteOrSocial:null,businessEmail:null,responseHours:"۹ تا ۲۰",documentsRequired:false,submittedAtUtc:date,trackingCode:"نمونه آزمایشی"
};
const amounts={grossRial:reviewSettlement.grossRial,refundRial:reviewSettlement.refundRial,penaltyRial:reviewSettlement.penaltyRial,fixedFeeRial:reviewSettlement.fixedFeeRial,netRial:reviewSettlement.netRial};
const payouts=[{...amounts,id:"60000000-0000-4000-8000-000000000015",cycleId:"60000000-0000-4000-8000-000000000016",sellerId:reviewSellerActor,businessDate:"2026-12-01",cutoffUtc:date,preparedAtUtc:date,state:"AWAITING_VERIFIED_BANK_DESTINATION",lines:[{...amounts,settlementId:reviewSettlement.id,orderId:reviewOrderId,feeVersion:"نمونه"}]}];
const bnpl={sellerId:reviewSellerActor,page:1,pageSize:20,providerAvailable:false,policies:[{policyId:"60000000-0000-4000-8000-000000000017",providerCode:"preview-bnpl",providerName:"تأمین‌کننده نمونه",version:1,rateBasisPoints:1100,approvalReference:"قرارداد آزمایشی",approvedAtUtc:date,accepted:false}],items:[]};
const reads:Readonly<Record<string,unknown>>=Object.freeze({"orders":orders,"returns":incidents,"offers":reviewOffers,"service-listings":services,"mono-packaging-profiles":[reviewPackaging],"settlements":[reviewSettlement],"notifications":notifications,"tickets":tickets,"report":reviewSellerReport,"availability":{sellerId:reviewSellerActor,acceptingOrders:true,version:1,updatedAtUtc:date},"payout-batches":payouts,"bnpl-contracts":bnpl});
export async function reviewStaffGet<T>(scope:string,path:string,signal?:AbortSignal,actor?:string):Promise<T>{
 if(scope!=="seller"||actor!==reviewSellerActor||signal?.aborted)throw Error("مسیر نمونه در دسترس نیست.");
 const [key,query]=path.split("?");
 if(!Object.hasOwn(reads,key)||query&& !/^page=[1-9][0-9]*$/.test(query))throw Error("مسیر نمونه در دسترس نیست.");
 const page=query?Number(query.slice(5)):1, value=reads[key];
 return JSON.parse(JSON.stringify(page!==1&&Array.isArray(value)?[]:value)) as T;
}

import type {SellerIdentity} from "./seller-access.ts";
import {SellerCommerceClient,type SellerCommand,type SellerRead} from "./seller-commerce.ts";
import {StaffCommerceError} from "../../web-marketplace/lib/staff-commerce.ts";
import type {BuyerTicketThread} from "../../../packages/buyer-commerce/contracts.ts";

/** A rendering fixture only, never passed into the authenticated gate or auth client. */
export const reviewSeller:SellerIdentity={trackingCode:"نمونه آزمایشی",storeName:"فروشگاه نمونه حنا",businessName:"کسب‌وکار نمونه حنا",displayName:"مدیر نمونه",jobTitle:"مدیر فروشگاه",offeringType:"BOTH",activatedAtUtc:date,capabilities:{dashboard:true,orders:true,listings:true,serviceListings:true,inventory:true,pricing:true,settlements:true,reports:true}};
function deny():never{throw new StaffCommerceError(403);}
function check(actor:string){if(actor!==reviewSellerActor)deny();}
export function sellerReviewImage(id:string){
 return id===yogurt?require("../assets/figma-261-3/imgRectangle.jpg"):id===cheese?require("../assets/figma-261-3/imgRectangle1.jpg"):undefined;
}
/** A closed transport: no origin, network, credentials, storage, or real commands. */
class SellerReviewClient extends SellerCommerceClient{
 override readonly reviewOnly:boolean=true;
 constructor(){super(undefined,{read:async()=>null,write:async()=>deny(),remove:async()=>deny()},
 {read:async()=>null,write:async()=>deny(),remove:async()=>deny()},async()=>deny());}
 override async get<T>(actor:string,path:SellerRead,page=1):Promise<T>{check(actor);if(!Number.isSafeInteger(page)||page<1||page>10000)deny();return reviewStaffGet<T>("seller",path+"?page="+page,undefined,actor);}
 override async profile(actor:string){check(actor);return JSON.parse(JSON.stringify(reviewProfile)) as typeof reviewProfile;}
 override async catalog(search:string,page=1){if(!search.trim()||search.trim().length>80||!Number.isSafeInteger(page)||page<1||page>10000)deny();return reviewCatalogSearch(search.trim(),page);}
 override async product(id:string){return reviewCatalogProduct(id);}
 override catalogImage(_value:unknown):null{return null;}
 override async ticketThread(actor:string,id:string,cursor:string|null=null):Promise<BuyerTicketThread>{check(actor);if(id!==tickets[0].id||cursor!==null)deny();return {ticketId:id,state:"ANSWERED",nextCursor:null,items:[{id:"60000000-0000-4000-8000-000000000018",sender:"BUYER",message:tickets[0].message,createdAtUtc:date},{id:"60000000-0000-4000-8000-000000000019",sender:"SUPPORT",message:tickets[0].reply!,createdAtUtc:date}]};}
 override async pendingCommand(){return null;}
 override async verifyAccount(_actor:string):Promise<void>{deny();}
 override async submit(_command:SellerCommand):Promise<never>{deny();}
 override async courierStatus(_actor:string,_id:string):Promise<never>{deny();}
 override async purchaseInvoice(_actor:string,_id:string):Promise<never>{deny();}
}
export const reviewCommerce=new SellerReviewClient();
