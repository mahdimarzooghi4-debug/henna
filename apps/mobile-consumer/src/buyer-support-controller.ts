import {
  BuyerCommerceError,
  commerceId,
  type BuyerNotification,
  type BuyerTicket,
  type BuyerTicketThread,
} from "../../../packages/buyer-commerce/contracts.ts";
import {
  mobileCommerceIntent,
  type MobileCommerceClient,
  type MobileCommerceIntent,
} from "./mobile-commerce.ts";
import type { MobilePendingCommerceStore } from "./pending-commerce.ts";

export type BuyerSupportDraft = { subject:string; message:string };
export type NativeBuyerSupportState = {
  notifications:BuyerNotification[]|null;
  tickets:BuyerTicket[]|null;
  notificationPage:number;
  ticketPage:number;
  busy:boolean;
  error:BuyerCommerceError|null;
  intent:MobileCommerceIntent|null;
  draft:BuyerSupportDraft;
  thread:BuyerTicketThread|null;
  threadBusy:boolean;
  threadDraft:string;
  selectedTicketId:string|null;
  message:string;
};
const blankDraft=():BuyerSupportDraft=>({subject:"",message:""});
export const initialNativeBuyerSupportState=():NativeBuyerSupportState=>({
  notifications:null,tickets:null,notificationPage:1,ticketPage:1,
  busy:false,error:null,intent:null,draft:blankDraft(),message:"",thread:null,threadBusy:false,threadDraft:"",selectedTicketId:null,
});

export class NativeBuyerSupportController {
  private active=false;
  private epoch=0;
  private threadEpoch=0;
  private locked=false;
  private state=initialNativeBuyerSupportState();
  private api:MobileCommerceClient;
  private uuid:()=>string;
  private notify:(state:NativeBuyerSupportState)=>void;
  private pending?:MobilePendingCommerceStore;
  private orderId?:string;

  constructor(
    api:MobileCommerceClient,
    uuid:()=>string,
    notify:(state:NativeBuyerSupportState)=>void,
    pending?:MobilePendingCommerceStore,
    orderId?:string,
  ){
    this.api=api;this.uuid=uuid;this.notify=notify;this.pending=pending;this.orderId=commerceId(orderId)?orderId:undefined;
  }

  private emit(partial:Partial<NativeBuyerSupportState>){
    this.state={...this.state,...partial};
    if(this.active)this.notify(this.state);
  }

  start(){
    this.active=true;
    if(this.pending)void this.resume();
    else void this.refresh();
  }
  stop(){this.active=false;this.epoch++;this.threadEpoch++;}

  private async resume(){
    try{
      const restored=await this.pending?.restore("support");
      if(restored){
        let draft=this.state.draft;
        if(restored.intent.path==="tickets"){
          const body=JSON.parse(restored.intent.body) as Record<string,unknown>;
          if(typeof body.subject!=="string"||typeof body.message!=="string")
            throw Error();
          draft={subject:body.subject,message:body.message};
        }
        const ticketPath=/^tickets\/([^/]+)\/messages$/.exec(restored.intent.path);
        if(ticketPath){
          const body=JSON.parse(restored.intent.body) as Record<string,unknown>;
          if(!commerceId(ticketPath[1])||typeof body.message!=="string")throw Error();
          this.emit({selectedTicketId:ticketPath[1],threadDraft:body.message});
        }
        this.emit({
          intent:restored.intent,draft,
          message:"درخواست پشتیبانیِ تأییدنشده از اجرای قبلی بازیابی شد.",
        });
      }
      await this.loadLists();
    }catch{
      if(this.active)this.emit({
        error:new BuyerCommerceError(503),
        message:"بازیابی امن درخواست قبلی انجام نشد؛ فرمان تازه‌ای ارسال نمی‌شود.",
      });
    }
  }

  private async loadLists(){
    const epoch=++this.epoch;
    this.emit({busy:true,error:null});
    try{
      const [notifications,tickets]=await Promise.all([
        this.api.notifications(this.state.notificationPage),
        this.api.tickets(this.state.ticketPage),
      ]);
      if(this.active&&epoch===this.epoch)
        this.emit({notifications,tickets});
    }catch(error){
      if(this.active&&epoch===this.epoch){
        const normalized=error instanceof BuyerCommerceError
          ?error:new BuyerCommerceError(503);
        this.emit({
          error:normalized,
          ...(normalized.status===401
            ?{notifications:null,tickets:null,draft:blankDraft(),thread:null,selectedTicketId:null,threadDraft:""}:{})
        });
      }
    }finally{
      if(this.active&&epoch===this.epoch)this.emit({busy:false});
    }
  }

  async refresh(){
    if(this.locked||this.state.intent)return;
    await this.loadLists();
  }

  edit(partial:Partial<BuyerSupportDraft>){
    if(this.locked||this.state.busy||this.state.intent)return;
    this.emit({draft:{...this.state.draft,...partial},message:""});
  }

  canOpenTicket(){
    const d=this.state.draft;
    return !this.state.busy&&!this.state.intent&&!this.state.error&&
      d.subject.trim().length>0&&d.subject.trim().length<=120&&
      d.message.trim().length>0&&d.message.trim().length<=2000;
  }

  async openTicket(){
    if(this.locked||!this.canOpenTicket())return;
    this.emit({intent:mobileCommerceIntent("tickets",{
      subject:this.state.draft.subject.trim(),
      message:this.state.draft.message.trim(),...(this.orderId?{orderId:this.orderId}:{}),
    },this.uuid())});
    await this.retry();
  }

