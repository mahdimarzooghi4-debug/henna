"use client";

import Link from "next/link";
import {parseEnrollmentItems,enrollmentPersianDigits,type EnrollmentItem} from "../../../lib/organization-enrollment";
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import {
  adminOperationId,
  adminOperationIntent,
  adminRial,
  adminTime,
  parseAdminClientResourceList,
  parseAdminIntegrity,
  parseAdminSummary,
  type AdminAudit,
  type AdminContent,
  type AdminCredit,
  type AdminFeePolicy,
  type AdminHousehold,
  type AdminIntegrity,
  type AdminMembership,
  type AdminOperationIntent,
  type AdminOrganization,
  type AdminPermission,
  type AdminProgram,
  type AdminResourceKind,
  type AdminSettlement,
  type AdminSummary,
  type AdminWithdrawal,
} from "../../../lib/admin-operations";
import {
  adminRetrySuccessMessage,
  clearAdminOperationIntent,
  persistAdminOperationIntent,
  restoreAdminOperationIntent,
} from "../../../lib/web-pending-admin-operations";

type Load<T> =
  | { kind:"loading" }
  | { kind:"ready"; items:T[] }
  | { kind:"error"; message:string };
type SummaryState =
  | { kind:"loading" }
  | { kind:"ready"; value:AdminSummary }
  | { kind:"denied"; message:string }
  | { kind:"error"; message:string };
type IntegrityState =
  | { kind:"loading" }
  | { kind:"ready"; value:AdminIntegrity }
  | { kind:"error"; message:string };

class AdminOperationError extends Error {
  constructor(public status:number,message:string){super(message);}
}
async function responseJson(response:Response):Promise<unknown>{
  const body:unknown=await response.json().catch(()=>null);
  if(!response.ok){
    const message=body&&typeof body==="object"&&"message" in body&&
      typeof body.message==="string"?body.message:"عملیات مدیریتی تأیید نشد.";
    throw new AdminOperationError(response.status,message);
  }
  return body;
}

const initial=<T,>():Load<T>=>({kind:"loading"});
const money=(value:string)=>/^[0-9]{1,15}$/.test(value)?Number(value):null;

