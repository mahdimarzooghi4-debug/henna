"use client";
import {useEffect,useState} from "react";
import Link from "next/link";
import {AdminAccess,useAdminAccess} from "../../../components/admin-shell";
import {AdminOrganizationRequests} from "../../../components/admin-organization-requests";
import {OrganizationOnboardingPanel} from "../../../components/organization-onboarding-panel";
import {AdminOrganizationDirectory} from "../../../components/admin-organization-directory";
import shellStyles from "../../../components/admin-shell.module.css";
import styles from "../../../components/admin-users.module.css";
type Tab="requests"|"directory"|"members"|"programs";
const tabs:Record<Tab,string>={requests:"درخواست‌های همکاری",directory:"سازمان‌ها",members:"مدیران و افراد",programs:"طرح‌های سازمانی"};
export default function Page(){
 const access=useAdminAccess();const [tab,setTab]=useState<Tab>("requests"),[organizationId,setOrganizationId]=useState(""),[organizationName,setOrganizationName]=useState(""),[detail,setDetail]=useState(false);
 useEffect(()=>{setDetail(new URLSearchParams(window.location.search).has("onboarding"));},[]);
 const admin=access.kind==="ready"&&access.caps.admin;
 function onOrganization(id:string,view:Exclude<Tab,"requests">,name:string){setOrganizationId(id);setOrganizationName(name);setTab(view);}
 return <AdminAccess roles={["admin","support"]}><section className={shellStyles.workspace} dir="rtl"><header className={shellStyles.card+" "+styles.header}><div><h1>مدیریت سازمان‌ها</h1><p>درخواست‌ها، نمایندگان، افراد و طرح‌های سازمانی</p></div>{detail&&<Link href="/admin/organizations">بازگشت به درخواست‌های همکاری</Link>}</header><nav className={styles.tabs} aria-label="بخش‌های مدیریت سازمان">{(admin?Object.keys(tabs) as Tab[]:["requests"] as Tab[]).map(t=><button type="button" key={t} role="tab" aria-selected={tab===t} onClick={()=>{if(detail){window.history.replaceState(null,"","/admin/organizations");setDetail(false);}setTab(t);}}>{tabs[t]}</button>)}</nav>
 {tab==="requests"?(detail&&admin?<OrganizationOnboardingPanel reviewer detailOnly/>:access.kind==="ready"?<AdminOrganizationRequests actor={access.caps.accountId} admin={admin}/>:null):admin&&access.kind==="ready"?<AdminOrganizationDirectory actor={access.caps.accountId} view={tab} organizationId={organizationId} organizationName={organizationName} onOrganization={onOrganization}/>:null}
 </section></AdminAccess>;
}
