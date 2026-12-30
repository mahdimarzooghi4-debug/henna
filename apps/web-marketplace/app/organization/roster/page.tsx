"use client";
import {useEffect,useState} from "react";
import Link from "next/link";
import {parseOrganizationDashboard,type OrganizationSummaryItem} from "../../../lib/organization-portal";
import {parseRoster,type RosterItem} from "../../../lib/workforce-contract";
import styles from "../../admin/workforce/page.module.css";
import {OrganizationEnrollmentForm} from "../../../components/organization-enrollment-form";
export default function Roster(){
 const [orgs,setOrgs]=useState<OrganizationSummaryItem[]>([]),[selected,setSelected]=useState(""),[page,setPage]=useState(1),[members,setMembers]=useState<RosterItem[]>([]),[error,setError]=useState(""),[loading,setLoading]=useState(true);
 useEffect(()=>{const abort=new AbortController();void(async()=>{try{const r=await fetch("/api/organization/dashboard",{cache:"no-store",signal:abort.signal});if(!r.ok)throw Error();const data=parseOrganizationDashboard(await r.json());if(!data)throw Error();setOrgs(data.organizations);setSelected(data.organizations[0].id);}catch{if(!abort.signal.aborted){setError("دسترسی سازمانی فعال نیست.");setLoading(false);}}})();return()=>abort.abort();},[]);
 useEffect(()=>{if(!selected)return;const abort=new AbortController();setLoading(true);setMembers([]);setError("");void(async()=>{try{const r=await fetch("/api/organization/roster/"+selected+"?page="+page,{cache:"no-store",signal:abort.signal});if(!r.ok)throw Error();const items=parseRoster(await r.json(),selected,page);if(!items)throw Error();if(!abort.signal.aborted)setMembers(items);}catch{if(!abort.signal.aborted){setMembers([]);setError("فهرست افراد در دسترس نیست یا دسترسی سازمان تغییر کرده است.");}}finally{if(!abort.signal.aborted)setLoading(false);}})();return()=>abort.abort();},[selected,page]);
 return <main className={styles.main} dir="rtl"><header className={styles.header}><h1>افراد سازمان</h1><Link href="/organization">بازگشت به سازمان</Link></header><section className={styles.card}>
 {orgs.length>1&&<label>سازمان <select value={selected} onChange={e=>{setSelected(e.target.value);setPage(1);}}>{orgs.map(o=><option key={o.id} value={o.id}>{o.name}</option>)}</select></label>}
 {error?<p role="alert">{error}</p>:loading?<p role="status">در حال دریافت…</p>:members.length===0?<p>فردی ثبت نشده است.</p>:members.map(m=><div key={m.membershipId} className={styles.listrow}><span dir="ltr">{m.mobileMasked}</span><span>{m.role==="MANAGER"?"مدیر سازمان":m.memberGroup==="EMPLOYEE"?"کارمند":m.memberGroup==="SUPPORT_RECIPIENT"?"مددجو":"گروه نامشخص"}</span><span>{m.verified?"موبایل تأییدشده":"در انتظار تأیید موبایل"}</span></div>)}
 <div className={styles.actions}><button disabled={loading||page<=1} onClick={()=>setPage(p=>p-1)}>قبلی</button><button disabled={loading||members.length<20||page>=10000} onClick={()=>setPage(p=>p+1)}>بعدی</button></div></section>{selected&&<OrganizationEnrollmentForm key={selected} organizationId={selected} supportive={orgs.find(o=>o.id===selected)?.cooperationType==="SUPPORTIVE"}/>}</main>;
}
