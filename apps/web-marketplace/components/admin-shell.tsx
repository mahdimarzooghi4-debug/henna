"use client";
import {createContext,useContext,useEffect,useState,type ReactNode} from "react";
import Link from "next/link";
import {usePathname} from "next/navigation";
import {parseCapabilities,type Capabilities} from "../lib/workforce-contract";
import styles from "./admin-shell.module.css";
type Role="admin"|"support"|"operations"|"finance";
const tabs=[
 {label:"داشبورد",href:"/admin/dashboard",roles:["admin","support","operations","finance"],icon:"M3 10 12 3l9 7v11H3z M9 21v-7h6v7"},
 {label:"کاربران و کارکنان",href:"/admin/users",roles:["admin"],icon:"M9 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M2 21v-3a7 7 0 0 1 14 0v3 M17 5a3 3 0 0 1 0 6m5 10v-3a6 6 0 0 0-5-6"},
 {label:"فروشندگان",href:"/admin/sellers",roles:["admin"],icon:"M3 10l2-6h14l2 6M4 10v11h16V10M8 21v-7h8v7 M3 10h18"},
 {label:"سازمان‌ها",href:"/admin/organizations",roles:["admin","support"],icon:"M3 21h18M5 21V8l7-5 7 5v13M9 10h6M9 14h6M10 21v-4h4v4"},
 {label:"کالا و سفارش‌ها",href:"/admin/orders",roles:["admin","operations"],icon:"M3 5h18l-2 15H5z M3 5l3-3h12l3 3M9 10h6"},
 {label:"امور مالی",href:"/admin/finance",roles:["admin","finance"],icon:"M3 5h18v14H3z M3 10h18M7 15h4"},
 {label:"پشتیبانی",href:"/admin/support",roles:["admin","support"],icon:"M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18z M9 9a3 3 0 1 1 5 2c-2 1-2 2-2 3m0 3h.01"},
 {label:"هوش حنا",href:"/admin/allocation-ai",roles:["admin"],icon:"M7 4h10v16H7z M3 9h4m-4 6h4m10-6h4m-4 6h4M10 9h4m-4 6h4"},
 {label:"محتوا",href:"/admin/content",roles:["admin"],icon:"M5 3h14v18H5z M8 8h8M8 12h8M8 16h6"},
 {label:"تنظیمات",href:"/admin/settings",roles:["admin"],icon:"M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2m10-10 2-2"},
] as const;
type AdminState={kind:"loading"|"denied"|"error"}|{kind:"ready";caps:Capabilities};
const Context=createContext<AdminState>({kind:"loading"});
export const useAdminAccess=()=>useContext(Context);
export const allowed=(caps:Capabilities,roles:readonly Role[])=>roles.some(r=>caps[r]);
export const adminTabs=(caps:Capabilities)=>tabs.filter(tab=>tab.href==="/admin/users"||tab.href==="/admin/sellers"?caps.admin||caps.support||caps.operationsManager===true:allowed(caps,tab.roles));
function activePath(path:string,href:string){if(path===href||path.startsWith(href+"/"))return true;if(href==="/admin/allocation-ai"&&path.startsWith("/admin/allocation-"))return true;if(href==="/admin/finance"&&path==="/admin/workforce/organization-credit-requests")return true;if(href==="/admin/settings"&&["/admin/operations","/admin/integrations"].includes(path))return true;if(href==="/admin/users"&&path==="/admin/workforce")return true;return false;}
const icon=(d:string)=><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={d}/></svg>;
export function AdminShell({children}:{children:ReactNode}){
 const path=usePathname(),[state,setState]=useState<AdminState>({kind:"loading"}),[open,setOpen]=useState(false),[busy,setBusy]=useState(false),[notice,setNotice]=useState("");
 useEffect(()=>{const abort=new AbortController();let revision=0;async function refresh(){const request=++revision;try{const r=await fetch("/api/admin/workforce/capabilities",{cache:"no-store",credentials:"same-origin",redirect:"error",signal:abort.signal});const c=parseCapabilities(await r.json().catch(()=>null));if(abort.signal.aborted||request!==revision)return;setState(r.ok&&c&&adminTabs(c).length?{kind:"ready",caps:c}:r.status===401||r.status===403||r.ok?{kind:"denied"}:{kind:"error"});}catch{if(!abort.signal.aborted&&request===revision)setState({kind:"error"});}}
 setState({kind:"loading"});setOpen(false);void refresh();const onFocus=()=>void refresh();window.addEventListener("focus",onFocus);return()=>{abort.abort();window.removeEventListener("focus",onFocus);};},[path]);
 async function logout(){if(busy)return;setBusy(true);setNotice("");try{const r=await fetch("/api/auth/session",{method:"DELETE",cache:"no-store",credentials:"same-origin",redirect:"error"});if(r.status===204||r.status===401){setState({kind:"denied"});window.location.assign("/auth?returnTo=%2Fadmin%2Fdashboard");return;}setNotice("خروج تأیید نشد. دوباره تلاش کنید.");}catch{setNotice("خروج تأیید نشد. دوباره تلاش کنید.");}finally{setBusy(false);}}
 const brand=<Link href="/admin/dashboard" className={styles.brand}><img src="/hana-logo.png" alt="حنا"/>{state.kind==="ready"&&<div className={styles.identity}><strong>{state.caps.displayName??"نام ثبت نشده"}</strong><span>{state.caps.jobTitle??(state.caps.admin?"مدیر کل حنا":"کارمند حنا")}</span></div>}</Link>;
 const links=state.kind==="ready"?<nav className={styles.nav} aria-label="بخش‌های پنل مدیریت">{adminTabs(state.caps).map(t=><Link className={activePath(path,t.href)?styles.active:undefined} key={t.href} href={t.href} aria-current={activePath(path,t.href)?"page":undefined} onClick={()=>setOpen(false)}>{icon(t.icon)}<span>{t.label}</span></Link>)}</nav>:null;
 const signout=<><button className={styles.logout} disabled={busy} onClick={()=>void logout()}>{icon("M15 4h5v16h-5M15 12H3m5-4-5 4 5 4")} خروج</button>{notice&&<p role="alert">{notice}</p>}</>;
 return <Context.Provider value={state}><div className={state.kind==="ready"?styles.shell:undefined} dir="rtl">{state.kind==="ready"&&<aside className={styles.sidebar}>{brand}<div className={styles.group} aria-hidden="true"/>{links}<div className={styles.footer}>{signout}</div></aside>}<div className={state.kind==="ready"?styles.content:undefined}>{state.kind==="ready"&&<header className={styles.mobileHeader}>{brand}<button type="button" className={styles.menu} aria-expanded={open} aria-label="منوی مدیریت" onClick={()=>setOpen(v=>!v)}>{icon("M4 6h16M4 12h16M4 18h16")}</button></header>}{state.kind==="ready"&&open&&<div className={styles.mobileMenu}>{links}{signout}</div>}{children}</div></div></Context.Provider>;
}
export function AdminAccess({roles,children}:{roles:readonly Role[];children:ReactNode}){
 const state=useAdminAccess();if(state.kind==="ready"&&allowed(state.caps,roles))return <>{children}</>;
 return <main className={styles.workspace} dir="rtl"><section className={styles.card}>{state.kind==="loading"?<p role="status">در حال بررسی دسترسی…</p>:state.kind==="error"?<p role="alert">دریافت دسترسی ناموفق بود. صفحه را تازه‌سازی کنید.</p>:<><h1>دسترسی به این بخش فعال نیست</h1><p>برای مشاهده این بخش، با حساب دارای مجوز وارد شوید.</p><Link href="/auth?returnTo=%2Fadmin%2Fdashboard">ورود به حساب</Link></>}</section></main>;
}
