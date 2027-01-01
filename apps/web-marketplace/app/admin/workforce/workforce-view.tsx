"use client";
import Link from "next/link";
import {useCallback,useEffect,useRef,useState,type FormEvent} from "react";
import {type Capabilities,type Lead,type OpsOrder,type OpsStore,type Staff,type StaffListItem,type Permission,type LeadStatus,permissionLabels,permissions,leadLabels,mobile,parseCapabilities,parseLead,parseStaff,parseStaffListItem,parseOpsOrder,parseOpsStore,row} from "../../../lib/workforce-contract";
import {adminRial,adminTime,parseAdminClientResourceList,type AdminSettlement,type AdminWithdrawal} from "../../../lib/admin-operations";
import styles from "./page.module.css";
import userStyles from "../../../components/admin-users.module.css";
import {onboardingLabels} from "../../../lib/organization-onboarding";

class AccessError extends Error{constructor(public status:number,message:string){super(message);}}
async function read(path:string,signal?:AbortSignal):Promise<unknown>{
 const response=await fetch(path,{cache:"no-store",credentials:"same-origin",redirect:"error",signal});
 const value=await response.json().catch(()=>null);
 if(!response.ok)throw new AccessError(response.status,value?.message||"دریافت اطلاعات ناموفق بود.");
 return value;
}
const base="/api/admin/workforce/";
const showTime=(value:string)=>new Intl.DateTimeFormat("fa-IR",{dateStyle:"short",timeStyle:"short",timeZone:"Asia/Tehran"}).format(new Date(value));
const faDigits=(value:string)=>value.replace(/[0-9]/g,x=>"۰۱۲۳۴۵۶۷۸۹"[Number(x)]);
const showCount=(value:number)=>new Intl.NumberFormat("fa-IR").format(value);
const displayMoney=(rial:number)=>rial%10===0?showCount(rial/10)+" تومان":adminRial(rial);
const financeStates:Record<string,string>={READY_FOR_BANK_TRANSFER:"آماده بررسی بانکی",FINANCE_REVIEW_REQUIRED:"نیازمند بررسی مالی",FINANCE_REVIEW_PENDING:"در انتظار بررسی مالی",OWNERSHIP_VERIFICATION_PENDING:"در انتظار احراز حساب",CANCELLED:"لغوشده",CANCELLED_REFUNDED:"لغو و برگشت وجه"};
const typeLabel={SUPPORTIVE:"حمایتی",COMMERCIAL:"خرید سازمانی",BOTH:"هر دو"};
const orderLabels:Record<string,string>={PAID:"ثبت‌شده",PREPARING:"آماده‌سازی",READY_FOR_PICKUP:"آماده دریافت",COLLECTED:"تحویل‌شده",CANCELLED:"لغوشده"};
const shippingLabels:Record<string,string>={PICKUP:"دریافت حضوری",UNVERIFIED:"وضعیت ارسال در دسترس نیست",NOT_CONFIRMED:"ارسال تأیید نشده",NOT_RECORDED:"ارسال ثبت نشده",RECEIVED:"درخواست ارسال ثبت شد",PROMISED:"در انتظار پیک",SEARCHING_COURIER:"جستجوی پیک",COURIER_ASSIGNED:"پیک تعیین شد",ARRIVED_PICKUP:"پیک به فروشگاه رسید",HANDED_TO_COURIER:"تحویل به پیک",PICKED_UP:"تحویل به پیک",IN_TRANSIT:"در حال ارسال",ARRIVED_DROPOFF:"پیک به مقصد رسید",DELIVERED:"تحویل شد",CANCELLED:"لغوشده",FAILED:"ناموفق",UNAVAILABLE:"وضعیت ارسال در دسترس نیست"};
type Intent={accountId:string,path:string,body:string,key:string};
export function Workforce({view="all",embedded=false}:{view?:"all"|"users"|"organizations"|"orders"|"finance";embedded?:boolean}){
 const show=useCallback((v:string)=>view==="all"||view===v,[view]);
 const titles={all:"مدیریت حنا",users:"کاربران و کارکنان",organizations:"سازمان‌ها",orders:"کالا و سفارش‌ها",finance:"امور مالی"};
 const [caps,setCaps]=useState<Capabilities|null>(null),[error,setError]=useState(""),[loading,setLoading]=useState(true);
 const [staff,setStaff]=useState<StaffListItem[]>([]),[staffPage,setStaffPage]=useState(1),[leads,setLeads]=useState<Lead[]>([]),[leadPage,setLeadPage]=useState(1),[orders,setOrders]=useState<OpsOrder[]>([]),[orderPage,setOrderPage]=useState(1);
 const [stores,setStores]=useState<OpsStore[]>([]),[storePage,setStorePage]=useState(1);
 const [settlements,setSettlements]=useState<AdminSettlement[]>([]),[withdrawals,setWithdrawals]=useState<AdminWithdrawal[]>([]),[settlementPage,setSettlementPage]=useState(1),[withdrawalPage,setWithdrawalPage]=useState(1);
 const [notice,setNotice]=useState(""),[busy,setBusy]=useState(false),[pending,setPending]=useState(false);
 const [phone,setPhone]=useState(""),[selected,setSelected]=useState<Staff|null>(null),[chosen,setChosen]=useState<Permission[]>([]),[unverified,setUnverified]=useState(false);
 const [firstName,setFirstName]=useState(""),[lastName,setLastName]=useState(""),[jobTitle,setJobTitle]=useState(""),[operationsManager,setOperationsManager]=useState(false);
 function selectStaff(account:Staff,verified=true){setSelected(account);setChosen(account.permissions);setUnverified(!verified);setFirstName(account.profile?.firstName??"");setLastName(account.profile?.lastName??"");setJobTitle(account.profile?.jobTitle??"");setOperationsManager(account.profile?.operationsManager===true);}
 const [managerPhone,setManagerPhone]=useState(""),[manager,setManager]=useState<Staff|null>(null),[organizationId,setOrganizationId]=useState("");
 const [shipping,setShipping]=useState<Record<string,string>>({});
 const lock=useRef(false),intent=useRef<Intent|null>(null);
 const clear=()=>{setStaff([]);setLeads([]);setOrders([]);setStores([]);setSettlements([]);setWithdrawals([]);setSelected(null);setManager(null);setShipping({});setCaps(null);};
 function parseList<T,>(value:unknown,p:number,parser:(v:unknown)=>T|null):T[]{
  const r=row(value);if(!r||r.page!==p||!Array.isArray(r.items))throw Error("پاسخ سامانه قابل تأیید نیست.");
  const items=r.items.map(parser);if(items.some(x=>x===null))throw Error("پاسخ سامانه قابل تأیید نیست.");return items as T[];
 }
 const refresh=useCallback(async(signal?:AbortSignal)=>{
  try{
   const next=parseCapabilities(await read(base+"capabilities",signal));if(!next)throw Error("وضعیت دسترسی قابل تأیید نیست.");
   if(signal?.aborted)return;setCaps(next);setError("");
   if(intent.current&&next.accountId!==intent.current.accountId){intent.current=null;setPending(false);setSelected(null);setManager(null);}
   const results=await Promise.all([
    next.admin&&show("users")?read(base+"staff?page="+staffPage,signal):null,
    next.support&&show("organizations")?read(base+"organization-leads?page="+leadPage,signal):null,
    next.operations&&show("orders")?read(base+"orders?page="+orderPage,signal):null,
    next.finance&&show("finance")?read("/api/admin/operations/settlements?page="+settlementPage,signal):null,
    next.finance&&show("finance")?read("/api/admin/operations/withdrawals?page="+withdrawalPage,signal):null,
    next.operations&&show("orders")?read(base+"stores?page="+storePage,signal):null
   ]);
   if(signal?.aborted)return;
   setStaff(results[0]?parseList(results[0],staffPage,parseStaffListItem):[]);
   setLeads(results[1]?parseList(results[1],leadPage,parseLead):[]);
   setOrders(results[2]?parseList(results[2],orderPage,parseOpsOrder):[]);
   setStores(results[5]?parseList(results[5],storePage,parseOpsStore):[]);
   const settlements=next.finance&&show("finance")?parseAdminClientResourceList("settlements",results[3]):[];
   const withdrawals=next.finance&&show("finance")?parseAdminClientResourceList("withdrawals",results[4]):[];
   if(!settlements||!withdrawals)throw Error("پاسخ مالی قابل تأیید نیست.");
   setSettlements(settlements as AdminSettlement[]);setWithdrawals(withdrawals as AdminWithdrawal[]);
  }catch(e){if(signal?.aborted)return;clear();setError(e instanceof Error?e.message:"خطا در دریافت اطلاعات.");}
  finally{if(!signal?.aborted)setLoading(false);}
 },[staffPage,leadPage,orderPage,storePage,settlementPage,withdrawalPage,show]);
 useEffect(()=>{const controller=new AbortController();void refresh(controller.signal);return()=>controller.abort();},[refresh]);
 async function lookup(e:FormEvent,managerLookup=false){
  e.preventDefault();const normalized=mobile(managerLookup?managerPhone:phone);if(!normalized){setNotice("شماره موبایل معتبر وارد کنید.");return;}
  if(lock.current||intent.current||!caps?.admin)return;lock.current=true;setBusy(true);setNotice("");
  try{
   const response=await fetch(base+"find-account",{method:"POST",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify({mobile:normalized})});
   const data=await response.json().catch(()=>null);if(!response.ok)throw new AccessError(response.status,data?.message||"حساب پیدا نشد.");
   const account=parseStaff(data);if(!account)throw Error("پاسخ حساب قابل تأیید نیست.");
   if(managerLookup)setManager(account);else selectStaff(account);
  }catch(e){if(managerLookup)setManager(null);else setSelected(null);if(e instanceof AccessError&&[401,403].includes(e.status)){clear();await refresh();}setNotice(e instanceof Error?e.message:"جست‌وجو ناموفق بود.");}
  finally{lock.current=false;setBusy(false);}
 }
 async function mutate(path:string,value:unknown){
  if(lock.current||!caps)return;
  if(!intent.current)intent.current={accountId:caps.accountId,path,body:JSON.stringify(value),key:crypto.randomUUID()};
  const current=intent.current;if(current.accountId!==caps.accountId){intent.current=null;setPending(false);return;}
  lock.current=true;setBusy(true);setPending(true);setNotice("");
  try{
   // Re-check actor and current permission before retry; never replay an
   // intent under a different signed-in account after a tab/session switch.
   const live=parseCapabilities(await read(base+"capabilities"));
   if(!live||live.accountId!==current.accountId){intent.current=null;setPending(false);clear();setError("حساب تغییر کرده است. دوباره وارد شوید.");return;}
   const response=await fetch(base+current.path,{method:"POST",cache:"no-store",headers:{"Content-Type":"application/json","Idempotency-Key":current.key,"X-Hana-Expected-Actor":current.accountId},body:current.body});
   const data=await response.json().catch(()=>null);
   if(response.status===200&&data&&typeof data==="object"){
    intent.current=null;setPending(false);setNotice("تغییر ثبت شد.");setSelected(null);setManager(null);
    if(current.path==="open-onboarding")setNotice("تأیید اولیه ثبت شد. نماینده احراز‌شده می‌تواند مدارک را در پنل خود تکمیل کند.");
    await refresh();
   }else if([400,401,403,404,409,429].includes(response.status)){
    intent.current=null;setPending(false);setSelected(null);setManager(null);await refresh();setNotice(data?.message||"درخواست انجام نشد.");
   }else setNotice("نتیجه قطعی نیست؛ فقط همین درخواست را تکرار کنید.");
  }catch(e){
   if(e instanceof AccessError&&[401,403].includes(e.status)){intent.current=null;setPending(false);clear();setError("دسترسی معتبر نیست.");}
   else setNotice("نتیجه قطعی نیست؛ فقط همین درخواست را تکرار کنید.");
  }finally{lock.current=false;setBusy(false);}
 }
 async function ship(order:OpsOrder){
  if(!caps?.operations)return;
  try{
   const result=row(await read("/api/support/commerce/orders/"+order.orderId+"/shipping"));
   if(!result||result.orderId!==order.orderId||typeof result.shippingState!=="string")throw Error();
   setShipping(s=>({...s,[order.orderId]:shippingLabels[String(result.shippingState)]||"وضعیت ارسال در دسترس نیست"}));
  }catch(e){if(e instanceof AccessError&&[401,403].includes(e.status)){clear();await refresh();}else setShipping(s=>({...s,[order.orderId]:"وضعیت ارسال در دسترس نیست"}));}
 }
 const disabled=busy||pending;
 async function logout(){
  if(disabled||lock.current)return;
  lock.current=true;setBusy(true);setNotice("");
  try{
   const response=await fetch("/api/auth/session",{method:"DELETE",cache:"no-store",credentials:"same-origin",redirect:"error"});
   if(response.status===204||response.status===401){clear();window.location.assign("/auth?returnTo=%2Fadmin%2Fworkforce");return;}
   setNotice("خروج تأیید نشد؛ دوباره تلاش کنید.");
  }catch{setNotice("خروج تأیید نشد؛ دوباره تلاش کنید.");}
  finally{lock.current=false;setBusy(false);}
 }
 const Root=embedded?"div":"main";
 return <Root className={styles.main+(embedded?" "+userStyles.panel:"")} dir="rtl">
  {!embedded&&<header className={styles.header}><div>{view==="all"&&<img src="/hana-logo.png" alt="حنا"/>}<h1>{titles[view]}</h1>{view==="all"&&<p>همکاران، کاربران و درخواست‌های همکاری</p>}</div><div className={styles.actions}>{view==="all"&&<Link href="/">بازگشت به حنا</Link>}{view==="all"&&caps&&<button disabled={disabled} onClick={()=>void logout()}>خروج از حساب</button>}</div></header>}
  {loading?<p role="status">در حال دریافت اطلاعات…</p>:!caps?<section className={styles.card}><p role="alert">{error||"دسترسی مدیریتی فعال نیست."}</p><Link href="/auth?returnTo=%2Fadmin%2Fworkforce">ورود به حساب کاربری</Link></section>:<>
   {view==="all"&&<nav className={styles.nav} aria-label="دسترسی‌های شما">{caps.admin&&<Link href="/admin/operations">عملیات مدیریت</Link>}{caps.support&&<Link href="/support">پشتیبانی سفارش‌ها</Link>}{caps.support&&<Link href="/support/organizations">پشتیبانی سازمان‌ها</Link>}{caps.admin&&<a href="#staff">مدیریت کارکنان</a>}{caps.support&&<a href="#leads">درخواست‌های همکاری</a>}{caps.operations&&<a href="#orders">عملیات سفارش‌ها</a>}{caps.finance&&<a href="#finance">امور مالی</a>}{caps.finance&&<Link href="/admin/workforce/organization-credit-requests">بررسی طرح‌های سازمانی</Link>}</nav>}
   {!embedded&&<div className={styles.actions}><button disabled={busy||pending} onClick={()=>void refresh()}>به‌روزرسانی</button>{pending&&<button disabled={busy} onClick={()=>void mutate("",{})}>تکرار همان درخواست</button>}</div>}
   {notice&&<p role="status" className={styles.notice}>{notice}</p>}
   {caps.admin&&show("users")&&<section className={styles.card} id="staff"><div className={userStyles.staffHeader}><h2>مدیریت کارکنان</h2>{embedded&&<button disabled={busy||pending} onClick={()=>void refresh()}>به‌روزرسانی</button>}</div>{embedded&&pending&&<button disabled={busy} onClick={()=>void mutate("",{})}>تکرار همان درخواست</button>}<p>کارمند ابتدا با شماره موبایل خودش وارد حنا می‌شود. سپس نام، نام خانوادگی، عنوان شغلی و دسترسی تخصصی او تعیین می‌شود.</p>
    <form className={styles.form} onSubmit={lookup}><label>شماره موبایل تأییدشده<input value={phone} maxLength={11} inputMode="tel" dir="ltr" onChange={e=>{setPhone(faDigits(e.target.value));setSelected(null);}} required/></label><button disabled={disabled}>جست‌وجو</button></form>
    {selected&&<div className={styles.inner}><b>{selected.name??"نام ثبت نشده"} · {unverified?"شماره موبایل هنوز تأیید نشده است":"حساب تأیید شد"}</b>{selected.administrator?<p>این حساب مدیر کل است؛ از اینجا قابل تغییر نیست.</p>:<><fieldset disabled={disabled||unverified} className={userStyles.staffIdentity}><legend>مشخصات همکار</legend><label>نام *<input required maxLength={60} value={firstName} onChange={e=>setFirstName(e.target.value)}/></label><label>نام خانوادگی *<input required maxLength={60} value={lastName} onChange={e=>setLastName(e.target.value)}/></label><label>عنوان شغلی *<input required maxLength={120} value={jobTitle} onChange={e=>setJobTitle(e.target.value)}/></label></fieldset><fieldset disabled={disabled||unverified} className={styles.checks}><legend>سطح دسترسی</legend>{permissions.map(p=><label key={p}><input type="checkbox" checked={chosen.includes(p)} onChange={e=>{setChosen(c=>e.target.checked?[...c,p]:c.filter(x=>x!==p));if(p==="OPERATIONS"&&!e.target.checked)setOperationsManager(false);}}/>{permissionLabels[p]}</label>)}<label><input type="checkbox" checked={operationsManager} disabled={!chosen.includes("OPERATIONS")} onChange={e=>setOperationsManager(e.target.checked)}/>مدیر عملیات</label></fieldset><button disabled={disabled||unverified||!firstName.trim()||!lastName.trim()||!jobTitle.trim()||!chosen.length} onClick={()=>void mutate("set-profile-access",{accountId:selected.accountId,expectedPermissions:selected.permissions,permissions:chosen,firstName:firstName.trim(),lastName:lastName.trim(),jobTitle:jobTitle.trim(),operationsManager,expectedProfileVersion:selected.profile?.version??0})}>ذخیره مشخصات و دسترسی</button><button className={styles.danger} disabled={disabled||selected.permissions.length===0} onClick={()=>{if(window.confirm("تمام دسترسی‌های کاری این حساب لغو شود؟"))void mutate("set-access",{accountId:selected.accountId,expectedPermissions:selected.permissions,permissions:[]});}}>غیرفعال‌کردن دسترسی کاری</button></>}</div>}
    <h3>فهرست کارکنان</h3>{staff.length===0?<p>کارمندی ثبت نشده است.</p>:<div className={userStyles.staffTable}><div className={userStyles.staffRow+" "+userStyles.staffHead}><span>نام و نام خانوادگی</span><span>موبایل</span><span>عنوان شغلی</span><span>دسترسی‌ها</span><span>وضعیت</span><span>عملیات</span></div>{staff.map(item=><div className={userStyles.staffRow} key={item.accountId}><span><small className={userStyles.dataLabel}>نام</small><b>{item.name??"نام ثبت نشده"}</b></span><span><small className={userStyles.dataLabel}>موبایل</small><bdi dir="ltr">{faDigits(item.mobileMasked)}</bdi></span><span><small className={userStyles.dataLabel}>عنوان شغلی</small>{item.profile?.jobTitle??"ثبت نشده"}</span><span><small className={userStyles.dataLabel}>دسترسی‌ها</small>{item.permissions.map(p=>permissionLabels[p]).concat(item.profile?.operationsManager?["مدیر عملیات"]:[]).join("، ")||"بدون دسترسی"}</span><span><small className={userStyles.dataLabel}>وضعیت</small><span className={item.verified&&item.permissions.length?userStyles.verified:userStyles.pending}>{!item.verified?"تأیید نشده":item.permissions.length?"فعال":"غیرفعال"}</span></span><button disabled={disabled||item.administrator} onClick={()=>{selectStaff(item,item.verified);setNotice("");}}>ویرایش</button></div>)}</div>}
    <Pager page={staffPage} count={staff.length} set={setStaffPage} disabled={disabled}/>
   </section>}
   {caps.support&&show("organizations")&&<section className={styles.card} id="leads"><h2>درخواست‌های همکاری</h2><p>پیگیری درخواست‌های سازمانی (خرید سازمانی، حمایتی یا هر دو)</p>{leads.length===0?<p>درخواستی ثبت نشده است.</p>:leads.map(lead=><article className={styles.inner} key={lead.id}><div className={styles.title}><h3>{lead.organizationName}</h3><span className={styles.badge}>{leadLabels[lead.status]}</span></div><div className={styles.detail}><span>{typeLabel[lead.cooperationType]}</span><span>{showCount(lead.coveredPeople)} نفر</span><span>{lead.representativeName}</span><span dir="ltr">{faDigits(lead.representativeMobile)}</span><span>{showTime(lead.updatedAtUtc)}</span></div><div className={styles.actions}>
    {lead.status==="NEW"&&<button disabled={disabled} onClick={()=>void mutate("lead-status",{leadId:lead.id,expectedVersion:lead.version,status:"FOLLOW_UP" satisfies LeadStatus})}>شروع پیگیری</button>}
    {lead.status==="FOLLOW_UP"&&<button disabled={disabled} onClick={()=>void mutate("lead-status",{leadId:lead.id,expectedVersion:lead.version,status:"AGREED" satisfies LeadStatus})}>ثبت توافق</button>}
    {["NEW","FOLLOW_UP"].includes(lead.status)&&<button className={styles.danger} disabled={disabled} onClick={()=>void mutate("lead-status",{leadId:lead.id,expectedVersion:lead.version,status:"REJECTED" satisfies LeadStatus})}>رد درخواست</button>}
    {caps.admin&&lead.status==="AGREED"&&!lead.organizationId&&!lead.onboardingId&&<button disabled={disabled} onClick={()=>void mutate("open-onboarding",{leadId:lead.id,expectedVersion:lead.version})}>تأیید اولیه و تکمیل مدارک توسط سازمان</button>}
    {lead.onboardingId&&lead.onboardingState&&<><span className={styles.badge}>{onboardingLabels[lead.onboardingState]}</span>{caps.admin&&<a href={"/admin/organizations?onboarding="+lead.onboardingId+"#onboarding-queue"}>مشاهده پرونده</a>}</>}
    {caps.admin&&lead.organizationId&&<button disabled={disabled} onClick={()=>{setOrganizationId(lead.organizationId!);setManager(null);}}>تعیین مدیر سازمان</button>}
   </div></article>)}<Pager page={leadPage} count={leads.length} set={setLeadPage} disabled={disabled}/>
    {caps.admin&&organizationId&&<div className={styles.inner}><h3>تعیین مدیر سازمان</h3><p>مدیر سازمان باید ابتدا با موبایل خودش وارد حنا شده باشد.</p><form className={styles.form} onSubmit={e=>void lookup(e,true)}><label>شماره موبایل مدیر<input value={managerPhone} onChange={e=>{setManagerPhone(e.target.value);setManager(null);}} dir="ltr" inputMode="tel" required maxLength={11}/></label><button disabled={disabled}>جست‌وجو</button></form>{manager&&<><p>حساب مدیر تأیید شد.</p><button disabled={disabled} onClick={()=>void mutate("appoint-manager",{organizationId,accountId:manager.accountId})}>ثبت دسترسی مدیر سازمان</button></>}</div>}
   </section>}
   {caps.operations&&show("orders")&&<section className={styles.card} id="orders"><h2>عملیات سفارش‌ها</h2><h3>فروشگاه‌ها</h3>{stores.length?stores.map(store=><div className={styles.listrow} key={store.sellerId}><span>{store.name}</span><span className={styles.badge}>{store.active?"فعال":"غیرفعال"}</span></div>):<p>فروشگاهی ثبت نشده است.</p>}<Pager page={storePage} count={stores.length} set={setStorePage} disabled={disabled}/><h3>سفارش‌ها</h3>{orders.length===0?<p>سفارشی وجود ندارد.</p>:orders.map(order=><article className={styles.inner} key={order.orderId}><div className={styles.title}><b>سفارش <bdi dir="ltr">{faDigits(order.orderId.slice(0,8))}</bdi></b><span>{orderLabels[order.orderState]||"در حال بررسی"}</span></div><p>{order.fulfillmentMode==="PICKUP"?"دریافت حضوری":"ارسال سفارش"}</p><button disabled={busy} onClick={()=>void ship(order)}>بررسی وضعیت ارسال</button>{shipping[order.orderId]&&<p role="status">{shipping[order.orderId]}</p>}</article>)}<Pager page={orderPage} count={orders.length} set={setOrderPage} disabled={disabled}/></section>}
   {caps.finance&&show("finance")&&<section className={styles.card} id="finance"><h2>امور مالی</h2><h3>صورتحساب‌های فروشنده</h3>{settlements.length?settlements.map(s=><article className={styles.inner} key={s.id}><div className={styles.title}><b>سفارش <bdi dir="ltr">{faDigits(s.orderId.slice(0,8))}</bdi></b><span className={styles.badge}>{financeStates[s.state]??"وضعیت نامشخص"}</span></div><div className={styles.detail}><span>فروش {displayMoney(s.grossRial)}</span><span>بازپرداخت {displayMoney(s.refundRial)}</span><span>جریمه {displayMoney(s.penaltyRial)}</span><span>کارمزد {displayMoney(s.fixedFeeRial)}</span><b>خالص {displayMoney(s.netRial)}</b></div></article>):<p>صورتحسابی ثبت نشده است.</p>}<Pager page={settlementPage} count={settlements.length} set={setSettlementPage} disabled={disabled}/><h3>برداشت‌های کیف پول</h3>{withdrawals.length?withdrawals.map(w=><article className={styles.inner} key={w.id}><div className={styles.title}><b>{displayMoney(w.amountRial)}</b><span className={styles.badge}>{financeStates[w.state]??"وضعیت نامشخص"}</span></div><div className={styles.detail}><span>ثبت: {adminTime(w.requestedAtUtc)}</span><span>سررسید: {adminTime(w.dueAtUtc)}</span>{w.slaEscalated&&<b>نیازمند پیگیری</b>}</div></article>):<p>درخواست برداشتی ثبت نشده است.</p>}<Pager page={withdrawalPage} count={withdrawals.length} set={setWithdrawalPage} disabled={disabled}/></section>}
  </>}
 </Root>;
}
function Pager({page,count,set,disabled}:{page:number,count:number,set:(p:number)=>void,disabled:boolean}){
 return <div className={styles.actions}><button disabled={disabled||page===1} onClick={()=>set(page-1)}>قبلی</button><span>صفحه {showCount(page)}</span><button disabled={disabled||count<20||page>=10000} onClick={()=>set(page+1)}>بعدی</button></div>;
}
