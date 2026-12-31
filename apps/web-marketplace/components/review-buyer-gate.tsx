"use client";
import {useEffect,useState,type ReactNode} from "react";
import {useRouter} from "next/navigation";
import {readReviewBuyer,REVIEW_BUYER_EVENT,reviewReturnTo} from "../lib/review-buyer-session";
export function ReviewBuyerGate({enabled,returnTo,children}:{enabled:boolean;returnTo:string;children:ReactNode}){
 const router=useRouter();const [ready,setReady]=useState(false);
 useEffect(()=>{if(!enabled)return;const sync=()=>{const ok=!!readReviewBuyer();setReady(ok);if(!ok)router.replace("/auth?returnTo="+encodeURIComponent(reviewReturnTo(returnTo)));};sync();window.addEventListener(REVIEW_BUYER_EVENT,sync);return()=>window.removeEventListener(REVIEW_BUYER_EVENT,sync);},[enabled,returnTo,router]);
 if(enabled&&!ready)return <main dir="rtl" className="commerce-main"><p role="status">ابتدا وارد حساب نمونه شوید.</p></main>;
 return <>{children}</>;
}