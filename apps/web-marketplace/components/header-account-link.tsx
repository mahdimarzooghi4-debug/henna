"use client";

import Link from "next/link";
import {useEffect,useState} from "react";
import {usePathname} from "next/navigation";
import {buyerGet,resolveBuyerAccount} from "../lib/buyer-commerce";
import {isConfirmedWebSession} from "../lib/web-session-visibility";
import styles from "./henna-homepage.module.css";

type Status="unknown"|"anonymous"|"authenticated";
export const HEADER_SESSION_EVENT="hana-auth-form-session-state";

// This control is presentation only. Account pages and every protected API
// still independently authorize the current HttpOnly cookie on the server.
export function HeaderAccountLink({authFormOwnsSession=false,className=styles.login}:{authFormOwnsSession?:boolean;className?:string}){
 const [name,setName]=useState("");
 const [status,setStatus]=useState<Status>("unknown");
 const pathname=usePathname();
 useEffect(()=>{
  let abort:AbortController|undefined;
  const refresh=async()=>{
   if(authFormOwnsSession||document.hidden)return;
   abort?.abort();const next=new AbortController();abort=next;
   setStatus("unknown");setName("");
   try{
    const response=await fetch("/api/auth/session",{cache:"no-store",credentials:"same-origin",redirect:"error",signal:next.signal,headers:{Accept:"application/json"}});
    if(next.signal.aborted)return;
    if(response.status===401){setStatus("anonymous");return;}
    if(response.status!==200)return;
    const value:unknown=await response.json();
    if(!next.signal.aborted&&isConfirmedWebSession(value)){setStatus("authenticated");const expected=(value as {accountId:string}).accountId.toLowerCase();try{const profile=await buyerGet<{name:string}>("profile",next.signal);if(!next.signal.aborted&&await resolveBuyerAccount(next.signal)===expected&&typeof profile.name==="string"&&profile.name.trim())setName(profile.name);}catch{/* account label remains generic */}}
   }catch{/* Unknown is not logged out. */}
  };
  const visible=()=>{if(document.hidden){abort?.abort();setStatus("unknown");}else void refresh();};
  const formState=(event:Event)=>{
   if(!authFormOwnsSession){void refresh();return;}
   const value=(event as CustomEvent<unknown>).detail;
   setStatus(value==="anonymous"||value==="authenticated"?value:"unknown");
  };
  setStatus("unknown");
  window.addEventListener(HEADER_SESSION_EVENT,formState);
  if(!authFormOwnsSession){
   document.addEventListener("visibilitychange",visible);window.addEventListener("pageshow",visible);
   void refresh();
  }
  return()=>{abort?.abort();window.removeEventListener(HEADER_SESSION_EVENT,formState);document.removeEventListener("visibilitychange",visible);window.removeEventListener("pageshow",visible);};
 },[pathname,authFormOwnsSession]);
 const active=status==="authenticated";
 return <Link className={className} data-testid="landing-account-link" data-account-state={status} href={active?"/account":"/auth"}>
  <svg className={styles.actionIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><circle cx="12" cy="8" r="3.2"/><path d="M5 21c.5-4 2.8-6 7-6s6.5 2 7 6"/></svg>
  <span>{active?(name?name+" | حساب من":"حساب کاربری"):status==="anonymous"?"ورود یا ثبت‌نام":"بررسی حساب"}</span>
 </Link>;
}