  async loadThread(ticketId:string,cursor?:string,afterMutation=false){
    if(!commerceId(ticketId)||this.state.threadBusy||!afterMutation&&(this.locked||this.state.intent)||
      !afterMutation&&!this.state.tickets?.some(t=>t.id===ticketId))return;
    if(cursor&&(!this.state.thread||this.state.thread.ticketId!==ticketId||this.state.thread.nextCursor!==cursor))return;
    const epoch=++this.threadEpoch,old=cursor?this.state.thread:null;
    this.emit({selectedTicketId:ticketId,threadBusy:true,...(!cursor?{thread:null,threadDraft:""}:{})});
    try{
      const data=await this.api.ticketThread(ticketId,cursor);
      if(!this.active||epoch!==this.threadEpoch)return;
      if(data.ticketId.toLowerCase()!==ticketId.toLowerCase()||
         old&&data.items.some(m=>old.items.some(previous=>previous.id===m.id)))throw new BuyerCommerceError(503);
      this.emit({thread:{...data,items:old?[...old.items,...data.items]:data.items}});
    }catch(error){
      if(this.active&&epoch===this.threadEpoch){
        const e=error instanceof BuyerCommerceError?error:new BuyerCommerceError(503);
        this.emit({message:e.message,...((e.status===401||e.code==="CHECKOUT_ACCOUNT_CHANGED")?{thread:null,tickets:null,notifications:null,error:e,selectedTicketId:null,threadDraft:""}:{})});
      }
    }finally{if(this.active&&epoch===this.threadEpoch)this.emit({threadBusy:false});}
  }
  editThread(message:string){
    if(!this.state.threadBusy&&!this.state.busy&&!this.state.intent)this.emit({threadDraft:message});
  }
  canFollowup(){
    return !this.state.busy&&!this.state.intent&&!this.state.threadBusy&&
      !!this.state.thread&&this.state.thread.state!=="RESOLVED"&&
      this.state.threadDraft.trim().length>0&&this.state.threadDraft.trim().length<=2000;
  }
  async followup(){
    if(this.locked||!this.canFollowup()||!this.state.thread)return;
    const id=this.state.thread.ticketId;
    this.emit({intent:mobileCommerceIntent("tickets/"+id+"/messages",{message:this.state.threadDraft.trim()},this.uuid())});
    await this.retry();
  }
  async markRead(id:string){
    if(this.locked||this.state.busy||this.state.intent||
       !commerceId(id)||!this.state.notifications?.some(
         item=>item.id===id&&!item.read))return;
    this.emit({intent:mobileCommerceIntent(
      `notifications/${id}/read`,{},this.uuid())});
    await this.retry();
  }

  async retry(){
    if(this.locked||this.state.busy||!this.state.intent)return;
    this.locked=true;
    const epoch=++this.epoch,intent=this.state.intent;
    this.emit({busy:true,error:null,message:""});
    let reload=false,threadToReload:string|undefined;
    try{
      const expectedAccount=await this.pending?.save("support",intent);
      const result=await this.api.post<BuyerTicket|BuyerNotification>(intent,expectedAccount);
      const ticketPath=/^tickets\/([^/]+)\/messages$/.exec(intent.path);
      if(ticketPath&&result.id.toLowerCase()!==ticketPath[1].toLowerCase())throw new BuyerCommerceError(503);
      try{await this.pending?.clear(intent.key);}catch{}
      if(this.active&&epoch===this.epoch){
        this.emit({
          intent:null,
          ...(intent.path==="tickets"?{draft:blankDraft()}:{}),
          ...(ticketPath?{threadDraft:""}:{}),
          message:intent.path==="tickets"
            ?"تیکت برای پشتیبانی حنا ثبت شد."
            :ticketPath?"پیام در همین تیکت ثبت شد.":"اعلان به‌عنوان خوانده‌شده ثبت شد.",
        });
        reload=true;threadToReload=ticketPath?.[1];
      }
    }catch(error){
      const normalized=error instanceof BuyerCommerceError
        ?error:new BuyerCommerceError(503);
      if(![401,429,503].includes(normalized.status))
        try{await this.pending?.clear(intent.key);}catch{}
      if(this.active&&epoch===this.epoch){
        this.emit({
          message:normalized.status===503
            ?"نتیجه درخواست قطعی نیست؛ همان اقدام را برای تکرار امن دوباره بزنید."
            :normalized.message,
          ...(![401,429,503].includes(normalized.status)?{intent:null}:{}),
          ...(normalized.status===401
            ?{error:normalized,notifications:null,tickets:null,thread:null,selectedTicketId:null,threadDraft:""}:{})
        });
        reload=normalized.status===409;if(reload)threadToReload=/^tickets\/([^/]+)\/messages$/.exec(intent.path)?.[1];
      }
    }finally{
      this.locked=false;
      if(this.active&&epoch===this.epoch){
        this.emit({busy:false});
        if(reload)await this.loadLists();
        if(threadToReload&&this.active)await this.loadThread(threadToReload,undefined,true);
      }
    }
  }

  async notificationPage(delta:1|-1){
    if(this.locked||this.state.busy||this.state.intent||
       !this.state.notifications||
       delta===1&&this.state.notifications.length<20)return;
    const page=this.state.notificationPage+delta;
    if(page<1||page>10000)return;
    this.emit({notificationPage:page});
    await this.loadLists();
  }

  async ticketPage(delta:1|-1){
    if(this.locked||this.state.busy||this.state.intent||
       !this.state.tickets||delta===1&&this.state.tickets.length<20)return;
    const page=this.state.ticketPage+delta;
    if(page<1||page>10000)return;
    this.emit({ticketPage:page});
    await this.loadLists();
  }
}
