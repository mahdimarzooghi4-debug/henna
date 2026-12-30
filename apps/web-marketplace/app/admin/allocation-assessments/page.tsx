"use client";
import Link from "next/link";
import {useEffect,useState} from "react";
import {parseAssessmentInput,type AssessmentInput} from "../../../lib/allocation-assessment";
import {AdminAccess,useAdminAccess} from "../../../components/admin-shell";
import {AdminAiHeader} from "../../../components/admin-ai-header";
import {useCreditRead} from "../../../components/admin-credit";
import {parseCreditPage,parseCandidate,type CreditCandidate} from "../../../lib/admin-credit";
import {persianDigits,latinDigits} from "../../../lib/organization-onboarding";
import shell from "../../../components/admin-shell.module.css";
import card from "../../../components/admin-order-directory.module.css";
import styles from "../allocation-proposals/page.module.css";
const fields:Record<string,string>={health:"سلامت و درمان",hardship:"فشار معیشتی",age:"سن و وابستگی",size:"اندازه خانوار",care:"مراقبت و حمایت",education:"تحصیلات"};
const key="hana.organization-assessment.pending.v1";
type Pending={actor:string;input:AssessmentInput};
export default function Page(){return <AdminAccess roles={["admin"]}><AssessmentBody/></AdminAccess>}
function AssessmentBody(){
 const auth=useAdminAccess(),actor=auth.kind==="ready"?auth.caps.accountId:"",get=useCreditRead();
 const [candidates,setCandidates]=useState<CreditCandidate[]>([]),[page,setPage]=useState(1),[member,setMember]=useState(""),[datasetVersion,setDataset]=useState(""),[sourceInstructionReference,setSource]=useState(""),[evidenceReference,setEvidence]=useState(""),[geographicFactor,setGeography]=useState(""),[amount,setAmount]=useState(""),[date,setDate]=useState(""),[scores,setScores]=useState<Record<string,string>>({}),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[saved,setSaved]=useState(false),[error,setError]=useState(""),[pending,setPending]=useState<Pending|null>(null),[blocked,setBlocked]=useState(false);
 useEffect(()=>{const ac=new AbortController();setCandidates([]);void get("candidates?page="+page,ac.signal).then(x=>{const p=parseCreditPage(x,page,parseCandidate);if(!p)throw Error();if(!ac.signal.aborted)setCandidates(p.items);}).catch(()=>{if(!ac.signal.aborted)setError("دریافت پرونده‌های سازمانی تأیید نشد.");});return()=>ac.abort();},[page,get]);
 useEffect(()=>{try{const text=sessionStorage.getItem(key);if(!text)return;const x=JSON.parse(text) as Pending;if(x.actor!==actor||!parseAssessmentInput(x.input)||!x.input.organizationMembershipId)throw Error();setPending(x);}catch{setBlocked(true);setError("وضعیت ثبت قبلی قابل اعتماد نیست؛ درخواست تازه ارسال نمی‌شود.");}},[actor]);
 async function send(cmd:Pending){
  if(busy||blocked||cmd.actor!==actor)return;
  try{const old=sessionStorage.getItem(key);if(old&&JSON.stringify(cmd)!==old)throw Error();sessionStorage.setItem(key,JSON.stringify(cmd));}catch{setBlocked(true);setError("ذخیره امن درخواست تأیید نشد.");return;}
  setPending(cmd);setBusy(true);setError("");
  try{const r=await fetch("/api/admin/allocation-proposals/research/assessments",{method:"POST",cache:"no-store",credentials:"same-origin",redirect:"error",headers:{"Content-Type":"application/json","X-Hana-Expected-Actor":actor},body:JSON.stringify(cmd.input)});const d=await r.json();if(!r.ok){if([400,403,404,409].includes(r.status)){sessionStorage.removeItem(key);setPending(null);}throw Error(d.message??"نتیجه ثبت تأیید نشد.");}if(d.id!==cmd.input.snapshotId||d.active!==false)throw Error("پاسخ ثبت قابل تأیید نیست.");sessionStorage.removeItem(key);setPending(null);setSaved(true);}catch(e){setError(e instanceof Error?e.message:"نتیجه ثبت تأیید نشد.");}finally{setBusy(false);}
 }
 async function submit(){
  const m=candidates.find(x=>x.membershipId===member),assessed=new Date(date),rial=latinDigits(amount).replace(/[٬,]/g,"");
  const input=parseAssessmentInput({snapshotId:crypto.randomUUID(),householdKey:m?.householdKey,organizationMembershipId:m?.membershipId,datasetVersion,sourceInstructionReference,evidenceReference,geographicFactor:geographicFactor===""?null:Number(latinDigits(geographicFactor)),allocatedRial:rial===""||!/^[0-9]+$/.test(rial)?null:Number(rial)*10,assessedAtUtc:Number.isFinite(assessed.getTime())?assessed.toISOString():"",scores:Object.fromEntries(Object.keys(fields).map(k=>[k,scores[k]===undefined||scores[k]===""?null:Number(scores[k])]))});
  if(!input||!confirmed||!input.organizationMembershipId){setError("پرونده سازمانی، تمام اطلاعات و تأیید مستندات لازم است.");return;}await send({actor,input});
 }
 const locked=busy||saved||pending!==null||blocked;
 return <main className={shell.workspace} dir="rtl"><AdminAiHeader active="evidence" subtitle="ورودی سازمان حمایتی و بررسی مستندات خانوار"/><section className={card.card+" "+styles.page}><h2>ثبت ارزیابی مستند خانوار</h2><span className={card.badge+" "+card.wait}>شش شاخص موجود · پژوهشی</span>
 {error&&<p role="alert" className={styles.error}>{error}</p>}{pending&&!blocked&&<div className={card.notice}>نتیجه ارزیابی قبلی قطعی نیست. <button type="button" disabled={busy} onClick={()=>void send(pending)}>تکرار امن همان ارزیابی</button></div>}{saved&&<section role="status"><p>ارزیابی پژوهشی ثبت شد؛ این رکورد برای آموزش هوش حنا مجاز نیست.</p><Link href="/admin/allocation-training">مشاهده داده‌های مجاز آموزش</Link><button type="button" onClick={()=>{setSaved(false);setMember("");setEvidence("");setSource("");setGeography("");setAmount("");setDate("");setScores({});setConfirmed(false);}}>ثبت ارزیابی بعدی</button></section>}
 <form onSubmit={e=>{e.preventDefault();void submit();}}><fieldset disabled={locked} style={{border:0,padding:0,minWidth:0}}><div className={card.reviewGrid}><div><label htmlFor="household">خانوار از پرونده سازمانی</label><select id="household" value={member} required onChange={e=>setMember(e.target.value)}><option value="">انتخاب پرونده احراز‌شده</option>{candidates.map(c=><option key={c.membershipId} value={c.membershipId} disabled={!c.householdKey}>{c.organizationName} · خانوار {persianDigits(c.householdReference)}</option>)}</select><div className={card.actions}><button type="button" disabled={page<=1||locked} onClick={()=>{setMember("");setPage(p=>p-1);}}>قبلی</button><span>صفحه {new Intl.NumberFormat("fa-IR").format(page)}</span><button type="button" disabled={candidates.length<20||locked} onClick={()=>{setMember("");setPage(p=>p+1);}}>بعدی</button></div></div><div><label htmlFor="dataset">نسخه مجموعه ارزیابی</label><input id="dataset" required maxLength={120} value={datasetVersion} onChange={e=>setDataset(e.target.value)}/></div></div>
 <div className={styles.weights}>{Object.entries(fields).map(([k,name])=><div key={k}><label htmlFor={"score-"+k}>{name}</label><select id={"score-"+k} required value={scores[k]??""} onChange={e=>setScores(s=>({...s,[k]:e.target.value}))}><option value="">انتخاب مقدار مستند</option>{[0,1,2,3].map(n=><option key={n} value={n}>{new Intl.NumberFormat("fa-IR").format(n)}</option>)}</select></div>)}</div>
 <div className={card.reviewGrid}><div><label htmlFor="geography">ضریب جغرافیایی مصوب</label><input id="geography" inputMode="decimal" required value={geographicFactor} onChange={e=>setGeography(e.target.value)}/><label htmlFor="source">مرجع دستور تأمین مالی</label><input id="source" required maxLength={65} value={sourceInstructionReference} onChange={e=>setSource(e.target.value)}/></div><div><label htmlFor="evidence">مرجع سند ارزیابی</label><input id="evidence" required maxLength={240} value={evidenceReference} onChange={e=>setEvidence(e.target.value)}/><label htmlFor="assessed">تاریخ و ساعت ارزیابی</label><input id="assessed" type="datetime-local" required value={date} onChange={e=>setDate(e.target.value)}/></div></div>
 <label htmlFor="amount">مبلغ تخصیص ثبت‌شده به تومان</label><input id="amount" inputMode="numeric" required value={amount} onChange={e=>setAmount(e.target.value)}/><p>فقط مبلغ ثبت‌شده در مستند، بدون پرداخت جدید. کد ملی و اطلاعات پزشکی را در مرجع سند وارد نکنید.</p>
 <label><input type="checkbox" required checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>این داده‌ها با سند ارزیابی و نگاشت امتیاز مصوب تطبیق داده شده‌اند.</label>
 <p className={card.notice}>اطلاعات ثبت‌شده به‌تنهایی مجوز ورود به آموزش نیست؛ شواهد ناکافی یا متعارض باید بررسی شوند.</p><button className={card.primary} disabled={!member||!confirmed||locked}>{busy?"در حال ثبت…":"ثبت ارزیابی مستند"}</button></fieldset></form></section></main>;
}
