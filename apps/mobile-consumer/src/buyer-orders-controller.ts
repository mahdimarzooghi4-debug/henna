import { BuyerCommerceError, commerceId,checkoutRetryableStatus,buyerDeliveryActive,buyerOrderPending,buyerCancellationPreview,buyerCancellationMatches,buyerCancellationCommand,type BuyerCancellationPreview, type BuyerOrder,type BuyerShipping } from "../../../packages/buyer-commerce/contracts.ts";
import { mobileCommerceIntent, type MobileCommerceClient, type MobileCommerceIntent } from "./mobile-commerce.ts";
import type { MobilePendingCommerceStore } from "./pending-commerce.ts";
export type NativeOrdersState={page:number;selectedId:string|null;orders:BuyerOrder[]|null;order:BuyerOrder|null;shipping:BuyerShipping|null;busy:boolean;error:BuyerCommerceError|null;intent:MobileCommerceIntent|null;received:boolean;cancellation:BuyerCancellationPreview|null;message:string};
export const initialNativeOrdersState=(selectedId:string|null=null):NativeOrdersState=>({page:1,selectedId:commerceId(selectedId??"")?selectedId:null,orders:null,order:null,shipping:null,busy:false,error:null,intent:null,received:false,cancellation:null,message:""});
export class NativeOrdersController {
 private active=false;private epoch=0;private locked=false;private polling=false;private state:NativeOrdersState;
 private api:MobileCommerceClient;private uuid:()=>string;private notify:(s:NativeOrdersState)=>void;private pending?:MobilePendingCommerceStore;
 constructor(api:MobileCommerceClient,uuid:()=>string,notify:(s:NativeOrdersState)=>void,selectedId:string|null=null,pending?:MobilePendingCommerceStore){this.api=api;this.uuid=uuid;this.notify=notify;this.state=initialNativeOrdersState(selectedId);this.pending=pending;}
 private emit(p:Partial<NativeOrdersState>){this.state={...this.state,...p};if(this.active)this.notify(this.state);}
 start(){this.active=true;if(this.pending)void this.resume();else void this.refresh();}stop(){this.active=false;this.epoch++;}
 private async resume(){
  try{
   const restored=await this.pending?.restore("orders");
   if(restored){
    const match=/^orders\/([0-9a-f-]+)\//i.exec(restored.intent.path);
    this.emit({intent:restored.intent,
      selectedId:match&&commerceId(match[1])?match[1].toLowerCase():this.state.selectedId,
      message:"درخواست سفارشِ تأییدنشده از اجرای قبلی بازیابی شد."});
    return;
   }
   await this.refresh();
  }catch{
   if(this.active)this.emit({error:new BuyerCommerceError(503),message:"بازیابی امن درخواست قبلی انجام نشد؛ فرمان تازه‌ای ارسال نمی‌شود."});
  }
 }
 async refresh(){if(this.locked||this.state.intent)return;const epoch=++this.epoch;const {selectedId,page}=this.state;this.emit({busy:true,error:null,orders:null,order:null,shipping:null,received:false,cancellation:null});try{const result=selectedId?await this.api.order(selectedId):await this.api.orders(page);if(this.active&&epoch===this.epoch){this.emit(selectedId?{order:result as BuyerOrder}:{orders:result as BuyerOrder[]});}if(selectedId&&buyerDeliveryActive(result as BuyerOrder))await this.refreshShipping();}catch(e){if(this.active&&epoch===this.epoch)this.emit({error:e instanceof BuyerCommerceError?e:new BuyerCommerceError(503)});}finally{if(this.active&&epoch===this.epoch)this.emit({busy:false});}}
 async refreshShipping(){const order=this.state.order,epoch=this.epoch;if(!order||!buyerDeliveryActive(order)||this.state.intent||this.locked)return;
  try{const shipping=await this.api.shipping(order.id);if(this.active&&epoch===this.epoch&&this.state.order?.id===shipping.id&&buyerDeliveryActive(this.state.order))this.emit({shipping});}
  catch{if(this.active&&epoch===this.epoch)this.emit({shipping:null});}
 }
 // Background reads never replace an in-flight mutation or regress a version.
 async refreshActiveOrder(){
  const order=this.state.order,epoch=this.epoch;
  if(!this.active||!order||!buyerOrderPending(order)||this.polling||this.state.busy||this.state.intent||this.locked)return;
  this.polling=true;
  const current=()=>this.active&&epoch===this.epoch&&!this.state.busy&&!this.state.intent&&!this.locked&&this.state.order?.id===order.id;
  try{
   const fresh=await this.api.order(order.id);
   if(!current()||this.state.order===null||fresh.id!==order.id||fresh.version<this.state.order.version)return;
   this.emit({order:fresh,cancellation:buyerCancellationMatches(this.state.cancellation,fresh)?this.state.cancellation:null,received:fresh.state==="READY_FOR_PICKUP"?this.state.received:false,...(!buyerDeliveryActive(fresh)?{shipping:null}:{})});
   if(buyerDeliveryActive(fresh))await this.refreshShipping();
  }catch(e){if(current()&&e instanceof BuyerCommerceError&&[401,403,404].includes(e.status))this.emit({error:e,order:null,shipping:null,received:false,cancellation:null});}
  finally{this.polling=false;}
 }
 async open(id:string|null){if(this.state.busy||this.state.intent||this.locked||id!==null&&!commerceId(id))return;this.emit({selectedId:id,message:""});await this.refresh();}
 async page(delta:1|-1){if(this.state.busy||this.state.intent||this.locked||this.state.selectedId||!this.state.orders||delta===1&&this.state.orders.length<20)return;const page=this.state.page+delta;if(page<1||page>10000)return;this.emit({page,message:""});await this.refresh();}
 requestCancellation(){if(!this.state.busy&&!this.state.intent&&!this.locked&&!this.state.error)this.emit({cancellation:buyerCancellationPreview(this.state.order),received:false});}
 dismissCancellation(){if(!this.state.busy&&!this.state.intent&&!this.locked)this.emit({cancellation:null});}
 consent(received:boolean){if(!this.state.busy&&!this.state.intent&&!this.locked&&this.state.order?.state==="READY_FOR_PICKUP")this.emit({received});}
 async change(action:"cancel"|"pickup-confirmation"){const s=this.state,o=s.order;if(!o||o.fulfillmentMode!=="PICKUP"||s.busy||s.intent||this.locked||s.error)return;if(action==="cancel"&&!buyerCancellationMatches(s.cancellation,o))return;if(action==="pickup-confirmation"&&(o.state!=="READY_FOR_PICKUP"||!s.received||s.cancellation))return;this.emit({intent:mobileCommerceIntent(`orders/${o.id}/${action}`,action==="cancel"?buyerCancellationCommand(s.cancellation!):{expectedVersion:o.version},this.uuid()),cancellation:null});await this.retry();}
 async retry(){if(this.locked||this.state.busy||!this.state.intent)return;this.locked=true;const epoch=++this.epoch,intent=this.state.intent;this.emit({busy:true,error:null,message:""});let reload=false;try{
   const expectedAccount=await this.pending?.save("orders",intent);
   const order=await this.api.post<BuyerOrder>(intent,expectedAccount);
   const expected=intent.path.split("/")[1];if(!commerceId(order.id)||order.id.toLowerCase()!==expected.toLowerCase())throw new BuyerCommerceError(503);
   try{await this.pending?.clear(intent.key);}catch{}
   if(this.active&&epoch===this.epoch)this.emit({order,intent:null,received:false,message:order.state==="CANCELLED"?"لغو سفارش در سرور تأیید شد.":"دریافت سفارش در سرور تأیید شد."});
  }catch(e){
   const error=e instanceof BuyerCommerceError?e:new BuyerCommerceError(503);
   const unresolved=checkoutRetryableStatus(error.status)||error.status===401;
   if(!unresolved)try{await this.pending?.clear(intent.key);}catch{}
   if(this.active&&epoch===this.epoch){this.emit({message:error.message,received:false,...(!unresolved?{intent:null}:{}),...(error.status===401?{error,orders:null,order:null}: {})});reload=error.status===409;}
  }finally{this.locked=false;if(this.active&&epoch===this.epoch){this.emit({busy:false});if(reload)await this.refresh();}}}
}
