"use client";
import {useCallback,useEffect,useRef,useState,type ChangeEvent,type FormEvent} from "react";
import Link from "next/link";
import {OrganizationOnboardingLink} from "./organization-onboarding-link";
import {OrganizationSignOut} from "./organization-sign-out";
import {type OnboardingCase,type OnboardingReceipt,type OnboardingAction,type DocumentKind,type OnboardingPage,documentLabels,documentStateLabels,onboardingLabels,onboardingDate,persianDigits,latinDigits,parseOnboardingCase,parseOnboardingPage,parseOnboardingReceipt} from "../lib/organization-onboarding";
import styles from "./organization-onboarding-panel.module.css";
const clean=(s:string)=>s.trim().replace(/[\r\n\t]+/g," ");
type LocalIntent={actor:string;action:OnboardingAction;body:string;key:string};
type Section="details"|"status"|"support";
const sections:Record<Section,{name:string;icon:string}>={details:{name:"تکمیل پرونده",icon:"M5 3h14v18H5z M8 8h8M8 12h8M8 16h6"},status:{name:"وضعیت بررسی",icon:"M3 3v18h18M8 17v-6m5 6V7m5 10V4"},support:{name:"پشتیبانی",icon:"M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18z M9 9a3 3 0 1 1 5 2c-2 1-2 2-2 3m0 3h.01"}};
function icon(d:string){return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={d}/></svg>}
async function base64(file:File){const bytes=new Uint8Array(await file.arrayBuffer());let result="";for(let i=0;i<bytes.length;i+=32768)result+=String.fromCharCode(...bytes.subarray(i,i+32768));return btoa(result);}
function errorMessage(code:number){return code===401?"برای ادامه وارد حساب شوید.":code===403||code===404?"پرونده برای این حساب در دسترس نیست.":code===409?"اطلاعات تغییر کرده یا مدارک کامل نیست. دوباره بررسی کنید.":"ارتباط با سامانه برقرار نشد.";}
const badge=(value:string,state:string)=><span className={styles.badge+" "+(["APPROVED"].includes(state)?styles.ok:["CORRECTION","SUBMITTED","PENDING","DRAFT"].includes(state)?styles.wait:state==="REJECTED"?styles.stop:"")}>{value}</span>;
export function OrganizationOnboardingPanel({reviewer=false,detailOnly=false}:{reviewer?:boolean;detailOnly?:boolean}){
 const api="/api/organization/onboarding/"+(reviewer?"reviewer":"representative")+"/";
 const [page,setPage]=useState(1),[data,setData]=useState<OnboardingPage|null>(null),[selected,setSelected]=useState<OnboardingCase|null>(null);
 const [loadState,setLoadState]=useState<"loading"|"ready"|"denied"|"error">("loading"),[needsLogin,setNeedsLogin]=useState(false),[notice,setNotice]=useState("");
 const [section,setSection]=useState<Section>("details"),[busy,setBusy]=useState(false),[pending,setPending]=useState(false);
 const [name,setName]=useState(""),[person,setPerson]=useState(""),[national,setNational]=useState(""),[contact,setContact]=useState("");
 const [note,setNote]=useState(""),[message,setMessage]=useState(""),[additional,setAdditional]=useState(false),[reviews,setReviews]=useState<Partial<Record<DocumentKind,"APPROVE"|"CORRECTION">>>({});
 const intent=useRef<LocalIntent|null>(null),locked=useRef(false),actorRef=useRef(""),selectionRef=useRef<string|null>(null),initialized=useRef(false),revision=useRef(0);
 // Query string is only a selection hint; server ownership is checked regardless.
 useEffect(()=>{if(reviewer&&!initialized.current){selectionRef.current=new URLSearchParams(window.location.search).get("onboarding");}initialized.current=true;},[reviewer]);
 const select=useCallback((item:OnboardingCase|null,force=false)=>{
  if(!item){selectionRef.current=null;setSelected(null);return;}
  if(force||selectionRef.current!==item.onboardingId){setName(item.organizationName);setPerson(item.representativeName);setNational(item.nationalIdentifier??"");setContact(item.contactDetails);setNote("");setMessage("");setReviews({});}
  selectionRef.current=item.onboardingId;setSelected(item);setAdditional(item.additionalRequired);
 },[]);
 const refresh=useCallback(async(signal?:AbortSignal,force=false)=>{
  const request=++revision.current;
  try{
   const r=await fetch(api+"list?page="+page,{cache:"no-store",credentials:"same-origin",redirect:"error",signal});
   if(signal?.aborted||request!==revision.current)return;
   if(!r.ok){setData(null);select(null);setNeedsLogin(r.status===401);setLoadState([401,403,404].includes(r.status)?"denied":"error");return;}
   const parsed=parseOnboardingPage(await r.json().catch(()=>null),reviewer,page);
   if(!parsed)throw Error("invalid response");
   if(signal?.aborted||request!==revision.current)return;
   const switched=!!actorRef.current&&actorRef.current!==parsed.accountId;
   if(switched){intent.current=null;setPending(false);selectionRef.current=null;select(null);setNotice("حساب تغییر کرده است. پرونده را دوباره انتخاب کنید.");}
   actorRef.current=parsed.accountId;setData(parsed);setLoadState("ready");
   const target=selectionRef.current;
   const item=parsed.items.find(x=>x.onboardingId===target)??(!reviewer?parsed.items[0]:undefined);
   if(item){select(item,force||switched);return;}
   if(target&&reviewer&&!switched){
    const detail=await fetch(api+encodeURIComponent(target),{cache:"no-store",credentials:"same-origin",redirect:"error",signal});
    if(signal?.aborted||request!==revision.current)return;
    const parsedDetail=detail.ok?parseOnboardingCase(await detail.json().catch(()=>null),reviewer):null;
    if(parsedDetail&&parsedDetail.onboardingId===target){select(parsedDetail,true);return;}
    select(null);
   }else select(null);
  }catch{if(!signal?.aborted&&request===revision.current){setData(null);select(null);setLoadState("error");}}
 },[api,page,reviewer,select]);
 useEffect(()=>{const a=new AbortController();void refresh(a.signal,true);return()=>a.abort();},[refresh]);
 useEffect(()=>{const check=()=>{if(document.visibilityState==="visible"&&!locked.current)void refresh(undefined,false);};window.addEventListener("focus",check);document.addEventListener("visibilitychange",check);return()=>{window.removeEventListener("focus",check);document.removeEventListener("visibilitychange",check);};},[refresh]);
 async function mutate(action:OnboardingAction,payload:Record<string,unknown>|null,afterSuccess=true):Promise<OnboardingReceipt|null>{
  if(locked.current||!data)return null;
  if(!intent.current){if(!payload)return null;intent.current={actor:data.accountId,action,body:JSON.stringify(payload),key:crypto.randomUUID()};}
  const current=intent.current;if(current.actor!==data.accountId){intent.current=null;setPending(false);setNotice("حساب تغییر کرده است.");return null;}
  locked.current=true;setBusy(true);setPending(true);setNotice("");
  try{
   // Check the session owner before retry; PII/file bytes stay only in memory.
   const live=await fetch(api+"list?page="+page,{cache:"no-store",credentials:"same-origin",redirect:"error"});
   const verified=live.ok?parseOnboardingPage(await live.json().catch(()=>null),reviewer,page):null;
   if(!verified||verified.accountId!==current.actor){intent.current=null;setPending(false);await refresh(undefined,true);setNotice("نشست معتبر نیست. دوباره وارد شوید.");return null;}
   const r=await fetch(api+current.action,{method:"POST",cache:"no-store",credentials:"same-origin",redirect:"error",headers:{"Content-Type":"application/json","Idempotency-Key":current.key,"X-Hana-Expected-Actor":current.actor},body:current.body});
   const raw=await r.json().catch(()=>null),receipt=parseOnboardingReceipt(raw);
   const submitted=JSON.parse(current.body);
   if(r.ok&&receipt&&receipt.onboardingId===submitted.onboardingId&&receipt.version===submitted.expectedVersion+1){
    intent.current=null;setPending(false);setNotice("تغییر با موفقیت ثبت شد.");if(afterSuccess)await refresh(undefined,current.action==="details"||current.action==="decide");return receipt;
   }
   if([400,401,403,404,409,429].includes(r.status)){intent.current=null;setPending(false);await refresh(undefined,true);setNotice(raw?.message||errorMessage(r.status));}
   else setNotice("نتیجه ثبت قطعی نیست؛ فقط همین درخواست را دوباره ارسال کنید.");
   return null;
  }catch{setNotice("نتیجه ثبت قطعی نیست؛ فقط همین درخواست را دوباره ارسال کنید.");return null;}
  finally{locked.current=false;setBusy(false);}
 }
 const item=selected;
 const disabled=busy||pending;
 const editable=item?.state==="DRAFT"||item?.state==="CORRECTION";
 const isDirty=!!item&&(clean(name)!==item.organizationName||clean(person)!==item.representativeName||latinDigits(national.trim())!==(item.nationalIdentifier??"")||clean(contact)!==item.contactDetails);
 const detailsPayload=(v:number)=>({onboardingId:item!.onboardingId,expectedVersion:v,organizationName:clean(name),representativeName:clean(person),nationalIdentifier:latinDigits(national.trim())||null,contactDetails:clean(contact)});
 async function save(e?:FormEvent){e?.preventDefault();if(item&&editable&&!disabled)await mutate("details",detailsPayload(item.version));}
 async function upload(e:ChangeEvent<HTMLInputElement>,kind:DocumentKind){
  const file=e.target.files?.[0];e.target.value="";if(!file||!item||!editable||disabled)return;
  if(file.size>2*1024*1024||file.size<12||!["application/pdf","image/png","image/jpeg"].includes(file.type)){setNotice("فایل PDF، JPG یا PNG حداکثر ۲ مگابایت انتخاب کنید.");return;}
  try{const contentBase64=await base64(file);await mutate("upload",{onboardingId:item.onboardingId,expectedVersion:item.version,kind,contentType:file.type,contentBase64});}catch{setNotice("خواندن فایل ممکن نبود.");}
 }
 async function submit(){
  if(!item||!editable||disabled||!clean(name)||!clean(person)||!clean(contact))return;
  let version=item.version;
  if(isDirty){const r=await mutate("details",detailsPayload(version),false);if(!r)return;version=r.version;}
  if(await mutate("submit",{onboardingId:item.onboardingId,expectedVersion:version}))setSection("status");
 }
 async function decide(decision:"APPROVE"|"CORRECTION"|"REJECT"){
  if(!item||disabled||item.state!=="SUBMITTED"||!clean(note))return;
  const documentDecisions=item.documents.flatMap(d=>d.fileId&&reviews[d.kind]?[{kind:d.kind,fileId:d.fileId,decision:reviews[d.kind],note:clean(note)}]:[]);
  await mutate("decide",{onboardingId:item.onboardingId,expectedVersion:item.version,decision,note:clean(note),additionalRequired:additional,documentDecisions});
 }
 const fileLink=(d:{fileId:string|null;kind:DocumentKind})=>d.fileId&&item?<a className={styles.smallButton} href={api+item.onboardingId+"/files/"+d.fileId} download>مشاهده مدرک</a>:null;
 const caseBadge=item&&badge(onboardingLabels[item.state],item.state);
 const readyDocuments=!!item&&item.documents.every(d=>((d.kind==="ADDITIONAL"&&!item.additionalRequired)||d.fileId!==null)&&d.state!=="CORRECTION");
 const finalReady=!!item&&item.documents.every(d=>(d.kind==="ADDITIONAL"&&!additional&&d.fileId===null)||d.state==="APPROVED"||reviews[d.kind]==="APPROVE");
 const correctionReady=!!item&&(Object.values(reviews).includes("CORRECTION")||additional&&item.documents.some(d=>d.kind==="ADDITIONAL"&&d.fileId===null));
 const messages=item&&<section className={styles.card}><h2>پشتیبانی پرونده</h2>{item.messages.length===0?<p>گفتگویی ثبت نشده است.</p>:item.messages.map(m=><article className={styles.message} key={m.id}><strong>{m.sender==="HANA"?"پشتیبانی حنا":"نماینده سازمان"}</strong><p>{persianDigits(m.message)}</p><small>{onboardingDate(m.createdAtUtc)}</small></article>)}{item.state!=="APPROVED"&&<form onSubmit={async e=>{e.preventDefault();if(clean(message)&&item){const r=await mutate("message",{onboardingId:item.onboardingId,expectedVersion:item.version,message:clean(message)});if(r)setMessage("");}}}><label>پیام شما<textarea maxLength={2000} value={message} onChange={e=>setMessage(e.target.value)} required disabled={disabled}/></label><button className={styles.primary} disabled={disabled||!clean(message)}>ارسال پیام</button></form>}</section>;
 const feedback=<>{notice&&<p className={styles.feedback} role="status">{notice}</p>}{pending&&<button type="button" className={styles.secondary} disabled={busy} onClick={()=>void mutate(intent.current!.action,null)}>تکرار همان درخواست</button>}</>;
 if(loadState!=="ready")return <main dir="rtl" className={styles.gate}><img src="/hana-logo.png" alt="حنا"/><h1>پرونده سازمان</h1><p role="status">{loadState==="loading"?"در حال دریافت پرونده…":loadState==="denied"?errorMessage(needsLogin?401:403):errorMessage(503)}</p>{needsLogin?<a className={styles.primary} href="/auth?returnTo=%2Forganization%2Fonboarding">ورود به حساب</a>:loadState==="error"?<button className={styles.secondary} onClick={()=>void refresh(undefined,true)}>تلاش دوباره</button>:null}<Link href={reviewer?"/admin/organizations":"/"}>بازگشت</Link></main>;
 const picker=<div className={styles.tableWrap}><table><thead><tr><th>نام سازمان</th><th>نوع سازمان</th><th>نماینده</th><th>وضعیت</th><th>عملیات</th></tr></thead><tbody>{data?.items.length?data.items.map(c=><tr key={c.onboardingId}><td>{c.organizationName}</td><td>{c.cooperationType==="SUPPORTIVE"?"حمایتی":c.cooperationType==="COMMERCIAL"?"خرید سازمانی":"هر دو"}</td><td>{c.representativeName}</td><td>{badge(onboardingLabels[c.state],c.state)}</td><td><a className={styles.smallButton} href={"/admin/organizations?onboarding="+c.onboardingId}>مشاهده پرونده</a></td></tr>):<tr><td colSpan={5}>پرونده‌ای ثبت نشده است.</td></tr>}</tbody></table></div>;
 const pagination=<div className={styles.pagination}><button className={styles.secondary} disabled={disabled||page<=1} onClick={()=>setPage(p=>p-1)}>قبلی</button><span>صفحه {new Intl.NumberFormat("fa-IR").format(page)}</span><button className={styles.secondary} disabled={disabled||data?.items.length!==20} onClick={()=>setPage(p=>p+1)}>بعدی</button></div>;
 if(reviewer)return <section id="onboarding-queue" className={styles.admin} dir="rtl">{!detailOnly&&<section className={styles.card}><header className={styles.cardHeader}><div><h2>بررسی پرونده‌های سازمان</h2><p>پرونده پس از تأیید اولیه، توسط نماینده سازمان تکمیل می‌شود.</p></div><button className={styles.secondary} disabled={disabled} onClick={()=>void refresh(undefined,true)}>تازه‌سازی</button></header>{picker}{pagination}</section>}{feedback}{detailOnly&&!item&&<p role="status">پرونده در دسترس نیست. <Link href="/admin/organizations">بازگشت به درخواست‌ها</Link></p>}{item&&<><div className={styles.reviewGrid}><section className={styles.card+" "+styles.statusCard}><h2>پرونده {item.organizationName}</h2>{caseBadge}<dl className={styles.facts}><div><dt>نوع سازمان</dt><dd>{item.cooperationType==="SUPPORTIVE"?"حمایتی":item.cooperationType==="COMMERCIAL"?"خرید سازمانی":"هر دو"}</dd></div><div><dt>نماینده</dt><dd>{item.representativeName}</dd></div><div><dt>شماره موبایل</dt><dd dir="ltr">{persianDigits(item.representativeMobileMasked)}</dd></div><div><dt>شناسه ملی</dt><dd>{item.nationalIdentifierRegistered?"ثبت شده · محرمانه":"ثبت نشده"}</dd></div><div><dt>نشانی و تماس سازمان</dt><dd>{persianDigits(item.contactDetails)||"ثبت نشده"}</dd></div><div><dt>آخرین تغییر</dt><dd>{onboardingDate(item.updatedAtUtc)}</dd></div></dl>{["DRAFT","CORRECTION"].includes(item.state)&&<OrganizationOnboardingLink/>}<h3>مدارک ارسال‌شده</h3>{item.documents.map(d=><article className={styles.document} key={d.kind}><div><strong>{documentLabels[d.kind]}</strong><p>{badge(documentStateLabels[d.state],d.state)} {fileLink(d)}</p>{d.note&&<p>{persianDigits(d.note)}</p>}</div>{item.state==="SUBMITTED"&&d.fileId&&d.state!=="APPROVED"&&<label>نتیجه بررسی مدرک<select aria-label={"نتیجه بررسی "+documentLabels[d.kind]} value={reviews[d.kind]??""} disabled={disabled} onChange={e=>setReviews(v=>({...v,[d.kind]:(e.target.value||undefined) as "APPROVE"|"CORRECTION"|undefined}))}><option value="">انتخاب کنید</option><option value="APPROVE">تأیید مدرک</option><option value="CORRECTION">نیازمند اصلاح</option></select></label>}</article>)}</section><section className={styles.card}><h2>تصمیم بررسی نهایی</h2>{item.reviewNote&&<p className={styles.notice}>{persianDigits(item.reviewNote)}</p>}{item.state==="SUBMITTED"?<><label>توضیحات و دلیل تصمیم<textarea maxLength={1000} value={note} onChange={e=>setNote(e.target.value)} disabled={disabled}/></label><label className={styles.check}><input type="checkbox" checked={additional} disabled={disabled} onChange={e=>setAdditional(e.target.checked)}/>مدرک تکمیلی لازم است</label><p className={styles.notice}>در صورت نقص، پرونده به پنل سازمان برمی‌گردد. مدارک تأییدشده محفوظ می‌مانند.</p><div className={styles.actions}><button className={styles.success} disabled={disabled||!clean(note)||!finalReady} onClick={()=>void decide("APPROVE")}>تأیید نهایی</button><button className={styles.secondary} disabled={disabled||!clean(note)||!correctionReady} onClick={()=>void decide("CORRECTION")}>درخواست اصلاح</button><button className={styles.danger} disabled={disabled||!clean(note)} onClick={()=>void decide("REJECT")}>رد پرونده</button></div></>:<p>پرونده در وضعیت {onboardingLabels[item.state]} است.</p>}<div className={styles.notice}><strong>وضعیت دسترسی سازمان</strong><p>{item.state==="APPROVED"?"دسترسی پنل سازمان فعال شده است.":"مدیریت افراد، امور مالی و اعتبار فقط پس از تأیید نهایی فعال می‌شوند."}</p></div></section></div><details className={styles.collapsible}><summary>پشتیبانی پرونده</summary>{messages}</details></>}</section>;
 if(!item)return <main className={styles.gate} dir="rtl"><img src="/hana-logo.png" alt="حنا"/><h1>پرونده سازمان</h1><p>درخواست تأیید اولیه برای این حساب ثبت نشده است.</p><Link href="/organization">بازگشت به پنل سازمان</Link><OrganizationSignOut/></main>;
 const steps=["تأیید اولیه","تکمیل پرونده","بررسی مدارک","فعال‌سازی پنل"];
 const currentStep=item.state==="APPROVED"?4:item.state==="SUBMITTED"?3:2;
 const nav=<nav aria-label="مسیرهای پرونده سازمان">{(Object.keys(sections) as Section[]).map(k=><button type="button" className={section===k?styles.active:undefined} key={k} disabled={disabled} aria-current={section===k?"page":undefined} onClick={()=>setSection(k)}>{icon(sections[k].icon)}{sections[k].name}</button>)}</nav>;
 return <div className={styles.shell} dir="rtl"><aside className={styles.sidebar}><div className={styles.brand}><img src="/hana-logo.png" alt="حنا"/><strong>{item.representativeName}</strong><span>نماینده سازمان</span></div>{nav}<OrganizationSignOut sidebar/></aside><div className={styles.content}><header className={styles.mobileHeader}><img src="/hana-logo.png" alt="حنا"/><div><strong>{item.representativeName}</strong><span>نماینده سازمان</span></div><OrganizationSignOut/></header><div className={styles.mobileNav}>{nav}</div><main><header className={styles.heading}><h1>{section==="details"?"تکمیل پرونده سازمان":section==="status"?"وضعیت پرونده سازمان":"پشتیبانی پرونده"}</h1><p>{section==="status"?"نتیجه بررسی مدارک و اصلاح پرونده":section==="support"?"گفتگو درباره تکمیل پرونده سازمان":"پس از تأیید اولیه درخواست، مشخصات و مدارک را تکمیل کنید."}</p></header>{data&&data.items.length>1&&<section className={styles.card}><label>پرونده سازمان<select disabled={disabled} value={item.onboardingId} onChange={e=>select(data.items.find(x=>x.onboardingId===e.target.value)??null,true)}>{data.items.map(c=><option value={c.onboardingId} key={c.onboardingId}>{c.organizationName}</option>)}</select></label>{pagination}</section>}{feedback}{section==="details"&&editable&&<section className={styles.steps} aria-label="مراحل تکمیل پرونده">{steps.map((s,i)=><div key={s}><span className={i+1===currentStep?styles.currentStep:i+1<currentStep?styles.doneStep:""}>{new Intl.NumberFormat("fa-IR").format(i+1)}</span><strong>{s}</strong>{i<steps.length-1&&<b aria-hidden="true">←</b>}</div>)}</section>}{item.state==="APPROVED"?<section className={styles.card}><h2>پرونده تأیید شد</h2><p>پنل کامل سازمان در دسترس است.</p><Link className={styles.primary} href="/organization">ورود به پنل سازمان</Link></section>:section==="support"?messages:section==="status"||!editable?<section className={styles.card}><h2>پرونده {item.organizationName}</h2>{caseBadge}{item.reviewNote&&<div className={styles.notice}><h3>توضیح بررسی حنا</h3><p>{persianDigits(item.reviewNote)}</p></div>}<div className={styles.tableWrap}><table><thead><tr><th>مدرک</th><th>وضعیت</th><th>آخرین ارسال</th><th>عملیات</th></tr></thead><tbody>{item.documents.filter(d=>d.kind!=="ADDITIONAL"||item.additionalRequired||d.fileId!==null).map(d=><tr key={d.kind}><td>{documentLabels[d.kind]}</td><td>{badge(documentStateLabels[d.state],d.state)}</td><td>{d.uploadedAtUtc?onboardingDate(d.uploadedAtUtc):"ثبت نشده"}</td><td>{fileLink(d)}{editable&&d.state!=="APPROVED"&&<button className={styles.smallButton} onClick={()=>setSection("details")}>بارگذاری مجدد</button>}</td></tr>)}</tbody></table></div>{editable&&<p className={styles.notice}>پس از اصلاح، پرونده را دوباره برای بررسی ارسال کنید. مدارک تأییدشده محفوظ می‌مانند.</p>}<div className={styles.actions}>{editable&&<button className={styles.primary} disabled={disabled} onClick={()=>setSection("details")}>اصلاح و ارسال مجدد</button>}<button className={styles.secondary} onClick={()=>setSection("support")} disabled={disabled}>پشتیبانی</button></div></section>:<section className={styles.card}><header className={styles.cardHeader}><h2>مشخصات سازمان و مدارک</h2>{caseBadge}</header><form onSubmit={save}><div className={styles.formGrid}><label>نام حقوقی سازمان *<input value={name} maxLength={200} onChange={e=>setName(e.target.value)} required disabled={disabled}/></label><label>نوع سازمان<input value={item.cooperationType==="SUPPORTIVE"?"حمایتی":item.cooperationType==="COMMERCIAL"?"خرید سازمانی":"هر دو"} readOnly/></label><label>شناسه ملی سازمان (در صورت نیاز)<input value={persianDigits(national)} inputMode="numeric" maxLength={11} onChange={e=>setNational(latinDigits(e.target.value))} disabled={disabled}/></label><label>نام و نام خانوادگی نماینده *<input value={person} maxLength={120} onChange={e=>setPerson(e.target.value)} required disabled={disabled}/></label><label className={styles.wide}>نشانی و اطلاعات تماس سازمان<textarea value={contact} maxLength={1000} onChange={e=>setContact(e.target.value)} disabled={disabled}/></label></div><h3>مدارک موردنیاز سازمان</h3><div className={styles.documents}>{item.documents.map(d=><article className={styles.document} key={d.kind}><strong>{documentLabels[d.kind]}{d.kind==="ADDITIONAL"&&item.additionalRequired?" *":""}</strong>{badge(documentStateLabels[d.state],d.state)}{d.note&&<p>{persianDigits(d.note)}</p>}{fileLink(d)}{d.state!=="APPROVED"&&<label className={styles.upload}><span>{d.fileId?"بارگذاری مجدد":"بارگذاری فایل"}</span><input type="file" aria-label={documentLabels[d.kind]} accept=".pdf,.jpg,.jpeg,.png" disabled={disabled} onChange={e=>void upload(e,d.kind)}/></label>}</article>)}</div><p className={styles.notice}>فهرست مدارک براساس نوع سازمان و نتیجه بررسی تعیین می‌شود؛ امور مالی و اعتبار پس از تأیید نهایی فعال می‌شوند.</p><div className={styles.actions}><button type="button" className={styles.primary} disabled={disabled||!readyDocuments||!clean(contact)||!clean(name)||!clean(person)} onClick={()=>void submit()}>ارسال پرونده برای بررسی</button><button type="submit" className={styles.secondary} disabled={disabled||!clean(name)||!clean(person)}>ذخیره پیش‌نویس</button></div></form></section>}</main></div></div>;
}