export function AdminOperationsPage({view="all"}:{view?:"all"|"organizations"|"content"|"finance"|"settings"}){
 const show=(v:string)=>view==="all"||view===v;
 const titles={all:"عملیات ادمین",organizations:"مدیریت سازمان‌ها و اعتبار",content:"مدیریت محتوا",finance:"مدیریت امور مالی",settings:"تنظیمات و نظارت"};
  const [summary,setSummary]=useState<SummaryState>({kind:"loading"});
  const [integrity,setIntegrity]=useState<IntegrityState>({kind:"loading"});
  const [auditPage,setAuditPage]=useState(1);
  const [audit,setAudit]=useState<Load<AdminAudit>>(initial());
  const [permissions,setPermissions]=useState<Load<AdminPermission>>(initial());
  const [contents,setContents]=useState<Load<AdminContent>>(initial());
  const [organizations,setOrganizations]=useState<Load<AdminOrganization>>(initial());
  const [memberships,setMemberships]=useState<Load<AdminMembership>>(initial());
  const [fees,setFees]=useState<Load<AdminFeePolicy>>(initial());
  const [withdrawals,setWithdrawals]=useState<Load<AdminWithdrawal>>(initial());
  const [settlements,setSettlements]=useState<Load<AdminSettlement>>(initial());
  const [programs,setPrograms]=useState<Load<AdminProgram>>(initial());
  const [credits,setCredits]=useState<Load<AdminCredit>>(initial());
  const [households,setHouseholds]=useState<Load<AdminHousehold>>(initial());
  const [notice,setNotice]=useState("");
  const [busy,setBusy]=useState<string|null>(null);
  const [storageFailure,setStorageFailure]=useState<string|null>(null);
  const [pendingIntent,setPendingIntent]=useState<AdminOperationIntent|null>(null);

  const [staffAccount,setStaffAccount]=useState("");
  const [staffPermission,setStaffPermission]=useState<"FINANCE"|"SUPPORT"|"OPERATIONS">("SUPPORT");
  const [staffActive,setStaffActive]=useState(true);


  const [contentId,setContentId]=useState("");
  const [contentSlug,setContentSlug]=useState("");
  const [contentTitle,setContentTitle]=useState("");
  const [contentText,setContentText]=useState("");
  const [contentVersion,setContentVersion]=useState("0");
  const [contentPublished,setContentPublished]=useState(true);

  const [organizationName,setOrganizationName]=useState("");
  const [organizationType,setOrganizationType]=useState<"SUPPORTIVE"|"COMMERCIAL"|"BOTH">("COMMERCIAL");
  const [classificationOrganization,setClassificationOrganization]=useState("");
  const [memberGroup,setMemberGroup]=useState<"EMPLOYEE"|"SUPPORT_RECIPIENT">("EMPLOYEE");
  const [organizationReference,setOrganizationReference]=useState("");
  const [membershipOrganization,setMembershipOrganization]=useState("");
  const [membershipAccount,setMembershipAccount]=useState("");
  const [membershipRole,setMembershipRole]=useState<"MANAGER"|"BENEFICIARY">("MANAGER");
  const [membershipRevoke,setMembershipRevoke]=useState("");
  const [reviewEntries,setReviewEntries]=useState<EnrollmentItem[]>([]),[reviewPage,setReviewPage]=useState(1),[reviewId,setReviewId]=useState(""),[reviewApproval,setReviewApproval]=useState(""),[reviewError,setReviewError]=useState(false);
  useEffect(()=>{setReviewEntries([]);setReviewId("");setReviewError(false);if(membershipRole!=="BENEFICIARY"||!adminOperationId(membershipOrganization))return;const abort=new AbortController();void(async()=>{try{const r=await fetch("/api/organization/roster/"+encodeURIComponent(membershipOrganization)+"/enrollments?page="+reviewPage,{cache:"no-store",signal:abort.signal});const d=await r.json();const items=parseEnrollmentItems(d?.items);if(!r.ok||d.organizationId!==membershipOrganization||d.page!==reviewPage||!items)throw Error();if(!abort.signal.aborted)setReviewEntries(items);}catch{if(!abort.signal.aborted)setReviewError(true);}})();return()=>abort.abort();},[membershipOrganization,membershipRole,reviewPage]);

  const [feeVersion,setFeeVersion]=useState("");
  const [feeRial,setFeeRial]=useState("");
  const [feeApproval,setFeeApproval]=useState("");

  const [householdAccount,setHouseholdAccount]=useState("");
  const [householdKey,setHouseholdKey]=useState("");
  const [householdEvidence,setHouseholdEvidence]=useState("");
  const [programName,setProgramName]=useState("");
  const [programFunding,setProgramFunding]=useState("");
  const [programFundedRial,setProgramFundedRial]=useState("");
  const [programExpires,setProgramExpires]=useState("");
  const [programCategories,setProgramCategories]=useState("");
  const [programOrganization,setProgramOrganization]=useState("");
  const [programKind,setProgramKind]=useState<"SUPPORTIVE"|"WELFARE">("SUPPORTIVE");
  const [manualKind,setManualKind]=useState<"SUPPORTIVE"|"WELFARE">("SUPPORTIVE");
  const [fundingOrigin,setFundingOrigin]=useState<"HANA"|"ORGANIZATION">("HANA");
  const [allocationMode,setAllocationMode]=useState<"HANA_MODEL"|"ORGANIZATION_DEFINED">("HANA_MODEL");
  const [manualApproval,setManualApproval]=useState("");
  const [manualRows,setManualRows]=useState("");
  const [allocationProgram,setAllocationProgram]=useState("");
  const [allocationPool,setAllocationPool]=useState("");
  const [allocationBeneficiaries,setAllocationBeneficiaries]=useState("");

  const loadSummary=useCallback(async(signal?:AbortSignal)=>{
    setSummary({kind:"loading"});
    try{
      const raw=await responseJson(await fetch("/api/admin/operations/summary",{
        cache:"no-store",credentials:"same-origin",redirect:"error",signal,
        headers:{Accept:"application/json"},
      }));
      const parsed=parseAdminSummary(raw);
      setSummary(parsed?{kind:"ready",value:parsed}:
        {kind:"error",message:"پاسخ خلاصه مدیریتی قابل اعتماد نیست."});
    }catch(error){
      if(signal?.aborted)return;
      if(error instanceof AdminOperationError&&(error.status===401||error.status===403))
        setSummary({kind:"denied",message:error.message});
      else setSummary({kind:"error",message:error instanceof Error?error.message:"خطای دریافت خلاصه"});
    }
  },[]);

  const loadIntegrity=useCallback(async(signal?:AbortSignal)=>{
    setIntegrity({kind:"loading"});
    try{
      const raw=await responseJson(await fetch("/api/admin/operations/integrity",{
        cache:"no-store",credentials:"same-origin",redirect:"error",signal,
        headers:{Accept:"application/json"},
      }));
      const parsed=parseAdminIntegrity(raw);
      setIntegrity(parsed?{kind:"ready",value:parsed}:
        {kind:"error",message:"پاسخ کنترل یکپارچگی قابل اعتماد نیست."});
    }catch(error){
      if(!signal?.aborted)setIntegrity({kind:"error",
        message:error instanceof Error?error.message:
          "کنترل یکپارچگی در دسترس نیست."});
    }
  },[]);

  const loadResource=useCallback(async<T,>(
    kind:AdminResourceKind,page:number,setter:(value:Load<T>)=>void,
    signal?:AbortSignal,
  )=>{
    setter({kind:"loading"});
    try{
      const raw=await responseJson(await fetch(
        `/api/admin/operations/${kind}?page=${page}`,{
          cache:"no-store",credentials:"same-origin",redirect:"error",signal,
          headers:{Accept:"application/json"},
        }));
      const parsed=parseAdminClientResourceList(kind,raw);
      setter(parsed?{kind:"ready",items:parsed as T[]}:
        {kind:"error",message:"پاسخ مدیریتی قابل اعتماد نیست."});
    }catch(error){
      if(!signal?.aborted)setter({kind:"error",
        message:error instanceof Error?error.message:"دریافت اطلاعات ناموفق بود."});
    }
  },[]);

  const refresh=useCallback(async()=>{
    await Promise.all([
      loadSummary(),
      loadIntegrity(),
      loadResource("audit",auditPage,setAudit),
      loadResource("permissions",1,setPermissions),
      loadResource("content",1,setContents),
      loadResource("organizations",1,setOrganizations),
      loadResource("memberships",1,setMemberships),
      loadResource("fee-policies",1,setFees),
      loadResource("withdrawals",1,setWithdrawals),
      loadResource("settlements",1,setSettlements),
      loadResource("programs",1,setPrograms),
      loadResource("credits",1,setCredits),
      loadResource("households",1,setHouseholds),
    ]);
  },[auditPage,loadIntegrity,loadResource,loadSummary]);

  useEffect(()=>{
    try{
      const restored=restoreAdminOperationIntent();
      if(!restored)return;
      setPendingIntent(restored);
      setNotice(
        "یک عملیات مدیریتی نتیجه قطعی ندارد. همان action، کلید و بدنه برای تکرار امن بازیابی شد.");
    }catch{
      setStorageFailure(
        "وضعیت retry امن عملیات ادمین قابل اعتماد نیست. mutation جدید برای جلوگیری از ارسال تکراری متوقف شد.");
    }
  },[]);

  useEffect(()=>{
    const controller=new AbortController();
    void loadSummary(controller.signal);
    void loadIntegrity(controller.signal);
    void loadResource("audit",auditPage,setAudit,controller.signal);
    void loadResource("permissions",1,setPermissions,controller.signal);
    void loadResource("content",1,setContents,controller.signal);
    void loadResource("organizations",1,setOrganizations,controller.signal);
    void loadResource("memberships",1,setMemberships,controller.signal);
    void loadResource("fee-policies",1,setFees,controller.signal);
    void loadResource("withdrawals",1,setWithdrawals,controller.signal);
    void loadResource("settlements",1,setSettlements,controller.signal);
    void loadResource("programs",1,setPrograms,controller.signal);
    void loadResource("credits",1,setCredits,controller.signal);
    void loadResource("households",1,setHouseholds,controller.signal);
    return()=>controller.abort();
  },[auditPage,loadIntegrity,loadResource,loadSummary]);

  const sendIntent=useCallback(async(
    intent:AdminOperationIntent,
    success:string,
  )=>{
    setBusy(intent.action);setNotice("");
    try{
      await responseJson(await fetch(
        `/api/admin/operations/commands/${intent.action}`,{
          method:"POST",body:intent.body,cache:"no-store",
          credentials:"same-origin",redirect:"error",
          headers:{"Content-Type":"application/json",
            "Idempotency-Key":intent.key},
        }));
      if(!clearAdminOperationIntent(intent.key)){
        setStorageFailure(
          "پاسخ سرور دریافت شد، اما پاک‌سازی retry محلی تأیید نشد. عملیات جدید متوقف است.");
        return;
      }
      setPendingIntent(null);
      setNotice(success);
      await refresh();
    }catch(error){
      if(error instanceof AdminOperationError&&error.status===503){
        setPendingIntent(intent);
        setNotice(
          "نتیجه درخواست قطعی نیست. همان action، کلید و بدنه در این تب حفظ شده‌اند و پس از reload نیز فقط همان درخواست قابل تکرار است.");
      }else{
        if(!clearAdminOperationIntent(intent.key)){
          setStorageFailure(
            "نتیجه سرور قطعی است، اما پاک‌سازی retry محلی تأیید نشد. عملیات جدید متوقف است.");
          return;
        }
        setPendingIntent(null);
        setNotice(error instanceof Error?error.message:"عملیات مدیریتی ناموفق بود.");
        if(error instanceof AdminOperationError&&error.status===409) await refresh();
      }
    }finally{setBusy(null);}
  },[refresh]);

  const command=useCallback(async(action:string,input:unknown,success:string)=>{
    if(pendingIntent)return;
    const intent=adminOperationIntent(null,action,input);
    try{
      persistAdminOperationIntent(intent);
    }catch{
      setStorageFailure(
        "ذخیره retry امن عملیات ادمین تأیید نشد؛ هیچ mutationی به سرور ارسال نشد.");
      return;
    }
    setPendingIntent(intent);
    await sendIntent(intent,success);
  },[pendingIntent,sendIntent]);

  const retryPending=useCallback(async()=>{
    if(!pendingIntent)return;
    await sendIntent(pendingIntent,adminRetrySuccessMessage(pendingIntent.action));
  },[pendingIntent,sendIntent]);

  if(storageFailure)return(
    <main className="admin-ops admin-ops--denied">
      <img src="/hana-logo.png" alt="حنا" className="support-panel__logo"/>
      <h1>{titles[view]}</h1><p role="alert">{storageFailure}</p>
    </main>
  );

  if(summary.kind==="denied")return(
    <main className="admin-ops admin-ops--denied">
      <img src="/hana-logo.png" alt="حنا" className="support-panel__logo"/>
      <h1>{titles[view]}</h1><p role="alert">{summary.message}</p>
      <Link href="/" className="auth-card__secondary">بازگشت به حنا</Link>
    </main>
  );

  const submitStaff=(event:FormEvent)=>{
    event.preventDefault();
    if(!adminOperationId(staffAccount)){setNotice("شناسه حساب معتبر نیست.");return;}
    void command("SET_STAFF_PERMISSION",{
      accountId:staffAccount,permission:staffPermission,active:staffActive,
    },"مجوز تخصصی کاربر ثبت شد.");
  };
  const submitContent=(event:FormEvent)=>{
    event.preventDefault();
    const expected=Number(contentVersion);
    if(!Number.isSafeInteger(expected)||expected<0){setNotice("نسخه محتوا معتبر نیست.");return;}
    void command("SAVE_CONTENT",{slug:contentSlug,title:contentTitle,
      text:contentText,expectedVersion:expected},"محتوا با نسخه جدید ذخیره شد.");
  };
  const publishContent=()=>{
    const version=Number(contentVersion);
    if(!adminOperationId(contentId)||!Number.isSafeInteger(version)||version<0){
      setNotice("شناسه و نسخه محتوا برای انتشار معتبر نیست.");return;
    }
    void command("PUBLISH_CONTENT",{contentId,published:contentPublished,
      expectedVersion:version},"وضعیت انتشار محتوا ثبت شد.");
  };
  const createOrganization=(event:FormEvent)=>{
    event.preventDefault();
    void command("CREATE_ORGANIZATION",{name:organizationName,
      registrationReference:organizationReference,cooperationType:organizationType},"سازمان ثبت شد.");
  };
  const grantMembership=(event:FormEvent)=>{
    event.preventDefault();
    if(!adminOperationId(membershipOrganization)||!adminOperationId(membershipAccount)){
      setNotice("شناسه سازمان یا حساب معتبر نیست.");return;
    }
    if(reviewId&&(!reviewEntries.some(e=>e.id===reviewId&&e.state==="PENDING_VERIFICATION"&&e.memberGroup===memberGroup)||!reviewApproval.trim())){setNotice("فرد در انتظار احراز و مرجع بررسی را انتخاب کنید.");return;}
    void command("GRANT_ORGANIZATION_MEMBER",{
      organizationId:membershipOrganization,accountId:membershipAccount,
      role:membershipRole,...(membershipRole==="BENEFICIARY"?{memberGroup}:{}),...(reviewId?{enrollmentId:reviewId,approvalReference:reviewApproval.trim()}:{}),
    },"عضویت سازمانی ثبت شد.");
  };
  const revokeMembership=()=>{
    if(!adminOperationId(membershipRevoke)){setNotice("شناسه عضویت معتبر نیست.");return;}
    void command("REVOKE_ORGANIZATION_MEMBER",{membershipId:membershipRevoke},
      "عضویت سازمانی لغو شد.");
  };
  const setFee=(event:FormEvent)=>{
    event.preventDefault();
    const amount=money(feeRial);
    if(amount===null){setNotice("کارمزد باید عدد صحیح ریالی باشد.");return;}
    void command("SET_FEE_POLICY",{version:feeVersion,fixedInvoiceFeeRial:amount,
      approvalReference:feeApproval},"نسخه کارمزد ثبت شد؛ هیچ پرداخت بانکی انجام نشده است.");
  };

  const linkHousehold=(event:FormEvent)=>{
    event.preventDefault();
    if(!adminOperationId(householdAccount)||!adminOperationId(householdKey)){
      setNotice("شناسه حساب یا خانوار معتبر نیست.");return;
    }
    void command("LINK_HOUSEHOLD",{accountId:householdAccount,
      householdKey,evidenceReference:householdEvidence},
      "پیوند خانوار ثبت شد.");
  };
  const createProgram=(event:FormEvent)=>{
    event.preventDefault();
    const amount=money(programFundedRial);
    const categoryIds=programCategories.split(/[\s,]+/).filter(Boolean);
    const organizationId=programOrganization.trim()||null;
    if(amount===null||categoryIds.length===0||
       categoryIds.some(id=>!adminOperationId(id))||
       !(organizationId===null||adminOperationId(organizationId))){
      setNotice("مبلغ، دسته‌ها یا شناسه سازمان معتبر نیست.");return;
    }
    const date=new Date(programExpires);
    if(!Number.isFinite(date.getTime())){setNotice("زمان انقضا معتبر نیست.");return;}
    void command("CREATE_PROGRAM",{name:programName,
      fundingReference:programFunding,fundedRial:amount,
      expiresAtUtc:date.toISOString(),categoryIds,organizationId,fundingOrigin,allocationMode:fundingOrigin==="HANA"?"HANA_MODEL":allocationMode,...(programKind==="WELFARE"?{programKind}:{})},
      "برنامه اعتبار ثبت شد؛ تأمین مالی بیرونی از این عملیات استنتاج نمی‌شود.");
  };
  const allocateCredit=(event:FormEvent)=>{
    event.preventDefault();
    const poolRial=money(allocationPool);
    if(!adminOperationId(allocationProgram)||poolRial===null){
      setNotice("شناسه برنامه یا مبلغ تخصیص معتبر نیست.");return;
    }
    let beneficiaries:unknown;
    try{beneficiaries=JSON.parse(allocationBeneficiaries);}
    catch{setNotice("JSON مشمولان معتبر نیست.");return;}
    if(!Array.isArray(beneficiaries)||beneficiaries.length===0){
      setNotice("حداقل یک مشمول لازم است.");return;
    }
    void command("ALLOCATE_CREDIT",{programId:allocationProgram,poolRial,
      beneficiaries},"تخصیص اعتبار با فرمول سرور ثبت شد.");
  };

  return(
    <main className="admin-ops">
      <header className="admin-ops__header">
        <div>
          <img src="/hana-logo.png" alt="حنا" className="support-panel__logo"/>
          
          <h1>{titles[view]}</h1>{view==="all"&&<Link href="/admin/workforce">مدیریت کاربران و درخواست‌های همکاری</Link>}
          {view==="all"&&<p>عملیات داخلی حنا؛ وضعیت اتصال سرویس‌ها به‌صورت جداگانه بررسی می‌شود.</p>}
        </div>
        <div className="admin-ops__header-actions">
          {view==="all"&&<>          <Link href="/admin/sellers" className="auth-card__secondary">بررسی فروشندگان</Link>
          <Link href="/support" className="auth-card__secondary">پشتیبانی</Link>
          <Link href="/admin/integrations" className="auth-card__secondary">اتصال‌های بیرونی</Link>
          <Link href="/admin/allocation-ai" className="auth-card__secondary">فضای کاری هوش حنا</Link>
          <Link href="/admin/allocation-proposals" className="auth-card__secondary">پیشنهادهای تخصیص</Link>
</>}
          <button type="button" className="seller-commerce__refresh"
            disabled={busy!==null||pendingIntent!==null} onClick={()=>void refresh()}>تازه‌سازی</button>
        </div>
      </header>

      {notice&&<p className="form-status admin-ops__notice" role="status">{notice}</p>}
      {pendingIntent&&(
        <button type="button" className="primary-button"
          disabled={busy!==null}
          onClick={()=>void retryPending()}>
          {busy===pendingIntent.action
            ?"در حال تکرار امن…"
            :"تکرار امن عملیات مدیریتی قبلی"}
        </button>
      )}

      {show("settings")&&<section className="admin-ops__section">
        <h2>نمای عملیاتی</h2>
        {summary.kind==="loading"&&<p className="form-status">در حال دریافت خلاصه…</p>}
        {summary.kind==="error"&&<p role="alert" className="form-status form-status--error">{summary.message}</p>}
        {summary.kind==="ready"&&(
          <div className="admin-ops__metrics">
            <article><span>سفارش‌ها</span><strong>{summary.value.orders}</strong></article>
            <article><span>تحویل‌شده</span><strong>{summary.value.collected}</strong></article>
            <article><span>لغوشده</span><strong>{summary.value.cancelled}</strong></article>
            <article><span>پرونده باز</span><strong>{summary.value.openIncidents}</strong></article>
            <article><span>تسویه آماده</span><strong>{summary.value.preparedSettlements}</strong></article>
            <article><span>فروش ناخالص</span><strong>{adminRial(summary.value.grossRial)}</strong></article>
          </div>
        )}
      </section>}

      {show("settings")&&<section className="admin-ops__section" aria-labelledby="integrity-heading">
        <div className="seller-commerce__section-title">
          <div>
            <h2 id="integrity-heading">{view==="all"?"Release Integrity داخلی":"سازگاری اطلاعات داخلی"}</h2>
            <p>
              این کنترل فقط سازگاری داخلی داده و محاسبات حنا را می‌سنجد؛
              تأیید اتصال بانک، پیامک یا ارسال نیست.
            </p>
          </div>
          {integrity.kind==="ready"&&
            <span>{adminTime(integrity.value.checkedAtUtc)}</span>}
        </div>
        {integrity.kind==="loading"&&
          <p className="form-status">در حال کنترل یکپارچگی…</p>}
        {integrity.kind==="error"&&
          <p className="form-status form-status--error" role="alert">
            {integrity.message}
          </p>}
        {integrity.kind==="ready"&&(
          <>
            <p className={integrity.value.healthy
              ?"admin-integrity admin-integrity--ok"
              :"admin-integrity admin-integrity--bad"}
              role="status">
              {integrity.value.healthy
                ?"سازگاری داخلی داده‌ها تأیید شد."
                :`${new Intl.NumberFormat("fa-IR").format(
                    integrity.value.violationCount)} ناسازگاری داخلی شناسایی شد؛ انتشار باید متوقف بماند.`}
            </p>
            <div className="admin-ops__metrics">
              <article><span>کیف پول</span><strong>{integrity.value.counts.wallets}</strong></article>
              <article><span>اعتبار</span><strong>{integrity.value.counts.credits}</strong></article>
              <article><span>برنامه</span><strong>{integrity.value.counts.programs}</strong></article>
              <article><span>سفارش</span><strong>{integrity.value.counts.orders}</strong></article>
              <article><span>گزارش</span><strong>{integrity.value.counts.incidents}</strong></article>
              <article><span>تسویه</span><strong>{integrity.value.counts.settlements}</strong></article>
            </div>
            {integrity.value.violations.length>0&&(
              <div className="admin-ops__list">
                {integrity.value.violations.map((item,index)=>(
                  <p key={item.code+item.resourceId+index}>
                    <bdi dir="ltr">{item.code}</bdi>
                    {" — "}{item.resourceKind}{" — "}
                    <bdi dir="ltr">{item.resourceId}</bdi>
                  </p>
                ))}
                {integrity.value.truncated&&
                  <p>فهرست تخلف‌ها به ۲۰۰ مورد اول محدود شده است.</p>}
              </div>
            )}
          </>
        )}
      </section>}

      <section className="admin-ops__grid" style={view==="all"?undefined:{gridTemplateColumns:"minmax(0,1fr)"}}>
        {view==="all"&&<article className="admin-ops__section">
          <h2>مجوزهای کارکنان</h2>
          <form onSubmit={submitStaff} className="admin-ops__form">
            <input className="field__input" placeholder="UUID حساب"
              value={staffAccount} onChange={e=>setStaffAccount(e.target.value)}/>
            <select className="field__input" value={staffPermission}
              onChange={e=>setStaffPermission(e.target.value as "FINANCE"|"SUPPORT"|"OPERATIONS")}>
              <option value="SUPPORT">پشتیبانی</option><option value="OPERATIONS">عملیات</option><option value="FINANCE">امور مالی</option>
            </select>
            <label className="admin-ops__check"><input type="checkbox"
              checked={staffActive} onChange={e=>setStaffActive(e.target.checked)}/>فعال</label>
            <button className="primary-button" disabled={busy!==null||pendingIntent!==null}>ثبت مجوز</button>
          </form>
          <Resource state={permissions} empty="مجوزی ثبت نشده است.">
            {item=><p key={item.id}><bdi dir="ltr">{item.accountId}</bdi> — {item.permission} — {item.active?"فعال":"غیرفعال"}</p>}
          </Resource>
        </article>}

        {show("content")&&<article className="admin-ops__section">
          <h2>{view==="all"?"CMS داخلی":"محتوای سایت"}</h2>
          <form onSubmit={submitContent} className="admin-ops__form">
            <input className="field__input" placeholder={view==="all"?"slug":"شناسه مطلب"} value={contentSlug}
              onChange={e=>setContentSlug(e.target.value)}/>
            <input className="field__input" placeholder="عنوان" value={contentTitle}
              onChange={e=>setContentTitle(e.target.value)}/>
            <textarea className="field__input admin-ops__textarea" placeholder="متن"
              value={contentText} onChange={e=>setContentText(e.target.value)}/>
            <input className="field__input" inputMode="numeric" placeholder={view==="all"?"expectedVersion":"نسخه فعلی"}
              value={contentVersion} onChange={e=>setContentVersion(e.target.value)}/>
            <button className="primary-button" disabled={busy!==null||pendingIntent!==null}>ذخیره محتوا</button>
          </form>
          <div className="admin-ops__form">
            <input className="field__input" placeholder="UUID محتوا"
              value={contentId} onChange={e=>setContentId(e.target.value)}/>
            <label className="admin-ops__check"><input type="checkbox"
              checked={contentPublished} onChange={e=>setContentPublished(e.target.checked)}/>منتشر باشد</label>
            <button type="button" className="primary-button" disabled={busy!==null||pendingIntent!==null}
              onClick={publishContent}>ثبت وضعیت انتشار</button>
          </div>
          <Resource state={contents} empty="محتوایی ثبت نشده است.">
            {item=><p key={item.id}><b>{item.title}</b> — {item.slug} — نسخه {item.version} — {item.published?"منتشر":"پیش‌نویس"}</p>}
          </Resource>
        </article>}

        {show("organizations")&&<article className="admin-ops__section">
          <h2>سازمان و عضویت</h2>
          <form onSubmit={createOrganization} className="admin-ops__form">
            <input className="field__input" placeholder="نام سازمان"
              value={organizationName} onChange={e=>setOrganizationName(e.target.value)}/>
            <input className="field__input" placeholder="مرجع ثبت/قرارداد"
              value={organizationReference} onChange={e=>setOrganizationReference(e.target.value)}/>
            <label>نوع همکاری<select className="field__input" value={organizationType} onChange={e=>setOrganizationType(e.target.value as "SUPPORTIVE"|"COMMERCIAL"|"BOTH")}><option value="COMMERCIAL">خرید سازمانی</option><option value="SUPPORTIVE">حمایتی</option><option value="BOTH">هر دو</option></select></label>
            <button className="primary-button" disabled={busy!==null||pendingIntent!==null}>ایجاد سازمان</button>
          </form>
          <div className="admin-ops__form"><input className="field__input" placeholder="شناسه سازمان قدیمی" value={classificationOrganization} onChange={e=>setClassificationOrganization(e.target.value)}/><button type="button" className="primary-button" disabled={busy!==null||pendingIntent!==null||!adminOperationId(classificationOrganization)} onClick={()=>void command("CLASSIFY_ORGANIZATION",{organizationId:classificationOrganization,cooperationType:organizationType},"نوع سازمان ثبت شد.")}>تعیین نوع سازمان قدیمی طبق انتخاب بالا</button></div>
          <form onSubmit={grantMembership} className="admin-ops__form">
            <input className="field__input" placeholder="UUID سازمان"
              value={membershipOrganization} onChange={e=>{setMembershipOrganization(e.target.value);setReviewPage(1);setReviewId("");}}/>
            <input className="field__input" placeholder="UUID حساب"
              value={membershipAccount} onChange={e=>setMembershipAccount(e.target.value)}/>
            <select className="field__input" value={membershipRole}
              onChange={e=>{setMembershipRole(e.target.value as "MANAGER"|"BENEFICIARY");setReviewPage(1);setReviewId("");}}>
              <option value="MANAGER">مدیر سازمان</option><option value="BENEFICIARY">دریافت‌کننده اعتبار</option>
            </select>
            {membershipRole==="BENEFICIARY"&&<label>گروه فرد<select className="field__input" value={memberGroup} onChange={e=>setMemberGroup(e.target.value as "EMPLOYEE"|"SUPPORT_RECIPIENT")}><option value="EMPLOYEE">کارمند</option><option value="SUPPORT_RECIPIENT">مددجو</option></select></label>}
            {membershipRole==="BENEFICIARY"&&adminOperationId(membershipOrganization)&&<div className="admin-ops__form"><label>فرد ثبت‌شده در سازمان<select className="field__input" value={reviewId} onChange={e=>{setReviewId(e.target.value);const item=reviewEntries.find(x=>x.id===e.target.value);if(item)setMemberGroup(item.memberGroup);}}><option value="">انتخاب از فهرست افراد (در صورت ثبت قبلی)</option>{reviewEntries.filter(x=>x.state==="PENDING_VERIFICATION").map(x=><option key={x.id} value={x.id}>{x.displayName} · {enrollmentPersianDigits(x.mobileMasked)}</option>)}</select></label><button type="button" disabled={reviewPage===1} onClick={()=>setReviewPage(v=>v-1)}>قبلی</button><button type="button" disabled={reviewEntries.length<20||reviewPage>=10000} onClick={()=>setReviewPage(v=>v+1)}>بعدی</button>{reviewError&&<span role="alert">فهرست افراد در دسترس نیست.</span>}{reviewId&&<label>مرجع بررسی هویت و عضویت<input className="field__input" value={reviewApproval} maxLength={1000} onChange={e=>setReviewApproval(e.target.value)}/></label>}</div>}
            <button className="primary-button" disabled={busy!==null||pendingIntent!==null}>ثبت عضویت</button>
          </form>
          <div className="admin-ops__form">
            <input className="field__input" placeholder="UUID عضویت برای لغو"
              value={membershipRevoke} onChange={e=>setMembershipRevoke(e.target.value)}/>
            <button type="button" className="seller-commerce__refresh"
              disabled={busy!==null||pendingIntent!==null} onClick={revokeMembership}>لغو عضویت</button>
          </div>
          <Resource state={organizations} empty="سازمانی ثبت نشده است.">
            {item=><p key={item.id}><b>{item.name}</b> · {item.cooperationType==="SUPPORTIVE"?"حمایتی":item.cooperationType==="COMMERCIAL"?"خرید سازمانی":item.cooperationType==="BOTH"?"هر دو":"تعیین‌نوع‌نشده"} — <bdi dir="ltr">{item.id}</bdi></p>}
          </Resource>
          <Resource state={memberships} empty="عضوی ثبت نشده است.">
            {item=><p key={item.id}>{item.role==="MANAGER"?"مدیر سازمان":item.memberGroup==="EMPLOYEE"?"کارمند":item.memberGroup==="SUPPORT_RECIPIENT"?"مددجو":"گروه نامشخص"} — <bdi dir="ltr">{item.accountId}</bdi></p>}
          </Resource>
        </article>}

        {show("organizations")&&<article className="admin-ops__section">
          <h2>برنامه و تخصیص اعتبار</h2>
          <p className="form-status">
            ورودی خانوار و ضرایب باید از منبع مصوب بیایند؛ این صفحه صحت آن‌ها را جعل یا تأیید نمی‌کند.
          </p>
          <form onSubmit={linkHousehold} className="admin-ops__form">
            <input className="field__input" placeholder="UUID حساب مشمول"
              value={householdAccount} onChange={e=>setHouseholdAccount(e.target.value)}/>
            <input className="field__input" placeholder="UUID خانوار"
              value={householdKey} onChange={e=>setHouseholdKey(e.target.value)}/>
            <input className="field__input" placeholder="مرجع مدرک/بررسی"
              value={householdEvidence} onChange={e=>setHouseholdEvidence(e.target.value)}/>
            <button className="primary-button" disabled={busy!==null||pendingIntent!==null}>ثبت پیوند خانوار</button>
          </form>
          <form onSubmit={createProgram} className="admin-ops__form">
            <input className="field__input" placeholder="نام برنامه"
              value={programName} onChange={e=>setProgramName(e.target.value)}/>
            <input className="field__input" placeholder="مرجع منبع مالی"
              value={programFunding} onChange={e=>setProgramFunding(e.target.value)}/>
            <input className="field__input" inputMode="numeric" placeholder="مبلغ برنامه، ریال"
              value={programFundedRial} onChange={e=>setProgramFundedRial(e.target.value)}/>
            <input className="field__input" type="datetime-local"
              aria-label="زمان انقضای برنامه" value={programExpires}
              onChange={e=>setProgramExpires(e.target.value)}/>
            <textarea className="field__input admin-ops__textarea"
              placeholder="UUID دسته‌ها؛ با فاصله یا ویرگول جدا کنید"
              value={programCategories} onChange={e=>setProgramCategories(e.target.value)}/>
            <input className="field__input" placeholder="UUID سازمان (اختیاری)"
              value={programOrganization} onChange={e=>setProgramOrganization(e.target.value)}/>
            <label>نوع برنامه<select className="field__input" value={programKind} onChange={e=>{const k=e.target.value as "SUPPORTIVE"|"WELFARE";setProgramKind(k);if(k==="WELFARE"){setFundingOrigin("ORGANIZATION");setAllocationMode("ORGANIZATION_DEFINED");}}}><option value="SUPPORTIVE">حمایتی</option><option value="WELFARE">رفاهی کارکنان</option></select></label>
            <label>منبع اعتبار<select className="field__input" disabled={programKind==="WELFARE"} value={fundingOrigin} onChange={e=>{setFundingOrigin(e.target.value as "HANA"|"ORGANIZATION");setAllocationMode("HANA_MODEL");}}><option value="HANA">اعتبار خود حنا</option><option value="ORGANIZATION">اعتبار سازمان</option></select></label>
            <label>روش تخصیص<select className="field__input" value={fundingOrigin==="HANA"?"HANA_MODEL":allocationMode} disabled={fundingOrigin==="HANA"||programKind==="WELFARE"} onChange={e=>setAllocationMode(e.target.value as "HANA_MODEL"|"ORGANIZATION_DEFINED")}><option value="HANA_MODEL">مدل تخصیص حنا</option>{fundingOrigin==="ORGANIZATION"&&<option value="ORGANIZATION_DEFINED">مبالغ تعیین‌شده توسط سازمان</option>}</select></label>
            <button className="primary-button" disabled={busy!==null||pendingIntent!==null}>ایجاد برنامه اعتبار</button>
          </form>
          <form onSubmit={allocateCredit} className="admin-ops__form">
            <input className="field__input" placeholder="UUID برنامه برای تخصیص"
              value={allocationProgram} onChange={e=>setAllocationProgram(e.target.value)}/>
            <input className="field__input" inputMode="numeric" placeholder="استخر تخصیص، ریال"
              value={allocationPool} onChange={e=>setAllocationPool(e.target.value)}/>
            <textarea className="field__input admin-ops__textarea"
              aria-label="JSON مشمولان"
              placeholder={'[{"accountId":"UUID","householdKey":"UUID","geographicFactor":1,"scores":{"health":0,"hardship":0,"age":0,"size":0,"care":0,"education":0}}]'}
              value={allocationBeneficiaries}
              onChange={e=>setAllocationBeneficiaries(e.target.value)}/>
            <button className="primary-button" disabled={busy!==null||pendingIntent!==null}>اجرای تخصیص</button>
          </form>
          <form className="admin-ops__form" onSubmit={e=>{e.preventDefault();let beneficiaries:unknown;try{beneficiaries=JSON.parse(manualRows);}catch{setNotice("فهرست مبالغ معتبر نیست.");return;}if(!adminOperationId(allocationProgram)||!manualApproval.trim()){setNotice("برنامه و مرجع تأیید ضروری است.");return;}void command(manualKind==="WELFARE"?"ALLOCATE_WELFARE_CREDIT":"ALLOCATE_ORGANIZATION_CREDIT",{programId:allocationProgram,approvalReference:manualApproval,beneficiaries},"مبالغ مصوب سازمان تخصیص داده شد.");}}>
            <h3>تخصیص اعتبار سازمانی با مبالغ مصوب</h3><label>نوع اعتبار<select className="field__input" value={manualKind} onChange={e=>setManualKind(e.target.value as "SUPPORTIVE"|"WELFARE")}><option value="SUPPORTIVE">حمایتی</option><option value="WELFARE">رفاهی کارکنان</option></select></label><input className="field__input" placeholder="شناسه برنامه سازمانی" value={allocationProgram} onChange={e=>setAllocationProgram(e.target.value)}/>
            <input className="field__input" placeholder="مرجع تأیید مالی" value={manualApproval} onChange={e=>setManualApproval(e.target.value)}/>
            <textarea className="field__input admin-ops__textarea" aria-label="فهرست مبالغ مصوب سازمان" value={manualRows} onChange={e=>setManualRows(e.target.value)} placeholder={'[{"accountId":"UUID","householdKey":"UUID","amountRial":1000}]'}/>
            <button className="primary-button" disabled={busy!==null||pendingIntent!==null}>تأیید و ثبت مبالغ سازمان</button>
          </form>
          <h3>برنامه‌ها</h3>
          <Resource state={programs} empty="برنامه‌ای ثبت نشده است.">
            {item=><p key={item.id}><b>{item.name}</b> — {adminRial(item.fundedRial)} · {item.fundingOrigin==="HANA"?"اعتبار حنا":item.fundingOrigin==="ORGANIZATION"?"اعتبار سازمان":"منبع قدیمی"} · {item.allocationMode==="ORGANIZATION_DEFINED"?"تخصیص سازمان":"مدل حنا"} — مانده {adminRial(item.unallocatedRial)} — انقضا {adminTime(item.expiresAtUtc)}</p>}
          </Resource>
          <h3>اعتبارها</h3>
          <Resource state={credits} empty="اعتباری تخصیص نیافته است.">
            {item=><p key={item.id}><bdi dir="ltr">{item.accountId}</bdi> — {adminRial(item.grantedRial)} — مانده {adminRial(item.availableRial)}</p>}
          </Resource>
          <h3>پیوندهای خانوار</h3>
          <Resource state={households} empty="پیوند خانواری ثبت نشده است.">
            {item=><p key={item.id}><bdi dir="ltr">{item.accountId}</bdi> — خانوار <bdi dir="ltr">{item.householdKey}</bdi> — {item.evidenceReference}</p>}
          </Resource>
        </article>}

        {show("finance")&&<article className="admin-ops__section">
          <h2>مالی داخلی؛ بدون اعلام پرداخت بانکی</h2>
          <form onSubmit={setFee} className="admin-ops__form">
            <input className="field__input" placeholder="نسخه سیاست"
              value={feeVersion} onChange={e=>setFeeVersion(e.target.value)}/>
            <input className="field__input" inputMode="numeric" placeholder="کارمزد ثابت ریال"
              value={feeRial} onChange={e=>setFeeRial(e.target.value)}/>
            <input className="field__input" placeholder="مرجع تصویب"
              value={feeApproval} onChange={e=>setFeeApproval(e.target.value)}/>
            <button className="primary-button" disabled={busy!==null||pendingIntent!==null}>ثبت سیاست کارمزد</button>
          </form>
          <div className="admin-ops__button-row">
            <button type="button" className="primary-button" disabled={busy!==null||pendingIntent!==null}
              onClick={()=>void command("BUILD_SETTLEMENTS",{},
                "تسویه‌های واجد شرایط فقط آماده شدند؛ انتقال بانکی انجام نشده است.")}>
              آماده‌سازی تسویه
            </button>
            <button type="button" className="seller-commerce__refresh" disabled={busy!==null||pendingIntent!==null}
              onClick={()=>void command("ASSESS_WITHDRAWAL_SLA",{},
                "SLA برداشت‌های معوق ارزیابی شد؛ انتقال بانکی انجام نشده است.")}>
              ارزیابی SLA برداشت
            </button>
          </div>
          <Resource state={fees} empty="سیاست کارمزدی ثبت نشده است.">
            {item=><p key={item.id}>{item.version} — {adminRial(item.fixedInvoiceFeeRial)} — {item.approvalReference}</p>}
          </Resource>
          <h3>برداشت‌ها</h3>
          <Resource state={withdrawals} empty="برداشتی ثبت نشده است.">
            {item=><p key={item.id}>{adminRial(item.amountRial)} — {item.state} — سررسید {adminTime(item.dueAtUtc)} {item.slaEscalated?"— escalated":""}</p>}
          </Resource>
          <h3>تسویه‌های آماده</h3>
          <Resource state={settlements} empty="تسویه‌ای آماده نشده است.">
            {item=><p key={item.id}>{adminRial(item.netRial)} — {item.state} — سفارش <bdi dir="ltr">{item.orderId}</bdi></p>}
          </Resource>
        </article>}
      </section>

      {show("settings")&&<section className="admin-ops__section">
        <div className="seller-commerce__section-title">
          <h2>سوابق عملیات</h2><span>صفحه {auditPage}</span>
        </div>
        <Resource state={audit} empty="رخداد audit در این صفحه نیست.">
          {item=><p key={item.id}><b>{item.event}</b> — {adminTime(item.createdAtUtc)} — actor <bdi dir="ltr">{item.actorId}</bdi> — resource <bdi dir="ltr">{item.resourceId}</bdi></p>}
        </Resource>
        <div className="seller-commerce__pager">
          <button type="button" disabled={auditPage===1||busy!==null||pendingIntent!==null}
            onClick={()=>setAuditPage(p=>Math.max(1,p-1))}>صفحه قبل</button>
          <button type="button" disabled={audit.kind!=="ready"||audit.items.length<20||busy!==null||pendingIntent!==null}
            onClick={()=>setAuditPage(p=>p+1)}>صفحه بعد</button>
        </div>
      </section>}
    </main>
  );
}

function Resource<T>({state,empty,children}:{
  state:Load<T>;empty:string;children:(item:T)=>ReactNode;
}){
  if(state.kind==="loading")return <p className="form-status">در حال دریافت…</p>;
  if(state.kind==="error")return <p className="form-status form-status--error" role="alert">{state.message}</p>;
  if(!state.items.length)return <p className="seller-commerce__empty">{empty}</p>;
  return <div className="admin-ops__list">{state.items.map(children)}</div>;
}
