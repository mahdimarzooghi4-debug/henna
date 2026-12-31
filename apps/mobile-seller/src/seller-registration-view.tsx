import {useEffect,useRef,useState} from "react";
import {Alert,Pressable,StyleSheet,Text,TextInput,View} from "react-native";
import * as Crypto from "expo-crypto";
import {NativeCoordinateMapPicker} from "../../mobile-consumer/src/native-coordinate-map-picker.tsx";
import {type SellerPreflight} from "../../web-marketplace/lib/seller-draft-preflight.ts";
import type {ReferenceProvince,ReferenceCity} from "../../web-marketplace/lib/seller-location-reference.ts";
import {RegistrationError,registrationPending,type RegistrationPending,type RegistrationStatus,type RegistrationAmendment,type SellerRegistrationClient} from "./seller-registration.ts";
import {blankRegistration as blank,restoredRegistrationForm as formValue,registrationStageInput,type RegistrationForm as Form,type Draft} from "./seller-registration-form.ts";
const stepLabels=["اطلاعات اولیه","نوع متقاضی","احراز هویت","اطلاعات کسب‌وکار","محدوده فعالیت","اطلاعات تکمیلی","بازبینی و ثبت نهایی","وضعیت درخواست"];
const statusStepLabels:Record<string,string>={IDENTITY:"اطلاعات هویتی",BUSINESS:"اطلاعات کسب‌وکار",ACTIVITY:"محدوده فعالیت",ADDITIONAL:"اطلاعات تکمیلی",REVIEW:"بررسی درخواست"};
const statusLabels={UNDER_REVIEW:"در حال بررسی",NEEDS_INFORMATION:"نیازمند تکمیل اطلاعات",APPROVED:"تأیید شده",REJECTED:"رد شده"};
export function SellerRegistrationView({client,actor,onRefreshGate,onSignOut}:{client:SellerRegistrationClient;actor:string;onRefreshGate:()=>void;onSignOut:()=>void}){
 const [draft,setDraft]=useState<Draft|null>(null),[form,setForm]=useState<Form>(blank),[step,setStep]=useState(0),[busy,setBusy]=useState(false),[error,setError]=useState(""),[blocked,setBlocked]=useState(false),[pending,setPending]=useState<RegistrationPending|null>(null),[confirmed,setConfirmed]=useState(false),[categories,setCategories]=useState<{id:string;name:string}[]>([]),[provinces,setProvinces]=useState<ReferenceProvince[]>([]),[cities,setCities]=useState<ReferenceCity[]>([]),[status,setStatus]=useState<RegistrationStatus|null>(null),[amend,setAmend]=useState<RegistrationAmendment|null>(null),[amendText,setAmendText]=useState(""),[amendUrl,setAmendUrl]=useState(""),[notice,setNotice]=useState(""),[referenceReload,setReferenceReload]=useState(0);
 const lock=useRef(false),alive=useRef(true);
 const report=(e:unknown)=>{if(e instanceof RegistrationError&&e.status===401){onRefreshGate();return;}setError(e instanceof Error?e.message:"اطلاعات قابل تأیید نیست.");};
 const set=(key:keyof Form,value:Form[keyof Form])=>{setForm(v=>({...v,[key]:value}));setConfirmed(false);};
 async function loadStatus(){
  const s=await client.status(actor);if(!alive.current)return;setStatus(s);
  if(s.overallStatus==="NEEDS_INFORMATION"){const a=await client.amendment(actor);if(!alive.current)return;setAmend(a);setAmendText(a.amendment?.responseText??"");setAmendUrl(a.amendment?.referenceUrl??"");}else setAmend(null);
 }
 async function apply(d:SellerPreflight,advance=true){
  if(!alive.current)return;
  if(d.status==="signedOut"){onRefreshGate();return;}
  if(d.status==="unavailable")throw new RegistrationError(503);
  if(d.status==="new"){setDraft(null);setForm({...blank});setStep(1);return;}
  setDraft(d);setForm(formValue(d));
  if(d.status==="submitted"){setStep(8);await loadStatus();}else if(advance)setStep(Math.min(7,d.completedStep+1));
 }
 async function reload(){
  if(lock.current)return;lock.current=true;setBusy(true);setError("");setNotice("");
  try{const p=await client.pendingSubmission();if(!alive.current)return;setPending(p);await apply(await client.draft(actor));setBlocked(false);}
  catch(e){setBlocked(true);report(e);}finally{lock.current=false;if(alive.current)setBusy(false);}
 }
 useEffect(()=>{alive.current=true;void reload();return()=>{alive.current=false};},[actor]);
 useEffect(()=>{let current=true;if(step===4){setCategories([]);void client.categories(actor).then(v=>{if(current)setCategories(v)}).catch(e=>{if(current)report(e)});}if(step===5){setProvinces([]);void client.provinces().then(v=>{if(current)setProvinces(v)}).catch(e=>{if(current)report(e)});}return()=>{current=false};},[actor,step,referenceReload]);
 useEffect(()=>{let current=true;setCities([]);if(step===5&&form.activityProvinceId)void client.cities(form.activityProvinceId).then(v=>{if(current)setCities(v)}).catch(e=>{if(current)report(e)});return()=>{current=false};},[step,form.activityProvinceId,referenceReload]);
 const checked=registrationStageInput(step,form);
 const locked=busy||blocked||!!pending;
 async function save(){
  if(lock.current||locked||!checked)return;
  if(step===4&&!categories.some(c=>c.id===form.businessCategoryId)||step===5&&(!provinces.some(p=>p.id===form.activityProvinceId)||!cities.some(c=>c.id===form.activityCityId&&c.provinceId===form.activityProvinceId))){setError("انتخاب از فهرست معتبر لازم است.");return;}
  setError("");setNotice("");lock.current=true;setBusy(true);
  try{const d=await client.save(actor,checked.stage,draft?.revision??0,checked.body);await apply(d);setNotice("اطلاعات این مرحله در سرور ذخیره شد.");}
  catch(e){if(!(e instanceof RegistrationError)||![400,403].includes(e.status))setBlocked(true);report(e);}
  finally{lock.current=false;if(alive.current)setBusy(false);}
 }
 async function submit(existing?:RegistrationPending){
  if(lock.current||blocked||(!existing&&(!confirmed||draft?.status!=="restored"||draft.completedStep!==6)))return;
  const p=existing??registrationPending(actor,draft!.revision,Crypto.randomUUID());if(p.accountId!==actor)return;
  setError("");setNotice("");lock.current=true;setBusy(true);
  try{const result=await client.submit(p);setPending(null);await apply(result);setNotice("درخواست برای بررسی ارسال شد؛ فعال‌سازی مستقل است.");}
  catch(e){try{const p=await client.pendingSubmission();setPending(p);if(!p)setBlocked(true);}catch{setBlocked(true);}report(e);}
  finally{lock.current=false;if(alive.current)setBusy(false);}
 }
 async function saveAmendment(send:boolean){
  if(lock.current||!amend||locked)return;lock.current=true;setBusy(true);setError("");setNotice("");
  try{
   if(send){if(!amend.amendment||amendText!==amend.amendment.responseText||amendUrl.trim()!==(amend.amendment.referenceUrl??""))throw new RegistrationError(400);const s=await client.submitAmendment(actor,amend.revision,amend.amendment.id);setStatus(s);setAmend(null);setNotice("پاسخ اصلاحی دوباره برای بررسی ارسال شد.");}
   else{const a=await client.saveAmendment(actor,amend.revision,amendText.trim(),amendUrl.trim()||null);setAmend(a);setAmendText(a.amendment?.responseText??"");setAmendUrl(a.amendment?.referenceUrl??"");setNotice("پاسخ اصلاحی ذخیره شد؛ برای ارسال دوباره تأیید کنید.");}
  }catch(e){if(!(e instanceof RegistrationError)||e.status!==400)setBlocked(true);report(e);}finally{lock.current=false;if(alive.current)setBusy(false);}
 }
 const button=(label:string,action:()=>void,disabled=false,secondary=false)=><Pressable accessibilityRole="button" accessibilityState={{disabled}} disabled={disabled} onPress={action} style={[styles.button,secondary&&styles.secondary,disabled&&styles.disabled]}><Text style={secondary?styles.secondaryText:styles.buttonText}>{label}</Text></Pressable>;
 const field=(label:string,k:keyof Form,maxLength:number,numeric=false)=><View style={styles.field}><Text style={styles.label}>{label}</Text><TextInput accessibilityLabel={label} placeholder={label} maxLength={maxLength} editable={!locked} value={String(form[k]??"")} onChangeText={v=>set(k,v)} keyboardType={numeric?"number-pad":"default"} style={styles.input}/></View>;
 const toggle=(label:string,value:boolean,action:()=>void)=><Pressable accessibilityRole="checkbox" accessibilityState={{checked:value,disabled:locked}} disabled={locked} onPress={action} style={styles.choice}><Text style={styles.label}>{value?"✓ ":"○ "}{label}</Text></Pressable>;
 const choices=(label:string,items:{id:string;name:string}[],value:string,action:(id:string)=>void)=><ChoicePicker label={label} items={items} value={value} action={action} disabled={locked}/>;
 const reset=()=>Alert.alert("بازخوانی پرونده","تغییرات ذخیره‌نشده این مرحله کنار گذاشته می‌شود. آخرین نسخه سرور را دریافت می‌کنید.",[{text:"انصراف",style:"cancel"},{text:"بازخوانی",onPress:()=>void reload()}]);
 return <View style={styles.panel}>
  <Text style={styles.title}>درخواست همکاری فروشندگان حنا</Text>
  <Text style={styles.muted}>حساب شما با شماره تأییدشده وارد شده است. ثبت درخواست هرگز به معنای فعال‌شدن پنل نیست. پس از هر مرحله، «ذخیره و ادامه» را بزنید؛ اطلاعات ذخیره‌نشده ممکن است با خروج از اپ از دست بروند.</Text>
  {step>0&&<><Text style={styles.kicker}>مرحله {new Intl.NumberFormat("fa-IR").format(step)} از ۸ — {stepLabels[step-1]}</Text><View style={styles.progress}>{stepLabels.map((_,i)=><View key={i} style={[styles.progressBit,i<step&&styles.progressDone]}/>)}</View></>}
  {busy&&<Text accessibilityRole="alert" style={styles.muted}>در حال بررسی سرور…</Text>}{error&&<Text accessibilityRole="alert" style={styles.error}>{error}</Text>}{notice&&<Text accessibilityRole="alert" style={styles.muted}>{notice}</Text>}
  {pending&&<View style={styles.card}><Text style={styles.label}>{pending.accountId===actor?"نتیجه ارسال نهایی قبلی قطعی نیست؛ فقط همان درخواست را بررسی کنید.":"درخواست قبلی متعلق به حساب دیگری است؛ به حساب اولیه برگردید."}</Text>{button("بررسی همان ارسال نهایی",()=>void submit(pending),busy||blocked||pending.accountId!==actor)}</View>}
  {blocked&&button("بازخوانی نسخه سرور",reset,busy,true)}
  {step===1&&<>{field("نام فروشگاه","storeName",120)}{field("نام مسئول فروشگاه","ownerName",120)}{field("شماره موبایل تأییدشده","phone",11,true)}{field("شهر یا منطقه","city",120)}{field("نشانی اولیه فروشگاه","address",500)}{field("کدپستی","postalCode",10,true)}</>}
  {step===2&&<>{draft&&<Text style={styles.muted}>فروشگاه: {draft.fields.storeName} | {draft.fields.city}</Text>}{button("ویرایش اطلاعات اولیه",()=>setStep(1),locked||draft?.completedStep!==1,true)}{choices("شخصیت متقاضی",[{id:"NATURAL",name:"شخص حقیقی"},{id:"LEGAL",name:"شخص حقوقی"}],form.applicantType,id=>set("applicantType",id))}</>}
  {step===3&&<>{button("تغییر نوع متقاضی",()=>setStep(2),locked||draft?.completedStep!==2,true)}{form.applicantType==="NATURAL"?<>{field("کد ملی","nationalCode",10,true)}<Text style={styles.muted}>احراز هویت از سرویس حنا انجام می‌شود؛ بدون پاسخ معتبر ادامه ممکن نیست.</Text></>:<>{field("شناسه ملی شرکت","legalNationalId",11,true)}{field("نام حقوقی","legalName",180)}{field("شماره ثبت (اختیاری)","legalRegistrationNumber",20,true)}{field("کد اقتصادی (اختیاری)","legalEconomicCode",20,true)}{field("نام نماینده","legalRepresentativeName",120)}{field("موبایل نماینده","legalRepresentativePhone",11,true)}<Text style={styles.muted}>اطلاعات حقوقی ثبت می‌شوند، نه تأیید خودکار هویت شرکت.</Text></>}</>}
  {step===4&&<>{button("تازه‌سازی دسته‌بندی کسب‌وکار",()=>setReferenceReload(v=>v+1),locked,true)}{choices("دسته کسب‌وکار",categories,form.businessCategoryId,id=>set("businessCategoryId",id))}{field("نام کسب‌وکار","businessName",180)}{field("شرح فعالیت","businessDescription",500)}{field("تلفن کسب‌وکار","businessPhone",11,true)}{choices("نوع فعالیت",[{id:"GOOD",name:"کالا"},{id:"SERVICE",name:"خدمات"},{id:"BOTH",name:"کالا و خدمات"}],form.offeringType,id=>set("offeringType",id))}</>}
  {step===5&&<>{button("تازه‌سازی فهرست استان‌ها و شهرها",()=>setReferenceReload(v=>v+1),locked,true)}{choices("استان",provinces,form.activityProvinceId,id=>{setForm(v=>({...v,activityProvinceId:id,activityCityId:"",activityLatitude:null,activityLongitude:null}));})}{choices("شهر",cities,form.activityCityId,id=>setForm(v=>({...v,activityCityId:id,activityLatitude:null,activityLongitude:null})))}{field("نشانی محل فعالیت","activityAddress",500)}<NativeCoordinateMapPicker disabled={locked} value={form.activityLatitude!==null&&form.activityLongitude!==null?{latitude:form.activityLatitude,longitude:form.activityLongitude}:null} onChange={p=>setForm(v=>({...v,activityLatitude:p.latitude,activityLongitude:p.longitude}))}/>{form.activityLatitude!==null?<><Text style={styles.muted}>موقعیت انتخاب شد: {persianDigits(String(form.activityLatitude))}، {persianDigits(String(form.activityLongitude))}</Text>{button("حذف موقعیت انتخابی",()=>setForm(v=>({...v,activityLatitude:null,activityLongitude:null})),locked,true)}</>:<Text style={styles.muted}>انتخاب موقعیت روی نقشه اختیاری است؛ آدرس و شهر الزامی هستند.</Text>}{field("ساعات فعالیت","activityHours",180)}{field("محدوده ارائه خدمت","serviceArea",240)}{toggle("تحویل توسط فروشگاه",form.sellerDelivery,()=>set("sellerDelivery",!form.sellerDelivery))}{toggle("تحویل حضوری",form.pickup,()=>set("pickup",!form.pickup))}</>}
  {step===6&&<>{field("نام مسئول ثبت‌نام","registrationContactName",120)}{field("سمت مسئول (اختیاری)","registrationContactRole",120)}{field("موبایل جایگزین (اختیاری)","backupPhone",11,true)}{field("وب‌سایت یا شبکه اجتماعی (اختیاری)","websiteOrSocial",300)}{field("ایمیل (اختیاری)","businessEmail",254)}{field("ساعات پاسخ‌گویی","responseHours",180)}<Text style={styles.muted}>در حال حاضر بارگذاری مدارک الزامی نیست.</Text></>}
  {step>=1&&step<=6&&button("ذخیره و ادامه",()=>void save(),locked||!checked)}
  {step===7&&draft&&<><Text style={styles.label}>خلاصه اطلاعات ثبت‌شده</Text><Text style={styles.muted}>هر گروه را باز کنید و جزئیات ثبت‌شده را بررسی کنید. بدون تأیید شما درخواست ارسال نمی‌شود.</Text><ReviewSummary draft={draft}/>{toggle("صحت اطلاعات ثبت‌شده را تأیید می‌کنم.",confirmed,()=>setConfirmed(v=>!v))}{button("ثبت نهایی درخواست",()=>void submit(),locked||!confirmed)}</>}
  {step===8&&<>{status?<><View style={styles.card}><Text style={styles.title}>{statusLabels[status.overallStatus]}</Text><Text style={styles.label}>کد پیگیری: {status.trackingCode}</Text><Text style={styles.muted}>زمان ثبت: {new Intl.DateTimeFormat("fa-IR",{dateStyle:"medium",timeStyle:"short"}).format(new Date(status.submittedAtUtc))}</Text><Text style={styles.muted}>نوع متقاضی: {status.applicantType==="LEGAL"?"حقوقی":"حقیقی"}</Text><Text style={styles.muted}>هویت: {status.identityStatus==="VERIFIED"?"تأیید شده":"ثبت شده"}</Text>{status.reviewedAtUtc&&<Text style={styles.muted}>زمان بررسی: {new Intl.DateTimeFormat("fa-IR",{dateStyle:"medium"}).format(new Date(status.reviewedAtUtc))}</Text>}{status.activatedAtUtc&&<Text style={styles.muted}>زمان فعال‌سازی: {new Intl.DateTimeFormat("fa-IR",{dateStyle:"medium"}).format(new Date(status.activatedAtUtc))}</Text>}{status.reviewReason&&<Text style={styles.muted}>{status.reviewReason}</Text>}<Text style={styles.muted}>{status.sellerPanelEnabled?"فعال‌سازی ثبت شده؛ دسترسی را دوباره بررسی کنید.":status.overallStatus==="APPROVED"&&status.activatedAtUtc?"پنل غیرفعال است؛ وضعیت فروشندگی را از حنا پیگیری کنید.":"دسترسی پنل هنوز فعال نیست."}</Text></View><View style={styles.card}><Text style={styles.label}>مراحل پرونده</Text>{status.steps.map(s=><View key={s.key} style={styles.summary}><Text style={styles.label}>{statusStepLabels[s.key]}</Text><Text style={styles.muted}>{s.status==="COMPLETED"?"تکمیل شده":statusLabels[s.status as keyof typeof statusLabels]}</Text></View>)}</View>{amend&&<View style={styles.card}><Text style={styles.label}>تکمیل پرونده طبق پیام بررسی‌کننده</Text><Text style={styles.muted}>{amend.reviewerReason}</Text><Text style={styles.label}>پاسخ و توضیحات اصلاحی</Text><TextInput placeholder="توضیحات لازم برای بررسی مجدد" accessibilityLabel="پاسخ اصلاحی" value={amendText} onChangeText={setAmendText} maxLength={2000} multiline editable={!locked} style={[styles.input,{minHeight:110}]}/><Text style={styles.label}>نشانی مرجع (اختیاری)</Text><TextInput placeholder="https://…" accessibilityLabel="نشانی مرجع اختیاری" value={amendUrl} onChangeText={setAmendUrl} maxLength={500} editable={!locked} style={styles.input}/>{button("ذخیره پاسخ اصلاحی",()=>void saveAmendment(false),locked||!amendText.trim())}{button("ارسال مجدد برای بررسی",()=>Alert.alert("ارسال پاسخ","پاسخ ذخیره‌شده برای بررسی مجدد فرستاده شود؟",[{text:"انصراف",style:"cancel"},{text:"ارسال",onPress:()=>void saveAmendment(true)}]),locked||!amend.amendment||amendText!==amend.amendment.responseText||amendUrl.trim()!==(amend.amendment.referenceUrl??""))}</View>}</>:<Text style={styles.muted}>وضعیت پیگیری در دسترس نیست.</Text>}{button("بررسی وضعیت فعال‌سازی پنل",onRefreshGate,busy,true)}</>}
  {step>0&&!blocked&&button("تازه‌سازی اطلاعات ثبت‌شده",reset,busy,true)}
  {button("خروج از حساب",()=>Alert.alert("خروج","اطلاعات ذخیره‌نشده این مرحله کنار گذاشته می‌شود؛ ادامه پرونده با ورود مجدد ممکن است.",[{text:"انصراف",style:"cancel"},{text:"خروج",style:"destructive",onPress:onSignOut}]),busy,true)}
 </View>;
}
const persianDigits=(v:string)=>v.replace(/[0-9]/g,n=>"۰۱۲۳۴۵۶۷۸۹"[Number(n)]);
type ReviewRow=[string,string|null|undefined];
function ReviewGroup({title,summary,rows}:{title:string;summary:string;rows:ReviewRow[]}){
 const [expanded,setExpanded]=useState(false);
 return <View style={styles.card}>
  <Pressable accessibilityRole="button" accessibilityLabel={title+"؛ "+(expanded?"بستن جزئیات":"مشاهده جزئیات")} accessibilityState={{expanded}} onPress={()=>setExpanded(v=>!v)} style={{gap:5}}>
   <View style={{flexDirection:"row-reverse",justifyContent:"space-between",alignItems:"center",gap:6}}><Text style={styles.label}>{title}</Text><Text style={styles.kicker}>{expanded?"−":"+"}</Text></View>
   <Text style={styles.muted}>{summary}</Text>
  </Pressable>
  {expanded&&rows.map(([key,value])=><View key={key} style={styles.summary}><Text style={styles.label}>{key}</Text><Text style={styles.muted}>{value||"ثبت نشده"}</Text></View>)}
 </View>;
}
function ReviewSummary({draft:d}:{draft:Draft}){
 const legal=d.applicantType==="LEGAL",identity=d.identityStatus==="VERIFIED"?"تأیید شده":"ثبت شده";
 const offering=d.offeringType==="GOOD"?"کالا":d.offeringType==="SERVICE"?"خدمت":"کالا و خدمت";
 const area=[d.activityProvinceName,d.activityCityName].filter(Boolean).join("، ")||"ثبت نشده";
 const coords=d.activityLatitude!==null&&d.activityLongitude!==null?persianDigits(d.activityLatitude.toFixed(6)+"، "+d.activityLongitude.toFixed(6)):"انتخاب نشده";
 const delivery=[d.sellerDelivery?"تحویل فروشگاه":"",d.pickup?"حضوری":""].filter(Boolean).join("، ")||"ثبت نشده";
 const identityRows:ReviewRow[]=[["نوع متقاضی",legal?"حقوقی":"حقیقی"],["هویت",identity]],legalRows:ReviewRow[]=[["شناسه ملی",persianDigits(d.legalNationalId??"")],["نام حقوقی",d.legalName],["شماره ثبت",persianDigits(d.legalRegistrationNumber??"")],["کد اقتصادی",persianDigits(d.legalEconomicCode??"")],["نماینده",d.legalRepresentativeName],["موبایل نماینده",persianDigits(d.legalRepresentativePhone??"")]];
 return <>
  <ReviewGroup title="اطلاعات اولیه فروشگاه" summary={d.fields.storeName+" · "+d.fields.city} rows={[["فروشگاه",d.fields.storeName],["مسئول",d.fields.ownerName],["موبایل",persianDigits(d.fields.phone)],["شهر",d.fields.city],["نشانی اولیه",d.fields.address],["کدپستی",persianDigits(d.fields.postalCode)]]}/>
  <ReviewGroup title="اطلاعات هویتی" summary={(legal?"شخص حقوقی":"شخص حقیقی")+" · "+identity} rows={[...identityRows,...(legal?legalRows:[["کد ملی (پوشیده)",persianDigits(d.nationalCodeMasked??"")] as ReviewRow])]}/>
  <ReviewGroup title="اطلاعات کسب‌وکار" summary={[d.businessName,d.businessCategoryName,offering].filter(Boolean).join(" · ")} rows={[["نام کسب‌وکار",d.businessName],["دسته",d.businessCategoryName],["شرح",d.businessDescription],["تلفن",persianDigits(d.businessPhone??"")],["نوع عرضه",offering]]}/>
  <ReviewGroup title="محدوده فعالیت" summary={area+" · "+delivery} rows={[["استان و شهر",area],["نشانی محل فعالیت",d.activityAddress],["مختصات",coords],["ساعات فعالیت",persianDigits(d.activityHours??"")],["محدوده ارائه خدمت",d.serviceArea],["روش تحویل",delivery]]}/>
  <ReviewGroup title="اطلاعات تکمیلی و تماس" summary={[d.registrationContactName,persianDigits(d.responseHours??"")].filter(Boolean).join(" · ")} rows={[["مسئول ثبت‌نام",d.registrationContactName],["سمت",d.registrationContactRole],["موبایل جایگزین",persianDigits(d.backupPhone??"")],["وب‌سایت یا شبکه اجتماعی",d.websiteOrSocial],["ایمیل",d.businessEmail],["ساعات پاسخ‌گویی",persianDigits(d.responseHours??"")]]}/>
 </>;
}
function ChoicePicker({label,items,value,action,disabled}:{label:string;items:{id:string;name:string}[];value:string;action:(id:string)=>void;disabled:boolean}){
 const [query,setQuery]=useState(""),[page,setPage]=useState(0);const filtered=items.filter(i=>i.name.includes(query.trim()));const shown=filtered.slice(page*15,page*15+15),selected=items.find(i=>i.id===value);
 return <View style={styles.field}><Text style={styles.label}>{label}{selected?" · "+selected.name:""}</Text>{items.length>15&&<TextInput accessibilityLabel={"جست‌وجوی "+label} placeholder={"جست‌وجوی "+label} value={query} editable={!disabled} onChangeText={v=>{setQuery(v);setPage(0)}} style={styles.input}/>}
 {items.length===0?<Text style={styles.muted}>فهرست معتبر در دسترس نیست.</Text>:shown.length===0?<Text style={styles.muted}>نتیجه‌ای پیدا نشد.</Text>:shown.map(i=><Pressable accessibilityRole="radio" accessibilityState={{checked:i.id===value,disabled}} key={i.id} disabled={disabled} onPress={()=>action(i.id)} style={[styles.choice,i.id===value&&styles.selected]}><Text style={styles.label}>{i.id===value?"✓ ":""}{i.name}</Text></Pressable>)}
 {filtered.length>15&&<View style={{flexDirection:"row",justifyContent:"space-between"}}><Pressable accessibilityRole="button" disabled={disabled||page===0} onPress={()=>setPage(v=>Math.max(0,v-1))}><Text style={[styles.label,page===0&&styles.disabled]}>قبلی</Text></Pressable><Text style={styles.muted}>صفحه {new Intl.NumberFormat("fa-IR").format(page+1)}</Text><Pressable accessibilityRole="button" disabled={disabled||(page+1)*15>=filtered.length} onPress={()=>setPage(v=>v+1)}><Text style={[styles.label,(page+1)*15>=filtered.length&&styles.disabled]}>بعدی</Text></Pressable></View>}</View>;
}
const styles=StyleSheet.create({panel:{gap:14,width:"100%"},title:{fontFamily:"Vazirmatn_700Bold",fontSize:21,color:"#204B43",textAlign:"right"},kicker:{fontFamily:"Vazirmatn_700Bold",fontSize:15,color:"#B5523B",textAlign:"right"},label:{fontFamily:"Vazirmatn_700Bold",color:"#204B43",fontSize:14,textAlign:"right"},muted:{fontFamily:"Vazirmatn_400Regular",color:"#706963",fontSize:13,lineHeight:22,textAlign:"right"},error:{fontFamily:"Vazirmatn_400Regular",color:"#A33E30",textAlign:"right"},field:{gap:5},input:{borderColor:"#d8d0c8",borderWidth:1,borderRadius:10,padding:12,backgroundColor:"#fff",fontFamily:"Vazirmatn_400Regular",color:"#203a34",textAlign:"right"},button:{backgroundColor:"#B5523B",borderRadius:10,padding:13},buttonText:{fontFamily:"Vazirmatn_700Bold",color:"white",textAlign:"center"},secondary:{backgroundColor:"#fff",borderWidth:1,borderColor:"#d8d0c8"},secondaryText:{fontFamily:"Vazirmatn_700Bold",color:"#204B43",textAlign:"center"},disabled:{opacity:.4},choice:{borderWidth:1,borderColor:"#d8d0c8",borderRadius:10,padding:11,backgroundColor:"#fff"},selected:{backgroundColor:"#e5efe8",borderColor:"#204B43"},card:{gap:10,padding:13,borderWidth:1,borderColor:"#d8d0c8",borderRadius:14,backgroundColor:"#fff"},summary:{gap:3,borderBottomWidth:1,borderColor:"#ece5df",paddingBottom:8},progress:{flexDirection:"row-reverse",gap:4},progressBit:{flex:1,height:5,borderRadius:5,backgroundColor:"#e9e2dd"},progressDone:{backgroundColor:"#B5523B"}});
