"use client";
import Link from "next/link";
import {useEffect,useState,type ReactNode} from "react";
import {usePathname} from "next/navigation";
import {readReviewBuyer,REVIEW_BUYER_EVENT,reviewAccount,type ReviewBuyer} from "../lib/review-buyer-session";
export function ReviewAccountLink({className,children}:{className:string;children:ReactNode}){
 const [buyer,setBuyer]=useState<ReviewBuyer|null>(null);const pathname=usePathname();
 useEffect(()=>{const sync=()=>setBuyer(readReviewBuyer());sync();window.addEventListener(REVIEW_BUYER_EVENT,sync);window.addEventListener("pageshow",sync);return()=>{window.removeEventListener(REVIEW_BUYER_EVENT,sync);window.removeEventListener("pageshow",sync);};},[pathname]);
 return <Link className={className} data-testid="review-account-link" href={buyer?reviewAccount:"/auth"}>{children}<span>{buyer?buyer.name+" | حساب من":"ورود یا ثبت‌نام"}</span></Link>;
}