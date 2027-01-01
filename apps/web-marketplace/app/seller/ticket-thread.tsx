"use client";
import {useEffect,useRef,useState} from "react";
import {resolveBuyerAccount} from "../../lib/buyer-commerce";
import {staffGet,staffPost,staffIntent,StaffCommerceError,type StaffIntent,type StaffTicket} from "../../lib/staff-commerce";
import {clearSellerCommerceIntent,persistSellerCommerceIntent,restoreSellerCommerceIntent,subscribeSellerCommerceIntent} from "../../lib/web-pending-staff-commerce";
import {parseTicketThread,type BuyerTicketThread,type BuyerTicketMessage} from "../../../../packages/buyer-commerce/contracts.ts";
export function SellerTicketThread({ticket,disabled,review=false}:{ticket:StaffTicket;disabled:boolean;review?:boolean}){
 const path="tickets/"+ticket.id+"/messages";
 const [actor,setActor]=useState<string|null>(null),[thread,setThread]=useState<BuyerTicketThread|null>(null),[items,setItems]=useState<BuyerTicketMessage[]>([]),[message,setMessage]=useState(""),[notice,setNotice]=useState(""),[pending,setPending]=useState<StaffIntent|null|undefined>(undefined),[busy,setBusy]=useState(false);
 const lock=useRef(false),active=useRef(true);
 useEffect(()=>{active.current=true;if(review)return()=>{active.current=false;};const restore=()=>{try{setPending(restoreSellerCommerceIntent());}catch{setPending(undefined);}};restore();const unsub=subscribeSellerCommerceIntent(restore);return()=>{active.current=false;unsub();};},[review]);
 async function load(cursor:string|null){
  if(review){setNotice(ticket.reply||"گفتگوی نمونه بدون ارسال واقعی");return;}
  if(lock.current)return;lock.current=true;setBusy(true);setNotice("");
  try{
   const account=await resolveBuyerAccount();
   if(cursor&&actor!==account)throw Error();
   const data=parseTicketThread(await staffGet<unknown>("seller",path+(cursor?"?cursor="+encodeURIComponent(cursor):""),undefined,account),ticket.id);
   if(!data||await resolveBuyerAccount()!==account||cursor&&data.items.some(m=>items.some(i=>i.id===m.id)))throw Error();
   if(active.current){setActor(account);setThread(data);setItems(cursor?[...items,...data.items]:data.items);}
  }catch{if(active.current){setActor(null);setThread(null);setItems([]);setNotice("دریافت گفتگو تأیید نشد.");}}
  finally{lock.current=false;if(active.current)setBusy(false);}
 }
 async function send(){
  if(review||!actor||!thread||thread.state==="RESOLVED"||!message.trim()||pending!==null||disabled||lock.current)return;
  lock.current=true;setBusy(true);setNotice("");
  let intent:StaffIntent|null=null;
  try{
   if(await resolveBuyerAccount()!==actor)throw Error();
   intent={...staffIntent(null,path,{message:message.trim()}),accountId:actor};
   persistSellerCommerceIntent(intent);setPending(intent);
   const result=await staffPost<StaffTicket>("seller",intent);
   if(result.id!==ticket.id||result.state!=="OPEN"||await resolveBuyerAccount()!==actor)throw Error();
   if(!clearSellerCommerceIntent(intent.key))throw Error();
   if(active.current){setPending(null);setMessage("");setThread(null);setItems([]);setNotice("پیام ثبت شد. برای دیدن گفتگو دوباره دریافت کنید.");}
  }catch(e){if(intent&&e instanceof StaffCommerceError&&[400,404,409].includes(e.status)&&e.code!=="PACKAGING_ACCOUNT_CHANGED"&&await resolveBuyerAccount().catch(()=>null)===actor){if(clearSellerCommerceIntent(intent.key))setPending(null);}if(active.current)setNotice("نتیجه ارسال تأیید نشد؛ در صورت وجود درخواست قبلی، همان درخواست را بررسی کنید.");}
  finally{lock.current=false;if(active.current)setBusy(false);}
 }
 return <div className="seller-ticket-card__reply">
 <button className="commerce-button commerce-button--secondary" type="button" disabled={busy} onClick={()=>void load(null)}>{thread?"دریافت دوباره گفتگو":"مشاهده گفتگو"}</button>
 {notice&&<p role="status">{notice}</p>}
 {thread&&<>{items.map(i=><div key={i.id} className="seller-ticket-card__reply"><strong>{i.sender==="SUPPORT"?"پشتیبانی":"فروشنده"}</strong><p>{i.message}</p></div>)}
 {thread.nextCursor&&<button type="button" className="commerce-button commerce-button--secondary" disabled={busy} onClick={()=>void load(thread.nextCursor)}>پیام‌های بعدی</button>}
 {thread.state!=="RESOLVED"&&<><label className="field"><span className="field__label">ادامه گفتگو</span><textarea className="field__input" value={message} maxLength={2000} onChange={e=>setMessage(e.target.value)} disabled={disabled||pending!==null||busy}/></label>
 <button type="button" className="commerce-button" disabled={disabled||pending!==null||busy||!message.trim()} onClick={()=>void send()}>ارسال پیام</button></>}
 </>}
 </div>;
}
