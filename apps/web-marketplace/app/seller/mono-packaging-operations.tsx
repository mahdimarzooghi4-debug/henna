"use client";

import {reviewSellerActor,reviewOffers,reviewCatalogProduct,reviewPackaging} from "./review-seller-data";
import {useEffect,useRef,useState,type FormEvent} from "react";
import {commerceId,staffGet,staffPost,StaffCommerceError,type StaffOffer,type StaffIntent} from "../../lib/staff-commerce";
import {parseMonoPackagingCommand,parseMonoPackagingProjection,matchesMonoPackagingCommand,type MonoPackagingCommand,type StaffMonoPackagingProfile} from "../../lib/mono-packaging-contract";
import {prepareMonoPackagingIntent,readMonoPackagingIntent,restoreMonoPackagingIntent} from "../../lib/web-pending-mono-packaging";
import {restoreSellerCommerceIntent,clearSellerCommerceIntent,subscribeSellerCommerceIntent} from "../../lib/web-pending-staff-commerce";
import styles from "./mono-packaging.module.css";

type Draft={bagCount:string;loadClass:string;estimatedWeightKg:string;estimatedVolumeM3:string;packageCount:string;fragile:string;liquid:string;keepUpright:string;temperatureClass:string};
const empty:Draft={bagCount:"",loadClass:"",estimatedWeightKg:"",estimatedVolumeM3:"",packageCount:"",fragile:"",liquid:"",keepUpright:"",temperatureClass:""};
function fromFields(value:StaffMonoPackagingProfile|MonoPackagingCommand):Draft{
  const s=(v:number|boolean|string|null)=>v===null?"":String(v);
  return {bagCount:s(value.bagCount),loadClass:value.loadClass,estimatedWeightKg:s(value.estimatedWeightKg),
    estimatedVolumeM3:s(value.estimatedVolumeM3),packageCount:s(value.packageCount),fragile:s(value.fragile),
    liquid:s(value.liquid),keepUpright:s(value.keepUpright),temperatureClass:s(value.temperatureClass)};
}
function toCommand(productId:string,version:number,d:Draft){
  const n=(v:string)=>v.trim()===""?null:Number(v);
  const flag=(v:string)=>v===""?null:v==="true";
  return parseMonoPackagingCommand({productId,expectedVersion:version,shipmentModel:"BAG_BASED",bagCount:n(d.bagCount),loadClass:d.loadClass,
    estimatedWeightKg:n(d.estimatedWeightKg),estimatedVolumeM3:n(d.estimatedVolumeM3),packageCount:n(d.packageCount),
    fragile:flag(d.fragile),liquid:flag(d.liquid),keepUpright:flag(d.keepUpright),temperatureClass:d.temperatureClass||null});
}
async function account(signal?:AbortSignal):Promise<string>{
  const response=await fetch("/api/auth/session",{cache:"no-store",credentials:"same-origin",redirect:"error",signal,headers:{Accept:"application/json"}});
  if(!response.ok)throw Error("نشست فروشنده قابل تأیید نیست.");
  const value:unknown=await response.json();
  if(!value||typeof value!=="object"||!("authenticated" in value)||value.authenticated!==true||
     !("accountId" in value)||!commerceId(value.accountId))throw Error("نشست فروشنده قابل تأیید نیست.");
  return value.accountId.toLowerCase();
}
async function sameAccount(expected:string,signal?:AbortSignal){if(await account(signal)!==expected)throw Error("حساب فروشنده تغییر کرده است؛ به حساب اولیه برگردید.");}
function profileList(raw:unknown):StaffMonoPackagingProfile[]{
  if(!Array.isArray(raw)||raw.length>20)throw Error("پاسخ بسته‌بندی قابل تأیید نیست.");
  const result=raw.map(parseMonoPackagingProjection);
  if(result.some(x=>x===null)||new Set(result.map(x=>x?.productId)).size!==result.length)throw Error("پاسخ بسته‌بندی قابل تأیید نیست.");
  return result as StaffMonoPackagingProfile[];
}
async function findProfile(id:string,actor:string,signal:AbortSignal):Promise<StaffMonoPackagingProfile|null>{
  const seen=new Set<string>();
  // Existing list contract, never infer absence from a partial page or failed request.
  for(let page=1;page<=9999;page++){
    const items=profileList(await staffGet<unknown>("seller","mono-packaging-profiles?page="+page,signal,actor));
    for(const entry of items){if(seen.has(entry.productId))throw Error("فهرست بسته‌بندی تغییر کرده است؛ دوباره دریافت کنید.");seen.add(entry.productId);}
    const found=items.find(x=>x.productId===id);
    if(found)return found;
    if(items.length<20)return null;
  }
  throw Error("کامل بودن فهرست بسته‌بندی قابل تأیید نیست.");
}
type Selection={id:string;name:string;version:number};
export function SellerMonoPackaging({review=false}:{review?:boolean}={}){
  const [actor,setActor]=useState<string|null>(null);
  const [offers,setOffers]=useState<StaffOffer[]|null>(null);
  const [page,setPage]=useState(1);
  const [selected,setSelected]=useState<Selection|null>(null);
  const [draft,setDraft]=useState<Draft>(empty);
  const [pending,setPending]=useState<StaffIntent|null>(null);
  const [otherLock,setOtherLock]=useState(false);
  const [storageFailure,setStorageFailure]=useState(false);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState("");
  const running=useRef(false);
  const readAbort=useRef<AbortController|null>(null);
  const mounted=useRef(true);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;readAbort.current?.abort();};},[]);
  const restore=async()=>{
    try {
      const current=await account();
      if(!mounted.current)return;
      setActor(current);
      const shared=restoreSellerCommerceIntent();
      setOtherLock(!!shared&&shared.path!=="mono-packaging-profiles");
      const saved=restoreMonoPackagingIntent(current);
      if(!saved){setPending(null);return;}
      const command=readMonoPackagingIntent(saved);
      if(!command)throw Error();
      setPending(saved);setSelected({id:command.productId,name:"درخواست بسته‌بندی بازیابی‌شده",version:command.expectedVersion});setDraft(fromFields(command));
      setNotice("نتیجه درخواست قبلی نامعلوم است؛ فقط همان درخواست قابل تکرار است.");
    }catch{if(mounted.current){setStorageFailure(true);setActor(null);setSelected(null);setPending(null);setNotice("هویت حساب یا وضعیت درخواست قبلی قابل تأیید نیست؛ عملیات متوقف شد. به حساب اولیه برگردید و صفحه را تازه کنید.");}}
  };
  useEffect(()=>{
    if(review)return;
    // Do not load catalog or send a command on mount. Only inspect the tab-local lock.
    let shared:StaffIntent|null;
    try{shared=restoreSellerCommerceIntent();setOtherLock(!!shared&&shared.path!=="mono-packaging-profiles");}
    catch{setStorageFailure(true);return;}
    if(shared?.path==="mono-packaging-profiles")void restore();
    return subscribeSellerCommerceIntent(()=>{
      try{const current=restoreSellerCommerceIntent();setOtherLock(!!current&&current.path!=="mono-packaging-profiles");if(!current)setPending(null);}
      catch{setStorageFailure(true);}
    });
  // Restoration is explicit per mount; command submission is never an effect.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[review]);
  const begin=()=>{if(running.current)return false;running.current=true;setBusy(true);setNotice("");return true;};
  const end=()=>{running.current=false;if(mounted.current)setBusy(false);};
  async function loadOffers(next:number){
    if(review){setActor(reviewSellerActor);setOffers(next===1?reviewOffers:[]);setPage(next);setSelected(null);setDraft(empty);return;}
    if(pending||otherLock||storageFailure||!begin())return;
    setOffers(null);setSelected(null);setDraft(empty);
    readAbort.current?.abort();const controller=new AbortController();readAbort.current=controller;
    try {
      const current=await account(controller.signal);
      if(restoreSellerCommerceIntent())throw Error("ابتدا درخواست قبلی فروشنده را تعیین تکلیف کنید.");
      const raw=await staffGet<unknown>("seller","offers?page="+next,controller.signal,current);
      if(!Array.isArray(raw)||raw.length>20||raw.some(o=>!o||!commerceId(o.productId)||o.published!==true))throw Error("فهرست کالاها قابل تأیید نیست.");
      await sameAccount(current,controller.signal);
      if(!controller.signal.aborted){setActor(current);setOffers(raw as StaffOffer[]);setPage(next);}
    }catch(error){if(!controller.signal.aborted)setNotice(error instanceof Error?error.message:"فهرست کالاها قابل دریافت نیست.");}
    finally{end();}
  }
  async function choose(id:string){
    if(review){const product=reviewCatalogProduct(id);if(!product||product.kind!=="GOOD"||!offers?.some(o=>o.productId===id)){setSelected(null);setDraft(empty);return;}const profile=id===reviewPackaging.productId?reviewPackaging:null;setSelected({id,name:product.name,version:profile?.version??0});setDraft(profile?fromFields(profile):empty);return;}
    if(!actor||!offers?.some(o=>o.productId===id)||pending||otherLock||storageFailure||!begin())return;
    setSelected(null);setDraft(empty);
    readAbort.current?.abort();const controller=new AbortController();readAbort.current=controller;
    try{
      await sameAccount(actor,controller.signal);
      const response=await fetch("/api/catalog/products/"+encodeURIComponent(id),{cache:"no-store",credentials:"same-origin",redirect:"error",signal:controller.signal});
      const product:unknown=await response.json();
      if(!response.ok||!product||typeof product!=="object"||!("id" in product)||product.id!==id||
        !("kind" in product)||product.kind!=="GOOD"||!("name" in product)||typeof product.name!=="string"||!product.name.trim())throw Error("کالای منتشرشده قابل تأیید نیست.");
      const profile=await findProfile(id,actor,controller.signal);
      await sameAccount(actor,controller.signal);
      if(!controller.signal.aborted){setSelected({id,name:product.name,version:profile?.version??0});setDraft(profile?fromFields(profile):empty);}
    }catch(error){if(!controller.signal.aborted)setNotice(error instanceof Error?error.message:"مشخصات بسته‌بندی قابل دریافت نیست.");}
    finally{end();}
  }
  async function send(intent:StaffIntent){
    if(review)return;
    if(!actor||intent.accountId!==actor)throw Error("حساب فروشنده تغییر کرده است.");
    const command=readMonoPackagingIntent(intent);
    if(!command)throw Error("درخواست بسته‌بندی معتبر نیست.");
    await sameAccount(actor);
    try{
      const response=parseMonoPackagingProjection(await staffPost<unknown>("seller",intent));
      if(!response||!matchesMonoPackagingCommand(response,command))throw Error("پاسخ ثبت با درخواست تطبیق ندارد.");
      await sameAccount(actor);
      if(!clearSellerCommerceIntent(intent.key))throw Error("پاک‌سازی درخواست تأیید نشد.");
      if(mounted.current){setPending(null);setSelected(previous=>({id:response.productId,name:previous?.name??"کالا",version:response.version}));setDraft(fromFields(response));setNotice("مشخصات بسته‌بندی ذخیره شد.");}
    }catch(error){
      if(error instanceof StaffCommerceError&&error.code==="PACKAGING_PROFILE_VERSION_CHANGED"){
        await sameAccount(actor);
        if(!clearSellerCommerceIntent(intent.key))throw Error("پاک‌سازی درخواست تأیید نشد.");
        if(mounted.current){setPending(null);setSelected(null);setDraft(empty);setNotice("نسخه مشخصات تغییر کرده است؛ کالا را دوباره انتخاب و اطلاعات را بازخوانی کنید.");}
      }else throw error;
    }
  }
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(review)return;
    if(!actor||!selected||pending||otherLock||storageFailure||!begin())return;
    try{
      const command=toCommand(selected.id,selected.version,draft);
      if(!command)throw Error("مشخصات کامل و معتبر بسته‌بندی را وارد کنید.");
      await sameAccount(actor);
      const intent=prepareMonoPackagingIntent(command,actor);
      setPending(intent);
      await send(intent);
    }catch(error){setNotice(error instanceof Error?error.message+" اگر نتیجه نامعلوم است فقط همان درخواست را تکرار کنید.":"نتیجه ثبت تأیید نشد.");}
    finally{end();}
  }
  async function retry(){
    if(review)return;
    if(!pending||!actor||storageFailure||!begin())return;
    try{
      const saved=restoreMonoPackagingIntent(actor);
      if(!saved||saved.key!==pending.key||saved.body!==pending.body)throw Error("درخواست ذخیره‌شده قابل تأیید نیست.");
      await send(saved);
    }catch(error){setNotice(error instanceof Error?error.message:"نتیجه درخواست قبلی تأیید نشد.");}
    finally{end();}
  }
  const disabled=busy||!!pending||otherLock||storageFailure;
  const set=(key:keyof Draft,value:string)=>setDraft(old=>({...old,[key]:value}));
  function numeric(key:keyof Draft,label:string,required=false,integer=false){return <label className={styles.field}>{label}<input type="number" min={integer?1:undefined} step={integer?1:"any"} value={draft[key]} required={required} placeholder={required?"عدد صحیح مثبت":"ثبت نشده"} onChange={event=>set(key,event.target.value)}/></label>;}
  function flag(key:"fragile"|"liquid"|"keepUpright",label:string){const id="mono-packaging-"+key;return <div className={styles.field}><label htmlFor={id}>{label}</label><select id={id} value={draft[key]} onChange={event=>set(key,event.target.value)}><option value="">نامشخص</option><option value="true">بله</option><option value="false">خیر</option></select></div>;}
  return <section className={styles.panel} dir="rtl" aria-labelledby="mono-packaging-heading" data-figma-node="886:2">
    <h2 id="mono-packaging-heading">مشخصات بسته‌بندی کالا</h2>
    <p className={styles.description}>فروشنده مشخصات هر کالای منتشرشده را اعلام می‌کند؛ ذخیره این اطلاعات درخواست ارسال ایجاد نمی‌کند.</p>
    <section className={styles.card}>
      <h3>کالای منتخب</h3>
      <button className={styles.secondary} type="button" disabled={disabled} onClick={()=>void loadOffers(1)}>بارگیری کالاهای بسته‌بندی</button>
      {offers&&<><label className={styles.field}>شناسه کالا از فهرست کالاهای منتشرشده<select value={selected?.id??""} disabled={disabled} onChange={e=>void choose(e.target.value)}><option value="">انتخاب کنید</option>{offers.map(o=><option key={o.id} value={o.productId}>{review?reviewCatalogProduct(o.productId)?.name??"کالای نمونه":o.productId}</option>)}</select></label>
        {!offers.length&&<p className={styles.description}>در این صفحه کالای منتشرشده‌ای وجود ندارد.</p>}
        <div className={styles.pager}><button type="button" disabled={disabled||page<=1} onClick={()=>void loadOffers(page-1)}>صفحه قبل</button><span>صفحه {page.toLocaleString("fa-IR")}</span><button type="button" disabled={disabled||offers.length<20||page>=9999} onClick={()=>void loadOffers(page+1)}>صفحه بعد</button></div>
      </>}
      {busy&&<p role="status">در حال دریافت یا ثبت اطلاعات…</p>}
      {selected&&<form onSubmit={submit} className={styles.form}>
        <h3>{selected.name}</h3>
        <p className={styles.description}>شناسه کالا: <bdi>{review?"نمونه":selected.id}</bdi> • نسخه: {selected.version===0?"ثبت نشده":selected.version.toLocaleString("fa-IR")}</p>
        <fieldset disabled={review||disabled} className={styles.fields}>
          <div className={styles.two}>{numeric("bagCount","تعداد کیسه برای هر واحد (الزامی)",true,true)}
            <label className={styles.field}>رده بار (الزامی)<select required value={draft.loadClass} onChange={e=>set("loadClass",e.target.value)}><option value="">انتخاب کنید</option><option value="S">کوچک</option><option value="M">متوسط</option><option value="L">بزرگ</option></select></label>
          </div>
          <p className={styles.description}>مدل بسته‌بندی: کیسه‌ای (BAG_BASED)</p>
          <h3>اطلاعات تکمیلی (اختیاری)</h3>
          <div className={styles.three}>{numeric("packageCount","تعداد بسته",false,true)}{numeric("estimatedWeightKg","وزن تقریبی (کیلوگرم)")}{numeric("estimatedVolumeM3","حجم تقریبی (متر مکعب)")}</div>
          <div className={styles.three}>{flag("fragile","شکستنی")}{flag("liquid","مایع")}{flag("keepUpright","حمل عمودی")}</div>
          <label className={styles.field}>رده دما<select value={draft.temperatureClass} onChange={e=>set("temperatureClass",e.target.value)}><option value="">نامشخص</option><option value="AMBIENT">محیطی</option><option value="CHILLED">سرد</option><option value="FROZEN">منجمد</option></select></label>
          <p className={styles.description}>مقدار نامشخص با صفر یا خیر جایگزین نمی‌شود. هنگام ویرایش، مقادیر ثبت‌شده حفظ و نسخه جاری کنترل می‌شود.</p>
          <button type="submit" className={styles.action}>ذخیره مشخصات</button>
        </fieldset>
      </form>}
      {pending&&<button type="button" className={styles.action} disabled={busy||storageFailure} onClick={()=>void retry()}>تکرار امن درخواست بسته‌بندی</button>}
      {otherLock&&<p role="status">یک درخواست دیگر فروشنده نتیجه قطعی ندارد؛ ابتدا آن را تعیین تکلیف کنید.</p>}
      {storageFailure&&<p role="alert">وضعیت درخواست یا حساب قابل تأیید نیست. به حساب اولیه بازگردید و صفحه را تازه کنید.</p>}
      {notice&&<p className="form-status" role="status">{notice}</p>}
    </section>
    <section className={styles.card}><h3>وضعیت ثبت مشخصات</h3><p className={styles.description}>اگر نتیجه ذخیره قطعی نباشد، همان شناسه و بدنه درخواست در این تب حفظ می‌شود. هیچ ارسال خودکار یا درخواست حمل ایجاد نمی‌شود.</p></section>
  </section>;
}
