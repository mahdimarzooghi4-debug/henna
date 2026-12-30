import {useEffect,useRef,useState} from "react";
import {Pressable,StyleSheet,Text,TextInput,View} from "react-native";
import type {BuyerTicketThread,BuyerTicketMessage} from "../../../packages/buyer-commerce/contracts.ts";
import type {SellerCommerceClient} from "./seller-commerce.ts";
import type {StaffTicket} from "../../web-marketplace/lib/staff-commerce.ts";
export function SellerTicketThread({client,actor,ticket,locked,mutate}:{client:SellerCommerceClient;actor:string;ticket:StaffTicket;locked:boolean;mutate:(path:string,body:object)=>void}){
 const [thread,setThread]=useState<BuyerTicketThread|null>(null),[items,setItems]=useState<BuyerTicketMessage[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState(""),[message,setMessage]=useState("");
 const active=useRef(true);
 useEffect(()=>{active.current=true;return()=>{active.current=false;};},[]);
 async function load(cursor:string|null){if(busy)return;setBusy(true);setError("");try{const r=await client.ticketThread(actor,ticket.id,cursor);if(!active.current)return;if(cursor&&r.items.some(m=>items.some(i=>i.id===m.id)))throw Error();setThread(r);setItems(cursor?[...items,...r.items]:r.items);}catch{if(active.current)setError("دریافت گفتگو تأیید نشد.");}finally{if(active.current)setBusy(false);}}
 const btn=(label:string,action:()=>void,off=false)=><Pressable accessibilityRole="button" disabled={off} style={[s.button,off&&{opacity:.5}]} onPress={action}><Text style={s.label}>{label}</Text></Pressable>;
 return <View style={{gap:8}}>
 {btn(thread?"دریافت دوباره گفتگو":"مشاهده گفتگو",()=>void load(null),busy)}
 {error&&<Text accessibilityRole="alert" style={s.text}>{error}</Text>}
 {thread&&<>{items.map(i=><View style={s.card} key={i.id}><Text style={s.label}>{i.sender==="SUPPORT"?"پشتیبانی":"فروشنده"}</Text><Text style={s.text}>{i.message}</Text></View>)}{thread.nextCursor&&btn("پیام‌های بعدی",()=>void load(thread.nextCursor),busy)}
 {thread.state!=="RESOLVED"&&<><TextInput style={s.input} accessibilityLabel="ادامه گفتگو" placeholder="پیام جدید" value={message} onChangeText={setMessage} maxLength={2000} editable={!locked}/>{btn("ارسال پیام",()=>{mutate("tickets/"+ticket.id+"/messages",{message:message.trim()});setThread(null);setItems([]);setMessage("");},locked||!message.trim())}</>}
 </>}
 </View>;
}
const rtl={writingDirection:"rtl",textAlign:"right",fontFamily:"Vazirmatn_400Regular"} as const;
const s=StyleSheet.create({card:{padding:8,backgroundColor:"#FAF8F5",borderRadius:8},button:{padding:10,borderRadius:8,minHeight:44,backgroundColor:"#EAF3EC",justifyContent:"center"},label:{...rtl,color:"#1C3F3A",fontFamily:"Vazirmatn_700Bold"},text:{...rtl,color:"#393632",fontSize:13},input:{...rtl,padding:10,borderWidth:1,borderColor:"#EAE6E1",borderRadius:8,minHeight:44}});
