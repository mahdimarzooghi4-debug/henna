import {readAllBuyerAddresses,selectedAddressId,addressSaveInput,addressResponseMatches,type AddressDraft} from "../../../packages/buyer-commerce/saved-addresses.ts";
import { BuyerCommerceError, checkoutRetryableStatus, checkoutThrottleMessage,buyerCheckoutPolicy,buyerQuoteChanged,checkoutInvalidatesQuote,checkoutQuoteMatchesRequest,buyerComparisonSortAvailable,buyerStoreSelectionInput,buyerStoreSelectionMatchesIntent,type BuyerComparisonSort,type BuyerStoreSelection, type BuyerCart, type BuyerComparison, type SubstituteProposal, type BuyerAddress, type BuyerCredit, type BuyerQuote, type BuyerOrder } from "../../../packages/buyer-commerce/contracts.ts";
import { mobileCommerceIntent, type MobileCommerceClient, type MobileCommerceIntent } from "./mobile-commerce.ts";
import type { MobileCatalogClient, CatalogProduct } from "./mobile-catalog.ts";
import type { MobilePendingCommerceStore } from "./pending-commerce.ts";
export type NativeCheckoutData={cart:BuyerCart;comparisons:BuyerComparison[];addresses:BuyerAddress[];credits:BuyerCredit[];balanceRial:number;products:Record<string,CatalogProduct>};
export type NativeCheckoutState={data:NativeCheckoutData|null;error:BuyerCommerceError|null;busy:boolean;intent:MobileCommerceIntent|null;sellerId:string;addressId:string;purchaseType:"PERSONAL"|"LEGAL";sortMode:BuyerComparisonSort;quote:BuyerQuote|null;creditId:string;requestedCredit:number|null;requestedWallet:number|null;disposition:""|"KEEP"|"REMOVE";confirmed:boolean;quoteReviewRequired:boolean;quoteReviewConfirmed:boolean;previousTotalRial:number|null;order:BuyerOrder|null;message:string};
export const initialNativeCheckoutState=():NativeCheckoutState=>({data:null,error:null,busy:false,intent:null,sellerId:"",addressId:"",purchaseType:"PERSONAL",sortMode:"CHEAPEST",quote:null,creditId:"",requestedCredit:null,requestedWallet:null,disposition:"",confirmed:false,quoteReviewRequired:false,quoteReviewConfirmed:false,previousTotalRial:null,order:null,message:""});
export function nativeCheckoutAmounts(s:NativeCheckoutState,now:number) {
 const policy=buyerCheckoutPolicy({quote:s.quote,purchaseType:s.purchaseType,credits:s.data?.credits??[],products:s.data?.products??{},balanceRial:s.data?.balanceRial??0,creditId:s.creditId,requestedCredit:s.requestedCredit,requestedWallet:s.requestedWallet,disposition:s.disposition,confirmed:s.confirmed,now,quoteReviewRequired:s.quoteReviewRequired,quoteReviewConfirmed:s.quoteReviewConfirmed});
 return {...policy,canPlace:policy.canPlace&&!s.busy&&!s.intent&&!s.error&&!!s.data};
}
export class NativeCheckoutController {
 private active=false;private epoch=0;private locked=false;private state=initialNativeCheckoutState();
 private readonly api:MobileCommerceClient;private readonly catalog:MobileCatalogClient;private readonly uuid:()=>string;private readonly notify:(s:NativeCheckoutState)=>void;private readonly now:()=>number;private readonly pending?:MobilePendingCommerceStore;
 constructor(api:MobileCommerceClient,catalog:MobileCatalogClient,uuid:()=>string,notify:(s:NativeCheckoutState)=>void,now=Date.now,pending?:MobilePendingCommerceStore){this.api=api;this.catalog=catalog;this.uuid=uuid;this.notify=notify;this.now=now;this.pending=pending;}
 private emit(p:Partial<NativeCheckoutState>){this.state={...this.state,...p};if(this.active)this.notify(this.state);}
 start(){this.active=true;if(this.pending)void this.resume();else void this.refresh();}stop(){this.active=false;this.epoch++;}
 private async resume(){
  try{
   const restored=await this.pending?.restore("checkout");
   if(restored)this.emit({intent:restored.intent,message:"درخواست خریدِ تأییدنشده از اجرای قبلی بازیابی شد."});
   await this.refresh();
  }catch{
   if(this.active)this.emit({error:new BuyerCommerceError(503),message:"بازیابی امن درخواست قبلی انجام نشد؛ خرید تازه‌ای ارسال نمی‌شود."});
  }
 }
 async refresh(preserveSeller=false){if(this.locked)return;const epoch=++this.epoch,previous=this.state.quote;this.emit({data:null,error:null,busy:true,quote:null,confirmed:false,creditId:"",requestedCredit:null,requestedWallet:null,disposition:"",quoteReviewConfirmed:false,...(previous?{quoteReviewRequired:true,previousTotalRial:previous.itemsTotalRial}:{})});
  try {if(this.state.order){const order=await this.api.order(this.state.order.id);if(this.active&&epoch===this.epoch)this.emit({order});return;}
   const [cart,addresses,credits,wallet]=await Promise.all([this.api.cart(),readAllBuyerAddresses(page=>page===1?this.api.read<BuyerAddress[]>("addresses"):this.api.addresses(page)),this.api.read<BuyerCredit[]>("credits"),this.api.read<{balanceRial:number}>("wallet")]);
   const addressId=selectedAddressId(addresses,this.state.addressId);
   const comparisons=addressId?await this.api.comparison(addressId,this.state.sortMode):[];
   const products:Record<string,CatalogProduct>={};await Promise.all(cart.items.map(async i=>{const r=await this.catalog.detail(i.productId);if(r.status==="ok")products[i.productId]=r.data;}));
   if(this.active&&epoch===this.epoch)this.emit({data:{cart,comparisons,addresses,credits,balanceRial:wallet.balanceRial,products},sellerId:preserveSeller&&comparisons.some(c=>c.sellerId===this.state.sellerId&&c.pickupAvailable&&c.available.length)?this.state.sellerId:"",addressId});
  }catch(e){if(this.active&&epoch===this.epoch)this.emit({error:e instanceof BuyerCommerceError?e:new BuyerCommerceError(503),order:null});}finally{if(this.active&&epoch===this.epoch)this.emit({busy:false});}}
 private async refreshSelectedComparison(){
  const data=this.state.data,addressId=this.state.addressId;if(!data||!addressId)return;
  const epoch=++this.epoch;this.emit({data:{...data,comparisons:[]},sellerId:"",busy:true,quote:null,error:null});
  try{const comparisons=await this.api.comparison(addressId,this.state.sortMode);if(this.active&&epoch===this.epoch)this.emit({data:{...data,comparisons}});}
  catch(e){if(this.active&&epoch===this.epoch)this.emit({error:e instanceof BuyerCommerceError?e:new BuyerCommerceError(503)});}
  finally{if(this.active&&epoch===this.epoch)this.emit({busy:false});}
 }
 choose(p:Partial<Pick<NativeCheckoutState,"sellerId"|"addressId"|"purchaseType">>){if(this.locked||this.state.busy||this.state.intent)return;
  if(p.sellerId!==undefined&&p.sellerId!==""&&!this.state.data?.comparisons.some(c=>c.sellerId===p.sellerId&&c.pickupAvailable&&c.available.length))return;if(p.addressId!==undefined&&!this.state.data?.addresses.some(a=>a.id===p.addressId))return;
  if(p.addressId!==undefined&&p.addressId!==this.state.addressId){this.emit({addressId:p.addressId,sellerId:"",quote:null,quoteReviewRequired:false,quoteReviewConfirmed:false,previousTotalRial:null});void this.refreshSelectedComparison();return;}
  if(p.sellerId===""&&this.state.sellerId){this.emit({sellerId:"",quote:null,quoteReviewRequired:false,quoteReviewConfirmed:false,previousTotalRial:null});void this.refreshSelectedComparison();return;}
  if(p.purchaseType!==undefined&&!["PERSONAL","LEGAL"].includes(p.purchaseType))return;this.emit({...p,quote:null,creditId:"",confirmed:false,disposition:"",quoteReviewRequired:p.sellerId!==undefined&&p.sellerId!==this.state.sellerId?false:this.state.quoteReviewRequired,quoteReviewConfirmed:false,previousTotalRial:p.sellerId!==undefined&&p.sellerId!==this.state.sellerId?null:this.state.previousTotalRial,message:""});}
 changeComparisonSort(sortMode:BuyerComparisonSort){
  if(this.locked||this.state.busy||this.state.intent||!buyerComparisonSortAvailable(sortMode))return;
  if(sortMode===this.state.sortMode)return;
  this.emit({sortMode,sellerId:"",quote:null,quoteReviewRequired:false,quoteReviewConfirmed:false,previousTotalRial:null});
  void this.refreshSelectedComparison();
 }
 async selectStore(c:BuyerComparison){
  const s=this.state;if(!s.data||!s.addressId||!c.pickupAvailable||!c.available.length||!s.data.comparisons.some(v=>v.sellerId===c.sellerId&&v.selectionFingerprint===c.selectionFingerprint))return;
  if(c.unavailable.length&&c.selectionFingerprint){
   const input=buyerStoreSelectionInput(s.data.cart,s.addressId,c);
   if(!input){this.emit({message:"سبد یا پیشنهاد فروشگاه تغییر کرده است؛ دوباره مقایسه کنید."});return;}
   await this.begin("select-store",input);return;
  }
  this.choose({sellerId:c.sellerId});
 }
 review(p:Partial<Pick<NativeCheckoutState,"creditId"|"disposition"|"confirmed"|"requestedCredit"|"requestedWallet"|"quoteReviewConfirmed">>){if(!this.locked&&!this.state.busy&&!this.state.intent)this.emit({...((p.creditId!==undefined)?{requestedCredit:null,requestedWallet:null}:{}),...(p.disposition!==undefined?{confirmed:false}:{}),...p});}
 async saveAddress(draft:AddressDraft){
  const input=addressSaveInput(draft),data=this.state.data;
  if(!input||!data)return;
  const current=data.addresses.find(a=>a.id===input.addressId);
  if(current?current.version!==input.expectedVersion:input.expectedVersion!==0){this.emit({message:"نسخه نشانی تغییر کرده است؛ آدرس را دوباره انتخاب کنید."});return;}
  await this.begin("addresses",input);
 }
 async substitute(c:BuyerComparison,s:SubstituteProposal){
  const state=this.state;if(!state.data||!state.addressId||!c.pickupAvailable||!state.data.comparisons.some(v=>v.sellerId===c.sellerId&&v.available.length>0&&v.substitutes?.some(p=>p.candidate.offerId===s.candidate.offerId&&p.originalProductId===s.originalProductId)))return;
  await this.begin("substitution",{sellerId:c.sellerId,addressId:state.addressId,originalProductId:s.originalProductId,offerId:s.candidate.offerId,expectedVersion:state.data.cart.version,expectedPriceRial:s.candidate.unitPriceRial,expectedOfferVersion:s.candidate.offerVersion,expectedPackLabel:s.packLabel});
 }
 async quote(){const s=this.state;if(!s.sellerId||!s.addressId||!s.data?.comparisons.some(c=>c.sellerId===s.sellerId&&c.pickupAvailable&&c.available.length))return;await this.begin("quotes",{sellerId:s.sellerId,addressId:s.addressId,purchaseType:s.purchaseType,fulfillmentMode:"PICKUP"});}
 async place(){const amounts=nativeCheckoutAmounts(this.state,this.now());if(!amounts.canPlace)return;await this.begin("orders",{quoteId:this.state.quote!.id,creditGrantId:this.state.creditId||null,unavailableDisposition:this.state.disposition,confirmUnavailable:this.state.confirmed,creditAmountRial:amounts.credit,walletAmountRial:amounts.cash});}
 private async begin(path:string,input:object){if(this.locked||this.state.busy||this.state.intent||this.state.order)return;this.emit({intent:mobileCommerceIntent(path,input,this.uuid())});await this.retry();}
 async retry(){if(this.locked||this.state.busy||!this.state.intent)return;this.locked=true;const epoch=++this.epoch,intent=this.state.intent;this.emit({busy:true,message:""});let refreshAfterRejection=false;
  try {
   const expectedAccount=await this.pending?.save("checkout",intent);
   const result=await this.api.post(intent,expectedAccount);
   if(intent.path==="quotes"&&!checkoutQuoteMatchesRequest(result,JSON.parse(intent.body)))throw new BuyerCommerceError(503);
   // Legacy persisted create intents did not include expectedVersion. Validate
   // their readback as a new address without changing the retry body/key.
   if(intent.path==="addresses"){const body=JSON.parse(intent.body);if(!addressResponseMatches("addresses",{...body,expectedVersion:body.expectedVersion??0},result as BuyerAddress))throw new BuyerCommerceError(503);}
   let currentSelectionCart:BuyerCart|null=null;
   if(intent.path==="select-store"){
    if(!buyerStoreSelectionMatchesIntent(result,JSON.parse(intent.body)))throw new BuyerCommerceError(503);
    currentSelectionCart=await this.api.cart();
   }
   try{await this.pending?.clear(intent.key);}catch{}
   if(!this.active||epoch!==this.epoch)return;
   if(intent.path==="quotes"){
    const quote=result as BuyerQuote,previous=this.state.quote,comparison=this.state.data?.comparisons.find(c=>c.sellerId===quote.sellerId);
    const baseline=previous??(comparison?{items:comparison.available,unavailable:comparison.unavailable,itemsTotalRial:comparison.itemsTotalRial}:null);
    const reviewRequired=this.state.quoteReviewRequired||!baseline||buyerQuoteChanged(baseline,quote);
    this.emit({quote,sellerId:quote.sellerId,creditId:"",requestedCredit:null,requestedWallet:null,confirmed:false,disposition:quote.unavailable.length?"":"KEEP",intent:null,quoteReviewRequired:reviewRequired,quoteReviewConfirmed:false,previousTotalRial:reviewRequired?(this.state.previousTotalRial??baseline?.itemsTotalRial??null):null});
   }
   else if(intent.path==="select-store"){
    const selection=result as BuyerStoreSelection,selectedAddress=JSON.parse(intent.body).addressId,current=currentSelectionCart!,data=this.state.data;
    const key=(cart:BuyerCart)=>cart.items.map(i=>i.productId+":"+i.quantity).sort().join("|");
    if(!data||current.id!==selection.cart.id||current.version!==selection.cart.version||key(current)!==key(selection.cart)||!data.addresses.some(a=>a.id===selectedAddress)){
     this.emit({intent:null,sellerId:"",quote:null,quoteReviewConfirmed:false,message:"سبد یا نشانی پس از انتخاب تغییر کرده است؛ دوباره مقایسه کنید."});refreshAfterRejection=true;
    }else{
     this.emit({intent:null,data:{...data,cart:current,comparisons:[selection.comparison]},addressId:selectedAddress,sellerId:selection.comparison.sellerId,quote:null,quoteReviewRequired:false,quoteReviewConfirmed:false,previousTotalRial:null,message:"فروشگاه انتخاب شد؛ اقلام ناموجود از سبد حذف شدند."});
    }
   }
   else if(intent.path==="substitution"){this.emit({intent:null,quote:null,sellerId:JSON.parse(intent.body).sellerId,quoteReviewConfirmed:false,message:"جایگزین با انتخاب شما به سبد اضافه شد."});}
   else if(intent.path==="orders")this.emit({order:result as BuyerOrder,intent:null,quote:null,message:"سفارش ثبت شد؛ مبلغ از موجودی حساب کسر شد."});
   else{const address=result as BuyerAddress;this.emit({data:this.state.data?{...this.state.data,addresses:[address,...this.state.data.addresses.filter(a=>a.id!==address.id)]}:null,addressId:address.id,intent:null,quote:null,message:"نشانی ذخیره شد.",sellerId:"",quoteReviewRequired:false,quoteReviewConfirmed:false,previousTotalRial:null,confirmed:false,disposition:"",creditId:"",requestedCredit:null,requestedWallet:null});}
  }catch(e){
   const error=e instanceof BuyerCommerceError?e:new BuyerCommerceError(503);
   const pendingResult=checkoutRetryableStatus(error.status)||error.status===401;
   if(!pendingResult)try{await this.pending?.clear(intent.key);}catch{}
   if(this.active&&epoch===this.epoch){
    const invalidated=!pendingResult&&checkoutInvalidatesQuote(error);
    this.emit({message:error.status===429?checkoutThrottleMessage:error.message,...(!pendingResult?{intent:null}:{}),...(error.status===401?{error,data:null,order:null}: {}),...(invalidated?{quote:null,confirmed:false,disposition:"",creditId:"",requestedCredit:null,requestedWallet:null,quoteReviewRequired:true,quoteReviewConfirmed:false,previousTotalRial:this.state.quote?.itemsTotalRial??this.state.previousTotalRial}: {})});
    if(invalidated)refreshAfterRejection=true;
   }
  }
  finally{this.locked=false;if(this.active&&epoch===this.epoch){this.emit({busy:false});if(intent.path==="addresses"&&!this.state.intent&&!this.state.error)await this.refreshSelectedComparison();else if((refreshAfterRejection||intent.path==="substitution")&&!this.state.intent&&!this.state.error)await this.refresh(true);}}}
}
