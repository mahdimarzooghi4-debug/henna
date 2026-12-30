"use client";
import {useState,useRef} from "react";
import styles from "./organization-shell.module.css";
export function OrganizationSignOut({sidebar=false}:{sidebar?:boolean}){
 const [busy,setBusy]=useState(false),[error,setError]=useState(false),pending=useRef(false);
 async function logout(){if(pending.current)return;pending.current=true;setBusy(true);setError(false);try{const r=await fetch("/api/auth/session",{method:"DELETE",cache:"no-store"});if(r.status===204||r.status===401){window.location.replace("/auth?returnTo=%2Forganization");return;}}catch{}finally{pending.current=false;setBusy(false);}setError(true);}
 return <div className={sidebar?styles.logoutWrap:undefined}><button type="button" className={styles.logout} aria-label="خروج از حساب" disabled={busy} onClick={()=>void logout()}><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M14 4h6v16h-6M14 12H4M8 8l-4 4 4 4"/></svg>{busy?"در حال خروج…":"خروج"}</button>{error&&<p role="alert" className={styles.logoutError}>خروج تأیید نشد؛ دوباره تلاش کنید.</p>}</div>;
}
